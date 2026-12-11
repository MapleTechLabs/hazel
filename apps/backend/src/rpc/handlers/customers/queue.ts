/** The customers queue work (`CustomerQueueRpcs`): signals, notes, owners, tags, personal views. */
import { Database, SQLite, schema } from "@hazel/db"
import { MAX_VIEWS } from "@hazel/domain/customers"
import { CustomerQueueRpcs } from "@hazel/domain/rpc"
import { DateTime, Effect, Layer, Option } from "effect"
import { requireAdmin, requireMember, requireOwnOrganization } from "../../../worker/objects/customers/access"
import { publishChannelCustomers } from "../../../worker/objects/customers/channels"
import {
	MAX_DOMAINS as MAX_ACCOUNT_DOMAINS,
	normalizeDomain,
} from "../../../worker/objects/customers/ingest-live"
import { ContextDev } from "../../../worker/objects/customers/enrichment/client"
import { requestCompanyRefresh } from "../../../worker/objects/customers/enrichment/job"
import { requestCompute } from "../../../worker/objects/customers/schedule"
import { inList } from "../../../worker/objects/customers/sql"
import {
	remap,
	currentTime,
	notFound,
	invalid,
	withTx,
	txOnly,
	hazelEvent,
	requirePerson,
	requireAccount,
	actOnSignal,
	requireView,
} from "./shared"
import { channelHandlers } from "./channels"

/** A `JsonDate` as a `Date`. */
const instant = (value: Date | DateTime.Utc) => (value instanceof Date ? value : DateTime.toDate(value))

/** Accounts per `account.bulkUpdate`. */
const BULK_LIMIT = 500

const cleanTags = (tags: ReadonlyArray<string>) => [
	...new Set(tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0)),
]

export const CustomerQueueRpcLive = CustomerQueueRpcs.toLayer(
	Effect.gen(function* () {
		const db = yield* Database.Database
		const channels = yield* channelHandlers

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

			...channels,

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
