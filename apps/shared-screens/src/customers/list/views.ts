/**
 * The customers list's saved views as data (the deleted Foldkit `page/customers/list/{model,data,csv}.ts`):
 * the view rows and their tabs, what a tab applies (its draft), who may change a view, the live
 * query and the saved-view actions, and the CSV export.
 */
import { HazelRpc, liveQueryStream } from "@hazel/client-data"
import * as Customers from "@hazel/domain/customers"
import { CustomerSavedViewId, type OrganizationId, UserId } from "@hazel/schema"
import { optimisticAction } from "@hazel/effect-db-collection"
import { and, eq, isNull, or } from "@tanstack/db"
import { Clock, Effect, Match, Schema, type Stream } from "effect"
import { fundingStageLabel, headquartersLabel } from "../data/company"
import { formatMajor } from "../data/format"
import { type AccountRow, type CustomersData, type MemberRow, withCustomersSourceIn } from "../data/queries"
import {
	ALL_KEY,
	arrange,
	canHideFromSidebar,
	CURRENT_KEY,
	layoutOf,
	sidebarKeysOf,
} from "../data/view-layout"
import { STAGE_LABEL } from "../ui/badges"
import { lookOf, type ViewLook } from "../ui/view-look"
import { COLUMN_LABEL } from "./columns"
import { canonicalFilters, employeeRangeOf, fundingOf, industryOf, type Viewer } from "./filters"

// ROWS

/** A saved view with what it applies. */
export const ViewRow = Schema.Struct({
	id: CustomerSavedViewId,
	name: Schema.String,
	builtInKey: Schema.NullOr(Customers.BuiltInViewKey),
	/** Null: shared with the org. */
	ownerUserId: Schema.NullOr(UserId),
	position: Schema.Finite,
	filters: Customers.ViewFilters,
	sort: Customers.ViewSort,
	columns: Schema.Array(Customers.ListColumn),
	icon: Schema.NullOr(Customers.ViewIcon),
	color: Schema.NullOr(Customers.ViewColor),
})
export type ViewRow = typeof ViewRow.Type

/** What the table applies now: the view's own, or the user's edits of it. */
export const Draft = Schema.Struct({
	filters: Customers.ViewFilters,
	sort: Customers.ViewSort,
	columns: Schema.Array(Customers.ListColumn),
})
export type Draft = typeof Draft.Type

// TABS

/** What the seeded built-in views apply until the synced rows arrive (backend `defaults.ts`). */
const BUILT_IN_FALLBACK: ReadonlyArray<{
	readonly key: Customers.BuiltInViewKey
	readonly name: string
	readonly filters: Customers.ViewFilters
}> = [
	{ key: "my_customers", name: "My customers", filters: { ownedByMe: true } },
	{ key: "paying", name: "Paying", filters: { payingOnly: true } },
	{ key: "trialing", name: "Trialing", filters: { lifecycleStages: ["trialing"] } },
	{ key: "churned", name: "Churned", filters: { lifecycleStages: ["churned"] } },
]

export const ALL_DRAFT: Draft = {
	filters: {},
	sort: { column: "name", direction: "asc" },
	columns: Customers.DEFAULT_LIST_COLUMNS,
}

/** The default tab: paying and trialing accounts (the backend's "customer"). */
export const CURRENT_DRAFT: Draft = {
	filters: { lifecycleStages: ["trialing", "active", "past_due"] },
	sort: { column: "mrr", direction: "desc" },
	columns: Customers.DEFAULT_LIST_COLUMNS,
}

/** `?view=` of the "All customers" tab. */
export const ALL_VIEW_KEY = ALL_KEY

/** A tab: "Current customers" (key null), a saved view, a built-in before the views sync, or "All". */
export interface ViewTab {
	readonly key: string | null
	readonly name: string
	readonly draft: Draft
	/** The synced row; none for "Current", "All" and the fallbacks. */
	readonly row: ViewRow | null
	readonly look: ViewLook
}

/** The tab's key in the view layout. */
export const layoutKeyOf = (tab: ViewTab): string => tab.key ?? CURRENT_KEY

const builtInFallbackTabs: ReadonlyArray<ViewTab> = BUILT_IN_FALLBACK.map((view) => ({
	key: view.key,
	name: view.name,
	draft: { filters: view.filters, sort: { column: "mrr", direction: "desc" }, columns: ALL_DRAFT.columns },
	row: null,
	look: lookOf(view.key, null),
}))

const tabOfRow = (row: ViewRow): ViewTab => ({
	key: row.builtInKey ?? row.id,
	name: row.name,
	draft: { filters: row.filters, sort: row.sort, columns: row.columns },
	row,
	look: lookOf(row.builtInKey ?? row.id, row),
})

/** Every tab, in order: Current, the synced views (or the built-ins until they sync), then All. */
export const viewTabsOf = (views: ReadonlyArray<ViewRow> | null): ReadonlyArray<ViewTab> => [
	{
		key: null,
		name: "Current customers",
		draft: CURRENT_DRAFT,
		row: null,
		look: lookOf(CURRENT_KEY, null),
	},
	...(views === null ? builtInFallbackTabs : views.map(tabOfRow)),
	{ key: ALL_VIEW_KEY, name: "All customers", draft: ALL_DRAFT, row: null, look: lookOf(ALL_KEY, null) },
]

export interface ViewsState {
	readonly view: string | null
	readonly views: ReadonlyArray<ViewRow> | null
	readonly layout: Customers.ViewLayoutDraft | null
}

/** The tabs in my order (the layout's), as the tab bar shows them. */
export const orderedTabsOf = (state: Pick<ViewsState, "views" | "layout">): ReadonlyArray<ViewTab> =>
	arrange(viewTabsOf(state.views), layoutKeyOf, (state.layout ?? Customers.DEFAULT_VIEW_LAYOUT).order)

/** Whether the sidebar shows the tab, and whether it may hide it (one view always stays). */
export const sidebarStateOf = (state: Pick<ViewsState, "views" | "layout">, key: string) => {
	const layout = layoutOf(state.layout)
	const keys = orderedTabsOf(state).map(layoutKeyOf)
	return {
		isShown: sidebarKeysOf(layout, keys).includes(key),
		canHide: canHideFromSidebar(layout, keys, key),
	}
}

/** The tab `?view=` names; an unknown id is "Current". */
export const currentTab = (state: Pick<ViewsState, "view" | "views">): ViewTab => {
	const tabs = viewTabsOf(state.views)
	const [current] = tabs
	return (
		tabs.find((tab) => tab.key !== null && (tab.key === state.view || tab.row?.id === state.view)) ??
		current ?? {
			key: null,
			name: "Current customers",
			draft: CURRENT_DRAFT,
			row: null,
			look: lookOf(CURRENT_KEY, null),
		}
	)
}

export const sameDraft = (left: Draft, right: Draft): boolean =>
	canonicalFilters(left.filters) === canonicalFilters(right.filters) &&
	left.sort.column === right.sort.column &&
	left.sort.direction === right.sort.direction &&
	left.columns.join() === right.columns.join()

/** The current view can take the edits: one's own view, or (admins) a shared or built-in one. */
export const canUpdateView = (tab: ViewTab, viewer: Viewer): boolean =>
	tab.row !== null && (tab.row.ownerUserId === viewer.userId || viewer.isAdmin)

/** The shipped name and draft of a built-in view; none for other views. */
export const builtInDefaultOf = (tab: ViewTab): ViewTab | undefined =>
	builtInFallbackTabs.find((fallback) => fallback.key === tab.row?.builtInKey)

/** An admin-edited built-in view can go back to its shipped name and draft. */
export const canRestoreDefault = (tab: ViewTab, viewer: Viewer): boolean => {
	const fallback = builtInDefaultOf(tab)
	return (
		fallback !== undefined &&
		canUpdateView(tab, viewer) &&
		(fallback.name !== tab.name || !sameDraft(fallback.draft, tab.draft))
	)
}

/** Built-in views stay; one's own personal view (or, for admins, a shared one) can go. */
export const canDeleteView = (tab: ViewTab, viewer: Viewer): boolean =>
	tab.row !== null && tab.row.builtInKey === null && canUpdateView(tab, viewer)

// LIVE QUERY AND ACTIONS

const toViewRow = (view: Customers.SavedView): ViewRow => ({
	id: view.id,
	name: view.name,
	builtInKey: view.builtInKey,
	ownerUserId: view.ownerUserId,
	position: view.position,
	filters: view.filters,
	sort: view.sort,
	columns: view.columns,
	icon: view.icon,
	color: view.color,
})

interface ViewCreate {
	readonly organizationId: OrganizationId
	readonly userId: UserId
	readonly view: Customers.ViewDraft
	readonly isShared: boolean
	readonly position: number
}

/** The saved views over one client's collections. */
export const makeViewData = (data: CustomersData) => {
	const { customerSavedViewCollection } = data.collections
	const withCustomersSource = withCustomersSourceIn(data)

	/** Shared views (built-ins included) and `userId`'s own, in tab order. */
	const viewRowsStream = <Message>(
		organizationId: OrganizationId,
		userId: UserId,
		toMessage: (views: ReadonlyArray<ViewRow>) => Message,
	): Stream.Stream<Message> =>
		withCustomersSource(
			organizationId,
			liveQueryStream<Customers.SavedView, Message>(
				(q) =>
					q
						.from({ view: customerSavedViewCollection })
						.where(({ view }) =>
							and(
								eq(view.organizationId, organizationId),
								isNull(view.deletedAt),
								or(isNull(view.ownerUserId), eq(view.ownerUserId, userId)),
							),
						)
						.orderBy(({ view }) => view.position, "asc"),
				(rows) => toMessage(rows.map(toViewRow)),
			),
		)

	const createView = optimisticAction({
		collections: [customerSavedViewCollection],
		onMutate: (props: ViewCreate & { readonly viewId: CustomerSavedViewId; readonly at: Date }) => {
			customerSavedViewCollection.insert({
				id: props.viewId,
				organizationId: props.organizationId,
				name: props.view.name,
				ownerUserId: props.isShared ? null : props.userId,
				builtInKey: null,
				filters: props.view.filters,
				sort: props.view.sort,
				columns: [...props.view.columns],
				position: props.position,
				icon: props.view.icon ?? null,
				color: props.view.color ?? null,
				createdBy: props.userId,
				createdAt: props.at,
				updatedAt: props.at,
				deletedAt: null,
			})
			return { viewId: props.viewId }
		},
		mutate: (props) =>
			Effect.gen(function* () {
				const client = yield* HazelRpc
				const result = yield* client("customers.view.create", {
					organizationId: props.organizationId,
					id: props.viewId,
					view: props.view,
					shared: props.isShared,
				})
				return { data: result.data, transactionId: result.transactionId }
			}),
	})

	/** A new personal (or, for admins, shared) view; answers its id. */
	const createViewAction = (props: ViewCreate) =>
		Effect.gen(function* () {
			const viewId = CustomerSavedViewId.make(crypto.randomUUID())
			const at = new Date(yield* Clock.currentTimeMillis)
			yield* createView({ ...props, viewId, at })
			return viewId
		})

	/** Replaces the view's name, filters, sort and columns. */
	const updateViewAction = optimisticAction({
		collections: [customerSavedViewCollection],
		onMutate: (props: {
			readonly organizationId: OrganizationId
			readonly viewId: CustomerSavedViewId
			readonly view: Customers.ViewDraft
		}) => {
			customerSavedViewCollection.update(props.viewId, (view) => {
				Object.assign(view, { ...props.view, columns: [...props.view.columns] })
			})
			return { viewId: props.viewId }
		},
		mutate: (props) =>
			Effect.gen(function* () {
				const client = yield* HazelRpc
				const result = yield* client("customers.view.update", {
					organizationId: props.organizationId,
					viewId: props.viewId,
					view: props.view,
				})
				return { data: result.data, transactionId: result.transactionId }
			}),
	})

	const deleteViewAction = optimisticAction({
		collections: [customerSavedViewCollection],
		onMutate: (props: {
			readonly organizationId: OrganizationId
			readonly viewId: CustomerSavedViewId
		}) => {
			customerSavedViewCollection.delete(props.viewId)
			return { viewId: props.viewId }
		},
		mutate: (props) =>
			Effect.gen(function* () {
				const client = yield* HazelRpc
				const result = yield* client("customers.view.delete", {
					organizationId: props.organizationId,
					viewId: props.viewId,
				})
				return { data: result, transactionId: result.transactionId }
			}),
	})

	return { viewRowsStream, createViewAction, updateViewAction, deleteViewAction }
}

// CSV

interface CsvContext {
	readonly membersById: ReadonlyMap<string, MemberRow>
	readonly nowMs: number
}

/** A column's text for the CSV export. */
export const csvValue = (column: Customers.ListColumn, account: AccountRow, context: CsvContext): string =>
	Match.value(column).pipe(
		Match.when("name", () => account.name),
		Match.when("owner", () =>
			account.ownerUserId === null ? "" : (context.membersById.get(account.ownerUserId)?.name ?? ""),
		),
		Match.when("stage", () => STAGE_LABEL[account.lifecycleStage]),
		Match.when("plan", () => account.planName ?? ""),
		Match.when("mrr", () => formatMajor(account.mrrMinor, account.currency)),
		Match.when("active_users_30d", () => String(account.activeUsers30d)),
		Match.when("usage_trend", () =>
			account.activeUsersTrendPct === null ? "" : `${Math.round(account.activeUsersTrendPct)}%`,
		),
		Match.when("last_active", () =>
			account.lastActiveAtMs === null ? "" : new Date(account.lastActiveAtMs).toISOString(),
		),
		Match.when("open_signals", () =>
			String(
				account.openRiskHigh +
					account.openRiskMedium +
					account.openRiskLow +
					account.openOpportunities,
			),
		),
		Match.when("customer_since", () => new Date(account.firstSeenAtMs).toISOString().slice(0, 10)),
		Match.when("tags", () => account.tags.join("; ")),
		Match.when("industry", () => industryOf(account) ?? ""),
		Match.when("company_size", () => {
			const range = employeeRangeOf(account)
			return range === null ? "" : Customers.EMPLOYEE_RANGE_LABEL[range]
		}),
		Match.when("headquarters", () =>
			account.company === null ? "" : (headquartersLabel(account.company) ?? ""),
		),
		Match.when("funding", () => {
			const stage = fundingOf(account)
			return stage === null ? "" : fundingStageLabel(stage)
		}),
		Match.exhaustive,
	)

/** A spreadsheet runs a cell starting with one of these as a formula; plain numbers stay numbers. */
const FORMULA_START = /^[=+\-@\t\r]/
const NUMBER = /^-?\d+(\.\d+)?%?$/

const escapeCsv = (raw: string) => {
	const value = FORMULA_START.test(raw) && !NUMBER.test(raw) ? `'${raw}` : raw
	return /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
}

/** The rows as CSV, one column per shown column (plus the domain and environment after the name). */
export const toCsv = (
	accounts: ReadonlyArray<AccountRow>,
	columns: ReadonlyArray<Customers.ListColumn>,
	context: CsvContext,
): string => {
	const header = columns.flatMap((column) =>
		column === "name" ? ["Customer", "Domain", "Environment"] : [COLUMN_LABEL[column]],
	)
	const rows = accounts.map((account) =>
		columns.flatMap((column) =>
			column === "name"
				? [account.name, account.domain ?? "", account.environment ?? ""]
				: [csvValue(column, account, context)],
		),
	)
	return [header, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\n")
}
