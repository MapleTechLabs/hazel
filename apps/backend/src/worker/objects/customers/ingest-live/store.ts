/**
 * The store's shared writes: lookups by ref, refs, timeline events, ignore checks and parking (with
 * the replay a new ref starts).
 */
import { Database, SQLite, schema } from "@hazel/db"
import type {
	CustomerProvider,
	IngestOp,
	IngestOutcome,
	ProviderRef,
	UnmatchedEntityType,
} from "@hazel/domain/customers"
import type { CustomerAccountId, CustomerContactId, UserId } from "@hazel/schema"
import { Effect, Option } from "effect"
import {
	type ApplyOp,
	blockedByAll,
	blockedByOf,
	type CustomerIngestRejectedError,
	describeAccount,
	encodeOp,
	type IgnoreCandidate,
	ignoreRuleMatches,
	mergeAccountOps,
	parkedOps,
	parkKey,
	refKey,
	same,
	type Session,
	toDate,
} from "./shared"

export const makeIngestStore = (db: Database.DatabaseShape, applyOp: ApplyOp) => {
	const accountRef = (provider: CustomerProvider, externalId: string) =>
		db.first(
			SQLite.from(schema.customerExternalRefsTable)
				.select()
				.where(($) => [
					$.entityType.eq("account"),
					$.provider.eq(provider),
					$.externalId.eq(externalId),
				])
				.limit(1),
		)

	const liveAccount = (accountId: CustomerAccountId) =>
		db.first(
			SQLite.from(schema.customerAccountsTable)
				.select()
				.where(($) => [$.id.eq(accountId), $.deletedAt.isNull()])
				.limit(1),
		)

	/** The live account a ref names. */
	const resolveAccount = (session: Session, ref: ProviderRef) =>
		Effect.gen(function* () {
			const cached = session.accounts.get(refKey(ref))
			if (cached !== undefined) return Option.some(cached)
			const row = yield* accountRef(ref.provider, ref.externalId)
			if (Option.isNone(row)) return Option.none<CustomerAccountId>()
			const account = yield* liveAccount(row.value.accountId)
			if (Option.isNone(account)) return Option.none<CustomerAccountId>()
			session.accounts.set(refKey(ref), account.value.id)
			return Option.some(account.value.id)
		})

	const contactRef = (ref: ProviderRef, accountId: CustomerAccountId) =>
		db.first(
			SQLite.from(schema.customerExternalRefsTable)
				.select()
				.where(($) => [
					$.entityType.eq("contact"),
					$.provider.eq(ref.provider),
					$.externalId.eq(ref.externalId),
					$.accountId.eq(accountId),
				])
				.limit(1),
		)

	const resolveContact = (session: Session, ref: ProviderRef, accountId: CustomerAccountId) =>
		Effect.gen(function* () {
			const key = `${refKey(ref)}:${accountId}`
			const cached = session.contacts.get(key)
			if (cached !== undefined) return Option.some(cached)
			const row = yield* contactRef(ref, accountId)
			if (Option.isNone(row)) return Option.none<CustomerContactId>()
			const contactId = row.value.entityId as CustomerContactId
			session.contacts.set(key, contactId)
			return Option.some(contactId)
		})
	const insertRef = (
		session: Session,
		ref: {
			readonly provider: CustomerProvider
			readonly externalId: string
			readonly entityType: "account" | "contact"
			readonly entityId: CustomerAccountId | CustomerContactId
			readonly accountId: CustomerAccountId
			readonly matchMethod: schema.CustomerExternalRef["matchMethod"]
			readonly externalUrl?: string | null | undefined
			readonly matchedByUserId?: UserId | null
			/** The provider record's own name (account refs). */
			readonly name?: string | null | undefined
			/** The account records a contact ref is a member through. */
			readonly viaAccounts?: Readonly<Record<string, schema.ContactMembership>> | null
		},
	) =>
		Effect.gen(function* () {
			yield* db.run(
				SQLite.insertInto(schema.customerExternalRefsTable).values({
					connectionId: session.context.connectionId,
					provider: ref.provider,
					entityType: ref.entityType,
					entityId: ref.entityId,
					accountId: ref.accountId,
					externalId: ref.externalId,
					name: ref.name ?? null,
					viaAccounts: ref.viaAccounts ?? null,
					externalUrl: ref.externalUrl ?? null,
					matchMethod: ref.matchMethod,
					matchedByUserId: ref.matchedByUserId ?? null,
					matchedAt: session.now,
					lastSyncedAt: session.now,
				}),
			)
			if (ref.entityType === "account") {
				session.accounts.set(`${ref.provider}:${ref.externalId}`, ref.accountId)
			} else {
				session.contacts.set(
					`${ref.provider}:${ref.externalId}:${ref.accountId}`,
					ref.entityId as CustomerContactId,
				)
			}
			yield* replayUnblocked(session, ref.provider, ref.entityType, ref.externalId)
		})

	/** A ref seen again: refresh its link, name (`undefined` keeps it) and sync time, and mark it live. */
	const touchRef = (
		session: Session,
		ref: schema.CustomerExternalRef,
		externalUrl: string | null | undefined,
		name?: string | undefined,
	) =>
		db.run(
			SQLite.update(schema.customerExternalRefsTable)
				.set({
					lastSyncedAt: session.now,
					staleAt: null,
					deletedObservedAt: null,
					externalUrl,
					name,
					updatedAt: session.now,
				})
				.where(($) => [$.id.eq(ref.id)]),
		)

	/** A timeline event, once per `externalId`. */
	const recordEvent = (
		session: Session,
		event: {
			readonly accountId: CustomerAccountId
			readonly contactId?: CustomerContactId | null
			readonly type: string
			readonly title: string
			readonly data?: Record<string, unknown>
			readonly occurredAt: Date | null
			readonly externalId: string
		},
	) =>
		db.run(
			SQLite.insertInto(schema.customerEventsTable)
				.values({
					accountId: event.accountId,
					contactId: event.contactId ?? null,
					provider: session.context.provider,
					type: event.type,
					title: event.title,
					data: event.data ?? {},
					occurredAt: event.occurredAt ?? session.now,
					externalId: event.externalId,
				})
				.onConflictDoNothing(),
		)

	const ignoredBy = (
		session: Session,
		entityType: UnmatchedEntityType,
		values: IgnoreCandidate,
		provider: CustomerProvider = session.context.provider,
	) =>
		Option.fromNullishOr(
			session.ignoreRules.find((rule) => ignoreRuleMatches(rule, entityType, provider, values)),
		)

	/**
	 * Whether an account no customer holds is ignored: by a rule on its id, or by hand (its record).
	 * What names it (members, billing, usage) is ignored with it.
	 */
	const ignoredAccount = (session: Session, ref: ProviderRef) =>
		Effect.gen(function* () {
			const rule = ignoredBy(session, "account", { externalId: ref.externalId }, ref.provider)
			if (Option.isSome(rule)) {
				return Option.some<IngestOutcome>({ _tag: "Ignored", ruleId: rule.value.id })
			}
			const record = yield* db.first(
				SQLite.from(schema.customerUnmatchedRecordsTable)
					.select("id")
					.where(($) => [
						$.provider.eq(ref.provider),
						$.entityType.eq("account"),
						$.externalId.eq(ref.externalId),
						$.status.eq("ignored"),
					])
					.limit(1),
			)
			return Option.map(record, (): IngestOutcome => ({ _tag: "Ignored", ruleId: null }))
		})

	/**
	 * A record an ignore rule matched by more than its id (an account's domain or name, a contact's
	 * email or name): its record, ignored, so what later names it by id is ignored too.
	 */
	const recordIgnored = (
		session: Session,
		record: {
			readonly entityType: "account" | "contact"
			readonly externalId: string
			readonly label: string
			readonly email?: string | null
			readonly domain: string | null
		},
	) =>
		Effect.gen(function* () {
			const { provider } = session.context
			const existing = yield* db.first(
				SQLite.from(schema.customerUnmatchedRecordsTable)
					.select("id", "status")
					.where(($) => [
						$.provider.eq(provider),
						$.entityType.eq(record.entityType),
						$.externalId.eq(record.externalId),
					])
					.limit(1),
			)
			if (Option.isSome(existing)) {
				if (existing.value.status === "ignored") return
				yield* db.run(
					SQLite.update(schema.customerUnmatchedRecordsTable)
						.set({
							status: "ignored",
							payload: null,
							resolvedAt: session.now,
							updatedAt: session.now,
						})
						.where(($) => [$.id.eq(existing.value.id)]),
				)
				return
			}
			yield* db.run(
				SQLite.insertInto(schema.customerUnmatchedRecordsTable).values({
					connectionId: session.context.connectionId,
					provider,
					entityType: record.entityType,
					externalId: record.externalId,
					label: record.label,
					email: record.email ?? null,
					domain: record.domain,
					payload: null,
					reason: "Matches an ignore rule",
					status: "ignored",
					resolvedAt: session.now,
				}),
			)
		})

	/**
	 * Park a record matching could not place (one row per provider record; a repeat updates it). An
	 * ignored record stays ignored. A record parked for its usage only (`op: null`) keeps what an
	 * op parked it with (label, suggestion), and only counts the events.
	 */
	const park = (
		session: Session,
		record: {
			readonly provider: CustomerProvider
			readonly entityType: UnmatchedEntityType
			readonly externalId: string
			readonly label: string
			readonly email?: string | null
			readonly domain?: string | null
			readonly valueMinor?: number | null
			readonly currency?: string | null
			readonly events?: number
			readonly op: IngestOp | null
			readonly suggestedAccountId?: CustomerAccountId | null
			readonly confidence?: number | null
			readonly reason: string
		},
	) =>
		Effect.gen(function* () {
			const existing = yield* db.first(
				SQLite.from(schema.customerUnmatchedRecordsTable)
					.select()
					.where(($) => [
						$.provider.eq(record.provider),
						$.entityType.eq(record.entityType),
						$.externalId.eq(record.externalId),
					])
					.limit(1),
			)
			const fields = {
				label: record.label,
				email: record.email ?? null,
				domain: record.domain ?? null,
				valueMinor: record.valueMinor ?? null,
				currency: record.currency ?? null,
				suggestedAccountId: record.suggestedAccountId ?? null,
				confidence: record.confidence ?? null,
				reason: record.reason,
			}
			if (Option.isNone(existing)) {
				const [row] = yield* db.run(
					SQLite.insertInto(schema.customerUnmatchedRecordsTable)
						.values({
							connectionId: session.context.connectionId,
							provider: record.provider,
							entityType: record.entityType,
							externalId: record.externalId,
							eventCount30d: record.events ?? null,
							payload: record.op === null ? null : [encodeOp(record.op)],
							blockedBy: record.op === null ? null : blockedByOf(record.op),
							...fields,
						})
						.returning("id"),
				)
				return { _tag: "Unmatched", recordId: row.id, reason: record.reason } satisfies IngestOutcome
			}
			const row = existing.value
			// Ignored by hand (no rule).
			if (row.status === "ignored") return { _tag: "Ignored", ruleId: null } satisfies IngestOutcome
			// Overlapping pulls count a day's events again: an estimate, not a ledger.
			const events =
				record.events === undefined ? row.eventCount30d : (row.eventCount30d ?? 0) + record.events
			const held = row.status === "open" ? yield* parkedOps(row) : []
			const prior = held.find((item) => item._tag === "account")
			const op =
				record.op?._tag === "account" && prior?._tag === "account"
					? mergeAccountOps(prior, record.op)
					: record.op
			const values = op?._tag === "account" ? { ...fields, ...describeAccount(op) } : fields
			const ops = op === null ? [] : [...held.filter((item) => parkKey(item) !== parkKey(op)), op]
			const next =
				op !== null
					? {
							...values,
							payload: ops.map((item) => encodeOp(item)),
							blockedBy: blockedByAll(ops),
							eventCount30d: events,
						}
					: row.status === "open"
						? { eventCount30d: events }
						: { ...values, payload: null, blockedBy: null, eventCount30d: events }
			const current: Record<string, unknown> = row
			const changed =
				row.status !== "open" ||
				Object.entries(next).some(([field, value]) => !same(current[field] ?? null, value))
			if (changed) {
				yield* db.run(
					SQLite.update(schema.customerUnmatchedRecordsTable)
						.set({
							...next,
							status: "open",
							resolvedAt: null,
							resolvedByUserId: null,
							updatedAt: session.now,
						})
						.where(($) => [$.id.eq(row.id)]),
				)
			}
			return { _tag: "Unmatched", recordId: row.id, reason: record.reason } satisfies IngestOutcome
		})

	/**
	 * A ref was created: the open records it places are linked, and the ops they hold applied (the
	 * record itself, and billing ops naming that account). An op that still cannot land parks its
	 * record again.
	 */
	const replayUnblocked = (
		session: Session,
		provider: CustomerProvider,
		entityType: "account" | "contact",
		externalId: string,
	): Effect.Effect<void, CustomerIngestRejectedError | Database.DatabaseError> =>
		Effect.gen(function* () {
			// The record itself, and (an account's ref) the records whose ops wait for that account.
			const own = yield* db.run(
				SQLite.from(schema.customerUnmatchedRecordsTable)
					.select("id")
					.where(($) => [
						$.provider.eq(provider),
						$.entityType.eq(entityType),
						$.externalId.eq(externalId),
						$.status.eq("open"),
					]),
			)
			const key = refKey({ provider, externalId })
			// A key starts with its provider (a lowercase letter), an array with `[`: the index's range
			// `['[', ']')` holds only the records blocked by several accounts.
			const waiting =
				entityType === "account"
					? yield* db.run(
							SQLite.from(schema.customerUnmatchedRecordsTable)
								.select("id")
								.where(($) => [
									$.status.eq("open"),
									$.blockedBy.eq(key).or(
										$.blockedBy
											.gte("[")
											.and($.blockedBy.lt("]"))
											.and(
												SQLite.exists(
													SQLite.from(
														SQLite.jsonEach($.blockedBy, { value: SQLite.text }),
														"b",
													)
														.select(() => ({ one: SQLite.lit(1) }))
														.where((b) => [b.value.eq(key)]),
												),
											),
									),
								]),
						)
					: []
			for (const id of new Set([...own, ...waiting].map((row) => row.id))) {
				const found = yield* db.first(
					SQLite.from(schema.customerUnmatchedRecordsTable)
						.select()
						.where(($) => [$.id.eq(id), $.status.eq("open")])
						.limit(1),
				)
				if (Option.isNone(found)) continue
				const record = found.value
				const ops = yield* parkedOps(record)
				yield* db.run(
					SQLite.update(schema.customerUnmatchedRecordsTable)
						.set({
							status: "linked",
							payload: null,
							blockedBy: null,
							resolvedAt: session.now,
							updatedAt: session.now,
						})
						.where(($) => [$.id.eq(record.id)]),
				)
				const replay: Session = {
					...session,
					context: {
						...session.context,
						connectionId: record.connectionId,
						provider: record.provider,
					},
				}
				yield* Effect.forEach(ops, (op) => applyOp(replay, op, 0), { discard: true })
			}
		})
	/** A removed ref: stale, with the delete op's `observedAt` (null for a sweep, or an undated op). */
	const removeRef = (now: Date, ref: schema.CustomerExternalRef, observedAt: string | undefined) =>
		db.run(
			SQLite.update(schema.customerExternalRefsTable)
				.set({
					staleAt: ref.staleAt ?? now,
					deletedObservedAt: toDate(observedAt) ?? ref.deletedObservedAt,
					updatedAt: now,
				})
				.where(($) => [$.id.eq(ref.id)]),
		)

	return {
		accountRef,
		liveAccount,
		resolveAccount,
		contactRef,
		resolveContact,
		insertRef,
		touchRef,
		recordEvent,
		ignoredBy,
		ignoredAccount,
		recordIgnored,
		park,
		removeRef,
	}
}

export type IngestStore = ReturnType<typeof makeIngestStore>
