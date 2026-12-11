/**
 * Customers RPC handlers. Run in the org's `CustomersObject` (`rpc/routing.ts`); the store, compute
 * and ingest live under `worker/objects/customers/`.
 *
 * - Reads: any member (`customer_members`).
 * - Queue work (signals, notes, owners, tags, personal views): any member.
 * - Settings, rules, shared views, data sources, unmatched records, the demo seed: admins and owners.
 *
 * Mutations answer the `customers:<orgId>` write position; queue and settings changes ask for a
 * compute soon (signals and at-risk MRR follow from them).
 */
import { type InfraError, orInternalServerError } from "../../lib/infra-errors"
import { Database, SQLite, schema } from "@hazel/db"
import { InternalServerError } from "@hazel/domain"
import { integrationOf, isIntegrationId } from "@hazel/customer-integrations"
import { type ConnectionConfig, type CustomerProvider, MAX_VIEWS, TEMPLATES } from "@hazel/domain/customers"
import {
	CustomerAdminRpcs,
	CustomerConnectionCredentialsError,
	CustomerImpersonationError,
	CustomerProviderUnavailableError,
	CustomerQueueRpcs,
	CustomerReadRpcs,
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
import { Clock, DateTime, Effect, Layer, Option, Redacted } from "effect"
import { generateTransactionId } from "../../lib/create-transactionId"
import { NonProductionStage } from "../../lib/stage"
import { Directory } from "../../services/directory"
import { IntegrationEncryption } from "../../services/integration-encryption"
import {
	type CustomersActor,
	requireAdmin,
	requireImpersonator,
	requireMember,
	requireOwnOrganization,
} from "../../worker/objects/customers/access"
import {
	disconnectConnections,
	encryptSecrets,
	loadCredentials,
	otherProviderAccount,
	storeSecrets,
	switchProviderAccount,
} from "../../worker/objects/customers/credentials"
import { callObject } from "../../worker/objects/calls"
import {
	decidedForCustomer,
	eventReasons,
	openSuggestion,
	openSuggestions,
	refreshSuggestions,
} from "../../worker/objects/customers/channel-suggestions"
import { linkChannelNow, publishChannelCustomers } from "../../worker/objects/customers/channels"
import { seedDemo } from "../../worker/objects/customers/demo"
import { ruleDryRun } from "../../worker/objects/customers/dry-run"
import {
	accountsWithFlag,
	sendFeatureFlags,
	writeFeatureFlags,
} from "../../worker/objects/customers/feature-flags"
import {
	linkAccounts,
	setEnvironment,
	setPrimaryAccount,
	unlinkAccount,
} from "../../worker/objects/customers/groups"
import { CustomerIngest } from "../../worker/objects/customers/ingest"
import {
	ignoreRuleMatches,
	MAX_DOMAINS as MAX_ACCOUNT_DOMAINS,
	normalizeDomain,
} from "../../worker/objects/customers/ingest-live"
import { CustomerProviders } from "../../worker/objects/customers/providers"
import { ContextDev } from "../../worker/objects/customers/enrichment/client"
import { requestCompanyRefresh } from "../../worker/objects/customers/enrichment/job"
import { CustomersServicesLive } from "../../worker/objects/customers/services"
import {
	accountDetail,
	accountSeries,
	contactsPage,
	liveAccount,
	overview,
	pageOf,
	pageResult,
	sparklines,
} from "../../worker/objects/customers/read"
import { requestCompute } from "../../worker/objects/customers/schedule"
import { inList } from "../../worker/objects/customers/sql"
import { CLOSED_SIGNAL_WINDOW_DAYS } from "../../worker/objects/sources/customers-source"
import { channelTarget, orgTarget } from "../../worker/objects/kinds"
import { SupportMessageCall } from "../../worker/objects/channel/support-message"
import { CustomerChannelCall } from "../../worker/objects/org/channel-customers"
import {
	insertIssue,
	issueAt,
	ensureOpenedEvent,
	issuePatch,
	ISSUE_STATUS_VERB,
	linkedAccountOf,
	recordedSideOf,
	updateIssueRow,
} from "../../worker/objects/customers/issues"

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

/** Storage failures become a client-safe `InternalServerError` (the cause stays server-side). */
export const remap = orInternalServerError("Customers storage failed")

export const currentTime = Effect.map(Clock.currentTimeMillis, (ms) => new Date(ms))

/** A `JsonDate` as a `Date`. */
const instant = (value: Date | DateTime.Utc) => (value instanceof Date ? value : DateTime.toDate(value))

export const notFound = (entity: CustomersNotFoundError["entity"], id: string) =>
	new CustomersNotFoundError({ entity, id })

export const invalid = (message: string) => new CustomersInvalidRequestError({ message })

/**
 * Text matched as itself inside a `LIKE` pattern: effect-orm adds `ESCAPE '\'` on SQLite, so an
 * escaped `%`, `_` or `\` is literal (a raw `LIKE` must say `ESCAPE '\'` itself).
 */
const likeLiteral = (text: string) => text.replace(/[\\%_]/g, "\\$&")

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

const hazelEvent = (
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
const requirePerson = (userId: UserId | null | undefined) =>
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

/** A webhook secret as given: blank means none. */
const secretOf = (secret: string | null) => (secret === null || secret.trim() === "" ? null : secret.trim())

const requireAccount = (accountId: CustomerAccountId) =>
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
const checkChannel = (organizationId: OrganizationId, channelId: ChannelId, userId: UserId) =>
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
const refreshCounters = Effect.fn("Customers.refreshCounters")(function* (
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

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export const CustomerReadRpcLive = CustomerReadRpcs.toLayer(
	Effect.gen(function* () {
		const db = yield* Database.Database

		return {
			"customers.overview": Effect.fn("Customers.overview")(function* ({ range }) {
				yield* requireMember
				return yield* overview(range, yield* currentTime)
			}, remap),

			"customers.accounts.list": Effect.fn("Customers.accountsList")(function* ({
				query,
				lifecycleStages,
				...request
			}) {
				yield* requireMember
				const page = pageOf(request)
				const text = query?.trim() ?? ""
				const pattern = `%${likeLiteral(text)}%`
				const rows = yield* db.run(
					SQLite.from(schema.customerAccountsTable)
						.select()
						.where(($) => [
							$.deletedAt.isNull(),
							text === ""
								? undefined
								: SQLite.or(
										$.name.like(pattern),
										SQLite.sql
											.cond`EXISTS (SELECT 1 FROM json_each(${$.domains}) WHERE json_each.value LIKE ${pattern} ESCAPE '\\')`,
									),
							lifecycleStages === undefined || lifecycleStages.length === 0
								? undefined
								: $.lifecycleStage.in_(...lifecycleStages),
						])
						.orderBy(($) => [
							[$.mrrMinor, "desc"],
							[$.name, "asc"],
							[$.id, "asc"],
						])
						.limit(page.limit + 1)
						.offset(page.offset),
				)
				return pageResult(rows, page)
			}, remap),

			"customers.account.detail": Effect.fn("Customers.accountDetail")(function* ({ accountId }) {
				yield* requireMember
				const account = yield* requireAccount(accountId)
				return yield* accountDetail(account, yield* currentTime)
			}, remap),

			"customers.account.series": Effect.fn("Customers.accountSeries")(function* ({
				accountId,
				metricKeys,
				range,
			}) {
				yield* requireMember
				const account = yield* requireAccount(accountId)
				return {
					series: yield* accountSeries(account, metricKeys.slice(0, 10), range, yield* currentTime),
				}
			}, remap),

			"customers.sparklines": Effect.fn("Customers.sparklines")(function* ({
				accountIds,
				metricKey,
				days,
			}) {
				yield* requireMember
				return { sparklines: yield* sparklines(accountIds, metricKey, days, yield* currentTime) }
			}, remap),

			"customers.contacts.list": Effect.fn("Customers.contactsList")(function* ({
				accountId,
				cursor,
				limit,
			}) {
				yield* requireMember
				yield* requireAccount(accountId)
				return yield* contactsPage(accountId, { cursor, limit }, yield* currentTime)
			}, remap),

			"customers.contacts.search": Effect.fn("Customers.contactsSearch")(function* ({ query, limit }) {
				yield* requireMember
				const text = query.trim()
				if (text === "") return { contacts: [] }
				const pattern = `%${likeLiteral(text)}%`
				const contacts = yield* db.run(
					SQLite.from(schema.customerContactsTable)
						.select()
						.where(($) => [
							$.deletedAt.isNull(),
							SQLite.or($.name.like(pattern), $.email.like(pattern)),
						])
						.orderBy(($) => [
							[$.lastSeenAt, "desc"],
							[$.name, "asc"],
							[$.id, "asc"],
						])
						.limit(limit ?? 20),
				)
				return { contacts }
			}, remap),

			"customers.invoices.list": Effect.fn("Customers.invoicesList")(function* ({
				accountId,
				...request
			}) {
				yield* requireMember
				const page = pageOf(request)
				const rows = yield* db.run(
					SQLite.from(schema.customerInvoicesTable)
						.select()
						.where(($) => [$.accountId.eq(accountId)])
						.orderBy(($) => [
							[$.issuedAt, "desc"],
							[$.id, "asc"],
						])
						.limit(page.limit + 1)
						.offset(page.offset),
				)
				return pageResult(rows, page)
			}, remap),

			"customers.events.list": Effect.fn("Customers.eventsList")(function* ({
				accountId,
				providers,
				types,
				...request
			}) {
				yield* requireMember
				const page = pageOf(request)
				const rows = yield* db.run(
					SQLite.from(schema.customerEventsTable)
						.select()
						.where(($) => [
							accountId === undefined ? undefined : $.accountId.eq(accountId),
							providers === undefined || providers.length === 0
								? undefined
								: $.provider.in_(...providers),
							types === undefined || types.length === 0
								? undefined
								: SQLite.or(...types.map((type) => $.type.like(`${likeLiteral(type)}%`))),
						])
						.orderBy(($) => [
							[$.occurredAt, "desc"],
							[$.createdAt, "desc"],
							[$.id, "asc"],
						])
						.limit(page.limit + 1)
						.offset(page.offset),
				)
				return pageResult(rows, page)
			}, remap),

			"customers.signals.open": Effect.fn("Customers.signalsOpen")(function* ({
				accountId,
				...request
			}) {
				yield* requireMember
				const page = pageOf(request)
				const rows = yield* db.run(
					SQLite.from(schema.customerSignalsTable)
						.select()
						.where(($) => [
							$.closedAt.isNull(),
							$.status.in_("open", "snoozed"),
							accountId === undefined ? undefined : $.accountId.eq(accountId),
						])
						.orderBy(($) => [
							[$.priorityScore, "desc"],
							[$.openedAt, "desc"],
							[$.id, "asc"],
						])
						.limit(page.limit + 1)
						.offset(page.offset),
				)
				return pageResult(rows, page)
			}, remap),

			"customers.signals.history": Effect.fn("Customers.signalsHistory")(function* ({
				accountId,
				...request
			}) {
				yield* requireMember
				const page = pageOf(request)
				const before = new Date(
					(yield* Clock.currentTimeMillis) - CLOSED_SIGNAL_WINDOW_DAYS * 86_400_000,
				)
				const rows = yield* db.run(
					SQLite.from(schema.customerSignalsTable)
						.select()
						.where(($) => [
							$.closedAt.isNotNull(),
							$.closedAt.lte(before),
							accountId === undefined ? undefined : $.accountId.eq(accountId),
						])
						.orderBy(($) => [
							[$.closedAt, "desc"],
							[$.id, "asc"],
						])
						.limit(page.limit + 1)
						.offset(page.offset),
				)
				return pageResult(rows, page)
			}, remap),

			// Admins only: a dry run reads every account (the rule editor is theirs).
			"customers.rule.dryRun": Effect.fn("Customers.ruleDryRun")(function* ({ draft, ruleId }) {
				yield* requireAdmin
				return yield* ruleDryRun(draft, ruleId, yield* currentTime)
			}, remap),

			"customers.unmatched.list": Effect.fn("Customers.unmatchedList")(function* ({
				connectionId,
				status,
				...request
			}) {
				yield* requireAdmin
				const page = pageOf(request)
				const rows = yield* db.run(
					SQLite.from(schema.customerUnmatchedRecordsTable)
						.select()
						.where(($) => [
							connectionId === undefined ? undefined : $.connectionId.eq(connectionId),
							$.status.eq(status ?? "open"),
						])
						.orderBy(($) => [
							[$.updatedAt, "desc"],
							[$.id, "asc"],
						])
						.limit(page.limit + 1)
						.offset(page.offset),
				)
				const open = yield* db.first(
					SQLite.from(schema.customerUnmatchedRecordsTable)
						.select(() => ({ count: SQLite.count() }))
						.where(($) => [$.status.eq("open")]),
				)
				return {
					...pageResult(rows, page),
					openCount: Option.match(open, { onNone: () => 0, onSome: (row) => row.count }),
				}
			}, remap),

			"customers.ignoreRules.list": Effect.fn("Customers.ignoreRulesList")(function* () {
				yield* requireAdmin
				return { items: yield* db.run(SQLite.from(schema.customerIgnoreRulesTable).select()) }
			}, remap),

			"customers.channel.suggestions": Effect.fn("Customers.channelSuggestions")(function* ({
				accountId,
				channelId,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireMember
				if (channelId !== undefined) {
					const check = yield* checkChannel(organizationId, channelId, actor.userId)
					if (check === "not_found") return yield* notFound("channel", channelId)
					// A channel shared a moment ago has no suggestion yet. A failed refresh still
					// answers what is stored.
					const refreshFailed = (error: { readonly _tag: string; readonly message: string }) =>
						Effect.logWarning("Customers suggestion refresh failed", {
							channelId,
							error: error._tag,
							reason: error.message,
						})
					yield* refreshSuggestions(organizationId, [channelId]).pipe(
						Effect.catchTags({
							ObjectCallError: refreshFailed,
							DatabaseError: refreshFailed,
							SchemaError: refreshFailed,
						}),
					)
				}
				const items = yield* openSuggestions({
					organizationId,
					userId: actor.userId,
					accountId,
					channelId,
				}).pipe(
					Effect.catchTag("ObjectCallError", (cause) =>
						Effect.fail(
							InternalServerError.withCause({
								message: "Could not check the channels",
								detail: cause.message,
								cause,
							}),
						),
					),
				)
				return { items }
			}, remap),

			"customers.plans.list": Effect.fn("Customers.plansList")(function* () {
				yield* requireMember
				const rows = yield* db.run(
					SQLite.from(schema.customerSubscriptionsTable)
						.where(($) => [$.planName.isNotNull()])
						.select(($) => ({ planName: $.planName }))
						.distinct()
						.orderBy(["planName", "asc"]),
				)
				return { plans: rows.map((row) => row.planName) }
			}, remap),
		}
	}),
)

// ---------------------------------------------------------------------------
// Queue work
// ---------------------------------------------------------------------------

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
const actOnSignal = Effect.fn("Customers.actOnSignal")(function* (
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

const requireView = Effect.fn("Customers.requireView")(function* (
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

/** Accounts per `account.bulkUpdate`. */
const BULK_LIMIT = 500

const cleanTags = (tags: ReadonlyArray<string>) => [
	...new Set(tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0)),
]

export const CustomerQueueRpcLive = CustomerQueueRpcs.toLayer(
	Effect.gen(function* () {
		const db = yield* Database.Database
		const directory = yield* Directory

		return {
			"customers.signal.assign": ({ signalId, assigneeUserId }) =>
				Effect.andThen(
					// A member first: who is a member is not for outsiders to probe.
					requireMember.pipe(Effect.andThen(requirePerson(assigneeUserId)), remap),
					actOnSignal(signalId, "assign", () => ({ assigneeUserId }), { assigneeUserId }),
				),

			"customers.signal.snooze": ({ signalId, until, note }) =>
				actOnSignal(
					signalId,
					"snooze",
					(_signal, actor, now) => ({
						status: "snoozed",
						snoozedUntil: instant(until),
						snoozedByUserId: actor.userId,
						snoozedAt: now,
						snoozeNote: note ?? null,
					}),
					{ until: instant(until).toISOString(), note: note ?? null },
				),

			"customers.signal.done": ({ signalId, outcome, note }) =>
				actOnSignal(
					signalId,
					"done",
					(_signal, actor, now) => ({
						status: "done",
						snoozedUntil: null,
						resolvedAt: now,
						resolvedByUserId: actor.userId,
						outcome,
						resolutionNote: note ?? null,
					}),
					{ outcome, note: note ?? null },
				),

			"customers.signal.dismiss": ({ signalId, reason }) =>
				actOnSignal(
					signalId,
					"dismiss",
					(_signal, actor, now) => ({
						status: "dismissed",
						snoozedUntil: null,
						resolvedAt: now,
						resolvedByUserId: actor.userId,
						dismissReason: reason ?? "not_useful",
					}),
					{ reason: reason ?? null },
				),

			"customers.signal.reopen": ({ signalId }) =>
				actOnSignal(signalId, "reopen", () => ({
					status: "open",
					snoozedUntil: null,
					resolvedAt: null,
					resolvedByUserId: null,
					outcome: null,
					resolutionNote: null,
					dismissReason: null,
				})),

			"customers.note.create": Effect.fn("Customers.noteCreate")(function* ({
				id,
				accountId,
				body,
				pinned,
				signalId,
			}) {
				const actor = yield* requireMember
				const now = yield* currentTime
				return yield* withTx(
					Effect.gen(function* () {
						const account = yield* requireAccount(accountId)
						const [note] = yield* db.run(
							SQLite.insertInto(schema.customerNotesTable)
								.values({
									id, // `undefined`: the column's default
									organizationId: account.organizationId,
									accountId,
									authorUserId: actor.userId,
									body,
									pinned: pinned ?? false,
									signalId: signalId ?? null,
								})
								.returning(),
						)
						yield* hazelEvent(
							accountId,
							actor.userId,
							"note.added",
							"Note added",
							{ noteId: note.id, signalId: signalId ?? null },
							now,
						)
						return note
					}),
				)
			}, remap),

			"customers.note.update": Effect.fn("Customers.noteUpdate")(function* ({ noteId, body, pinned }) {
				const actor = yield* requireMember
				const now = yield* currentTime
				return yield* withTx(
					Effect.gen(function* () {
						const found = yield* db.first(
							SQLite.from(schema.customerNotesTable)
								.select()
								.where(($) => [$.id.eq(noteId), $.deletedAt.isNull()])
								.limit(1),
						)
						if (Option.isNone(found)) return yield* notFound("note", noteId)
						// Only its author edits the body; anyone pins.
						if (body !== undefined && found.value.authorUserId !== actor.userId)
							return yield* notFound("note", noteId)
						const edited = body !== undefined && body !== found.value.body
						const [note] = yield* db.run(
							SQLite.update(schema.customerNotesTable)
								// `undefined` leaves a column as it is.
								.set({
									body: edited ? body : undefined,
									editedAt: edited ? now : undefined,
									pinned,
									updatedAt: now,
								})
								.where(($) => [$.id.eq(noteId)])
								.returning(),
						)
						return note
					}),
				)
			}, remap),

			"customers.note.delete": Effect.fn("Customers.noteDelete")(function* ({ noteId }) {
				const actor = yield* requireMember
				const now = yield* currentTime
				return yield* txOnly(
					Effect.gen(function* () {
						const found = yield* db.first(
							SQLite.from(schema.customerNotesTable)
								.select("authorUserId")
								.where(($) => [$.id.eq(noteId), $.deletedAt.isNull()])
								.limit(1),
						)
						if (
							Option.isNone(found) ||
							(found.value.authorUserId !== actor.userId && !actor.isAdmin)
						) {
							return yield* notFound("note", noteId)
						}
						yield* db.run(
							SQLite.update(schema.customerNotesTable)
								.set({ deletedAt: now, updatedAt: now })
								.where(($) => [$.id.eq(noteId)]),
						)
					}),
				)
			}, remap),

			"customers.account.refreshCompany": Effect.fn("Customers.accountRefreshCompany")(function* ({
				accountId,
			}) {
				yield* requireMember
				const now = yield* currentTime
				return yield* txOnly(
					Effect.gen(function* () {
						const account = yield* requireAccount(accountId)
						const outcome = yield* requestCompanyRefresh(account, now)
						if (outcome === "no_domain")
							return yield* invalid("This customer has no company domain to look up")
						if (outcome === "disabled")
							return yield* invalid("Company lookups are not set up on this server")
					}),
				)
			}, remap),

			"customers.account.update": Effect.fn("Customers.accountUpdate")(function* ({
				accountId,
				ownerUserId,
				tags,
				lifecycleStageOverride,
				name,
				addDomain,
				removeDomain,
				attentionMute,
			}) {
				// Owner, tags and the mute are queue work; the name, the stage and a domain (domains
				// match chat and contacts to the customer) change what everyone sees.
				const actor = yield* name !== undefined ||
				lifecycleStageOverride !== undefined ||
				addDomain !== undefined ||
				removeDomain !== undefined
					? requireAdmin
					: requireMember
				yield* requirePerson(ownerUserId)
				// A hostname only (`https://www.acme.com/` is `acme.com`); a mail provider's is not a company's.
				const newDomain = addDomain === undefined ? null : normalizeDomain(addDomain)
				if (addDomain !== undefined && newDomain === null) {
					return yield* invalid(`"${addDomain.trim()}" is not a company domain`)
				}
				// Removed as stored (any casing or URL form of it); one the account lacks changes nothing.
				const oldDomain =
					removeDomain === undefined
						? null
						: (normalizeDomain(removeDomain) ?? removeDomain.trim().toLowerCase())
				const now = yield* currentTime
				// The mute's columns: absent leaves them, null unmutes.
				const mute =
					attentionMute === undefined
						? undefined
						: attentionMute === null
							? { at: null, until: null, by: null }
							: {
									at: now,
									until: attentionMute.until === null ? null : instant(attentionMute.until),
									by: actor.userId,
								}
				return yield* txOnly(
					Effect.gen(function* () {
						const account = yield* requireAccount(accountId)
						// Changed on the list as it is now, never replaced wholesale (a domain another admin
						// or a sync added meanwhile stays): the removed one goes, the added one goes first, so
						// the company is looked up by it (one already there moves first). Swapping is both at
						// once. A full list is refused, not trimmed.
						const kept = account.domains.filter(
							(domain) => domain !== oldDomain || domain === newDomain,
						)
						if (
							newDomain !== null &&
							!kept.includes(newDomain) &&
							kept.length >= MAX_ACCOUNT_DOMAINS
						) {
							return yield* invalid(
								`This customer already has ${MAX_ACCOUNT_DOMAINS} domains, the most it can have`,
							)
						}
						const domains =
							newDomain === null && oldDomain === null
								? undefined
								: newDomain === null
									? kept
									: [newDomain, ...kept.filter((domain) => domain !== newDomain)]
						const domainsChanged =
							domains !== undefined && domains.join(" ") !== account.domains.join(" ")
						// A manual name or domains beat every source; the domains' mark also keeps them
						// from being guessed from member emails again (`inferAccountDomains`).
						const manualFields = [
							...(name === undefined ? [] : ["name"]),
							...(domainsChanged ? ["domains"] : []),
						]
						const manualSources =
							manualFields.length === 0
								? undefined
								: {
										...account.fieldSources,
										...Object.fromEntries(
											manualFields.map((field) => [field, "hazel" as const]),
										),
									}
						yield* db.run(
							SQLite.update(schema.customerAccountsTable)
								// `undefined` leaves a column as it is.
								.set({
									ownerUserId,
									tags: tags === undefined ? undefined : cleanTags(tags),
									lifecycleStageOverride,
									lifecycleStage: lifecycleStageOverride ?? undefined,
									// A manual name beats every source (`FIELD_PRECEDENCE`).
									name,
									domains: domainsChanged ? domains : undefined,
									fieldSources: manualSources,
									attentionMutedAt: mute?.at,
									attentionMutedUntil: mute?.until,
									attentionMutedByUserId: mute?.by,
									updatedAt: now,
								})
								.where(($) => [$.id.eq(accountId)]),
						)
						// Unmuting an account that is not muted (a stale tab) changes nothing to log.
						if (mute !== undefined && (mute.at !== null || account.attentionMutedAt !== null)) {
							yield* mute.at === null
								? hazelEvent(
										accountId,
										actor.userId,
										"account.attention_unmuted",
										"Needs attention unmuted",
										{},
										now,
									)
								: hazelEvent(
										accountId,
										actor.userId,
										"account.attention_muted",
										"Needs attention muted",
										{ until: mute.until?.toISOString() ?? null },
										now,
									)
						}
						if (ownerUserId !== undefined && ownerUserId !== account.ownerUserId) {
							yield* hazelEvent(
								accountId,
								actor.userId,
								"account.owner_changed",
								"Owner changed",
								{ from: account.ownerUserId, to: ownerUserId },
								now,
							)
						}
						if (domainsChanged) {
							yield* hazelEvent(
								accountId,
								actor.userId,
								"account.domains_changed",
								"Domains changed",
								{ from: account.domains, to: domains },
								now,
							)
						}
						// A compute turn also seeds the company lookup for a new domain (`seedEnrichments`).
						if (lifecycleStageOverride !== undefined || domainsChanged) yield* requestCompute
						// Chat shows linked channels' customer: its name and owner.
						if (name !== undefined || ownerUserId !== undefined) {
							yield* publishChannelCustomers(account.organizationId)
						}
					}),
				)
			}, remap),

			"customers.channel.link": Effect.fn("Customers.channelLink")(function* ({
				id,
				accountId,
				channelId,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireMember
				// Before asking the org: an unknown account is answered without waking it.
				yield* requireAccount(accountId)
				const check = yield* checkChannel(organizationId, channelId, actor.userId)
				if (check === "not_found") return yield* notFound("channel", channelId)
				if (check === "not_linkable") {
					return yield* invalid("Only channels can be linked to a customer, not threads or DMs")
				}
				const now = yield* currentTime
				// The link is the customer's: stored on its group's primary, whichever environment
				// it was linked from (`linkChannel`, shared with accepted and automatic suggestions).
				return yield* withTx(
					Effect.gen(function* () {
						return yield* linkChannelNow({
							organizationId,
							account: yield* requireAccount(accountId),
							channelId,
							actor: actor.userId,
							now,
							id,
						})
					}),
				)
			}, remap),

			"customers.channel.suggestion.accept": Effect.fn("Customers.channelSuggestionAccept")(function* ({
				suggestionId,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireMember
				const found = yield* openSuggestion(suggestionId)
				if (Option.isNone(found)) return yield* notFound("suggestion", suggestionId)
				const { channelId, accountId } = found.value
				// Its customer decided the channel through another account of the group.
				if (yield* decidedForCustomer(found.value)) return yield* notFound("suggestion", suggestionId)
				const check = yield* checkChannel(organizationId, channelId, actor.userId)
				if (check === "not_found") return yield* notFound("suggestion", suggestionId)
				if (check === "not_linkable") {
					return yield* invalid("Only channels can be linked to a customer, not threads or DMs")
				}
				const now = yield* currentTime
				return yield* withTx(
					Effect.gen(function* () {
						// Decided while the channel was checked (another tab, a refresh).
						const still = yield* openSuggestion(suggestionId)
						if (Option.isNone(still) || (yield* decidedForCustomer(still.value))) {
							return yield* notFound("suggestion", suggestionId)
						}
						// The account as it is now: its group may have changed during the check.
						const account = yield* liveAccount(accountId)
						if (Option.isNone(account)) return yield* notFound("account", accountId)
						return yield* linkChannelNow({
							organizationId,
							account: account.value,
							channelId,
							actor: actor.userId,
							now,
							suggestionId,
							// Name-free: events reach every member, channel names may be private.
							event: {
								title: "Channel linked",
								data: { suggestionId, reasons: eventReasons(still.value.reasons) },
							},
						})
					}),
				)
			}, remap),

			"customers.channel.suggestion.dismiss": Effect.fn("Customers.channelSuggestionDismiss")(
				function* ({ suggestionId, organizationId: payloadOrg }) {
					const organizationId = yield* requireOwnOrganization(payloadOrg)
					const actor = yield* requireMember
					const found = yield* openSuggestion(suggestionId)
					if (Option.isNone(found)) return yield* notFound("suggestion", suggestionId)
					const check = yield* checkChannel(organizationId, found.value.channelId, actor.userId)
					if (check === "not_found") return yield* notFound("suggestion", suggestionId)
					const now = yield* currentTime
					return yield* txOnly(
						Effect.gen(function* () {
							const still = yield* openSuggestion(suggestionId)
							if (Option.isNone(still)) return yield* notFound("suggestion", suggestionId)
							// Remembered for good: that account is never suggested for that channel again.
							yield* db.run(
								SQLite.update(schema.customerChannelSuggestionsTable)
									.set({
										status: "dismissed",
										decidedBy: actor.userId,
										decidedAt: now,
										updatedAt: now,
									})
									.where(($) => [$.id.eq(suggestionId)]),
							)
						}),
					)
				},
				remap,
			),

			"customers.issue.update": Effect.fn("Customers.issueUpdate")(function* ({
				issueId,
				status,
				triage,
				priority,
				assigneeUserId,
				tags,
			}) {
				const actor = yield* requireMember
				yield* requirePerson(assigneeUserId)
				const now = yield* currentTime
				return yield* txOnly(
					Effect.gen(function* () {
						const found = yield* db.first(
							SQLite.from(schema.customerIssuesTable)
								.select()
								.where(($) => [$.id.eq(issueId), $.deletedAt.isNull()])
								.limit(1),
						)
						if (Option.isNone(found)) return yield* notFound("issue", issueId)
						const issue = found.value
						const patch = issuePatch(
							issue,
							{ status, triage, priority, assigneeUserId, tags },
							actor.userId,
							now,
						)
						if (Object.keys(patch).length === 0) return
						yield* updateIssueRow(issue, patch)
						// Filing an issue that was already closed moves no status: nothing to record.
						if (patch.triage === "chatter" && patch.status !== undefined) {
							yield* hazelEvent(
								issue.accountId,
								actor.userId,
								"issue.closed",
								`Not support: ${issue.title}`,
								{ issueId, from: issue.status, to: patch.status, triage: "chatter" },
								now,
							)
						} else if (patch.triage === "support" && issue.triage === "chatter") {
							// Filed by the model, it left the timeline: it opens there again first.
							yield* ensureOpenedEvent(issue, now)
							yield* hazelEvent(
								issue.accountId,
								actor.userId,
								"issue.reopened",
								`Marked as support: ${issue.title}`,
								{ issueId, from: issue.status, to: patch.status, triage: "support" },
								now,
							)
						} else if (patch.status !== undefined) {
							yield* hazelEvent(
								issue.accountId,
								actor.userId,
								patch.status === "closed"
									? "issue.closed"
									: issue.status === "closed"
										? "issue.reopened"
										: "issue.status_changed",
								`${ISSUE_STATUS_VERB[patch.status]}: ${issue.title}`,
								{ issueId, from: issue.status, to: patch.status },
								now,
							)
						}
						if (patch.assigneeUserId !== undefined) {
							yield* hazelEvent(
								issue.accountId,
								actor.userId,
								"issue.assigned",
								`${patch.assigneeUserId === null ? "Unassigned" : "Assigned"}: ${issue.title}`,
								{ issueId, assigneeUserId: patch.assigneeUserId },
								now,
							)
						}
					}),
				)
			}, remap),

			"customers.issue.createFromMessage": Effect.fn("Customers.issueCreateFromMessage")(function* ({
				channelId,
				messageId,
			}) {
				const actor = yield* requireMember
				const link = yield* linkedAccountOf(channelId)
				if (Option.isNone(link)) {
					return yield* invalid("Issues open on messages in channels linked to a customer")
				}
				const now = yield* currentTime
				/**
				 * A member asking for an issue on a message says it is support: one filed as chatter
				 * comes back, and one the model has not judged yet is theirs, not its to file.
				 */
				const asSupport = Effect.fnUntraced(function* (found: schema.CustomerIssue) {
					const patch = issuePatch(found, { triage: "support" }, actor.userId, now)
					if (Object.keys(patch).length === 0) return found
					const issue = yield* updateIssueRow(found, patch)
					if (found.triage !== "chatter") return issue
					yield* ensureOpenedEvent(found, now)
					yield* hazelEvent(
						issue.accountId,
						actor.userId,
						"issue.reopened",
						`Marked as support: ${issue.title}`,
						{ issueId: issue.id, from: found.status, to: issue.status, triage: "support" },
						now,
					)
					return issue
				})
				const existing = yield* issueAt(channelId, messageId)
				if (Option.isSome(existing)) {
					if (existing.value.triage === "support")
						return yield* withTx(Effect.succeed(existing.value))
					return yield* withTx(
						Effect.gen(function* () {
							const filed = yield* issueAt(channelId, messageId)
							if (Option.isNone(filed)) return yield* notFound("message", messageId)
							return yield* asSupport(filed.value)
						}),
					)
				}
				// The message, if the caller reads the channel, asked of the `ChannelObject` holding it:
				// the host channel's for a Connect guest org's mount.
				const holder = Option.match(yield* directory.channel(channelId), {
					onNone: () => channelId,
					onSome: (row) => row.hostChannelId ?? channelId,
				})
				const message = yield* callObject(SupportMessageCall, channelTarget(holder), {
					messageId,
					userId: actor.userId,
				}).pipe(
					Effect.catchTags({
						MessageNotFoundError: () => Effect.fail(notFound("message", messageId)),
						ObjectCallError: (cause) =>
							Effect.fail(
								InternalServerError.withCause({
									message: "Could not read the message",
									detail: cause.message,
									cause,
								}),
							),
					}),
				)
				const side = yield* recordedSideOf(message.authorId)
				return yield* withTx(
					Effect.gen(function* () {
						// A relay may have opened it meanwhile, and triage filed it.
						const raced = yield* issueAt(channelId, messageId)
						if (Option.isSome(raced)) return yield* asSupport(raced.value)
						return yield* insertIssue({
							organizationId: link.value.organizationId,
							accountId: link.value.accountId,
							channelId,
							threadChannelId: message.threadChannelId,
							message: {
								messageId,
								authorId: message.authorId,
								side,
								sentAt: new Date(message.sentAt),
								content: message.content,
							},
							createdByUserId: actor.userId,
						})
					}),
				)
			}, remap),

			"customers.channel.unlink": Effect.fn("Customers.channelUnlink")(function* ({
				channelId,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireMember
				// As for linking: a channel the caller cannot see is not theirs to unlink.
				const check = yield* checkChannel(organizationId, channelId, actor.userId)
				if (check === "not_found") return yield* notFound("channel", channelId)
				const now = yield* currentTime
				return yield* txOnly(
					Effect.gen(function* () {
						const current = yield* db.first(
							SQLite.from(schema.customerChannelLinksTable)
								.select("id", "accountId")
								.where(($) => [$.channelId.eq(channelId), $.deletedAt.isNull()])
								.limit(1),
						)
						if (Option.isNone(current)) return
						yield* db.run(
							SQLite.update(schema.customerChannelLinksTable)
								.set({ deletedAt: now, updatedAt: now })
								.where(($) => [$.id.eq(current.value.id)]),
						)
						yield* hazelEvent(
							current.value.accountId,
							actor.userId,
							"channel.unlinked",
							"Channel unlinked",
							{ channelId },
							now,
						)
						yield* publishChannelCustomers(organizationId)
					}),
				)
			}, remap),

			"customers.account.bulkUpdate": Effect.fn("Customers.accountBulkUpdate")(function* ({
				accountIds,
				ownerUserId,
				addTags,
				removeTags,
			}) {
				const actor = yield* requireMember
				if (accountIds.length > BULK_LIMIT) {
					return yield* invalid(`At most ${BULK_LIMIT} accounts at a time`)
				}
				yield* requirePerson(ownerUserId)
				const now = yield* currentTime
				const result = yield* withTx(
					Effect.gen(function* () {
						const accounts = yield* db.run(
							SQLite.from(schema.customerAccountsTable)
								.select("id", "organizationId", "tags", "ownerUserId")
								.where(($) => [inList($.id, accountIds), $.deletedAt.isNull()]),
						)
						const add = cleanTags(addTags ?? [])
						const remove = new Set(cleanTags(removeTags ?? []))
						for (const account of accounts) {
							yield* db.run(
								SQLite.update(schema.customerAccountsTable)
									.set({
										ownerUserId, // `undefined` leaves it as it is
										tags: cleanTags([...account.tags, ...add]).filter(
											(tag) => !remove.has(tag),
										),
										updatedAt: now,
									})
									.where(($) => [$.id.eq(account.id)]),
							)
							if (ownerUserId !== undefined && ownerUserId !== account.ownerUserId) {
								yield* hazelEvent(
									account.id,
									actor.userId,
									"account.owner_changed",
									"Owner changed",
									{ from: account.ownerUserId, to: ownerUserId },
									now,
								)
							}
						}
						const first = accounts[0]
						if (ownerUserId !== undefined && first !== undefined) {
							yield* publishChannelCustomers(first.organizationId)
						}
						return accounts.length
					}),
				)
				return { updated: result.data, transactionId: result.transactionId }
			}, remap),

			"customers.view.create": Effect.fn("Customers.viewCreate")(function* ({
				id,
				view,
				shared,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = shared ? yield* requireAdmin : yield* requireMember
				const owner = shared ? null : actor.userId
				return yield* withTx(
					Effect.gen(function* () {
						const views = yield* db.run(
							SQLite.from(schema.customerSavedViewsTable)
								.select("id")
								.where(($) => [
									owner === null ? $.ownerUserId.isNull() : $.ownerUserId.eq(owner),
									$.deletedAt.isNull(),
								])
								.limit(MAX_VIEWS),
						)
						if (views.length >= MAX_VIEWS) return yield* invalid(`At most ${MAX_VIEWS} views`)
						const last = yield* db.first(
							SQLite.from(schema.customerSavedViewsTable)
								.select("position")
								.orderBy(($) => [[$.position, "desc"]])
								.limit(1),
						)
						const [row] = yield* db.run(
							SQLite.insertInto(schema.customerSavedViewsTable)
								.values({
									id, // `undefined`: the column's default
									organizationId,
									name: view.name,
									ownerUserId: owner,
									filters: view.filters,
									sort: view.sort,
									columns: view.columns,
									icon: view.icon ?? null,
									color: view.color ?? null,
									position: Option.match(last, {
										onNone: () => 0,
										onSome: (row) => row.position + 1,
									}),
									createdBy: actor.userId,
								})
								.returning(),
						)
						return row
					}),
				)
			}, remap),

			"customers.view.update": Effect.fn("Customers.viewUpdate")(function* ({ viewId, view }) {
				const actor = yield* requireMember
				const now = yield* currentTime
				return yield* withTx(
					Effect.gen(function* () {
						const current = yield* requireView(viewId, actor)
						const [row] = yield* db.run(
							SQLite.update(schema.customerSavedViewsTable)
								.set({
									name: view.name,
									filters: view.filters,
									sort: view.sort,
									columns: view.columns,
									// Absent: unchanged.
									icon: view.icon === undefined ? current.icon : view.icon,
									color: view.color === undefined ? current.color : view.color,
									updatedAt: now,
								})
								.where(($) => [$.id.eq(viewId)])
								.returning(),
						)
						return row
					}),
				)
			}, remap),

			"customers.view.delete": Effect.fn("Customers.viewDelete")(function* ({ viewId }) {
				const actor = yield* requireMember
				const now = yield* currentTime
				return yield* txOnly(
					Effect.gen(function* () {
						const view = yield* requireView(viewId, actor)
						if (view.builtInKey !== null)
							return yield* invalid("Built-in views cannot be deleted")
						yield* db.run(
							SQLite.update(schema.customerSavedViewsTable)
								.set({ deletedAt: now, updatedAt: now })
								.where(($) => [$.id.eq(viewId)]),
						)
					}),
				)
			}, remap),

			"customers.view.layout": Effect.fn("Customers.viewLayout")(function* ({
				layout,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireMember
				const now = yield* currentTime
				return yield* withTx(
					Effect.gen(function* () {
						const [row] = yield* db.run(
							SQLite.insertInto(schema.customerViewLayoutsTable)
								.values({
									organizationId,
									userId: actor.userId,
									order: layout.order,
									sidebarHidden: layout.sidebarHidden,
								})
								.onConflictDoUpdate({
									target: ["userId"],
									set: {
										order: layout.order,
										sidebarHidden: layout.sidebarHidden,
										updatedAt: now,
									},
								})
								.returning(),
						)
						return row
					}),
				)
			}, remap),
		}
	}),
).pipe(Layer.provide(ContextDev.layer))

// ---------------------------------------------------------------------------
// Settings and data sources
// ---------------------------------------------------------------------------

/** End a rule's episodes: open and snoozed ones auto-resolve, done and dismissed ones close. */
const closeRuleSignals = Effect.fn("Customers.closeRuleSignals")(function* (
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
const storeFailed = (cause: { readonly _tag: string }) =>
	InternalServerError.withCause({ message: "Could not store the credentials", detail: cause._tag, cause })

/**
 * A submitted config through its integration: the schema the open payload cannot apply (defaults,
 * dropped keys), then what the schema cannot say. An unknown provider is unavailable.
 */
const submittedConfig = (provider: CustomerProvider, config: ConnectionConfig) => {
	const integration = integrationOf(provider)
	if (integration === undefined) return Effect.fail(new CustomerProviderUnavailableError({ provider }))
	return Option.match(integration.config.decode(config), {
		onNone: () => Effect.fail(invalid(`The ${integration.presentation.name} settings are not valid`)),
		onSome: (decoded) => {
			const problem = integration.config.problem?.(decoded) ?? null
			return problem === null
				? Effect.succeed({ integration, config: decoded })
				: Effect.fail(invalid(problem))
		},
	})
}

const credentialsError =
	(provider: CustomerProvider) => (error: { readonly code: string; readonly message: string }) =>
		new CustomerConnectionCredentialsError({
			provider,
			message: error.message,
			retryable: error.code !== "auth",
		})

export const CustomerAdminRpcLive = CustomerAdminRpcs.toLayer(
	Effect.gen(function* () {
		const db = yield* Database.Database
		const ingest = yield* CustomerIngest
		const providers = yield* CustomerProviders
		const encryption = yield* IntegrationEncryption

		const adapterOf = (provider: CustomerProvider) =>
			Effect.fromOption(
				providers.get(provider),
				() => new CustomerProviderUnavailableError({ provider }),
			)

		const encrypt = (apiKey: string, webhookSecret: string | null) =>
			encryptSecrets(apiKey, webhookSecret).pipe(
				Effect.provideService(IntegrationEncryption, encryption),
				Effect.mapError(storeFailed),
			)

		const requireConnection = (connectionId: schema.CustomerConnection["id"]) =>
			Effect.flatMap(
				db.first(
					SQLite.from(schema.customerConnectionsTable)
						.select()
						.where(($) => [$.id.eq(connectionId)])
						.limit(1),
				),
				Option.match({
					onNone: () => Effect.fail(notFound("connection", connectionId)),
					onSome: Effect.succeed,
				}),
			)

		const requireRecord = (recordId: schema.CustomerUnmatchedRecord["id"]) =>
			Effect.flatMap(
				db.first(
					SQLite.from(schema.customerUnmatchedRecordsTable)
						.select()
						.where(($) => [$.id.eq(recordId)])
						.limit(1),
				),
				Option.match({
					onNone: () => Effect.fail(notFound("unmatched_record", recordId)),
					onSome: Effect.succeed,
				}),
			)

		const linkRecord = (
			recordId: schema.CustomerUnmatchedRecord["id"],
			accountId: CustomerAccountId,
			by: UserId,
		) =>
			ingest
				.link(recordId, accountId, by)
				.pipe(
					Effect.catchTag("CustomerIngestRejectedError", (error) =>
						Effect.fail(invalid(error.message)),
					),
				)

		/** New credentials start a new run: one left running ends, so only one run pulls. */
		const restartRun = Effect.fn("Customers.restartRun")(function* (
			connection: schema.CustomerConnection,
			now: Date,
		) {
			yield* db.run(
				SQLite.update(schema.customerSyncRunsTable)
					.set({
						status: "failed",
						finishedAt: now,
						error: {
							code: "internal",
							message: "Replaced by new credentials",
							httpStatus: null,
						},
					})
					.where(($) => [$.connectionId.eq(connection.id), $.status.eq("running")]),
			)
			yield* ingest.startRun(connection.id, connection.backfilledAt === null ? "backfill" : "manual")
		})

		const switchAccount = (connection: schema.CustomerConnection, now: Date) =>
			switchProviderAccount(connection, now).pipe(Effect.provideService(CustomerIngest, ingest))

		/**
		 * The source first, then the accounts it accepted (and `also`) in one transaction, committed even
		 * when it refused some: the error comes after.
		 */
		const featureFlags = Effect.fn("Customers.featureFlags")(function* (
			input: Parameters<typeof sendFeatureFlags>[0],
			also: Effect.Effect<unknown, InfraError, Database.Database> = Effect.void,
		) {
			const { writes, error } = yield* sendFeatureFlags(input).pipe(
				Effect.provideService(CustomerProviders, providers),
				Effect.provideService(IntegrationEncryption, encryption),
			)
			const now = yield* currentTime
			const answer = yield* txOnly(
				Effect.andThen(
					writeFeatureFlags(writes, input.changes, now),
					Option.isNone(error) ? also : Effect.void,
				),
			)
			if (Option.isSome(error)) return yield* error.value
			return answer
		})

		return {
			"customers.rule.create": Effect.fn("Customers.ruleCreate")(function* ({
				rule,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireAdmin
				return yield* withTx(
					Effect.gen(function* () {
						const template = rule.config._tag
						const [row] = yield* db.run(
							SQLite.insertInto(schema.customerSignalRulesTable)
								.values({
									organizationId,
									name: rule.name,
									template,
									kind: TEMPLATES[template].kind,
									severity: rule.severity,
									config: rule.config,
									scope: rule.scope,
									enabled: rule.enabled,
									createdBy: actor.userId,
									updatedBy: actor.userId,
								})
								.returning(),
						)
						yield* requestCompute
						return row
					}),
				)
			}, remap),

			"customers.rule.update": Effect.fn("Customers.ruleUpdate")(function* ({ ruleId, rule }) {
				const actor = yield* requireAdmin
				const now = yield* currentTime
				return yield* withTx(
					Effect.gen(function* () {
						const found = yield* db.first(
							SQLite.from(schema.customerSignalRulesTable)
								.select()
								.where(($) => [$.id.eq(ruleId), $.deletedAt.isNull()])
								.limit(1),
						)
						if (Option.isNone(found)) return yield* notFound("rule", ruleId)
						if (found.value.template !== rule.config._tag) {
							return yield* invalid(
								"A rule's template cannot change; create a new rule instead",
							)
						}
						const [row] = yield* db.run(
							SQLite.update(schema.customerSignalRulesTable)
								.set({
									name: rule.name,
									severity: rule.severity,
									config: rule.config,
									scope: rule.scope,
									enabled: rule.enabled,
									updatedBy: actor.userId,
									updatedAt: now,
								})
								.where(($) => [$.id.eq(ruleId)])
								.returning(),
						)
						if (found.value.enabled && !rule.enabled) yield* closeRuleSignals(ruleId, now)
						yield* requestCompute
						return row
					}),
				)
			}, remap),

			"customers.rule.delete": Effect.fn("Customers.ruleDelete")(function* ({ ruleId }) {
				yield* requireAdmin
				const now = yield* currentTime
				return yield* txOnly(
					Effect.gen(function* () {
						const [row] = yield* db.run(
							SQLite.update(schema.customerSignalRulesTable)
								.set({ deletedAt: now, updatedAt: now })
								.where(($) => [$.id.eq(ruleId), $.deletedAt.isNull()])
								.returning("id"),
						)
						if (row === undefined) return yield* notFound("rule", ruleId)
						yield* closeRuleSignals(ruleId, now)
					}),
				)
			}, remap),

			"customers.settings.update": Effect.fn("Customers.settingsUpdate")(function* ({
				attention,
				reportingCurrency,
				addOnPlans,
				supportTriage,
			}) {
				const actor = yield* requireAdmin
				// The open payload schema no longer refuses an unknown source, and this RPC declares no
				// request error: it fails as the schema's refusal did, with nothing written.
				const unknown = attention?.requiredSources.find((source) => !isIntegrationId(source))
				if (unknown !== undefined)
					return yield* new InternalServerError({ message: `Unknown data source: ${unknown}` })
				const now = yield* currentTime
				return yield* txOnly(
					Effect.gen(function* () {
						yield* db.run(
							SQLite.update(schema.customerSettingsTable)
								// `undefined` leaves a column as it is.
								.set({
									attention,
									reportingCurrency: reportingCurrency?.toLowerCase(),
									addOnPlans,
									supportTriage:
										supportTriage === undefined
											? undefined
											: { ...supportTriage, about: supportTriage.about.trim() },
									updatedBy: actor.userId,
									updatedAt: now,
								})
								.allRows(),
						)
						yield* requestCompute
					}),
				)
			}, remap),

			"customers.connection.connect": Effect.fn("Customers.connectionConnect")(function* ({
				provider,
				apiKey,
				webhookSecret: given,
				config: submitted,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireAdmin
				const webhookSecret = secretOf(given)
				if (submitted._tag !== provider)
					return yield* invalid(`The config is for ${submitted._tag}, not ${provider}`)
				const { config } = yield* submittedConfig(provider, submitted)
				const adapter = yield* adapterOf(provider)
				const account = yield* adapter
					.validate({
						apiKey: Redacted.make(apiKey),
						webhookSecret: webhookSecret === null ? null : Redacted.make(webhookSecret),
						config,
						externalAccountId: null,
					})
					.pipe(Effect.mapError(credentialsError(provider)))
				const secrets = yield* encrypt(apiKey, webhookSecret)
				const now = yield* currentTime
				return yield* withTx(
					Effect.gen(function* () {
						const previous = yield* db.first(
							SQLite.from(schema.customerConnectionsTable)
								.select("externalAccountId", "lastSuccessAt", "backfilledAt")
								.where(($) => [$.provider.eq(provider)])
								.limit(1),
						)
						const values = {
							status: "active" as const,
							externalAccountId: account.externalAccountId,
							externalAccountName: account.externalAccountName,
							config,
							connectedBy: actor.userId,
							connectedAt: now,
							hasWebhookSecret: webhookSecret !== null,
							lastError: null,
							consecutiveFailures: 0,
							disconnectedAt: null,
							nextSyncAt: now,
						}
						const [connection] = yield* db.run(
							SQLite.insertInto(schema.customerConnectionsTable)
								.values({ organizationId, provider, ...values })
								.onConflictDoUpdate({
									target: ["provider"],
									set: { ...values, updatedAt: now },
								})
								.returning(),
						)
						yield* storeSecrets(connection.id, secrets)
						const current = otherProviderAccount(
							Option.getOrNull(previous),
							account.externalAccountId,
						)
							? yield* switchAccount(connection, now)
							: connection
						yield* restartRun(current, now)
						return current
					}),
				)
			}, remap),

			"customers.connection.update": Effect.fn("Customers.connectionUpdate")(function* ({
				connectionId,
				config: submitted,
				apiKey,
				webhookSecret: given,
			}) {
				yield* requireAdmin
				const webhookSecret = given === undefined ? undefined : secretOf(given)
				const connection = yield* requireConnection(connectionId)
				// Its secrets were deleted: new ones come with a connect.
				if (connection.status === "disconnected")
					return yield* invalid("The connection is disconnected: connect it again")
				if (submitted !== undefined && submitted._tag !== connection.provider) {
					return yield* invalid(`The config is for ${submitted._tag}, not ${connection.provider}`)
				}
				const decoded =
					submitted === undefined
						? undefined
						: yield* submittedConfig(connection.provider, submitted)
				// Without a new key nothing is validated: the config must still suit the stored key.
				const changeProblem =
					apiKey === undefined && decoded !== undefined
						? (decoded.integration.config.changeProblem?.(decoded.config, connection) ?? null)
						: null
				if (changeProblem !== null) return yield* invalid(changeProblem)
				const nextConfig = decoded?.config ?? connection.config
				// Rotating either credential re-encrypts both under the current key (one key version
				// per row); the one not given is kept as stored, except a webhook secret when the API
				// key opens another provider account (its deliveries are signed with another one).
				const secrets =
					apiKey === undefined && webhookSecret === undefined
						? undefined
						: yield* Effect.gen(function* () {
								const stored = yield* loadCredentials({
									...connection,
									config: nextConfig,
								}).pipe(
									Effect.provideService(IntegrationEncryption, encryption),
									Effect.mapError(storeFailed),
								)
								const nextApiKey =
									apiKey ??
									Option.getOrUndefined(Option.map(stored, (c) => Redacted.value(c.apiKey)))
								if (nextApiKey === undefined) {
									return yield* invalid("The connection has no API key: enter one")
								}
								const storedSecret = Option.match(stored, {
									onNone: () => null,
									onSome: (c) =>
										c.webhookSecret === null ? null : Redacted.value(c.webhookSecret),
								})
								const givenOrStored =
									webhookSecret !== undefined ? webhookSecret : storedSecret
								const account =
									apiKey === undefined
										? null
										: yield* Effect.flatMap(adapterOf(connection.provider), (adapter) =>
												adapter
													.validate({
														apiKey: Redacted.make(apiKey),
														webhookSecret:
															givenOrStored === null
																? null
																: Redacted.make(givenOrStored),
														config: nextConfig,
														externalAccountId: null,
													})
													.pipe(
														Effect.mapError(
															credentialsError(connection.provider),
														),
													),
											)
								const switched =
									account !== null &&
									otherProviderAccount(connection, account.externalAccountId)
								const nextSecret =
									switched && webhookSecret === undefined ? null : givenOrStored
								return {
									encrypted: yield* encrypt(nextApiKey, nextSecret),
									hasWebhookSecret: nextSecret !== null,
									account,
									switched,
								}
							})
				const account = secrets?.account ?? null
				const now = yield* currentTime
				return yield* withTx(
					Effect.gen(function* () {
						// The secrets and the switch were chosen for the connection as read above:
						// another update or a disconnect since (while the provider answered) voids them.
						const fresh = yield* requireConnection(connectionId)
						if (
							fresh.status === "disconnected" ||
							fresh.externalAccountId !== connection.externalAccountId
						) {
							return yield* invalid("The connection changed meanwhile: try again")
						}
						if (secrets !== undefined) yield* storeSecrets(connectionId, secrets.encrypted)
						const switched = secrets?.switched === true
						const current = switched ? yield* switchAccount(fresh, now) : fresh
						// A new API key lifts an `auth` error and pulls again; one of another account
						// imports it from scratch.
						const lifted = account !== null && (switched || fresh.status === "error")
						if (switched) yield* restartRun(current, now)
						const [row] = yield* db.run(
							SQLite.update(schema.customerConnectionsTable)
								// `undefined` leaves a column as it is.
								.set({
									config: nextConfig,
									hasWebhookSecret: secrets?.hasWebhookSecret,
									externalAccountId: account?.externalAccountId,
									externalAccountName:
										account === null ? undefined : account.externalAccountName,
									status: lifted ? ("active" as const) : undefined,
									nextSyncAt: lifted ? now : undefined,
									consecutiveFailures: lifted ? 0 : undefined,
									updatedAt: now,
								})
								.where(($) => [$.id.eq(connectionId)])
								.returning(),
						)
						return row
					}),
				)
			}, remap),

			"customers.connection.disconnect": Effect.fn("Customers.connectionDisconnect")(function* ({
				connectionId,
			}) {
				yield* requireAdmin
				const now = yield* currentTime
				yield* requireConnection(connectionId)
				return yield* txOnly(
					Effect.gen(function* () {
						yield* disconnectConnections([connectionId], now)
						yield* requestCompute
					}),
				)
			}, remap),

			"customers.connection.syncNow": Effect.fn("Customers.connectionSyncNow")(function* ({
				connectionId,
			}) {
				yield* requireAdmin
				const connection = yield* requireConnection(connectionId)
				if (connection.status === "disconnected") return yield* notFound("connection", connectionId)
				yield* adapterOf(connection.provider)
				const now = yield* currentTime
				return yield* txOnly(
					Effect.gen(function* () {
						const running = yield* db.first(
							SQLite.from(schema.customerSyncRunsTable)
								.select("id")
								.where(($) => [$.connectionId.eq(connectionId), $.status.eq("running")])
								.limit(1),
						)
						// Until a backfill succeeded, any run is one (a partial import is not history).
						if (Option.isNone(running)) {
							yield* ingest.startRun(
								connectionId,
								connection.backfilledAt === null ? "backfill" : "manual",
							)
						}
						yield* db.run(
							SQLite.update(schema.customerConnectionsTable)
								.set({ nextSyncAt: now, updatedAt: now })
								.where(($) => [$.id.eq(connectionId)]),
						)
					}),
				)
			}, remap),

			"customers.account.link": Effect.fn("Customers.accountLink")(function* ({
				accountId,
				primaryAccountId,
			}) {
				const actor = yield* requireAdmin
				const now = yield* currentTime
				return yield* txOnly(
					Effect.gen(function* () {
						const source = yield* requireAccount(accountId)
						const primary = yield* requireAccount(primaryAccountId)
						yield* linkAccounts(source, primary, actor.userId, now)
					}),
				)
			}, remap),

			"customers.account.unlink": Effect.fn("Customers.accountUnlink")(function* ({ accountId }) {
				const actor = yield* requireAdmin
				const now = yield* currentTime
				return yield* txOnly(
					Effect.flatMap(requireAccount(accountId), (account) =>
						unlinkAccount(account, actor.userId, now),
					),
				)
			}, remap),

			"customers.account.setPrimary": Effect.fn("Customers.accountSetPrimary")(function* ({
				accountId,
			}) {
				const actor = yield* requireAdmin
				const now = yield* currentTime
				return yield* txOnly(
					Effect.flatMap(requireAccount(accountId), (account) =>
						setPrimaryAccount(account, actor.userId, now),
					),
				)
			}, remap),

			"customers.account.setEnvironment": Effect.fn("Customers.accountSetEnvironment")(function* ({
				accountId,
				environment,
			}) {
				// What everyone sees the environment as, like the customer's name.
				const actor = yield* requireAdmin
				const now = yield* currentTime
				return yield* txOnly(
					Effect.flatMap(requireAccount(accountId), (account) =>
						setEnvironment(account, environment, actor.userId, now),
					),
				)
			}, remap),

			"customers.unmatched.link": Effect.fn("Customers.unmatchedLink")(function* ({
				recordId,
				accountId,
			}) {
				const actor = yield* requireAdmin
				return yield* txOnly(
					Effect.gen(function* () {
						yield* requireRecord(recordId)
						yield* requireAccount(accountId)
						yield* linkRecord(recordId, accountId, actor.userId)
					}),
				)
			}, remap),

			"customers.unmatched.createAccount": Effect.fn("Customers.unmatchedCreateAccount")(function* ({
				recordId,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireAdmin
				const result = yield* withTx(
					Effect.gen(function* () {
						const record = yield* requireRecord(recordId)
						if (record.entityType !== "account" || record.status !== "open") {
							return yield* invalid("Only an open account record can become a customer")
						}
						// Linking replays the record's op, which brings its name and domains.
						const domain = record.domain === null ? null : normalizeDomain(record.domain)
						const [account] = yield* db.run(
							SQLite.insertInto(schema.customerAccountsTable)
								.values({
									organizationId,
									name: record.label,
									domains: domain === null ? [] : [domain],
								})
								.returning("id"),
						)
						yield* linkRecord(recordId, account.id, actor.userId)
						return { accountId: account.id }
					}),
				)
				return result
			}, remap),

			"customers.unmatched.ignore": Effect.fn("Customers.unmatchedIgnore")(function* ({
				recordId,
				rule,
			}) {
				const actor = yield* requireAdmin
				const now = yield* currentTime
				return yield* withTx(
					Effect.gen(function* () {
						const record = yield* requireRecord(recordId)
						if (record.status !== "open")
							return yield* invalid(`The record is already ${record.status}`)
						yield* db.run(
							SQLite.update(schema.customerUnmatchedRecordsTable)
								.set({
									status: "ignored",
									resolvedByUserId: actor.userId,
									resolvedAt: now,
									updatedAt: now,
								})
								.where(($) => [$.id.eq(recordId)]),
						)
						if (rule !== undefined) {
							const [created] = yield* db.run(
								SQLite.insertInto(schema.customerIgnoreRulesTable)
									.values({
										provider: record.provider,
										entityType: record.entityType,
										field: rule.field,
										pattern: rule.pattern,
										createdBy: actor.userId,
									})
									.returning(),
							)
							// The open records it already covers go too.
							const open = yield* db.run(
								SQLite.from(schema.customerUnmatchedRecordsTable)
									.select()
									.where(($) => [
										$.provider.eq(record.provider),
										$.entityType.eq(record.entityType),
										$.status.eq("open"),
									]),
							)
							const covered = open
								.filter((row) =>
									ignoreRuleMatches(created, row.entityType, row.provider, {
										email: row.email,
										domains: row.domain === null ? [] : [row.domain],
										name: row.label,
										externalId: row.externalId,
									}),
								)
								.map((row) => row.id)
							if (covered.length > 0) {
								yield* db.run(
									SQLite.update(schema.customerUnmatchedRecordsTable)
										.set({
											status: "ignored",
											resolvedByUserId: actor.userId,
											resolvedAt: now,
											updatedAt: now,
										})
										.where(($) => [inList($.id, covered)]),
								)
							}
							return { ignoredRecordIds: [recordId, ...covered] }
						}
						return { ignoredRecordIds: [recordId] }
					}),
				)
			}, remap),

			"customers.featureFlag.create": Effect.fn("Customers.featureFlagCreate")(function* ({
				id,
				key,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireAdmin
				return yield* withTx(
					Effect.gen(function* () {
						const [row] = yield* db.run(
							SQLite.insertInto(schema.customerFeatureFlagsTable)
								.values({
									id, // `undefined`: the column's default
									organizationId,
									key,
									createdBy: actor.userId,
								})
								.onConflictDoNothing()
								.returning(),
						)
						if (row === undefined) return yield* invalid(`The feature flag ${key} already exists`)
						return row
					}),
				)
			}, remap),

			"customers.featureFlag.delete": Effect.fn("Customers.featureFlagDelete")(function* ({ key }) {
				yield* requireAdmin
				const deleteFlag = db.run(
					SQLite.deleteFrom(schema.customerFeatureFlagsTable).where(($) => [$.key.eq(key)]),
				)
				const accountIds = yield* accountsWithFlag(key)
				if (accountIds.length === 0) return yield* txOnly(deleteFlag)
				return yield* featureFlags(
					{ accountIds, changes: { [key]: null }, requireRecord: false },
					deleteFlag,
				)
			}, remap),

			"customers.featureFlags.set": Effect.fn("Customers.featureFlagsSet")(function* ({
				accountIds,
				keys,
				enabled,
			}) {
				yield* requireAdmin
				for (const accountId of new Set(accountIds)) yield* requireAccount(accountId)
				return yield* featureFlags({
					accountIds,
					changes: Object.fromEntries(keys.map((key) => [key, enabled ? true : null])),
					requireRecord: true,
				})
			}, remap),

			"customers.ignoreRule.delete": Effect.fn("Customers.ignoreRuleDelete")(function* ({ ruleId }) {
				yield* requireAdmin
				return yield* txOnly(
					Effect.gen(function* () {
						const [row] = yield* db.run(
							SQLite.deleteFrom(schema.customerIgnoreRulesTable)
								.where(($) => [$.id.eq(ruleId)])
								.returning("id"),
						)
						if (row === undefined) return yield* notFound("ignore_rule", ruleId)
					}),
				)
			}, remap),

			"customers.impersonator.grant": Effect.fn("Customers.impersonatorGrant")(function* ({
				id,
				userId,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireAdmin
				const member = yield* db.first(
					SQLite.from(schema.customerMembersTable)
						.select("userId")
						.where(($) => [$.userId.eq(userId)])
						.limit(1),
				)
				if (Option.isNone(member)) return yield* invalid("Not a member of the organization")
				return yield* txOnly(
					db.run(
						SQLite.insertInto(schema.customerImpersonatorsTable)
							.values({ id, organizationId, userId, grantedBy: actor.userId })
							.onConflictDoNothing({ target: ["userId"] }),
					),
				)
			}, remap),

			"customers.impersonator.revoke": Effect.fn("Customers.impersonatorRevoke")(function* ({
				userId,
			}) {
				yield* requireAdmin
				return yield* txOnly(
					db.run(
						SQLite.deleteFrom(schema.customerImpersonatorsTable).where(($) => [
							$.userId.eq(userId),
						]),
					),
				)
			}, remap),

			"customers.impersonation.start": Effect.fn("Customers.impersonationStart")(function* ({
				contactId,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireImpersonator
				const contact = yield* db.first(
					SQLite.from(schema.customerContactsTable)
						.select("id", "accountId", "name", "email")
						.where(($) => [$.id.eq(contactId), $.deletedAt.isNull()])
						.limit(1),
				)
				if (Option.isNone(contact)) return yield* notFound("contact", contactId)
				const account = yield* liveAccount(contact.value.accountId)
				if (Option.isNone(account)) return yield* notFound("contact", contactId)
				// The live connections whose provider can impersonate.
				const connections = (yield* db.run(
					SQLite.from(schema.customerConnectionsTable)
						.select()
						.where(($) => [$.status.neq("disconnected")]),
				)).flatMap((connection) => {
					const impersonate = Option.getOrUndefined(providers.get(connection.provider))?.impersonate
					return impersonate === undefined ? [] : [{ connection, impersonate }]
				})
				if (connections.length === 0) {
					return yield* new CustomerImpersonationError({
						reason: "unavailable",
						message: "No connected data source can sign in as a customer's user",
					})
				}
				const refs = yield* db.run(
					SQLite.from(schema.customerExternalRefsTable)
						.select("connectionId", "externalId")
						.where(($) => [
							$.entityType.eq("contact"),
							$.entityId.eq(contactId),
							$.staleAt.isNull(),
						]),
				)
				const target = connections.flatMap(({ connection, impersonate }) => {
					const ref = refs.find((r) => r.connectionId === connection.id)
					return ref === undefined
						? []
						: [{ connection, impersonate, externalUserId: ref.externalId }]
				})[0]
				if (target === undefined) {
					return yield* new CustomerImpersonationError({
						reason: "no_user",
						message: "This contact has no user in the connected sign-in provider",
					})
				}
				const credentials = yield* loadCredentials(target.connection).pipe(
					Effect.provideService(IntegrationEncryption, encryption),
					Effect.mapError(storeFailed),
				)
				if (Option.isNone(credentials)) {
					return yield* new CustomerImpersonationError({
						reason: "unavailable",
						message: "The data source is disconnected",
					})
				}
				const token = yield* target.impersonate(credentials.value, {
					externalUserId: target.externalUserId,
					actorUserId: actor.userId,
				})
				yield* Effect.annotateCurrentSpan({
					"customers.provider": target.connection.provider,
					"customers.contact_id": contactId,
				})
				// The grant or the contact may have gone while the source answered: then no link (the token
				// expires unused).
				yield* requireImpersonator
				const still = yield* db.first(
					SQLite.from(schema.customerContactsTable)
						.select("id")
						.where(($) => [$.id.eq(contactId), $.deletedAt.isNull()])
						.limit(1),
				)
				if (Option.isNone(still) || Option.isNone(yield* liveAccount(contact.value.accountId))) {
					return yield* notFound("contact", contactId)
				}
				return yield* withTx(
					Effect.as(
						db.run(
							SQLite.insertInto(schema.customerImpersonationsTable).values({
								organizationId,
								userId: actor.userId,
								provider: target.connection.provider,
								accountId: contact.value.accountId,
								contactId,
								contactLabel: contact.value.name ?? contact.value.email,
								externalUserId: target.externalUserId,
								externalTokenId: token.tokenId,
							}),
						),
						{ url: token.url },
					),
				)
			}, remap),

			"customers.metric.setUnit": Effect.fn("Customers.metricSetUnit")(function* ({ metricKey, unit }) {
				yield* requireAdmin
				const now = yield* currentTime
				return yield* txOnly(
					Effect.gen(function* () {
						const [row] = yield* db.run(
							SQLite.update(schema.customerMetricDefinitionsTable)
								.set({ customUnit: unit?.trim() || null, updatedAt: now })
								.where(($) => [$.key.eq(metricKey), $.builtIn.eq(false)])
								.returning("id"),
						)
						if (row === undefined) return yield* notFound("metric", metricKey)
					}),
				)
			}, remap),

			"customers.demo.seed": Effect.fn("Customers.demoSeed")(function* ({
				accounts,
				seed,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireAdmin
				const enabled = yield* NonProductionStage.pipe(Effect.orElseSucceed(() => false))
				if (!enabled) return yield* invalid("Demo data is disabled on this stage")
				yield* seedDemo({
					organizationId,
					by: actor.userId,
					now: yield* currentTime,
					accounts: accounts === undefined ? undefined : Math.min(1000, Math.max(1, accounts)),
					seed,
				}).pipe(Effect.provideService(CustomerIngest, ingest))
				return yield* txOnly(Effect.void)
			}, remap),
		}
	}),
).pipe(Layer.provide(CustomersServicesLive))
