/**
 * The unmatched records resolver's state as data (the deleted Foldkit
 * `page/customers/settings/unmatched/model.ts`, `docs/customers/spec.md`, Data sources › Unmatched):
 * source records no account claims, grouped by source, linked to a suggested or searched account,
 * made into an account, or ignored (once, or by a pattern for every future sync).
 */
import * as Customers from "@hazel/domain/customers"
import { CustomerAccountId, CustomerIgnoreRuleId, CustomerUnmatchedRecordId } from "@hazel/schema"
import type { Content } from "@hazel/ui/vocabulary/index"
import { Array, Order, Schema } from "effect"
import { CommonReason } from "../../../modals/feedback"
import { PROVIDER_ORDER, providerOf } from "../../data/providers"
import { type AccountRow, msOf } from "../../data/queries"

// ROWS

/** A record as the page shows it (`customers.unmatched.list` items, dates as epoch ms). */
export const RecordRow = Schema.Struct({
	id: CustomerUnmatchedRecordId,
	provider: Customers.CustomerProvider,
	entityType: Customers.UnmatchedEntityType,
	externalId: Schema.String,
	label: Schema.String,
	email: Schema.NullOr(Schema.String),
	domain: Schema.NullOr(Schema.String),
	valueMinor: Schema.NullOr(Schema.Int),
	currency: Schema.NullOr(Schema.String),
	eventCount30d: Schema.NullOr(Schema.Int),
	suggestedAccountId: Schema.NullOr(CustomerAccountId),
	confidence: Schema.NullOr(Schema.Finite),
	reason: Schema.String,
	updatedAtMs: Schema.Finite,
})
export type RecordRow = typeof RecordRow.Type

export const toRecordRow = (record: Customers.UnmatchedRecord): RecordRow => ({
	id: record.id,
	provider: record.provider,
	entityType: record.entityType,
	externalId: record.externalId,
	label: record.label,
	email: record.email,
	domain: record.domain,
	valueMinor: record.valueMinor,
	currency: record.currency,
	eventCount30d: record.eventCount30d,
	suggestedAccountId: record.suggestedAccountId,
	confidence: record.confidence,
	reason: record.reason,
	updatedAtMs: msOf(record.updatedAt),
})

export const IgnoreRuleRow = Schema.Struct({
	id: CustomerIgnoreRuleId,
	provider: Schema.NullOr(Customers.CustomerProvider),
	entityType: Customers.UnmatchedEntityType,
	field: Customers.IgnoreRuleField,
	pattern: Schema.String,
	createdAtMs: Schema.Finite,
})
export type IgnoreRuleRow = typeof IgnoreRuleRow.Type

export const toIgnoreRuleRow = (rule: Customers.IgnoreRule): IgnoreRuleRow => ({
	id: rule.id,
	provider: rule.provider,
	entityType: rule.entityType,
	field: rule.field,
	pattern: rule.pattern,
	createdAtMs: msOf(rule.createdAt),
})

// STATE

export const RecordStatus = Schema.Literals(["open", "ignored"])
export type RecordStatus = typeof RecordStatus.Type

/** All open records, one source's, or the ignored ones. */
export const Tab = Schema.Union([Schema.Literals(["all", "ignored"]), Customers.CustomerProvider])
export type Tab = typeof Tab.Type

export const Sort = Schema.Literals(["confidence", "value", "newest"])
export type Sort = typeof Sort.Type

/** The loaded pages of one status. */
export const RecordList = Schema.Struct({
	items: Schema.Array(RecordRow),
	nextCursor: Schema.NullOr(Schema.String),
})
export type RecordList = typeof RecordList.Type

/** A list RPC's state: not asked (a member), asked, failed, or its rows. */
const remote = <A extends Schema.Top>(data: A) =>
	Schema.Union([
		Schema.TaggedStruct("Idle", {}),
		Schema.TaggedStruct("Loading", {}),
		Schema.TaggedStruct("Failed", { reason: CommonReason }),
		Schema.TaggedStruct("Loaded", { data }),
	])

export const Records = remote(RecordList)
export type Records = typeof Records.Type
export const Rules = remote(Schema.Array(IgnoreRuleRow))
export type Rules = typeof Rules.Type

export const idle = { _tag: "Idle" } as const
export const loading = { _tag: "Loading" } as const

/** What the selectors read. */
export interface UnmatchedState {
	readonly tab: Tab
	readonly search: string
	readonly sort: Sort
	readonly open: Records
	readonly ignored: Records
}

/** The list RPC clamps to 100. */
export const PAGE_SIZE = 100

// CONFIDENCE

export type Confidence = "high" | "medium" | "low"

/** "Link N high-confidence" links these and only these. */
export const HIGH_CONFIDENCE = 0.8
const MEDIUM_CONFIDENCE = 0.5

/**
 * A suggestion's tier. Ingest scores an ambiguous match `1 / candidates`; a suggestion without a
 * score is the account the record itself names (a user active in a known customer), so it is high.
 */
export const confidenceOf = (record: RecordRow): Confidence | null => {
	if (record.suggestedAccountId === null) return null
	const score = record.confidence ?? 1
	return score >= HIGH_CONFIDENCE ? "high" : score >= MEDIUM_CONFIDENCE ? "medium" : "low"
}

// WHAT IS SHOWN

export const itemsOf = (records: Records): ReadonlyArray<RecordRow> =>
	records._tag === "Loaded" ? records.data.items : []

export const openRecords = (state: Pick<UnmatchedState, "open">) => itemsOf(state.open)

const matchesSearch = (record: RecordRow, query: string): boolean =>
	query === "" ||
	[record.label, record.email, record.domain, record.externalId].some(
		(value) => value !== null && value.toLowerCase().includes(query),
	)

const byConfidence = Order.mapInput(Order.flip(Order.Number), (record: RecordRow) =>
	record.suggestedAccountId === null ? -1 : (record.confidence ?? 1),
)
const byValue = Order.combine(
	Order.mapInput(Order.flip(Order.Number), (record: RecordRow) => record.valueMinor ?? -1),
	Order.mapInput(Order.flip(Order.Number), (record: RecordRow) => record.eventCount30d ?? -1),
)
const byNewest = Order.mapInput(Order.flip(Order.Number), (record: RecordRow) => record.updatedAtMs)
const SORT_ORDER = { confidence: byConfidence, value: byValue, newest: byNewest } as const

/** The tab's records after the search, in display order. */
export const visibleRecords = (state: UnmatchedState): ReadonlyArray<RecordRow> => {
	const query = state.search.trim().toLowerCase()
	const records =
		state.tab === "ignored"
			? itemsOf(state.ignored)
			: openRecords(state).filter((record) => state.tab === "all" || record.provider === state.tab)
	return Array.sort(
		records.filter((record) => matchesSearch(record, query)),
		SORT_ORDER[state.sort],
	)
}

/** One tab per source with open records, in the sources' order. */
export const sourceTabs = (
	state: Pick<UnmatchedState, "open">,
): ReadonlyArray<Readonly<{ provider: Customers.CustomerProvider; count: number }>> =>
	PROVIDER_ORDER.flatMap((provider) => {
		const count = openRecords(state).filter((record) => record.provider === provider).length
		return count === 0 ? [] : [{ provider, count }]
	})

const ENTITY_ORDER = Customers.UnmatchedEntityType.literals

export interface RecordGroup {
	readonly provider: Customers.CustomerProvider
	readonly entityType: Customers.UnmatchedEntityType
	readonly records: ReadonlyArray<RecordRow>
}

/** Records by source and kind (a source's "customers", another's "groups"), each group keeping their order. */
export const groupsOf = (records: ReadonlyArray<RecordRow>): ReadonlyArray<RecordGroup> =>
	PROVIDER_ORDER.flatMap((provider) =>
		ENTITY_ORDER.flatMap((entityType) => {
			const inGroup = records.filter(
				(record) => record.provider === provider && record.entityType === entityType,
			)
			return inGroup.length === 0 ? [] : [{ provider, entityType, records: inGroup }]
		}),
	)

/** Open records "Link N high-confidence" would link. */
export const highConfidenceRecords = (state: Pick<UnmatchedState, "open">): ReadonlyArray<RecordRow> =>
	openRecords(state).filter((record) => confidenceOf(record) === "high")

export const recordById = (
	state: Pick<UnmatchedState, "open">,
	recordId: CustomerUnmatchedRecordId,
): RecordRow | undefined => openRecords(state).find((record) => record.id === recordId)

// IGNORE PATTERNS

export type IgnorePatternKey = "ignore_domain" | "ignore_prefix"

export interface IgnorePattern {
	readonly key: IgnorePatternKey
	readonly field: Customers.IgnoreRuleField
	/** A `*`-glob, matched case-insensitively against the whole value (ingest's `globMatches`). */
	readonly pattern: string
}

/** `staging-acme` → `staging-*`; underscore id prefixes (`cus_`, `org_`) would match every record. */
const PREFIX = /^([^-\s]+)-\S/

/** The patterns offered for a record: its domain, and its external id's `<prefix>-*`. */
export const ignorePatternsOf = (record: RecordRow): ReadonlyArray<IgnorePattern> => {
	const prefix = PREFIX.exec(record.externalId)?.[1]
	return [
		...(record.domain === null
			? []
			: [{ key: "ignore_domain" as const, field: "domain" as const, pattern: record.domain }]),
		...(prefix === undefined
			? []
			: [{ key: "ignore_prefix" as const, field: "external_id" as const, pattern: `${prefix}-*` }]),
	]
}

// COPY

/** What a source calls its records of a kind: "customers", "groups". */
export const nounOf = (
	provider: Customers.CustomerProvider,
	entityType: Customers.UnmatchedEntityType,
): string =>
	entityType === "account"
		? `${providerOf(provider).accountNoun}s`
		: entityType === "contact"
			? "users"
			: `${entityType}s`

// MENUS

export const CREATE_KEY = "create"
export const IGNORE_KEY = "ignore"

/** `⋯`: Create new account (account records) · Ignore this record · Ignore all matching a pattern. */
export const rowMenuEntries = (record: RecordRow): Content.MenuGroups => {
	const noun = nounOf(record.provider, record.entityType)
	return [
		...(record.entityType === "account"
			? [{ entries: [{ id: CREATE_KEY, label: "Create new account", icon: "plus" as const }] }]
			: []),
		{
			entries: [
				{ id: IGNORE_KEY, label: "Ignore this record", icon: "eye-off" as const },
				...ignorePatternsOf(record).map((pattern) => ({
					id: pattern.key,
					label:
						pattern.field === "domain"
							? `Ignore all from ${pattern.pattern}`
							: `Ignore all “${pattern.pattern}” ${noun}`,
					icon: "eye-off" as const,
				})),
			],
		},
	]
}

export const SORT_LABEL = {
	confidence: "Confidence",
	value: "Value",
	newest: "Newest",
} as const satisfies Record<Sort, string>

export const sortEntries = (sort: Sort): Content.MenuGroups => [
	{ entries: Sort.literals.map((key) => ({ id: key, label: SORT_LABEL[key], checked: key === sort })) },
]

// LINK SEARCH

/** Accounts shown in "Link to…" at once. */
const LINK_RESULTS = 6

/** Accounts matching the query by name or domain, the suggested one first. */
export const linkCandidates = (
	accounts: ReadonlyArray<AccountRow>,
	query: string,
	suggestedAccountId: CustomerAccountId | null,
): Readonly<{ matches: ReadonlyArray<AccountRow>; total: number }> => {
	const needle = query.trim().toLowerCase()
	const matching = accounts.filter(
		(account) =>
			needle === "" ||
			account.name.toLowerCase().includes(needle) ||
			(account.domain?.toLowerCase().includes(needle) ?? false),
	)
	const ordered = [
		...matching.filter((account) => account.id === suggestedAccountId),
		...matching.filter((account) => account.id !== suggestedAccountId),
	]
	return { matches: ordered.slice(0, LINK_RESULTS), total: matching.length }
}
