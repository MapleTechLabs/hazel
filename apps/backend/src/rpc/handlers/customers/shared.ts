/** What the customers handlers share: errors, transactions, events and signal actions. */
import { orInternalServerError } from "../../../lib/infra-errors"
import { Database, SQLite, schema } from "@hazel/db"
import { InternalServerError } from "@hazel/domain"
import {
	CustomerSignalTransitionError,
	CustomersInvalidRequestError,
	CustomersNotFoundError,
} from "@hazel/domain/rpc"
import type {
	ChannelId,
	CustomerAccountId,
	CustomerSavedViewId,
	CustomerSignalId,
	CustomerSignalRuleId,
	OrganizationId,
	UserId,
} from "@hazel/schema"
import { Clock, Effect, Option } from "effect"
import { generateTransactionId } from "../../../lib/create-transactionId"
import { type CustomersActor, requireMember } from "../../../worker/objects/customers/access"
import { callObject } from "../../../worker/objects/calls"
import { publishChannelCustomers } from "../../../worker/objects/customers/channels"
import { liveAccount } from "../../../worker/objects/customers/read"
import { requestCompute } from "../../../worker/objects/customers/schedule"
import { orgTarget } from "../../../worker/objects/kinds"
import { CustomerChannelCall } from "../../../worker/objects/org/channel-customers"

/** Storage failures become a client-safe `InternalServerError` (the cause stays server-side). */
export const remap = orInternalServerError("Customers storage failed")

export const currentTime = Effect.map(Clock.currentTimeMillis, (ms) => new Date(ms))

export const notFound = (entity: CustomersNotFoundError["entity"], id: string) =>
	new CustomersNotFoundError({ entity, id })

export const invalid = (message: string) => new CustomersInvalidRequestError({ message })

/** Run `body` in a transaction and answer with its write position. */
export const withTx = <A, E, R>(body: Effect.Effect<A, E, R>) =>
	Effect.flatMap(Database.Database, (db) =>
		db.transaction(
			Effect.gen(function* () {
				const data = yield* body
				return { data, transactionId: yield* generateTransactionId() }
			}),
		),
	)

export const txOnly = <E, R>(body: Effect.Effect<unknown, E, R>) =>
	Effect.map(withTx(body), ({ transactionId }) => ({ transactionId }))

export const hazelEvent = (
	accountId: CustomerAccountId,
	actor: UserId,
	type: string,
	title: string,
	data: Record<string, unknown>,
	now: Date,
) =>
	Effect.flatMap(Database.Database, (db) =>
		db.run(
			SQLite.insertInto(schema.customerEventsTable).values({
				accountId,
				provider: "hazel",
				type,
				title,
				data,
				occurredAt: now,
				actorUserId: actor,
			}),
		),
	)

/** An assignee or owner: one of the organization's members (`null` clears it). */
export const requirePerson = (userId: UserId | null | undefined) =>
	userId == null
		? Effect.void
		: Effect.flatMap(Database.Database, (db) =>
				db.first(
					SQLite.from(schema.customerMembersTable)
						.select("userId")
						.where(($) => [$.userId.eq(userId)])
						.limit(1),
				),
			).pipe(
				Effect.flatMap(
					Option.match({
						onNone: () => Effect.fail(invalid("That user is not a member of the organization")),
						onSome: () => Effect.void,
					}),
				),
			)

export const requireAccount = (accountId: CustomerAccountId) =>
	Effect.flatMap(
		liveAccount(accountId),
		Option.match({
			onNone: () => Effect.fail(notFound("account", accountId)),
			onSome: Effect.succeed,
		}),
	)

/**
 * Ask the org whether `userId` sees the channel and whether it can be linked
 * (`org.customerChannel`): `not_found` for a missing, deleted or invisible one.
 */
export const checkChannel = (organizationId: OrganizationId, channelId: ChannelId, userId: UserId) =>
	callObject(CustomerChannelCall, orgTarget(organizationId), { organizationId, channelId, userId }).pipe(
		Effect.catchTag("ObjectCallError", (cause) =>
			Effect.fail(
				InternalServerError.withCause({
					message: "Could not check the channel",
					detail: cause.message,
					cause,
				}),
			),
		),
	)

/** An account's open-signal counters from its unclosed signals (open or snoozed). */
export const refreshCounters = Effect.fn("Customers.refreshCounters")(function* (
	accountId: CustomerAccountId,
	now: Date,
) {
	const db = yield* Database.Database
	const signals = yield* db.run(
		SQLite.from(schema.customerSignalsTable)
			.select("kind", "severity", "status")
			.where(($) => [$.accountId.eq(accountId), $.closedAt.isNull(), $.status.in_("open", "snoozed")]),
	)
	const risk = (severity: string) =>
		signals.filter((signal) => signal.kind === "risk" && signal.severity === severity).length
	yield* db.run(
		SQLite.update(schema.customerAccountsTable)
			.set({
				openRiskHigh: risk("high"),
				openRiskMedium: risk("medium"),
				openRiskLow: risk("low"),
				openOpportunities: signals.filter((signal) => signal.kind === "opportunity").length,
				updatedAt: now,
			})
			.where(($) => [$.id.eq(accountId)]),
	)
})

type SignalAction = "assign" | "snooze" | "done" | "dismiss" | "reopen"

/** Which unclosed statuses an action applies to. */
type SignalStatus = schema.CustomerSignal["status"]
const ALLOWED = {
	assign: new Set<SignalStatus>(["open", "snoozed", "done", "dismissed"]),
	snooze: new Set<SignalStatus>(["open", "snoozed"]),
	done: new Set<SignalStatus>(["open", "snoozed"]),
	dismiss: new Set<SignalStatus>(["open", "snoozed"]),
	reopen: new Set<SignalStatus>(["snoozed", "done", "dismissed"]),
} satisfies Record<SignalAction, ReadonlySet<SignalStatus>>

const ACTION_EVENT = {
	assign: ["signal.assigned", "Assigned"],
	snooze: ["signal.snoozed", "Snoozed"],
	done: ["signal.done", "Done"],
	dismiss: ["signal.dismissed", "Dismissed"],
	reopen: ["signal.reopened", "Reopened"],
} satisfies Record<SignalAction, readonly [string, string]>

const isUnresolved = (status: schema.CustomerSignal["status"]) => status === "open" || status === "snoozed"

/**
 * A human acted on a signal: check the action applies, write `patch` with the evidence it saw
 * (`actionEvidence`, what "worse by a full step" compares to), record the event, refresh counters.
 */
export const actOnSignal = Effect.fn("Customers.actOnSignal")(function* (
	signalId: CustomerSignalId,
	action: SignalAction,
	patch: (
		signal: schema.CustomerSignal,
		actor: CustomersActor,
		now: Date,
	) => Partial<schema.NewCustomerSignal>,
	data: Record<string, unknown> & { readonly note?: string | null } = {},
) {
	const actor = yield* requireMember
	const now = yield* currentTime
	return yield* txOnly(
		Effect.gen(function* () {
			const db = yield* Database.Database
			const found = yield* db.first(
				SQLite.from(schema.customerSignalsTable)
					.select()
					.where(($) => [$.id.eq(signalId)])
					.limit(1),
			)
			if (Option.isNone(found)) return yield* notFound("signal", signalId)
			const signal = found.value
			if (signal.closedAt !== null || !ALLOWED[action].has(signal.status)) {
				return yield* new CustomerSignalTransitionError({
					signalId,
					status: signal.status,
					action,
				})
			}
			const changes = patch(signal, actor, now)
			yield* db.run(
				SQLite.update(schema.customerSignalsTable)
					.set({
						...changes,
						actionEvidence: signal.evidence,
						updatedAt: now,
					})
					.where(($) => [$.id.eq(signalId)]),
			)
			// The note joins the account's notes. The event points at it, so the timeline follows
			// an edit or a delete instead of keeping its own copy of the text.
			const { note: written, ...details } = data
			const noteBody = written?.trim()
			const notes = noteBody
				? yield* db.run(
						SQLite.insertInto(schema.customerNotesTable)
							.values({
								organizationId: signal.organizationId,
								accountId: signal.accountId,
								authorUserId: actor.userId,
								body: noteBody,
								signalId,
							})
							.returning("id"),
					)
				: []
			const [type, verb] = ACTION_EVENT[action]
			yield* hazelEvent(
				signal.accountId,
				actor.userId,
				type,
				`${verb}: ${signal.title}`,
				{ signalId, template: signal.template, ...details, noteId: notes[0]?.id ?? null },
				now,
			)
			yield* refreshCounters(signal.accountId, now)
			const next = typeof changes.status === "string" ? changes.status : signal.status
			// A linked channel shows the customer's open signals: only a status change moves them.
			if (next !== signal.status) yield* publishChannelCustomers(signal.organizationId)
			// The org's at-risk MRR counts unresolved high risk signals, and only compute writes it:
			// recompute when a signal enters or leaves the unresolved set.
			if (isUnresolved(next) !== isUnresolved(signal.status)) yield* requestCompute
		}),
	)
}, remap)

const canEditView = (view: schema.CustomerSavedView, actor: CustomersActor) =>
	view.ownerUserId === actor.userId || (view.ownerUserId === null && actor.isAdmin)

export const requireView = Effect.fn("Customers.requireView")(function* (
	viewId: CustomerSavedViewId,
	actor: CustomersActor,
) {
	const db = yield* Database.Database
	const view = yield* db.first(
		SQLite.from(schema.customerSavedViewsTable)
			.select()
			.where(($) => [$.id.eq(viewId), $.deletedAt.isNull()])
			.limit(1),
	)
	// Someone else's personal view does not exist for the caller.
	if (Option.isNone(view) || (view.value.ownerUserId !== null && view.value.ownerUserId !== actor.userId)) {
		return yield* notFound("view", viewId)
	}
	if (!canEditView(view.value, actor)) return yield* notFound("view", viewId)
	return view.value
})

/** End a rule's episodes: open and snoozed ones auto-resolve, done and dismissed ones close. */
export const closeRuleSignals = Effect.fn("Customers.closeRuleSignals")(function* (
	ruleId: CustomerSignalRuleId,
	now: Date,
) {
	const db = yield* Database.Database
	const signals = yield* db.run(
		SQLite.from(schema.customerSignalsTable)
			.select("id", "status", "accountId")
			.where(($) => [$.ruleId.eq(ruleId), $.closedAt.isNull()]),
	)
	for (const signal of signals) {
		yield* db.run(
			SQLite.update(schema.customerSignalsTable)
				.set(
					signal.status === "open" || signal.status === "snoozed"
						? { status: "auto_resolved", resolvedAt: now, closedAt: now, updatedAt: now }
						: { closedAt: now, updatedAt: now },
				)
				.where(($) => [$.id.eq(signal.id)]),
		)
	}
	for (const accountId of new Set(signals.map((signal) => signal.accountId)))
		yield* refreshCounters(accountId, now)
})

/** Reading or writing the encrypted credentials failed: client-safe, the cause stays server-side. */
export const storeFailed = (cause: { readonly _tag: string }) =>
	InternalServerError.withCause({ message: "Could not store the credentials", detail: cause._tag, cause })
