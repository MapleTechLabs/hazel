/**
 * The Support inbox's state as data (the deleted Foldkit `page/customers/inbox/model.ts`,
 * `docs/customers/issues.md`): every support issue across the linked channels, the sibling of Needs
 * attention. Replies happen in chat; the inbox triages (assign, status, priority) and opens the
 * thread. Conversations filed as not support sit under Filtered, out of every other tab.
 */
import * as Customers from "@hazel/domain/customers"
import { CustomerAccountId, type CustomerIssueId, type UserId } from "@hazel/schema"
import type { Content } from "@hazel/ui/vocabulary/index"
import { Array, Match, Option, Order, Schema } from "effect"
import {
	ISSUE_PRIORITIES,
	type IssueRow,
	isFiltered,
	needsReply,
	PRIORITY_LABEL,
	PRIORITY_RANK,
	STATUS_LABEL,
} from "../data/issues"
import type { AccountRow, MemberRow } from "../data/queries"
import { type IssueSlaRow, overdueByMs } from "../data/sla"

export const Tab = Schema.Literals(["open", "on_hold", "closed", "filtered"])
export type Tab = typeof Tab.Type

/** Whose issues: the default, "Mine or unassigned", is what I own plus what nobody picked up. */
export const AssigneeFilter = Schema.Literals(["mine_or_unassigned", "mine", "unassigned", "anyone"])
export type AssigneeFilter = typeof AssigneeFilter.Type

export const Filters = Schema.Struct({
	assignee: AssigneeFilter,
	/** Only issues new or waiting on us. */
	waitingOnUs: Schema.Boolean,
	/** Only issues past an SLA deadline (a breached chip). */
	overdue: Schema.Boolean,
	accountId: Schema.NullOr(CustomerAccountId),
	priority: Schema.NullOr(Customers.IssuePriority),
	status: Schema.NullOr(Customers.IssueStatus),
})
export type Filters = typeof Filters.Type

export const FilterField = Schema.Literals([
	"assignee",
	"waitingOnUs",
	"overdue",
	"accountId",
	"priority",
	"status",
])
export type FilterField = typeof FilterField.Type

export const DEFAULT_FILTERS: Filters = {
	assignee: "mine_or_unassigned",
	waitingOnUs: false,
	overdue: false,
	accountId: null,
	priority: null,
	status: null,
}

/** What the selectors read: the page's Model has these, with its search as text. */
export interface InboxState {
	readonly tab: Tab
	readonly filters: Filters
	readonly search: string
	readonly issues: ReadonlyArray<IssueRow> | null
	readonly accounts: ReadonlyArray<AccountRow> | null
	readonly slas: ReadonlyArray<IssueSlaRow>
}

export interface Viewer {
	readonly userId: UserId | null
	readonly nowMs: number
}

export const tabOf = (issue: IssueRow): Tab =>
	isFiltered(issue)
		? "filtered"
		: issue.status === "closed"
			? "closed"
			: issue.status === "on_hold"
				? "on_hold"
				: "open"

export const accountsByIdOf = (state: Pick<InboxState, "accounts">): ReadonlyMap<string, AccountRow> =>
	new Map((state.accounts ?? []).map((account) => [account.id, account]))

export const slasByIdOf = (state: Pick<InboxState, "slas">): ReadonlyMap<string, IssueSlaRow> =>
	new Map(state.slas.map((sla) => [sla.id, sla]))

const matchesAssignee = (filter: AssigneeFilter, viewer: Viewer, assignee: UserId | null): boolean => {
	const mine = viewer.userId !== null && assignee === viewer.userId
	return Match.value(filter).pipe(
		Match.when("anyone", () => true),
		Match.when("mine", () => mine),
		Match.when("unassigned", () => assignee === null),
		Match.when("mine_or_unassigned", () => mine || assignee === null),
		Match.exhaustive,
	)
}

/** Every filter but the tab: the tab counts read this too. */
const matchesFilters = (
	state: InboxState,
	viewer: Viewer,
	accountsById: ReadonlyMap<string, AccountRow>,
	slasById: ReadonlyMap<string, IssueSlaRow>,
	issue: IssueRow,
): boolean => {
	const { filters } = state
	const query = state.search.trim().toLowerCase()
	const account = accountsById.get(issue.accountId)
	return (
		matchesAssignee(filters.assignee, viewer, issue.assigneeUserId) &&
		(!filters.waitingOnUs || needsReply(issue)) &&
		(!filters.overdue || overdueByMs(slasById.get(issue.id), viewer.nowMs) !== null) &&
		(filters.accountId === null || issue.accountId === filters.accountId) &&
		(filters.priority === null || issue.priority === filters.priority) &&
		(filters.status === null || issue.status === filters.status) &&
		(query === "" ||
			issue.title.toLowerCase().includes(query) ||
			(account?.name.toLowerCase().includes(query) ?? false) ||
			issue.tags.some((tag) => tag.toLowerCase().includes(query)))
	)
}

/** Since when the issue waits on us: the customer's last message, else when it opened. */
export const waitingSinceMs = (issue: IssueRow): number => issue.lastCustomerMessageAtMs ?? issue.openedAtMs

/**
 * Waiting on us first, overdue ones at its top by how late; then the highest priority; then
 * whoever has waited longest.
 */
const byOpenOrder = (slasById: ReadonlyMap<string, IssueSlaRow>, nowMs: number): Order.Order<IssueRow> => {
	const lateness = (issue: IssueRow) =>
		needsReply(issue) ? (overdueByMs(slasById.get(issue.id), nowMs) ?? -1) : -1
	return Order.combine(
		Order.mapInput(Order.flip(Order.Boolean), (issue: IssueRow) => needsReply(issue)),
		Order.combine(
			Order.mapInput(Order.flip(Order.Number), lateness),
			Order.combine(
				Order.mapInput(Order.flip(Order.Number), (issue: IssueRow) => PRIORITY_RANK[issue.priority]),
				Order.mapInput(Order.Number, (issue: IssueRow) => waitingSinceMs(issue)),
			),
		),
	)
}
const byClosed = Order.mapInput(Order.flip(Order.Number), (issue: IssueRow) => issue.closedAtMs ?? 0)
const byActivity = Order.mapInput(Order.flip(Order.Number), (issue: IssueRow) => issue.lastMessageAtMs)

/** Closed keeps what closed in the stream's window: an older row lingers until the next resync. */
export const CLOSED_WINDOW_MS = 30 * 86_400_000

const isShown = (issue: IssueRow, viewer: Viewer): boolean =>
	issue.closedAtMs === null || issue.closedAtMs >= viewer.nowMs - CLOSED_WINDOW_MS

export const visibleIssues = (state: InboxState, viewer: Viewer): ReadonlyArray<IssueRow> => {
	const accountsById = accountsByIdOf(state)
	const slasById = slasByIdOf(state)
	const rows = (state.issues ?? []).filter(
		(issue) =>
			tabOf(issue) === state.tab &&
			isShown(issue, viewer) &&
			matchesFilters(state, viewer, accountsById, slasById, issue),
	)
	return Array.sort(
		rows,
		Match.value(state.tab).pipe(
			Match.when("open", () => byOpenOrder(slasById, viewer.nowMs)),
			Match.when("on_hold", () => byActivity),
			Match.orElse(() => byClosed),
		),
	)
}

export const tabCounts = (state: InboxState, viewer: Viewer): Readonly<Record<Tab, number>> => {
	const accountsById = accountsByIdOf(state)
	const slasById = slasByIdOf(state)
	const counts = { open: 0, on_hold: 0, closed: 0, filtered: 0 }
	for (const issue of state.issues ?? []) {
		if (isShown(issue, viewer) && matchesFilters(state, viewer, accountsById, slasById, issue))
			counts[tabOf(issue)] += 1
	}
	return counts
}

export const rowIds = (state: InboxState, viewer: Viewer): ReadonlyArray<CustomerIssueId> =>
	visibleIssues(state, viewer).map((issue) => issue.id)

export const issueById = (
	state: Pick<InboxState, "issues">,
	issueId: CustomerIssueId | null,
): IssueRow | undefined =>
	issueId === null ? undefined : (state.issues ?? []).find((issue) => issue.id === issueId)

/** Whether a search or filter beyond the assignee scope is set, so an empty tab may be hiding issues. */
export const isNarrowed = (state: Pick<InboxState, "search" | "filters">): boolean =>
	state.search.trim() !== "" ||
	// Narrower than the default ("Mine or unassigned"): an empty tab may be hiding issues.
	state.filters.assignee === "unassigned" ||
	state.filters.assignee === "mine" ||
	state.filters.waitingOnUs ||
	state.filters.overdue ||
	state.filters.accountId !== null ||
	state.filters.priority !== null ||
	state.filters.status !== null

export const clearNarrowing = (filters: Filters): Filters => ({
	...DEFAULT_FILTERS,
	assignee: filters.assignee === "mine_or_unassigned" ? filters.assignee : "anyone",
})

export const clearFilter = (filters: Filters, field: FilterField): Filters =>
	Match.value(field).pipe(
		Match.when("assignee", (): Filters => ({ ...filters, assignee: "anyone" })),
		Match.when("waitingOnUs", (): Filters => ({ ...filters, waitingOnUs: false })),
		Match.when("overdue", (): Filters => ({ ...filters, overdue: false })),
		Match.when("accountId", (): Filters => ({ ...filters, accountId: null })),
		Match.when("priority", (): Filters => ({ ...filters, priority: null })),
		Match.when("status", (): Filters => ({ ...filters, status: null })),
		Match.exhaustive,
	)

// MENUS

export const ASSIGN_ME = "me"
export const ASSIGN_NONE = "none"
const ASSIGN_USER = "user:"
export const assignKeyOf = (userId: UserId) => `${ASSIGN_USER}${userId}`
export const userIdOfAssignKey = (key: string): string | null =>
	key.startsWith(ASSIGN_USER) ? key.slice(ASSIGN_USER.length) : null

/** Assign to me · Team ▸ members · Unassign. */
export const assignEntries = (members: ReadonlyArray<MemberRow>, viewer: Viewer): Content.MenuGroups => [
	// HAZEL-GAP(pk2-menu-entry-hint): today "Assign to me" shows its `I` key cap at the row's end.
	{ entries: [{ id: ASSIGN_ME, label: "Assign to me" }] },
	{
		title: "Team",
		entries: members
			.filter((member) => member.id !== viewer.userId)
			.map((member) => ({ id: assignKeyOf(member.id), label: member.name })),
	},
	{ entries: [{ id: ASSIGN_NONE, label: "Unassign" }] },
]

export const statusEntries = (current: Customers.IssueStatus): Content.MenuGroups => [
	{
		entries: Customers.IssueStatus.literals.map((status) => ({
			id: status,
			label: STATUS_LABEL[status],
			checked: status === current,
		})),
	},
]

/** Urgent first, as Linear lists them. */
export const priorityEntries = (current: Customers.IssuePriority): Content.MenuGroups => [
	{
		entries: [...ISSUE_PRIORITIES].reverse().map((priority) => ({
			id: priority,
			label: PRIORITY_LABEL[priority],
			checked: priority === current,
		})),
	},
]

/** Accounts that have issues, by name, for the account filter. */
export const accountsWithIssues = (
	state: Pick<InboxState, "issues" | "accounts">,
): ReadonlyArray<AccountRow> => {
	const ids = new Set((state.issues ?? []).map((issue) => issue.accountId))
	return (state.accounts ?? []).filter((account) => ids.has(account.id))
}

export const ASSIGNEE_LABEL = {
	mine_or_unassigned: "Mine or unassigned",
	mine: "Mine",
	unassigned: "Unassigned",
	anyone: "Anyone",
} as const satisfies Record<AssigneeFilter, string>

/** Whether a filter key (`<field>:<value>`) is the active value. */
const isFilterActive = (filters: Filters, key: string): boolean => {
	const separator = key.indexOf(":")
	const field = key.slice(0, separator)
	const value = key.slice(separator + 1)
	return Match.value(field).pipe(
		Match.when("waitingOnUs", () => filters.waitingOnUs),
		Match.when("overdue", () => filters.overdue),
		Match.when("assignee", () => filters.assignee === value),
		Match.when("status", () => filters.status === value),
		Match.when("priority", () => filters.priority === value),
		Match.when("accountId", () => filters.accountId === value),
		Match.orElse(() => false),
	)
}

/** Filter keys: `<field>:<value>` toggles that filter; the active one is checked. */
export const filterEntries = (state: InboxState): Content.MenuGroups => {
	const entry = (key: string, label: string) => ({
		id: key,
		label,
		checked: isFilterActive(state.filters, key),
	})
	const accounts = accountsWithIssues(state)
	return [
		{
			title: "Assignee",
			entries: AssigneeFilter.literals.map((assignee) =>
				entry(`assignee:${assignee}`, ASSIGNEE_LABEL[assignee]),
			),
		},
		{
			title: "Waiting",
			entries: [entry("waitingOnUs:true", "Waiting on us"), entry("overdue:true", "Overdue")],
		},
		{
			title: "Status",
			entries: Customers.IssueStatus.literals.map((status) =>
				entry(`status:${status}`, STATUS_LABEL[status]),
			),
		},
		{
			title: "Priority",
			entries: [...ISSUE_PRIORITIES]
				.reverse()
				.map((priority) => entry(`priority:${priority}`, PRIORITY_LABEL[priority])),
		},
		...(accounts.length === 0
			? []
			: [
					{
						title: "Account",
						entries: accounts.map((account) => entry(`accountId:${account.id}`, account.name)),
					},
				]),
	]
}

/** Applies a filter key: picking the active value clears it (the assignee falls back to anyone). */
export const toggleFilter = (filters: Filters, key: string): Filters => {
	const separator = key.indexOf(":")
	const field = key.slice(0, separator)
	const value = key.slice(separator + 1)
	const toggled = <A>(current: A | null, next: A): A | null => (current === next ? null : next)
	const apply = <A>(schema: Schema.Codec<A>, set: (next: A) => Filters): Filters =>
		Option.match(Schema.decodeUnknownOption(schema)(value), { onNone: () => filters, onSome: set })
	return Match.value(field).pipe(
		Match.when("assignee", () =>
			apply(AssigneeFilter, (assignee) => ({
				...filters,
				assignee: filters.assignee === assignee ? "anyone" : assignee,
			})),
		),
		Match.when("waitingOnUs", () => ({ ...filters, waitingOnUs: !filters.waitingOnUs })),
		Match.when("overdue", () => ({ ...filters, overdue: !filters.overdue })),
		Match.when("status", () =>
			apply(Customers.IssueStatus, (status) => ({
				...filters,
				status: toggled(filters.status, status),
			})),
		),
		Match.when("priority", () =>
			apply(Customers.IssuePriority, (priority) => ({
				...filters,
				priority: toggled(filters.priority, priority),
			})),
		),
		Match.when("accountId", () => {
			const accountId = CustomerAccountId.make(value)
			return { ...filters, accountId: filters.accountId === accountId ? null : accountId }
		}),
		Match.orElse(() => filters),
	)
}

// AGE

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

/** `6h`, `2d`, `5m`. */
export const ageText = (fromMs: number, nowMs: number): string => {
	const ms = Math.max(0, nowMs - fromMs)
	return ms < HOUR_MS
		? `${Math.floor(ms / 60_000)}m`
		: ms < DAY_MS
			? `${Math.floor(ms / HOUR_MS)}h`
			: `${Math.floor(ms / DAY_MS)}d`
}

/** What the age cell counts from: closed when it closed, waiting since the customer wrote, else the last message. */
export const ageFromMs = (issue: IssueRow): number =>
	issue.status === "closed"
		? (issue.closedAtMs ?? issue.lastMessageAtMs)
		: needsReply(issue)
			? waitingSinceMs(issue)
			: issue.lastMessageAtMs

/** Who filed it: triage, or the member who pressed the key. */
export const filedBy = (issue: IssueRow, membersById: ReadonlyMap<string, MemberRow>): string =>
	issue.triagedByUserId === null
		? "filtered automatically"
		: `filed by ${membersById.get(issue.triagedByUserId)?.name ?? "a teammate"}`
