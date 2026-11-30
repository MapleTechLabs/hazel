// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * `/:org/customers/list?view=`, the customers list (`docs/customers/spec.md` §3): saved-view tabs over the
 * synced accounts (drag to reorder, the view menu, save and delete), the controls (search, filters, sort,
 * columns), the table with its sparklines and row pages, bulk actions (owner, tag, export) and the keyboard.
 * A view's filters, sort and columns load into `draft`; editing the draft offers "Save view".
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { HazelRpc } from "@hazel/client-data"
import * as Customers from "@hazel/domain/customers"
import { MAX_VIEWS } from "@hazel/domain/customers"
import {
	CustomerAccountId,
	CustomerSavedViewId,
	CustomerViewLayoutId,
	OrganizationId,
	UserId,
} from "@hazel/schema"
import { type Content, Hazel, TextField } from "@hazel/ui/vocabulary/index"
import { Context, Duration, Effect, Layer, Match, Schema, Stream } from "effect"
import { Navigate, ShowToast } from "../../../app/requests"
import { withData } from "../../../app/live"
import { Session } from "../../../app/session"
import {
	CommonReason,
	commonCopy,
	copyOf,
	errorToast,
	reasonOf,
	successToast,
} from "../../../modals/feedback"
import { modalServices } from "../../../modals/services"
import { BULK_BATCH, makeCustomerActions } from "../../data/actions"
import { formatCount, formatMoney, formatRelative } from "../../data/format"
import { namesLabel, PROVIDER_ORDER, sourceLabel, startingSource } from "../../data/providers"
import { AccountRow, makeCustomerQueries, MemberRow, ViewLayoutRow } from "../../data/queries"
import { layoutOf, makeViewLayoutActions, moveKey, withSidebar } from "../../data/view-layout"
import { ListControls, ListControlsEvents } from "../../list/ListControls"
import { listRows, nextSort, shownColumns } from "../../list/columns"
import {
	activeFields,
	chipOf,
	clearField,
	countMatching,
	FilterField,
	type Viewer,
	withSearch,
} from "../../list/filters"
import { listTable, ROW_PAGE } from "../../list/table"
import {
	ALL_VIEW_KEY,
	builtInDefaultOf,
	canDeleteView,
	canRestoreDefault,
	canUpdateView,
	currentTab,
	Draft,
	layoutKeyOf,
	makeViewData,
	orderedTabsOf,
	sameDraft,
	sidebarStateOf,
	toCsv,
	ViewRow,
	viewTabsOf,
} from "../../list/views"
import { type KeyTable, queueKeys } from "../../queue/keys"
import { connectCard } from "../../ui/connect-card"
import { viewTabs } from "../../ui/filter-bar"
import { type ViewLook } from "../../ui/view-look"

// PLATFORM

/** Saves a text file for the person (the web: a download through a temporary link). */
export class SaveTextFile extends Context.Service<
	SaveTextFile,
	{
		readonly save: (file: {
			readonly filename: string
			readonly text: string
			readonly type: string
		}) => Effect.Effect<void>
	}
>()("hazel/customers/SaveTextFile") {}

// KEYS

export const ListKey = Schema.Literals(["next", "previous", "open", "select", "search", "escape"])
export type ListKey = typeof ListKey.Type

export const LIST_KEYS: KeyTable<ListKey> = {
	keys: new Map<string, ListKey>([
		["j", "next"],
		["ArrowDown", "next"],
		["k", "previous"],
		["ArrowUp", "previous"],
		["Enter", "open"],
		["x", "select"],
		["/", "search"],
		["Escape", "escape"],
	]),
	repeatable: new Set(["next", "previous"]),
	pressable: new Set(["open"]),
}

// MODEL

export const ListProps = Schema.Struct({
	session: Session,
	/** `?view=`: a built-in key, a saved view's id or `all`; null is "Current customers". */
	view: Schema.NullOr(Schema.String),
	nowMs: Schema.Finite,
	isMobile: Schema.Boolean,
})
export type ListProps = typeof ListProps.Type

export const SaveForm = Schema.Struct({
	/** "edit": the current view's name and look instead of a new view. */
	mode: Schema.Literals(["create", "edit"]),
	name: TextField.State,
	icon: Schema.NullOr(Customers.ViewIcon),
	color: Schema.NullOr(Customers.ViewColor),
	isShared: Schema.Boolean,
})
export type SaveForm = typeof SaveForm.Type

export const ListModel = Schema.Struct({
	/** The view the draft was loaded from (follows the `view` prop). */
	view: Schema.NullOr(Schema.String),
	draft: Draft,
	/** Typing narrows the table but is not part of a view. */
	search: Schema.String,
	accounts: Schema.NullOr(Schema.Array(AccountRow)),
	views: Schema.NullOr(Schema.Array(ViewRow)),
	layout: Schema.NullOr(Customers.ViewLayoutDraft),
	layoutId: Schema.NullOr(CustomerViewLayoutId),
	members: Schema.Array(MemberRow),
	connectedProviders: Schema.NullOr(Schema.Array(Customers.CustomerProvider)),
	lastComputedAtMs: Schema.NullOr(Schema.Finite),
	reportingCurrency: Schema.String,
	/** 30 days of daily active users per account (`customers.sparklines`). */
	sparklines: Schema.Record(Schema.String, Schema.Array(Schema.Finite)),
	/** Accounts whose sparkline was asked for (answered or not), so none is asked twice. */
	requestedSparklines: Schema.Array(Schema.String),
	selected: Schema.Array(CustomerAccountId),
	rowLimit: Schema.Int,
	focusedId: Schema.NullOr(CustomerAccountId),
	isTagOpen: Schema.Boolean,
	tagInput: TextField.State,
	saveForm: Schema.NullOr(SaveForm),
	isDeleteOpen: Schema.Boolean,
})
export type ListModel = typeof ListModel.Type

/** Saving, renaming or deleting a view: it is gone, the store refuses it (a built-in), or a common reason. */
export const ViewFailure = Schema.Union([Schema.Literals(["NotFound", "Refused"]), CommonReason])
export type ViewFailure = typeof ViewFailure.Type
export const ViewAction = Schema.Literals(["create", "update", "delete"])
export type ViewAction = typeof ViewAction.Type
export const BulkAction = Schema.Literals(["owner", "tag"])
export type BulkAction = typeof BulkAction.Type

export const ListMessage = UiSchema.TaggedEnum({
	ChangedView: { view: Schema.NullOr(Schema.String) },
	UpdatedAccounts: { accounts: Schema.Array(AccountRow) },
	UpdatedViews: { views: Schema.Array(ViewRow) },
	UpdatedViewLayout: { layout: Schema.NullOr(ViewLayoutRow) },
	UpdatedMembers: { members: Schema.Array(MemberRow) },
	UpdatedConnectedProviders: { providers: Schema.Array(Customers.CustomerProvider) },
	UpdatedSettings: { lastComputedAtMs: Schema.NullOr(Schema.Finite), reportingCurrency: Schema.String },

	PickedTab: { id: Schema.String },
	MovedTab: { id: Schema.String, before: Schema.NullOr(Schema.String) },
	CompletedSaveLayout: {},
	FailedSaveLayout: { reason: CommonReason },

	Controls: { event: ListControlsEvents },
	ClickedSortHeader: { column: Customers.ListColumn },
	ClearedFilter: { field: FilterField },
	ClearedFilters: {},

	SelectedViewMenu: { id: Schema.String },
	PressedSaveView: {},
	DismissedSave: {},
	ChangedSaveName: { payload: TextField.ChangePayload },
	PickedSaveIcon: { selected: Schema.Array(Schema.String) },
	PickedSaveColor: { selected: Schema.Array(Schema.String) },
	ToggledSaveShared: { checked: Schema.Boolean },
	SubmittedSave: {},
	DismissedDelete: {},
	PressedConfirmDeleteView: {},
	SucceededViewAction: { action: ViewAction, viewId: CustomerSavedViewId },
	FailedViewAction: { action: ViewAction, reason: ViewFailure },

	ToggledRow: { accountId: CustomerAccountId, isSelected: Schema.Boolean },
	ToggledAllRows: { isSelected: Schema.Boolean },
	PressedSelectAll: {},
	ClearedSelection: {},
	SelectedOwner: { id: Schema.String },
	PressedAddTag: {},
	DismissedTag: {},
	ChangedTagInput: { payload: TextField.ChangePayload },
	SubmittedTag: { tag: Schema.String },
	SucceededBulkUpdate: { action: BulkAction, count: Schema.Int, label: Schema.String },
	/** `isBatched`: over one call's limit, so the batches before the failing one are already saved. */
	FailedBulkUpdate: { action: BulkAction, reason: CommonReason, isBatched: Schema.Boolean },
	PressedExport: { scope: Schema.Literals(["all", "selected"]) },
	CompletedExport: {},

	PressedShowMoreRows: {},
	PressedRow: { accountId: CustomerAccountId },
	PressedListKey: { key: ListKey },
	PressedConnect: { provider: Customers.CustomerProvider },
	PressedDataSources: {},

	SucceededFetchSparklines: { sparklines: Schema.Array(Customers.Sparkline) },
	FailedFetchSparklines: { accountIds: Schema.Array(CustomerAccountId) },
	ElapsedSparklineRetry: { accountIds: Schema.Array(CustomerAccountId) },
})
export type ListMessage = typeof ListMessage.Type
const M = ListMessage

// COMMANDS

/** At most this many accounts per `customers.sparklines` call (the RPC's limit). */
export const SPARKLINE_BATCH = 200
const SPARKLINE_DAYS = 30
const SPARKLINE_RETRY = Duration.seconds(30)

const rpcCall = <A, E>(call: (rpc: HazelRpc["Service"]) => Effect.Effect<A, E, never>) =>
	Effect.flatMap(Effect.service(HazelRpc), call)

const tagOf = (error: unknown): string | undefined =>
	typeof error === "object" && error !== null && "_tag" in error ? String(error._tag) : undefined

export class FetchSparklines extends Command.Service<FetchSparklines>()("hazel/list/FetchSparklines", {
	args: { organizationId: OrganizationId, accountIds: Schema.Array(CustomerAccountId) },
	success: ListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			modalServices,
			({ run }) =>
				({ organizationId, accountIds }) =>
					run(
						rpcCall((rpc) =>
							rpc("customers.sparklines", {
								organizationId,
								accountIds,
								metricKey: "active_users",
								days: SPARKLINE_DAYS,
							}),
						),
					).pipe(
						Effect.match({
							onSuccess: ({ sparklines }) => M.SucceededFetchSparklines({ sparklines }),
							onFailure: () => M.FailedFetchSparklines({ accountIds }),
						}),
					),
		),
	)
}

/** Failed sparklines are asked for again after a while, not on each key or sync that renders their rows. */
export class WaitBeforeSparklineRetry extends Command.Service<WaitBeforeSparklineRetry>()(
	"hazel/list/WaitBeforeSparklineRetry",
	{ args: { accountIds: Schema.Array(CustomerAccountId) }, success: ListMessage },
) {
	static readonly layer = this.toLayer(
		Effect.succeed(({ accountIds }) =>
			Effect.sleep(SPARKLINE_RETRY).pipe(Effect.as(M.ElapsedSparklineRetry({ accountIds }))),
		),
	)
}

/** My tab order and sidebar choice; the sidebar shows it too. */
export class SaveLayout extends Command.Service<SaveLayout>()("hazel/list/SaveLayout", {
	args: {
		organizationId: OrganizationId,
		userId: UserId,
		layoutId: Schema.NullOr(CustomerViewLayoutId),
		layout: Customers.ViewLayoutDraft,
	},
	success: ListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(modalServices, ({ data, run }) => {
			const { saveLayoutAction } = makeViewLayoutActions(data)
			return (args) =>
				run(saveLayoutAction(args)).pipe(
					Effect.match({
						onSuccess: () => M.CompletedSaveLayout(),
						onFailure: (error) => M.FailedSaveLayout({ reason: reasonOf(error) }),
					}),
				)
		}),
	)
}

const viewFailureOf = (action: ViewAction, error: unknown): ViewFailure =>
	Match.value(tagOf(error)).pipe(
		Match.when("CustomersNotFoundError", (): ViewFailure => "NotFound"),
		// Over `MAX_VIEWS` on create; a built-in on delete.
		Match.when("CustomersInvalidRequestError", (): ViewFailure =>
			action === "update" ? reasonOf(error) : "Refused",
		),
		Match.orElse(() => reasonOf(error)),
	)

export class CreateView extends Command.Service<CreateView>()("hazel/list/CreateView", {
	args: {
		organizationId: OrganizationId,
		userId: UserId,
		view: Customers.ViewDraft,
		isShared: Schema.Boolean,
		position: Schema.Finite,
	},
	success: ListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(modalServices, ({ data, run }) => {
			const { createViewAction } = makeViewData(data)
			return (args) =>
				run(createViewAction(args)).pipe(
					Effect.match({
						onSuccess: (viewId) => M.SucceededViewAction({ action: "create", viewId }),
						onFailure: (error) =>
							M.FailedViewAction({ action: "create", reason: viewFailureOf("create", error) }),
					}),
				)
		}),
	)
}

export class UpdateView extends Command.Service<UpdateView>()("hazel/list/UpdateView", {
	args: { organizationId: OrganizationId, viewId: CustomerSavedViewId, view: Customers.ViewDraft },
	success: ListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(modalServices, ({ data, run }) => {
			const { updateViewAction } = makeViewData(data)
			return (args) =>
				run(updateViewAction(args)).pipe(
					Effect.match({
						onSuccess: () => M.SucceededViewAction({ action: "update", viewId: args.viewId }),
						onFailure: (error) =>
							M.FailedViewAction({ action: "update", reason: viewFailureOf("update", error) }),
					}),
				)
		}),
	)
}

export class DeleteView extends Command.Service<DeleteView>()("hazel/list/DeleteView", {
	args: { organizationId: OrganizationId, viewId: CustomerSavedViewId },
	success: ListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(modalServices, ({ data, run }) => {
			const { deleteViewAction } = makeViewData(data)
			return (args) =>
				run(deleteViewAction(args)).pipe(
					Effect.match({
						onSuccess: () => M.SucceededViewAction({ action: "delete", viewId: args.viewId }),
						onFailure: (error) =>
							M.FailedViewAction({ action: "delete", reason: viewFailureOf("delete", error) }),
					}),
				)
		}),
	)
}

/** `ownerUserId` (with `label` naming them for the toast) or `tag`; one at a time. */
export class BulkUpdate extends Command.Service<BulkUpdate>()("hazel/list/BulkUpdate", {
	args: {
		organizationId: OrganizationId,
		accountIds: Schema.Array(CustomerAccountId),
		action: BulkAction,
		ownerUserId: Schema.optionalKey(Schema.NullOr(UserId)),
		tag: Schema.optionalKey(Schema.String),
		label: Schema.String,
	},
	success: ListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(modalServices, ({ data, run }) => {
			const { bulkUpdateAccountsAction } = makeCustomerActions(data)
			return ({ action, label, tag, ownerUserId, ...args }) => {
				const isBatched = args.accountIds.length > BULK_BATCH
				const change = tag === undefined ? { ownerUserId: ownerUserId ?? null } : { addTags: [tag] }
				return run(bulkUpdateAccountsAction({ ...args, ...change })).pipe(
					Effect.match({
						onSuccess: ({ data: result }) =>
							M.SucceededBulkUpdate({ action, count: result.updated, label }),
						// Over the per-call limit reads as unexpected: the list never sends that many.
						onFailure: (error) =>
							M.FailedBulkUpdate({
								action,
								reason:
									tagOf(error) === "CustomersInvalidRequestError"
										? "Unexpected"
										: reasonOf(error),
								isBatched,
							}),
					}),
				)
			}
		}),
	)
}

/** Downloads the CSV through the platform's `SaveTextFile`. */
export class ExportCsv extends Command.Service<ExportCsv>()("hazel/list/ExportCsv", {
	args: { filename: Schema.String, csv: Schema.String },
	success: ListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(SaveTextFile),
			(files) =>
				({ filename, csv }) =>
					files
						.save({ filename, text: csv, type: "text/csv;charset=utf-8" })
						.pipe(Effect.as(M.CompletedExport())),
		),
	)
}

// SELECTORS

const viewerOf = (props: ListProps): Viewer => ({
	userId: props.session.user?.id ?? null,
	nowMs: props.nowMs,
	isAdmin: props.session.member?.role === "admin" || props.session.member?.role === "owner",
})

/** Remembers the last result: the update and the view ask for the same derived rows many times. */
const memoLast = <A>() => {
	let last: { readonly inputs: ReadonlyArray<unknown>; readonly value: A } | null = null
	return (inputs: ReadonlyArray<unknown>, compute: () => A): A => {
		if (last !== null && inputs.every((input, index) => Object.is(input, last?.inputs[index])))
			return last.value
		const value = compute()
		last = { inputs, value }
		return value
	}
}

const visibleMemo = memoLast<ReadonlyArray<AccountRow>>()

/** The rows the table shows, in order: sorted, then each customer's environments kept together. */
export const visibleAccounts = (model: ListModel, viewer: Viewer): ReadonlyArray<AccountRow> =>
	visibleMemo(
		[
			model.accounts,
			model.draft.filters,
			model.draft.sort,
			model.search,
			model.members,
			viewer.userId,
			viewer.nowMs,
		],
		() =>
			listRows(
				model.accounts ?? [],
				withSearch(model.draft.filters, model.search),
				model.draft.sort,
				model.members,
				viewer,
			),
	)

const isEdited = (model: ListModel): boolean => !sameDraft(model.draft, currentTab(model).draft)

/** The selection and the keyboard cursor without the rows the list no longer shows. */
const keepVisibleSelection = (model: ListModel, viewer: Viewer): ListModel => {
	if (model.selected.length === 0 && model.focusedId === null) return model
	const visible = new Set<string>(visibleAccounts(model, viewer).map((account) => account.id))
	const selected = model.selected.filter((id) => visible.has(id))
	const focusedId = model.focusedId !== null && visible.has(model.focusedId) ? model.focusedId : null
	return selected.length === model.selected.length && focusedId === model.focusedId
		? model
		: { ...model, selected, focusedId }
}

/** The next rendered accounts (by display order) whose sparkline was not asked for yet. */
const missingSparklines = (model: ListModel, viewer: Viewer): ReadonlyArray<CustomerAccountId> => {
	const requested = new Set(model.requestedSparklines)
	return visibleAccounts(model, viewer)
		.slice(0, model.rowLimit)
		.filter((account) => !requested.has(account.id))
		.slice(0, SPARKLINE_BATCH)
		.map((account) => account.id)
}

// UPDATE

const ListDef = Hazel.component({
	name: "CustomersListPage",
	props: ListProps,
	model: ListModel,
	message: ListMessage,
})

type H = Parameters<Parameters<typeof ListDef.make>[0]["view"]>[0]
type Update = Component.Update<ListModel, ListMessage, never, ListProps>
/** The Commands the update helpers below run. */
type HelperCommand =
	| ReturnType<typeof FetchSparklines.make>
	| ReturnType<typeof SaveLayout.make>
	| ReturnType<typeof CreateView.make>
	| ReturnType<typeof UpdateView.make>
	| ReturnType<typeof BulkUpdate.make>
	| ReturnType<typeof ExportCsv.make>
	| ReturnType<typeof Navigate.make>
type Step = ListModel | Component.Step<ListModel, ListMessage, never, Command.Requirements<HelperCommand>>

const toast = (copy: Parameters<typeof errorToast>[0]) => ShowToast.make({ toast: errorToast(copy) })

/** Asks for the next batch of sparklines the table shows but does not have. */
const withSparklines = ($: Update, model: ListModel): Step => {
	const organizationId = $.props.session.organization?.id
	const accountIds = missingSparklines(model, viewerOf($.props))
	if (organizationId === undefined || accountIds.length === 0) return $.set(model)
	return $.set({ ...model, requestedSparklines: [...model.requestedSparklines, ...accountIds] }).run(
		FetchSparklines.make({ organizationId, accountIds }),
	)
}

/** Other rows show: back to the first page of them, and the selection keeps only what still shows. */
const withRows = ($: Update, model: ListModel): Step =>
	withSparklines($, keepVisibleSelection({ ...model, rowLimit: ROW_PAGE }, viewerOf($.props)))

const withDraft = ($: Update, change: (draft: Draft) => Draft): Step =>
	withRows($, { ...$.model, draft: change($.model.draft) })

const navigateToView = ($: Update, key: string | null): Step => {
	const orgSlug = $.props.session.orgSlug
	if (orgSlug === null) return $.model
	const href = `/${orgSlug}/customers/list${key === null ? "" : `?view=${encodeURIComponent(key)}`}`
	return $.run(Navigate.make({ href, replace: false }))
}

/** `look` absent: the view keeps its own. */
const viewDraftOf = (name: string, draft: Draft, look?: ViewLook): Customers.ViewDraft => {
	const base = { name, filters: draft.filters, sort: draft.sort, columns: shownColumns(draft.columns) }
	return look === undefined ? base : { ...base, icon: look.icon, color: look.color }
}

const openSave = ($: Update, mode: "create" | "edit"): Step => {
	const tab = currentTab($.model)
	const look = mode === "edit" ? tab.look : { icon: null, color: null }
	return $.evolve({
		saveForm: () => ({
			mode,
			name: TextField.set(TextField.empty, mode === "edit" ? tab.name : ""),
			icon: look.icon,
			color: look.color,
			isShared: false,
		}),
	})
}

const submitSave = ($: Update): Step => {
	const form = $.model.saveForm
	const organizationId = $.props.session.organization?.id
	const userId = $.props.session.user?.id
	const name = form?.name.text.trim() ?? ""
	if (form === null || name === "" || organizationId === undefined || userId === undefined) return $.model
	const tab = currentTab($.model)
	const look = { icon: form.icon, color: form.color }
	const closed = $.evolve({ saveForm: () => null })
	if (form.mode === "edit" && tab.row !== null)
		return closed.run(
			UpdateView.make({ organizationId, viewId: tab.row.id, view: viewDraftOf(name, tab.draft, look) }),
		)
	const position = Math.max(0, ...($.model.views ?? []).map((view) => view.position)) + 1
	return closed.run(
		CreateView.make({
			organizationId,
			userId,
			view: viewDraftOf(name, $.model.draft, look),
			isShared: form.isShared && viewerOf($.props).isAdmin,
			position,
		}),
	)
}

/** The layout shown at once and saved (the sidebar follows through the synced row). */
const withLayout = ($: Update, model: ListModel, layout: Customers.ViewLayoutDraft): Step => {
	const organizationId = $.props.session.organization?.id
	const userId = $.props.session.user?.id
	if (organizationId === undefined || userId === undefined) return $.set(model)
	return $.set({ ...model, layout }).run(
		SaveLayout.make({ organizationId, userId, layoutId: model.layoutId, layout }),
	)
}

const onViewMenu = ($: Update, key: string): Step => {
	const tab = currentTab($.model)
	const organizationId = $.props.session.organization?.id
	const viewer = viewerOf($.props)
	return Match.value(key).pipe(
		Match.when("save", () =>
			tab.row === null || organizationId === undefined || !canUpdateView(tab, viewer)
				? $.model
				: $.run(
						UpdateView.make({
							organizationId,
							viewId: tab.row.id,
							view: viewDraftOf(tab.name, $.model.draft),
						}),
					),
		),
		Match.when("save_as", () => openSave($, "create")),
		Match.when("edit", () => openSave($, "edit")),
		Match.when("sidebar", () => {
			const layoutKey = layoutKeyOf(tab)
			const { isShown, canHide } = sidebarStateOf($.model, layoutKey)
			return isShown && !canHide
				? $.model
				: withLayout($, $.model, withSidebar(layoutOf($.model.layout), layoutKey, !isShown))
		}),
		Match.when("reset", () => withDraft($, () => tab.draft)),
		Match.when("restore_default", () => {
			const fallback = builtInDefaultOf(tab)
			if (tab.row === null || fallback === undefined || organizationId === undefined) return $.model
			const viewId = tab.row.id
			// Its shipped look is no look of its own.
			const update = UpdateView.make({
				organizationId,
				viewId,
				view: viewDraftOf(fallback.name, fallback.draft, { icon: null, color: null }),
			})
			const next = withDraft($, () => fallback.draft)
			return "run" in next ? next.run(update) : $.set(next).run(update)
		}),
		Match.when("delete", () =>
			canDeleteView(tab, viewer) ? $.evolve({ isDeleteOpen: () => true }) : $.model,
		),
		Match.orElse(() => $.model),
	)
}

const patchAccounts = (
	model: ListModel,
	accountIds: ReadonlyArray<CustomerAccountId>,
	patch: (account: AccountRow) => AccountRow,
) => {
	const ids = new Set<string>(accountIds)
	return {
		...model,
		accounts: model.accounts?.map((account) => (ids.has(account.id) ? patch(account) : account)) ?? null,
	}
}

const OWNER_ME = "me"
const OWNER_NONE = "none"
const OWNER_USER = "user:"

const assignOwner = ($: Update, key: string): Step => {
	const organizationId = $.props.session.organization?.id
	const userId = $.props.session.user?.id
	const { model } = $
	if (organizationId === undefined || userId === undefined || model.selected.length === 0) return model
	const member = model.members.find((entry) => `${OWNER_USER}${entry.id}` === key)
	const owner =
		key === OWNER_ME
			? { id: userId, label: "you" }
			: key === OWNER_NONE
				? { id: null, label: "nobody" }
				: member === undefined
					? undefined
					: { id: member.id, label: member.name }
	if (owner === undefined) return model
	return $.set(
		patchAccounts(model, model.selected, (account) => ({ ...account, ownerUserId: owner.id })),
	).run(
		BulkUpdate.make({
			organizationId,
			accountIds: model.selected,
			action: "owner",
			ownerUserId: owner.id,
			label: owner.label,
		}),
	)
}

const addTag = ($: Update, raw: string): Step => {
	const organizationId = $.props.session.organization?.id
	const tag = raw.trim()
	const closed: ListModel = { ...$.model, tagInput: TextField.set($.model.tagInput, ""), isTagOpen: false }
	if (organizationId === undefined || tag === "" || closed.selected.length === 0) return $.set(closed)
	return $.set(
		patchAccounts(closed, closed.selected, (account) => ({
			...account,
			tags: account.tags.includes(tag) ? account.tags : [...account.tags, tag],
		})),
	).run(BulkUpdate.make({ organizationId, accountIds: closed.selected, action: "tag", tag, label: tag }))
}

const exportCsv = ($: Update, scope: "all" | "selected"): Step => {
	const viewer = viewerOf($.props)
	const selected = new Set<string>($.model.selected)
	const rows = visibleAccounts($.model, viewer).filter(
		(account) => scope === "all" || selected.has(account.id),
	)
	const csv = toCsv(rows, shownColumns($.model.draft.columns), {
		membersById: new Map($.model.members.map((member) => [member.id, member])),
		nowMs: $.props.nowMs,
	})
	const day = new Date($.props.nowMs).toISOString().slice(0, 10)
	return $.run(ExportCsv.make({ filename: `customers-${day}.csv`, csv }))
}

const openCustomer = ($: Update, accountId: CustomerAccountId): Step =>
	$.props.session.orgSlug === null
		? $.model
		: $.run(Navigate.make({ href: `/${$.props.session.orgSlug}/customers/${accountId}`, replace: false }))

const toggleSelected = (model: ListModel, accountId: CustomerAccountId, isSelected: boolean): ListModel => ({
	...model,
	selected: isSelected
		? model.selected.includes(accountId)
			? model.selected
			: [...model.selected, accountId]
		: model.selected.filter((id) => id !== accountId),
})

const move = ($: Update, step: 1 | -1): Step => {
	const { model } = $
	const ids = visibleAccounts(model, viewerOf($.props)).map((account) => account.id)
	if (ids.length === 0) return model
	const index = model.focusedId === null ? -1 : ids.indexOf(model.focusedId)
	const next = index < 0 ? 0 : Math.min(ids.length - 1, Math.max(0, index + step))
	// The cursor walking past the rendered rows renders the next page.
	const moved: ListModel = {
		...model,
		focusedId: ids[next] ?? null,
		rowLimit: next < model.rowLimit ? model.rowLimit : model.rowLimit + ROW_PAGE,
	}
	return step === 1 ? withSparklines($, moved) : $.set(moved)
}

const onKey = ($: Update, key: ListKey): Step =>
	Match.value(key).pipe(
		// HAZEL-GAP(pk2-current-row-scroll): today the j/k row scrolls into view.
		Match.when("next", () => move($, 1)),
		Match.when("previous", () => move($, -1)),
		Match.when("open", () => ($.model.focusedId === null ? $.model : openCustomer($, $.model.focusedId))),
		Match.when("select", () =>
			$.model.focusedId === null
				? $.model
				: $.set(
						toggleSelected(
							$.model,
							$.model.focusedId,
							!$.model.selected.includes($.model.focusedId),
						),
					),
		),
		// HAZEL-GAP(pk4b-search-key): `/` focuses the controls' search, a child's field the page cannot reach.
		Match.when("search", () => $.model),
		Match.when("escape", () =>
			$.model.selected.length > 0
				? $.evolve({ selected: () => [] })
				: $.evolve({ focusedId: () => null }),
		),
		Match.exhaustive,
	)

const VIEW_VERB = { create: "save", update: "update", delete: "delete" } as const satisfies Record<
	ViewAction,
	string
>
const PARTLY_SAVED = "Part of the selection was saved before it stopped; the list shows which."
const isViewIcon = Schema.is(Customers.ViewIcon)
const isViewColor = Schema.is(Customers.ViewColor)

const init = ({ props }: { readonly props: ListProps }): ListModel => ({
	view: props.view,
	draft: currentTab({ view: props.view, views: null }).draft,
	search: "",
	accounts: null,
	views: null,
	layout: null,
	layoutId: null,
	members: [],
	connectedProviders: null,
	lastComputedAtMs: null,
	reportingCurrency: "USD",
	sparklines: {},
	requestedSparklines: [],
	selected: [],
	rowLimit: ROW_PAGE,
	focusedId: null,
	isTagOpen: false,
	tagInput: TextField.empty,
	saveForm: null,
	isDeleteOpen: false,
})

export const ListPageNoDeps = ListDef.make({
	init,
	update: {
		// Another view: its filters, sort and columns replace the draft; the selection goes.
		ChangedView: ($, { view }) =>
			view === $.model.view
				? $.model
				: withRows($, {
						...$.model,
						view,
						draft: currentTab({ view, views: $.model.views }).draft,
						selected: [],
						focusedId: null,
					}),
		UpdatedAccounts: ($, { accounts }) =>
			withSparklines($, keepVisibleSelection({ ...$.model, accounts }, viewerOf($.props))),
		UpdatedViews: ($, { views }) => {
			// Unedited, the draft follows its view (it synced, or someone changed it).
			const wasEdited = isEdited($.model)
			const next = { ...$.model, views }
			return withSparklines($, wasEdited ? next : { ...next, draft: currentTab(next).draft })
		},
		UpdatedViewLayout: ($, { layout }) =>
			$.evolve({
				layout: () => (layout === null ? null : layoutOf(layout)),
				layoutId: () => layout?.id ?? null,
			}),
		UpdatedMembers: ($, { members }) => $.evolve({ members: () => members }),
		UpdatedConnectedProviders: ($, { providers }) => $.evolve({ connectedProviders: () => providers }),
		UpdatedSettings: ($, { lastComputedAtMs, reportingCurrency }) =>
			$.evolve({
				lastComputedAtMs: () => lastComputedAtMs,
				reportingCurrency: () => reportingCurrency,
			}),

		PickedTab: ($, { id }) =>
			navigateToView($, orderedTabsOf($.model).find((tab) => layoutKeyOf(tab) === id)?.key ?? null),
		MovedTab: ($, { id, before }) => {
			const keys = orderedTabsOf($.model).map(layoutKeyOf)
			const without = keys.filter((key) => key !== id)
			const toIndex = before === null ? without.length : Math.max(0, without.indexOf(before))
			return withLayout($, $.model, { ...layoutOf($.model.layout), order: moveKey(keys, id, toIndex) })
		},
		CompletedSaveLayout: ($) => $.model,
		FailedSaveLayout: ($, { reason }) => $.run(toast(commonCopy(reason))),

		Controls: ($, { event }) =>
			ListControlsEvents.match(event, {
				ChangedSearch: ({ value }) => withRows($, { ...$.model, search: value }),
				ClearedFilter: ({ field }) =>
					withDraft($, (draft) => ({ ...draft, filters: clearField(draft.filters, field) })),
				AppliedFilters: ({ filters }) => withDraft($, (draft) => ({ ...draft, filters })),
				ChangedSort: ({ sort }) => withDraft($, (draft) => ({ ...draft, sort })),
				ChangedColumns: ({ columns }) => withDraft($, (draft) => ({ ...draft, columns })),
				ResetColumns: () =>
					withDraft($, (draft) => ({ ...draft, columns: currentTab($.model).draft.columns })),
			}),
		ClickedSortHeader: ($, { column }) =>
			withDraft($, (draft) => ({ ...draft, sort: nextSort(draft.sort, column) })),
		ClearedFilter: ($, { field }) =>
			withDraft($, (draft) => ({ ...draft, filters: clearField(draft.filters, field) })),
		ClearedFilters: ($) =>
			withRows($, { ...$.model, search: "", draft: { ...$.model.draft, filters: {} } }),

		SelectedViewMenu: ($, { id }) => onViewMenu($, id),
		PressedSaveView: ($) => openSave($, "create"),
		DismissedSave: ($) => $.evolve({ saveForm: () => null }),
		ChangedSaveName: ($, { payload }) =>
			$.evolve({
				saveForm: (form) =>
					form === null ? null : { ...form, name: TextField.changed(form.name, payload) },
			}),
		PickedSaveIcon: ($, { selected }) => {
			const icon = selected.find(isViewIcon) ?? null
			return $.evolve({ saveForm: (form) => (form === null ? null : { ...form, icon }) })
		},
		PickedSaveColor: ($, { selected }) => {
			const color = selected.find(isViewColor) ?? null
			return $.evolve({ saveForm: (form) => (form === null ? null : { ...form, color }) })
		},
		ToggledSaveShared: ($, { checked }) =>
			$.evolve({ saveForm: (form) => (form === null ? null : { ...form, isShared: checked }) }),
		SubmittedSave: ($) => submitSave($),
		DismissedDelete: ($) => $.evolve({ isDeleteOpen: () => false }),
		PressedConfirmDeleteView: ($) => {
			const tab = currentTab($.model)
			const organizationId = $.props.session.organization?.id
			if (!$.model.isDeleteOpen || tab.row === null || organizationId === undefined) return $.model
			const closed = $.evolve({ isDeleteOpen: () => false }).run(
				DeleteView.make({ organizationId, viewId: tab.row.id }),
			)
			const orgSlug = $.props.session.orgSlug
			return orgSlug === null
				? closed
				: closed.run(Navigate.make({ href: `/${orgSlug}/customers/list`, replace: false }))
		},
		SucceededViewAction: ($, { action, viewId }) =>
			Match.value(action).pipe(
				Match.when("create", () => navigateToView($, viewId)),
				Match.when("update", () => $.run(ShowToast.make({ toast: successToast("View updated") }))),
				Match.when("delete", () => $.model),
				Match.exhaustive,
			),
		FailedViewAction: ($, { action, reason }) =>
			$.run(
				toast(
					copyOf(reason, {
						NotFound: {
							title: `Couldn't ${VIEW_VERB[action]} the view`,
							description: "It was deleted.",
						},
						Refused: {
							title: `Couldn't ${VIEW_VERB[action]} the view`,
							description:
								action === "create"
									? `There are already ${MAX_VIEWS} views. Delete one first.`
									: "Built-in views cannot be deleted.",
						},
					}),
				),
			),

		ToggledRow: ($, { accountId, isSelected }) => $.set(toggleSelected($.model, accountId, isSelected)),
		ToggledAllRows: ($, { isSelected }) =>
			$.evolve({
				selected: () =>
					isSelected
						? visibleAccounts($.model, viewerOf($.props))
								.slice(0, $.model.rowLimit)
								.map((account) => account.id)
						: [],
			}),
		PressedSelectAll: ($) =>
			$.evolve({
				selected: () => visibleAccounts($.model, viewerOf($.props)).map((account) => account.id),
			}),
		ClearedSelection: ($) => $.evolve({ selected: () => [] }),
		SelectedOwner: ($, { id }) => assignOwner($, id),
		PressedAddTag: ($) => $.evolve({ isTagOpen: (open) => !open }),
		DismissedTag: ($) => $.evolve({ isTagOpen: () => false }),
		ChangedTagInput: ($, { payload }) =>
			$.evolve({ tagInput: (input) => TextField.changed(input, payload) }),
		SubmittedTag: ($, { tag }) => addTag($, tag),
		SucceededBulkUpdate: ($, { action, count, label }) =>
			$.run(
				ShowToast.make({
					toast: successToast(
						action === "owner"
							? `Assigned ${count} customer${count === 1 ? "" : "s"} to ${label}`
							: `Tagged ${count} customer${count === 1 ? "" : "s"} “${label}”`,
					),
				}),
			),
		FailedBulkUpdate: ($, { action, reason, isBatched }) =>
			$.run(
				toast({
					title: action === "owner" ? "Couldn't assign the owner" : "Couldn't add the tag",
					description: isBatched
						? `${commonCopy(reason).title}. ${PARTLY_SAVED}`
						: commonCopy(reason).title,
				}),
			),
		PressedExport: ($, { scope }) => exportCsv($, scope),
		CompletedExport: ($) => $.model,

		PressedShowMoreRows: ($) => withSparklines($, { ...$.model, rowLimit: $.model.rowLimit + ROW_PAGE }),
		PressedRow: ($, { accountId }) => openCustomer($, accountId),
		PressedListKey: ($, { key }) => onKey($, key),
		PressedConnect: ($, { provider }) =>
			$.props.session.orgSlug === null
				? $.model
				: $.run(
						Navigate.make({
							href: `/${$.props.session.orgSlug}/customers/settings/sources/${provider}`,
							replace: false,
						}),
					),
		PressedDataSources: ($) =>
			$.props.session.orgSlug === null
				? $.model
				: $.run(
						Navigate.make({
							href: `/${$.props.session.orgSlug}/customers/settings/sources`,
							replace: false,
						}),
					),

		SucceededFetchSparklines: ($, { sparklines }) => {
			const next = { ...$.model.sparklines }
			for (const entry of sparklines) next[entry.accountId] = entry.values
			return withSparklines($, { ...$.model, sparklines: next })
		},
		// Still counted as asked, so moving through the rows does not ask again; that waits a while.
		FailedFetchSparklines: ($, { accountIds }) => $.run(WaitBeforeSparklineRetry.make({ accountIds })),
		ElapsedSparklineRetry: ($, { accountIds }) => {
			const failed = new Set<string>(accountIds)
			return withSparklines($, {
				...$.model,
				requestedSparklines: $.model.requestedSparklines.filter((id) => !failed.has(id)),
			})
		},
	},
	subscriptions: ({ props, model }) => {
		const organizationId = props.session.organization?.id ?? null
		const userId = props.session.user?.id ?? null
		const live = <A>(
			name: string,
			make: (
				data: Parameters<Parameters<typeof withData>[0]>[0],
				org: OrganizationId,
			) => Stream.Stream<A>,
		) =>
			Subscription.make(name, [organizationId], ([org]) =>
				org === null ? Stream.empty : withData((data) => make(data, org)),
			)
		const own = <A>(
			name: string,
			make: (
				data: Parameters<Parameters<typeof withData>[0]>[0],
				org: OrganizationId,
				user: UserId,
			) => Stream.Stream<A>,
		) =>
			Subscription.make(name, [organizationId, userId], ([org, user]) =>
				org === null || user === null ? Stream.empty : withData((data) => make(data, org, user)),
			)
		const holdsKeyboard = model.saveForm !== null || model.isDeleteOpen || model.isTagOpen
		return [
			Subscription.make("view", [props.view], ([view]) => Stream.make(M.ChangedView({ view }))),
			live("accounts", (data, org) =>
				makeCustomerQueries(data).accountsStream(org, (accounts) => M.UpdatedAccounts({ accounts })),
			),
			own("views", (data, org, user) =>
				makeViewData(data).viewRowsStream(org, user, (views) => M.UpdatedViews({ views })),
			),
			own("viewLayout", (data, org, user) =>
				makeCustomerQueries(data).viewLayoutStream(org, user, (layout) =>
					M.UpdatedViewLayout({ layout }),
				),
			),
			live("members", (data, org) =>
				makeCustomerQueries(data).orgMembersStream(org, (members) => M.UpdatedMembers({ members })),
			),
			live("connections", (data, org) =>
				makeCustomerQueries(data).connectedProvidersStream(org, (providers) =>
					M.UpdatedConnectedProviders({ providers }),
				),
			),
			live("settings", (data, org) =>
				makeCustomerQueries(data).settingsSummaryStream(org, (settings) =>
					M.UpdatedSettings({
						lastComputedAtMs: settings?.lastComputedAtMs ?? null,
						reportingCurrency: settings?.reportingCurrency ?? "USD",
					}),
				),
			),
			// The platform skips keys while typing, or while a dialog or an open menu holds the keyboard.
			queueKeys(model.accounts !== null && !holdsKeyboard, LIST_KEYS, (key) =>
				M.PressedListKey({ key }),
			),
		]
	},
	view: (h, model) => view(h, model),
})

// VIEW

const children = (items: ReadonlyArray<unknown>) => items.filter((item) => item != null) as Array<never>

const VIEW_MENU_LABEL = {
	save: "Save changes to this view",
	save_as: "Save as a new view…",
	edit: "Edit name and icon…",
	reset: "Discard changes",
	restore_default: "Reset to default",
	delete: "Delete view",
} as const

const viewMenuEntries = (model: ListModel, viewer: Viewer): Content.MenuGroups => {
	const tab = currentTab(model)
	const edited = isEdited(model)
	const sidebar = sidebarStateOf(model, layoutKeyOf(tab))
	return [
		{
			entries: [
				{ id: "save", label: VIEW_MENU_LABEL.save, disabled: !edited || !canUpdateView(tab, viewer) },
				{ id: "save_as", label: VIEW_MENU_LABEL.save_as },
				{ id: "edit", label: VIEW_MENU_LABEL.edit, disabled: !canUpdateView(tab, viewer) },
				{
					id: "sidebar",
					label: sidebar.isShown ? "Hide from sidebar" : "Show in sidebar",
					disabled: sidebar.isShown && !sidebar.canHide,
				},
				{ id: "reset", label: VIEW_MENU_LABEL.reset, disabled: !edited },
				...(builtInDefaultOf(tab) === undefined
					? []
					: [
							{
								id: "restore_default",
								label: VIEW_MENU_LABEL.restore_default,
								disabled: !canRestoreDefault(tab, viewer),
							},
						]),
			],
		},
		{
			entries: [
				{
					id: "delete",
					label: VIEW_MENU_LABEL.delete,
					destructive: true,
					disabled: !canDeleteView(tab, viewer),
				},
			],
		},
	]
}

const tabCountsMemo = memoLast<ReadonlyMap<string | null, number>>()

const tabsRow = (h: H, model: ListModel, viewer: Viewer) => {
	const counts = tabCountsMemo(
		[model.accounts, model.views, viewer.userId, viewer.nowMs],
		() =>
			new Map(
				viewTabsOf(model.views).map((tab) => [
					tab.key,
					countMatching(model.accounts ?? [], tab.draft.filters, viewer),
				]),
			),
	)
	const tabs = orderedTabsOf(model)
	return viewTabs(h, {
		tabs: tabs.map((tab) => ({
			key: layoutKeyOf(tab),
			label: tab.name,
			count: model.accounts === null ? undefined : counts.get(tab.key),
			look: { icon: tab.look.icon ?? undefined, tint: tab.look.color ?? undefined },
		})),
		selected: layoutKeyOf(currentTab(model)),
		onSelect: (id) => M.PickedTab({ id }),
		onMove: ({ id, before }) => M.MovedTab({ id, before }),
		trailing: h.stack
			.axis("horizontal")
			.density("tight")
			.align("center")
			.children(
				isEdited(model)
					? h.button
							.label("Save view")
							.icon("plus")
							.variant("ghost")
							.size("xsmall")
							.on("press", M.PressedSaveView())
					: null,
				h.menu
					.label("View actions")
					.entries(viewMenuEntries(model, viewer))
					.trigger(
						h.button
							.label("View actions")
							.icon("dots")
							.variant("ghost")
							.size("xsmall")
							.iconOnly(),
					)
					.on("select", ({ id }) => M.SelectedViewMenu({ id })),
			),
	})
}

const header = (h: H, model: ListModel, rows: ReadonlyArray<AccountRow>) => {
	const tab = currentTab(model)
	const mrr = rows.reduce((sum, account) => sum + account.mrrMinor, 0)
	const subtitle =
		model.accounts === null
			? "Loading…"
			: tab.key === ALL_VIEW_KEY
				? `Every account from ${namesLabel(PROVIDER_ORDER.map(sourceLabel))}, in one list.`
				: `${formatCount(rows.length)} account${rows.length === 1 ? "" : "s"} in ${tab.name}, worth ${formatMoney(mrr, model.reportingCurrency)} MRR.`
	return (
		h.stack
			.axis("horizontal")
			.align("start")
			.density("compact")
			// On a phone the sync time and Export CSV drop under the title.
			.wrap()
			.children(
				h.stack
					.density("none")
					.children(
						h.heading.level("1").children("Customers"),
						h.text.role("label").tone("muted").children(subtitle),
					),
				h.spacer,
				model.lastComputedAtMs === null
					? null
					: h.text
							.role("caption")
							.tone("muted")
							.dot()
							.children(
								`Synced ${formatRelative(new Date(model.lastComputedAtMs), new Date(h.props.nowMs))}`,
							),
				h.button
					.label("Export CSV")
					.icon("download")
					.variant("outline")
					.size("small")
					.on("press", M.PressedExport({ scope: "all" })),
			)
	)
}

const accountsPerOwner = (accounts: ReadonlyArray<AccountRow> | null): ReadonlyMap<string | null, number> => {
	const counts = new Map<string | null, number>()
	for (const account of accounts ?? [])
		counts.set(account.ownerUserId, (counts.get(account.ownerUserId) ?? 0) + 1)
	return counts
}

const ownerEntries = (model: ListModel, viewer: Viewer): Content.MenuGroups => {
	const counts = accountsPerOwner(model.accounts)
	return [
		{
			entries: [
				{ id: OWNER_ME, label: `Me · ${counts.get(viewer.userId) ?? 0}`, icon: "user" },
				...model.members
					.filter((member) => member.id !== viewer.userId)
					.map((member) => ({
						id: `${OWNER_USER}${member.id}`,
						label: `${member.name} · ${counts.get(member.id) ?? 0}`,
					})),
			],
		},
		{ entries: [{ id: OWNER_NONE, label: "Remove owner" }] },
	]
}

/** Shown while rows are checked: assign an owner, add a tag, export them. */
const bulkBar = (h: H, model: ListModel, viewer: Viewer, total: number) => {
	const tags = [...new Set((model.accounts ?? []).flatMap((account) => account.tags))].sort().slice(0, 12)
	return h.actionBar
		.key("bulk")
		.open(model.selected.length > 0)
		.label(`${formatCount(model.selected.length)} selected`)
		.actions(
			model.selected.length < total
				? h.button
						.label(`Select all ${formatCount(total)}`)
						.variant("ghost")
						.size("xsmall")
						.on("press", M.PressedSelectAll())
				: null,
			h.menu
				.label("Assign owner")
				.entries(ownerEntries(model, viewer))
				.trigger(h.button.label("Assign owner").icon("user").variant("ghost").size("xsmall"))
				.on("select", ({ id }) => M.SelectedOwner({ id })),
			h.popover
				.key("tag")
				.open(model.isTagOpen)
				.anchor(
					h.button
						.label("Add tag")
						.icon("plus")
						.variant("ghost")
						.size("xsmall")
						.on("press", M.PressedAddTag()),
				)
				.on("dismiss", M.DismissedTag())
				.children(
					h.stack.density("compact").children(
						h.textField
							.label("Tag name")
							.placeholder("Tag name")
							.value(model.tagInput)
							.on("change", (payload) => M.ChangedTagInput({ payload }))
							.on("submit", () => M.SubmittedTag({ tag: model.tagInput.text })),
						tags.length === 0
							? null
							: h.stack
									.axis("horizontal")
									.density("tight")
									.wrap()
									.children(
										...tags.map((tag) =>
											h.button
												.key(tag)
												.label(tag)
												.variant("ghost")
												.size("xsmall")
												.on("press", M.SubmittedTag({ tag })),
										),
									),
						h.button
							.label(`Tag ${formatCount(model.selected.length)} customers`)
							.size("small")
							.disabled(model.tagInput.text.trim() === "")
							.on("press", M.SubmittedTag({ tag: model.tagInput.text })),
					),
				),
			h.button
				.label("Export CSV")
				.variant("ghost")
				.size("xsmall")
				.on("press", M.PressedExport({ scope: "selected" })),
		)
		.on("dismiss", M.ClearedSelection())
}

const saveDialog = (h: H, model: ListModel, viewer: Viewer) => {
	const form = model.saveForm
	if (form === null) return null
	const isEdit = form.mode === "edit"
	return h.dialog
		.key("save-view")
		.open(true)
		.title(isEdit ? "Edit view" : "Save view")
		.description(
			isEdit ? undefined : "Keeps these filters, the sort and the columns as a tab and in the sidebar.",
		)
		.on("dismiss", M.DismissedSave())
		.actions(
			h.button.label("Cancel").variant("ghost").on("press", M.DismissedSave()),
			h.button
				.label(isEdit ? "Save" : "Save view")
				.disabled(form.name.text.trim() === "")
				.on("press", M.SubmittedSave()),
		)
		.children(
			...children([
				h.textField
					.label("View name")
					.placeholder("View name")
					.value(form.name)
					.on("change", (payload) => M.ChangedSaveName({ payload }))
					.on("submit", () => M.SubmittedSave()),
				// HAZEL-GAP(pk4b-look-picker): today icons and colours are one grid of glyph and colour swatches.
				h.choiceGroup
					.label("Icon")
					.style("chips")
					.options(Customers.ViewIcon.literals.map((icon) => ({ value: icon, label: icon, icon })))
					.selected(form.icon === null ? [] : [form.icon])
					.on("change", ({ selected }) =>
						M.PickedSaveIcon({ selected: selected.filter((value) => value !== form.icon) }),
					),
				h.choiceGroup
					.label("Colour")
					.style("chips")
					.options(Customers.ViewColor.literals.map((color) => ({ value: color, label: color })))
					.selected(form.color === null ? [] : [form.color])
					.on("change", ({ selected }) =>
						M.PickedSaveColor({ selected: selected.filter((value) => value !== form.color) }),
					),
				isEdit || !viewer.isAdmin
					? null
					: h.toggle
							.label("Share with everyone in the workspace")
							.style("checkbox")
							.checked(form.isShared)
							.on("change", ({ checked }) => M.ToggledSaveShared({ checked })),
			]),
		)
}

const deleteDialog = (h: H, model: ListModel) => {
	const tab = currentTab(model)
	return h.dialog
		.key("delete-view")
		.open(model.isDeleteOpen)
		.destructive()
		.title(`Delete ${tab.name}?`)
		.description(
			tab.row?.ownerUserId === null
				? "It goes for everyone in the workspace. This can't be undone."
				: "This can't be undone.",
		)
		.on("dismiss", M.DismissedDelete())
		.actions(
			h.button.label("Cancel").variant("ghost").on("press", M.DismissedDelete()),
			h.button.label("Delete view").variant("danger").on("press", M.PressedConfirmDeleteView()),
		)
}

const firstRun = (h: H) =>
	h.stack
		.key("first-run")
		.density("relaxed")
		.children(
			h.stack
				.axis("horizontal")
				.align("start")
				.children(
					h.stack
						.density("none")
						.children(
							h.heading.level("1").children("Customers"),
							h.text
								.role("label")
								.tone("muted")
								.children("Your customer accounts, built from the tools you already use."),
						),
					h.spacer,
					h.button
						.label("Data sources settings")
						.variant("outline")
						.size("small")
						.on("press", M.PressedDataSources()),
				),
			h.emptyState
				.icon("office")
				.title("No customers yet")
				.description(
					`Connect ${startingSource.name} first: each ${startingSource.accountNoun} becomes a customer account and its users become contacts. Other sources then add revenue, limits and usage to the same accounts.`,
				),
			h.grid.columns("2").children(
				...PROVIDER_ORDER.map((provider) =>
					connectCard(h, {
						provider,
						now: new Date(h.props.nowMs),
						status: { _tag: "NotConnected", onConnect: M.PressedConnect({ provider }) },
					}),
				),
			),
		)

const noResults = (h: H, model: ListModel, viewer: Viewer) => {
	if ((model.accounts ?? []).length === 0)
		return h.emptyState
			.icon("office")
			.title("No customers yet")
			.description("Accounts appear here as your connected sources sync.")
	const accounts = model.accounts ?? []
	const filters = withSearch(model.draft.filters, model.search)
	const best = activeFields(model.draft.filters).reduce<Readonly<{
		field: FilterField
		count: number
	}> | null>((current, field) => {
		const count = countMatching(accounts, clearField(filters, field), viewer)
		return current === null || count > current.count ? { field, count } : current
	}, null)
	const chip =
		best === null ? null : chipOf(best.field, model.draft.filters, model.members, model.reportingCurrency)
	const label = chip === null ? null : `${chip.field} ${chip.operator} ${chip.value}`.replace(/\s+/g, " ")
	const search = model.search.trim()
	const hasFilters = activeFields(model.draft.filters).length > 0
	return h.emptyState
		.icon("search")
		.title("No customers match")
		.description(
			search === ""
				? "No account matches every filter. Remove one to widen the list."
				: hasFilters
					? `Nothing matches “${search}” with these filters. Try a domain instead of a name.`
					: `Nothing matches “${search}”. Try a domain instead of a name.`,
		)
		.action(
			h.stack
				.axis("horizontal")
				.density("compact")
				.children(
					best === null || label === null
						? null
						: h.button
								.label(`Remove “${label}” · ${formatCount(best.count)}`)
								.variant("outline")
								.size("small")
								.on("press", M.ClearedFilter({ field: best.field })),
					h.button
						.label(hasFilters ? "Clear filters" : "Clear search")
						.variant("ghost")
						.size("small")
						.on("press", M.ClearedFilters()),
				),
		)
}

const view = (h: H, model: ListModel) => {
	const viewer = viewerOf(h.props)
	const isFirstRun =
		model.accounts !== null &&
		model.accounts.length === 0 &&
		model.connectedProviders !== null &&
		model.connectedProviders.length === 0
	if (isFirstRun) return h.stack.key("customers-list").inset("page").children(firstRun(h))
	const rows = visibleAccounts(model, viewer)
	const drawn = new Set(rows.slice(0, model.rowLimit).map((account) => account.id as string))
	// HAZEL-GAP(pk4b-hover-card): today resting on a row's name shows the account's card after 400ms.
	return h.stack
		.key("customers-list")
		.inset("page")
		.density("cozy")
		.children(
			...children([
				header(h, model, rows),
				tabsRow(h, model, viewer),
				ListControls(h, {
					key: "controls",
					props: {
						accounts: model.accounts ?? [],
						members: model.members,
						filters: model.draft.filters,
						search: model.search,
						sort: model.draft.sort,
						columns: model.draft.columns,
						count: rows.length,
						currency: model.reportingCurrency,
						userId: viewer.userId,
						nowMs: viewer.nowMs,
						compact: h.props.isMobile,
					},
					onEmit: {
						ChangedSearch: (event) =>
							M.Controls({ event: ListControlsEvents.ChangedSearch(event) }),
						ClearedFilter: (event) =>
							M.Controls({ event: ListControlsEvents.ClearedFilter(event) }),
						AppliedFilters: (event) =>
							M.Controls({ event: ListControlsEvents.AppliedFilters(event) }),
						ChangedSort: (event) => M.Controls({ event: ListControlsEvents.ChangedSort(event) }),
						ChangedColumns: (event) =>
							M.Controls({ event: ListControlsEvents.ChangedColumns(event) }),
						ResetColumns: () => M.Controls({ event: ListControlsEvents.ResetColumns() }),
					},
				}),
				listTable(h, {
					accounts: rows,
					loading: model.accounts === null,
					rowLimit: model.rowLimit,
					columns: model.draft.columns,
					sort: model.draft.sort,
					selected: model.selected,
					focusedId: model.focusedId,
					currency: model.reportingCurrency,
					nowMs: viewer.nowMs,
					members: model.members,
					sparklines: Object.fromEntries(
						Object.entries(model.sparklines).filter(([id]) => drawn.has(id)),
					),
					width: null,
					onSort: (column) => M.ClickedSortHeader({ column }),
					onToggleRow: (accountId, isSelected) => M.ToggledRow({ accountId, isSelected }),
					onToggleAll: (isSelected) => M.ToggledAllRows({ isSelected }),
					onPressRow: (accountId) => M.PressedRow({ accountId }),
					onShowMore: M.PressedShowMoreRows(),
				}),
				model.accounts !== null && rows.length === 0 ? noResults(h, model, viewer) : null,
				bulkBar(h, model, viewer, rows.length),
				saveDialog(h, model, viewer),
				deleteDialog(h, model),
			]),
		)
}

/** The page with its Commands; the host provides `ClientData`, `HazelRpc`, `QueueKeyboard`, `SaveTextFile`. */
export const ListPage = ListPageNoDeps.pipe(
	Component.provide(
		Layer.mergeAll(
			FetchSparklines.layer,
			WaitBeforeSparklineRetry.layer,
			SaveLayout.layer,
			CreateView.layer,
			UpdateView.layer,
			DeleteView.layer,
			BulkUpdate.layer,
			ExportCsv.layer,
		),
	),
)
