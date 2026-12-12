/** Usage and timeline ops: activity days, metrics and their definitions, provider events. */
import { Database, SQLite, schema } from "@hazel/db"
import type {
	CustomerProvider,
	DefineMetric,
	IngestOp,
	IngestOutcome,
	ProviderRef,
	RecordActivity,
	RecordEvent,
	RecordMetric,
} from "@hazel/domain/customers"
import type { CustomerAccountId, CustomerContactId } from "@hazel/schema"
import { Effect, Option } from "effect"
import { installedSettings, isBuiltInMetric } from "../defaults"
import { contactName, outcome, reject, same, type Session } from "./shared"
import type { IngestStore } from "./store"

export const makeIngestUsage = (
	db: Database.DatabaseShape,
	store: Pick<
		IngestStore,
		"resolveAccount" | "resolveContact" | "ignoredAccount" | "ignoredBy" | "park" | "recordEvent"
	>,
) => {
	const { resolveAccount, resolveContact, ignoredAccount, ignoredBy, park, recordEvent } = store

	/** An account named by activity, a metric or an event that no customer holds (unless ignored). */
	const parkUnknownAccount = (session: Session, ref: ProviderRef, events = 0) =>
		Effect.gen(function* () {
			const ignored = yield* ignoredAccount(session, ref)
			if (Option.isSome(ignored)) return ignored.value
			return yield* park(session, {
				provider: ref.provider,
				entityType: "account",
				externalId: ref.externalId,
				label: ref.externalId,
				events,
				op: null,
				reason: "Usage arrives for it, but no customer is linked to it",
			})
		})

	const applyActivity = (session: Session, op: RecordActivity) =>
		Effect.gen(function* () {
			const accountId = yield* resolveAccount(session, op.account)
			if (Option.isNone(accountId))
				return yield* parkUnknownAccount(session, op.account, op.eventCount ?? 0)
			const contactId = yield* resolveContact(session, op.contact, accountId.value)
			if (Option.isNone(contactId)) {
				const ignored = ignoredBy(
					session,
					"contact",
					{ externalId: op.contact.externalId },
					op.contact.provider,
				)
				if (Option.isSome(ignored))
					return { _tag: "Ignored", ruleId: ignored.value.id } satisfies IngestOutcome
				return yield* park(session, {
					provider: op.contact.provider,
					entityType: "contact",
					externalId: op.contact.externalId,
					label: op.contact.externalId,
					events: op.eventCount ?? 0,
					op: null,
					suggestedAccountId: accountId.value,
					reason: "Activity arrives for this user, but it is not a contact of the customer",
				})
			}
			const id = contactId.value
			const existing = yield* db.first(
				SQLite.from(schema.customerActivityDailyTable)
					.select()
					.where(($) => [$.contactId.eq(id), $.day.eq(op.day)])
					.limit(1),
			)
			let result: IngestOutcome
			if (Option.isNone(existing)) {
				yield* db.run(
					SQLite.insertInto(schema.customerActivityDailyTable).values({
						contactId: id,
						day: op.day,
						accountId: accountId.value,
						// `undefined` leaves a column at its default.
						eventCount: op.eventCount,
						sessionCount: op.sessionCount,
						signedIn: op.signedIn,
					}),
				)
				result = outcome.created(id)
			} else {
				const day = existing.value
				// A retry or another source never lowers the day: the most events and sessions seen, signed
				// in once signed in. `undefined` leaves a column as it is.
				const fields = {
					eventCount:
						op.eventCount === undefined ? undefined : Math.max(day.eventCount, op.eventCount),
					sessionCount:
						op.sessionCount === undefined
							? undefined
							: Math.max(day.sessionCount, op.sessionCount),
					signedIn: op.signedIn === undefined ? undefined : day.signedIn || op.signedIn,
				}
				const row: Record<string, unknown> = day
				const changed = Object.entries(fields).filter(
					([field, value]) => value !== undefined && row[field] !== value,
				)
				if (changed.length === 0 && day.accountId === accountId.value) return outcome.unchanged(id)
				yield* db.run(
					SQLite.update(schema.customerActivityDailyTable)
						.set({ ...fields, accountId: accountId.value })
						.where(($) => [$.contactId.eq(id), $.day.eq(op.day)]),
				)
				result = outcome.updated(id)
			}
			const active = (op.eventCount ?? 0) > 0 || (op.sessionCount ?? 0) > 0 || op.signedIn === true
			if (active) yield* markActive(session, accountId.value, id, op.day)
			return result
		})

	/** An active day: the contact's first active instant and last active day widen to cover it. */
	const markActive = (
		session: Session,
		accountId: CustomerAccountId,
		contactId: CustomerContactId,
		day: string,
	) =>
		Effect.gen(function* () {
			const at = new Date(`${day}T00:00:00.000Z`)
			let known = session.active.get(contactId)
			if (known === undefined) {
				const row = yield* db.first(
					SQLite.from(schema.customerContactsTable)
						.select("firstActiveAt", "lastActiveDay", "name", "email")
						.where(($) => [$.id.eq(contactId)])
						.limit(1),
				)
				if (Option.isNone(row)) return
				known = { first: row.value.firstActiveAt, last: row.value.lastActiveDay }
				if (known.first === null) {
					yield* recordEvent(session, {
						accountId,
						contactId,
						type: "contact.first_active",
						title: `${contactName(row.value)} was active for the first time`,
						occurredAt: at,
						externalId: `ingest:contact.first_active:${contactId}`,
					})
				}
			}
			const first = known.first === null || at < known.first ? at : undefined
			const last = known.last === null || day > known.last ? day : undefined
			if (first === undefined && last === undefined) return
			session.active.set(contactId, { first: first ?? known.first, last: last ?? known.last })
			yield* db.run(
				SQLite.update(schema.customerContactsTable)
					// `undefined` leaves a column as it is.
					.set({ firstActiveAt: first, lastActiveDay: last, updatedAt: session.now })
					.where(($) => [$.id.eq(contactId)]),
			)
		})

	/** Who defined a metric key: its rows are that provider's alone (a switch deletes them). */
	const definitionOwner = (key: string) =>
		db.first(
			SQLite.from(schema.customerMetricDefinitionsTable)
				.select("provider")
				.where(($) => [$.key.eq(key)])
				.limit(1),
		)

	const otherOwner = (
		session: Session,
		index: number,
		op: IngestOp,
		key: string,
		owner: CustomerProvider | null,
	) => reject(index, op, `${key} is ${owner ?? "Hazel"}'s metric, not ${session.context.provider}'s`)

	const applyMetric = (session: Session, op: RecordMetric, index: number) =>
		Effect.gen(function* () {
			if (isBuiltInMetric(op.metricKey))
				return yield* reject(index, op, `${op.metricKey} is computed by Hazel`)
			const definition = yield* definitionOwner(op.metricKey)
			if (Option.isSome(definition) && definition.value.provider !== session.context.provider)
				return yield* otherOwner(session, index, op, op.metricKey, definition.value.provider)
			const accountId = yield* resolveAccount(session, op.account)
			if (Option.isNone(accountId)) return yield* parkUnknownAccount(session, op.account)
			if (Option.isNone(definition)) {
				yield* applyDefinition(session, {
					_tag: "metric_definition",
					key: op.metricKey,
					name: op.metricKey,
					unit: null,
					aggregation: "sum",
					description: null,
				})
			}
			const existing = yield* db.first(
				SQLite.from(schema.customerMetricDailyTable)
					.select()
					.where(($) => [
						$.accountId.eq(accountId.value),
						$.metricKey.eq(op.metricKey),
						$.day.eq(op.day),
					])
					.limit(1),
			)
			const limitValue = op.limitValue
			if (Option.isNone(existing)) {
				yield* db.run(
					SQLite.insertInto(schema.customerMetricDailyTable).values({
						accountId: accountId.value,
						metricKey: op.metricKey,
						day: op.day,
						value: op.value,
						limitValue: limitValue ?? null,
					}),
				)
				return outcome.created(accountId.value)
			}
			const row = existing.value
			if (row.value === op.value && (limitValue === undefined || row.limitValue === limitValue)) {
				return outcome.unchanged(accountId.value)
			}
			yield* db.run(
				SQLite.update(schema.customerMetricDailyTable)
					.set({ value: op.value, limitValue })
					.where(($) => [
						$.accountId.eq(accountId.value),
						$.metricKey.eq(op.metricKey),
						$.day.eq(op.day),
					]),
			)
			return outcome.updated(accountId.value)
		})

	const applyDefinition = (session: Session, op: DefineMetric, index = 0) =>
		Effect.gen(function* () {
			if (isBuiltInMetric(op.key)) return yield* reject(index, op, `${op.key} is a built-in metric`)
			const values = {
				name: op.name,
				unit: op.unit,
				aggregation: op.aggregation,
				description: op.description,
				provider: session.context.provider,
			}
			const existing = yield* db.first(
				SQLite.from(schema.customerMetricDefinitionsTable)
					.select()
					.where(($) => [$.key.eq(op.key)])
					.limit(1),
			)
			// Two providers never share a key.
			if (Option.isSome(existing) && existing.value.provider !== values.provider)
				return yield* otherOwner(session, index, op, op.key, existing.value.provider)
			if (Option.isNone(existing)) {
				const settings = yield* installedSettings.pipe(Effect.provideService(Database.Database, db))
				const [row] = yield* db.run(
					SQLite.insertInto(schema.customerMetricDefinitionsTable)
						.values({ organizationId: settings.organizationId, key: op.key, ...values })
						.returning("id"),
				)
				return outcome.created(row.id)
			}
			const row: Record<string, unknown> = existing.value
			if (Object.entries(values).every(([field, value]) => row[field] === value)) {
				return outcome.unchanged(existing.value.id)
			}
			yield* db.run(
				SQLite.update(schema.customerMetricDefinitionsTable)
					.set({ ...values, updatedAt: session.now })
					.where(($) => [$.id.eq(existing.value.id)]),
			)
			return outcome.updated(existing.value.id)
		})

	const applyEvent = (session: Session, op: RecordEvent) =>
		Effect.gen(function* () {
			const { provider } = session.context
			const accountId = yield* resolveAccount(session, op.account)
			if (Option.isNone(accountId)) return yield* parkUnknownAccount(session, op.account)
			const contactId =
				op.contact === undefined
					? null
					: Option.getOrNull(yield* resolveContact(session, op.contact, accountId.value))
			const values = {
				accountId: accountId.value,
				contactId,
				type: op.type,
				title: op.title,
				data: op.data ?? {},
				occurredAt: new Date(op.occurredAt),
			}
			const existing = yield* db.first(
				SQLite.from(schema.customerEventsTable)
					.select()
					.where(($) => [$.provider.eq(provider), $.externalId.eq(op.externalId)])
					.limit(1),
			)
			if (Option.isNone(existing)) {
				const [row] = yield* db.run(
					SQLite.insertInto(schema.customerEventsTable)
						.values({ provider, externalId: op.externalId, ...values })
						.returning("id"),
				)
				return outcome.created(row.id)
			}
			const event: Record<string, unknown> = existing.value
			if (Object.entries(values).every(([field, value]) => same(event[field], value))) {
				return outcome.unchanged(existing.value.id)
			}
			yield* db.run(
				SQLite.update(schema.customerEventsTable)
					.set(values)
					.where(($) => [$.id.eq(existing.value.id)]),
			)
			return outcome.updated(existing.value.id)
		})

	return { applyActivity, applyMetric, applyDefinition, applyEvent }
}

export type IngestUsage = ReturnType<typeof makeIngestUsage>
