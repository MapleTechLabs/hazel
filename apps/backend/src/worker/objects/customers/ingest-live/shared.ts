/**
 * What every part of `CustomerIngest` shares (`../ingest-live.ts`): limits, the rejection error, the
 * session, and the pure helpers (ignore rules, links, ordering, field precedence, parking keys).
 */
import { FIELD_PRECEDENCE, integrationOf } from "@hazel/customer-integrations"
import { Database, SQLite, schema } from "@hazel/db"
import {
	type ConnectionConfig,
	type CustomerProvider,
	type CustomerSource,
	normalizeDomain,
	IngestOp,
	type IngestOutcome,
	type ProviderRef,
	type SyncStats,
	type UnmatchedEntityType,
	type UpsertAccount,
} from "@hazel/domain/customers"
import type { CustomerAccountId, CustomerContactId } from "@hazel/schema"
import { Effect, Option, Schema } from "effect"
import type { IngestContext } from "../ingest"

/** Ops per transaction. */
export const INGEST_CHUNK = 500
/** Domains an account op brings (they bind as parameters of the domain match). */
/** The most domains an account keeps (a provider's beyond are dropped; Hazel refuses more). */
export const MAX_DOMAINS = 20
/**
 * A sweep removes at most this share of a provider's live records of one type, or at most
 * `SWEEP_CAP_MIN` of them (`completeSweep`); past both, it removes none of that type.
 */
export const SWEEP_CAP_SHARE = 0.2
export const SWEEP_CAP_MIN = 10

/** An op the store cannot take (a built-in metric key, a negative amount). Not retried. */
export class CustomerIngestRejectedError extends Schema.TaggedError<
	CustomerIngestRejectedError,
	{ readonly brand: unique symbol }
>()("CustomerIngestRejectedError", { index: Schema.Int, op: Schema.String, message: Schema.String }) {}

export type Fields = Record<string, CustomerSource>

/** What an ignore rule is checked against: a provider record's identifying fields. */
export interface IgnoreCandidate {
	readonly email?: string | null
	readonly domains?: ReadonlyArray<string>
	readonly name?: string | null
	readonly externalId: string
}

/** Whether `rule` ignores a `provider` record of `entityType` with these fields. */
export const ignoreRuleMatches = (
	rule: Pick<schema.CustomerIgnoreRule, "entityType" | "provider" | "field" | "pattern">,
	entityType: UnmatchedEntityType,
	provider: CustomerProvider,
	values: IgnoreCandidate,
) => {
	if (rule.entityType !== entityType) return false
	if (rule.provider !== null && rule.provider !== provider) return false
	const candidates =
		rule.field === "email"
			? [values.email]
			: rule.field === "domain"
				? [...(values.domains ?? []), emailDomain(values.email)]
				: rule.field === "name"
					? [values.name]
					: [values.externalId]
	return candidates.some((value) => value != null && globMatches(rule.pattern, value))
}

/** Shared with the web app, which cleans a domain the same way before the store answers. */
export { normalizeDomain }

const parseUrl = Option.liftThrowable((value: string) => new URL(value))

/** A provider's link as given when it is `https:` on one of its hosts, else null (`undefined` stays). */
export const providerLink = (provider: CustomerProvider, url: string | null | undefined) => {
	if (url == null) return url
	return Option.match(parseUrl(url), {
		onNone: () => null,
		onSome: ({ protocol, hostname }) =>
			protocol === "https:" &&
			(integrationOf(provider)?.ingest.linkHosts ?? []).some(
				(host) => hostname === host || hostname.endsWith(`.${host}`),
			)
				? url
				: null,
	})
}

export const emailDomain = (email: string | null | undefined) =>
	email == null || !email.includes("@") ? null : normalizeDomain(email.split("@")[1])

/**
 * `*`-glob, case-insensitive, whole value. No regex: the literal parts are found in order (each
 * the earliest occurrence, which is enough for `*`), so a pattern cannot backtrack catastrophically.
 */
export const globMatches = (pattern: string, value: string) => {
	const parts = pattern.toLowerCase().split("*")
	const text = value.toLowerCase()
	if (parts.length === 1) return text === parts[0]
	const first = parts[0]
	const last = parts[parts.length - 1]
	if (!text.startsWith(first) || text.length < first.length + last.length) return false
	let at = first.length
	for (const part of parts.slice(1, -1)) {
		const found = text.indexOf(part, at)
		if (found === -1) return false
		at = found + part.length
	}
	return text.length - last.length >= at && text.endsWith(last)
}

export const toDate = (value: string | null | undefined): Date | null =>
	value == null ? null : new Date(value)

/** An op observed at or before the provider deleted its record arrived late: it must not revive it. */
export const observedBefore = (observedAt: string | undefined, ref: schema.CustomerExternalRef) =>
	observedAt !== undefined &&
	ref.deletedObservedAt !== null &&
	new Date(observedAt) <= ref.deletedObservedAt

/** A delete op that changes nothing: the ref is already removed by one observed as late or later. */
/** A billing op read before the newest one applied to its row arrived late: it changes nothing. */
export const readBefore = (observedAt: string | undefined, row: { readonly observedAt: Date | null }) =>
	observedAt !== undefined && row.observedAt !== null && new Date(observedAt) < row.observedAt

export const alreadyRemoved = (observedAt: string | undefined, ref: schema.CustomerExternalRef) =>
	ref.staleAt !== null &&
	(observedAt === undefined ||
		(ref.deletedObservedAt !== null && new Date(observedAt) <= ref.deletedObservedAt))

/** `next` when it is later than `current` (a timestamp never moves backwards). */
export const later = (current: Date | null, next: string | null | undefined) => {
	const at = toDate(next)
	return at !== null && (current === null || at > current) ? at : undefined
}

export const accountDomains = (op: UpsertAccount) =>
	[...new Set((op.domains ?? []).map(normalizeDomain).filter((domain) => domain !== null))].slice(
		0,
		MAX_DOMAINS,
	)

/** How a parked account reads in the unmatched list. */
export const describeAccount = (op: UpsertAccount) => {
	const domains = accountDomains(op)
	return { label: op.name ?? domains[0] ?? op.externalId, domain: domains[0] ?? null }
}

/**
 * A parked account's held op and a later one, folded: the newer op's fields win (by `observedAt`
 * when both carry it, else arrival), fields it leaves out are kept, and lists and attributes merge.
 */
export const mergeAccountOps = (held: UpsertAccount, op: UpsertAccount): UpsertAccount => {
	const [older, newer] =
		op.observedAt !== undefined &&
		held.observedAt !== undefined &&
		new Date(op.observedAt) < new Date(held.observedAt)
			? [op, held]
			: [held, op]
	const sameAs = new Map([...older.sameAs, ...newer.sameAs].map((ref) => [refKey(ref), ref]))
	const merged: UpsertAccount = {
		...older,
		...newer,
		domains: [...new Set([...(older.domains ?? []), ...(newer.domains ?? [])])],
		sameAs: [...sameAs.values()],
	}
	return older.attributes === undefined && newer.attributes === undefined
		? merged
		: { ...merged, attributes: { ...older.attributes, ...newer.attributes } }
}

/** Equal as stored: instants by time, documents by their JSON. */
export const same = (a: unknown, b: unknown) =>
	a instanceof Date || b instanceof Date
		? (a as Date | null)?.getTime?.() === (b as Date | null)?.getTime?.()
		: JSON.stringify(a) === JSON.stringify(b)

const rank = (field: string, source: CustomerSource) => {
	const order = FIELD_PRECEDENCE.get(field)
	if (order === undefined) return 0
	const index = order.indexOf(source)
	return index === -1 ? order.length : index
}

/** Whether `source` may set `field`: nobody better set it (`FIELD_PRECEDENCE`). */
export const mayWrite = (sources: Fields, field: string, source: CustomerSource) => {
	const current = sources[field]
	return current === undefined || rank(field, source) <= rank(field, current)
}

/**
 * Collects a row's changes: `set` writes a field the source may write when its value differs,
 * recording the source in `fieldSources` when `tracked`.
 */
export const makePatch = (current: Record<string, unknown>, sources: Fields, source: CustomerSource) => {
	const patch: Record<string, unknown> = {}
	const nextSources = { ...sources }
	let sourcesChanged = false
	const set = (field: string, value: unknown, tracked = false) => {
		if (value === undefined) return
		if (tracked) {
			if (!mayWrite(sources, field, source)) return
			if (nextSources[field] !== source) {
				nextSources[field] = source
				sourcesChanged = true
			}
		}
		if (!same(current[field], value)) patch[field] = value
	}
	const result = () => {
		if (!sourcesChanged && Object.keys(patch).length === 0) return undefined
		const changes = { ...patch }
		if (sourcesChanged) changes.fieldSources = nextSources
		return changes
	}
	return { set, result }
}

export const STAT_OF = {
	account: "accounts",
	contact: "contacts",
	subscription: "subscriptions",
	invoice: "invoices",
	event: "events",
	activity: "activityDays",
	metric: "metricDays",
	metric_definition: null,
} satisfies Record<IngestOp["_tag"], keyof SyncStats | null>

export const encodeOp = Schema.encodeUnknownSync(IngestOp)
const decodeOp = Schema.decodeUnknownOption(IngestOp)
export const isIngestOp = Schema.is(IngestOp)

export interface Session {
	readonly context: IngestContext
	readonly now: Date
	readonly config: ConnectionConfig | null
	readonly ignoreRules: ReadonlyArray<schema.CustomerIgnoreRule>
	/** `provider:externalId` → account. Only hits are cached (a later op may create one). */
	readonly accounts: Map<string, CustomerAccountId>
	/** `provider:externalId:accountId` → contact. */
	readonly contacts: Map<string, CustomerContactId>
	/** A contact's first and last active day, as stored. */
	readonly active: Map<CustomerContactId, { readonly first: Date | null; readonly last: string | null }>
	/** The connection was disconnected: nothing it sends lands. */
	readonly disconnected: boolean
}

export const refKey = (ref: ProviderRef) => `${ref.provider}:${ref.externalId}`

/**
 * A parked record's ops: `payload` holds their encoded list, one per kind (a newer op of the record
 * replaces the older, an account op is merged into the held one), except contacts, one per account
 * (a user of two unknown organizations).
 */
export const parkKey = (op: IngestOp) => (op._tag === "contact" ? `contact:${refKey(op.account)}` : op._tag)

/** The account a parked op waits for: the one it names, for every op but an account's own. */
export const blockedByOf = (op: IngestOp) =>
	op._tag !== "account" && "account" in op ? refKey(op.account) : null

/**
 * What a parked record's ops wait for (`blockedBy`): their one account's key, or a JSON array of
 * the keys (a contact parked under several unknown accounts). A replay applies them all; those still
 * blocked park again.
 */
export const blockedByAll = (ops: ReadonlyArray<IngestOp>) => {
	const keys = new Set(ops.flatMap((op) => Option.toArray(Option.fromNullishOr(blockedByOf(op)))))
	return keys.size === 0 ? null : keys.size === 1 ? [...keys][0] : JSON.stringify([...keys].sort())
}

/** The ops of a parked record that decode (the rest are logged and skipped). */
export const parkedOps = (record: Pick<schema.CustomerUnmatchedRecord, "id" | "payload">) =>
	Effect.gen(function* () {
		const items = Array.isArray(record.payload) ? record.payload : []
		const ops = items.flatMap((item) => Option.toArray(decodeOp(item)))
		if (ops.length < items.length) {
			yield* Effect.logWarning("Customers unmatched record holds unreadable ops", {
				recordId: record.id,
				skipped: items.length - ops.length,
			})
		}
		return ops
	})

export const outcome = {
	created: (id: string): IngestOutcome => ({ _tag: "Created", id }),
	updated: (id: string): IngestOutcome => ({ _tag: "Updated", id }),
	unchanged: (id: string): IngestOutcome => ({ _tag: "Unchanged", id }),
}

/** A contact's membership (JSON) not left yet and last seen before `at` (ISO text). */
export const lapsedBefore = <P>(membership: SQLite.Expr<unknown, P>, at: string) =>
	SQLite.jsonExtract(membership, "$.leftAt", SQLite.nullable(SQLite.text))
		.isNull()
		.and(SQLite.jsonExtract(membership, "$.seenAt", SQLite.nullable(SQLite.text)).lt(at))

/** `customer_external_refs.viaAccounts`. */
export const viaAccountsType = SQLite.nullable(
	schema.jsonb<Readonly<Record<string, schema.ContactMembership>>>(),
)

export const reject = (index: number, op: IngestOp, message: string) =>
	new CustomerIngestRejectedError({ index, op: op._tag, message })

export const contactName = (contact: { readonly name: string | null; readonly email: string | null }) =>
	contact.name ?? contact.email ?? "A user"

export const planLabel = (plan: string | null) => plan ?? "Subscription"

/** `applyOp`'s shape: the parts that replay parked ops are handed it (it dispatches back to them). */
export type ApplyOp = (
	session: Session,
	op: IngestOp,
	index: number,
) => Effect.Effect<IngestOutcome, CustomerIngestRejectedError | Database.DatabaseError>

/** Runs `effect` against the object's store (compute scheduling lives in `_object_meta`). */
export const storeRunner =
	(db: Database.DatabaseShape) =>
	<A, E>(effect: Effect.Effect<A, E, Database.Database>) =>
		effect.pipe(Effect.provideService(Database.Database, db))
