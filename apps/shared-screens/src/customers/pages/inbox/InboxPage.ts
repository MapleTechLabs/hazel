// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * `/:org/customers/inbox`, the Support inbox: one row per support issue across the linked channels, by tab
 * (open, on hold, closed, filtered), filtered and searched; the selected row's triage actions (assign,
 * status, priority, not support, open in chat) on the keyboard too. Replies happen in chat.
 */
import { Command, Component, Renderer, Subscription, UiSchema } from "@effect/ui"
import * as Customers from "@hazel/domain/customers"
import { CustomerIssueId, OrganizationId, UserId } from "@hazel/schema"
import {
	type BadgeStyle,
	type BadgeTone,
	type Content,
	Hazel,
	type IconName,
	TextField,
} from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Match, Option, Schema, Stream } from "effect"
import { Navigate, ShowToast } from "../../../app/requests"
import { withData } from "../../../app/live"
import { Session } from "../../../app/session"
import {
	CommonReason,
	channelHref,
	copyOf,
	errorToast,
	reasonOf,
	successToast,
} from "../../../modals/feedback"
import { modalServices } from "../../../modals/services"
import { ChannelOption, makeChannelData } from "../../data/channels"
import { formatRelative } from "../../data/format"
import {
	IssueRow,
	isFiltered,
	makeIssueData,
	needsReply,
	PRIORITY_LABEL,
	STATUS_LABEL,
} from "../../data/issues"
import { AccountRow, makeCustomerQueries, MemberRow } from "../../data/queries"
import { IssueSlaRow, makeSlaQueries, overdueByMs, slaDisplayOf } from "../../data/sla"
import {
	ageFromMs,
	ageText,
	ASSIGN_ME,
	ASSIGN_NONE,
	ASSIGNEE_LABEL,
	accountsByIdOf,
	assignEntries,
	clearFilter,
	clearNarrowing,
	DEFAULT_FILTERS,
	FilterField,
	Filters,
	filedBy,
	filterEntries,
	type InboxState,
	isNarrowed,
	issueById,
	priorityEntries,
	rowIds,
	slasByIdOf,
	statusEntries,
	Tab,
	tabCounts,
	toggleFilter,
	userIdOfAssignKey,
	type Viewer,
	visibleIssues,
} from "../../inbox/model"
import { type KeyTable, queueKeys } from "../../queue/keys"
import { noResultsState } from "../../ui/empty-states"
import {
	addFilterButton,
	filterBar,
	filterChip,
	searchBox,
	type Shortcut,
	shortcutBar,
	viewTabs,
} from "../../ui/filter-bar"
import { companyLogo, personAvatar } from "../../ui/identity"
import { queueAction, queueTable } from "../../ui/queue-row"
import { slaChip } from "../../ui/sla-chip"

// KEYS

export const InboxKey = Schema.Literals([
	"next",
	"previous",
	"assign",
	"assignToMe",
	"status",
	"priority",
	"close",
	"notSupport",
	"open",
	"openCustomer",
	"deselect",
	"search",
])
export type InboxKey = typeof InboxKey.Type

export const INBOX_KEYS: KeyTable<InboxKey> = {
	keys: new Map<string, InboxKey>([
		// As Needs attention: k walks down, j up.
		["k", "next"],
		["ArrowDown", "next"],
		["j", "previous"],
		["ArrowUp", "previous"],
		["a", "assign"],
		["i", "assignToMe"],
		["s", "status"],
		["p", "priority"],
		["c", "close"],
		["x", "notSupport"],
		["Enter", "open"],
		["o", "openCustomer"],
		["Escape", "deselect"],
		["/", "search"],
	]),
	repeatable: new Set(["next", "previous"]),
	pressable: new Set(["open"]),
}

// MODEL

export const InboxProps = Schema.Struct({ session: Session, nowMs: Schema.Finite })
export type InboxProps = typeof InboxProps.Type

export const InboxModel = Schema.Struct({
	tab: Tab,
	filters: Filters,
	search: TextField.State,
	/** Live rows; null until each query answers. */
	issues: Schema.NullOr(Schema.Array(IssueRow)),
	accounts: Schema.NullOr(Schema.Array(AccountRow)),
	/** The issues' SLA clocks, by issue id; an issue without one has no policy. */
	slas: Schema.Array(IssueSlaRow),
	channels: Schema.Array(ChannelOption),
	members: Schema.Array(MemberRow),
	selectedId: Schema.NullOr(CustomerIssueId),
})
export type InboxModel = typeof InboxModel.Type

/** `file`: as not support; `restore`: a filed one back into the queue. */
export const IssueAction = Schema.Literals([
	"assign",
	"status",
	"priority",
	"close",
	"reopen",
	"file",
	"restore",
])
export type IssueAction = typeof IssueAction.Type

/** An issue action's failure: the issue is gone, the assignee left, or a common reason. */
export const IssueActionFailure = Schema.Union([Schema.Literals(["NotFound", "Stale"]), CommonReason])
export type IssueActionFailure = typeof IssueActionFailure.Type

export const InboxMessage = UiSchema.TaggedEnum({
	UpdatedIssues: { issues: Schema.Array(IssueRow) },
	UpdatedAccounts: { accounts: Schema.Array(AccountRow) },
	UpdatedSlas: { slas: Schema.Array(IssueSlaRow) },
	UpdatedChannels: { channels: Schema.Array(ChannelOption) },
	UpdatedMembers: { members: Schema.Array(MemberRow) },

	PickedTab: { id: Schema.String },
	ChangedSearch: { payload: TextField.ChangePayload },
	SelectedFilter: { id: Schema.String },
	ClearedFilter: { field: FilterField },
	PressedClearNarrowing: {},
	PressedShowAllAssignees: {},
	PressedCustomers: {},

	PressedRow: { issueId: CustomerIssueId },
	PressedInboxKey: { key: InboxKey },
	SelectedAssign: { id: Schema.String },
	SelectedStatus: { id: Schema.String },
	SelectedPriority: { id: Schema.String },

	SucceededIssueAction: { issueId: CustomerIssueId, action: IssueAction },
	FailedIssueAction: { issueId: CustomerIssueId, action: IssueAction, reason: IssueActionFailure },
})
export type InboxMessage = typeof InboxMessage.Type
const M = InboxMessage

// COMMANDS

const failureOf = (error: unknown): IssueActionFailure =>
	Match.value(
		typeof error === "object" && error !== null && "_tag" in error ? String(error._tag) : undefined,
	).pipe(
		Match.when("CustomersNotFoundError", (): IssueActionFailure => "NotFound"),
		// The assignee left the organization since the menu showed them.
		Match.when("CustomersInvalidRequestError", (): IssueActionFailure => "Stale"),
		Match.orElse(() => reasonOf(error)),
	)

/** Changes an issue (optimistic: the collection patches the row at once and rolls it back on failure). */
export class UpdateIssue extends Command.Service<UpdateIssue>()("hazel/inbox/UpdateIssue", {
	args: {
		organizationId: OrganizationId,
		issueId: CustomerIssueId,
		actor: UserId,
		action: IssueAction,
		status: Schema.optionalKey(Customers.IssueStatus),
		triage: Schema.optionalKey(Customers.IssueTriage),
		priority: Schema.optionalKey(Customers.IssuePriority),
		assigneeUserId: Schema.optionalKey(Schema.NullOr(UserId)),
	},
	success: InboxMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(modalServices, ({ data, run }) => {
			const { updateIssueAction } = makeIssueData(data)
			return ({ organizationId, issueId, actor, action, ...change }) =>
				run(updateIssueAction({ organizationId, issueId, actor, change })).pipe(
					Effect.match({
						onSuccess: () => M.SucceededIssueAction({ issueId, action }),
						onFailure: (error) =>
							M.FailedIssueAction({ issueId, action, reason: failureOf(error) }),
					}),
				)
		}),
	)
}

/** The search field, so `/` can focus it. */
export const SearchRef = Renderer.ref("InboxPage.search")

export class FocusSearch extends Command.Service<FocusSearch>()("hazel/inbox/FocusSearch", {
	args: {},
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const host = yield* Hazel.Host
			return () =>
				Effect.gen(function* () {
					const refs = yield* Renderer.Refs
					const node = yield* refs.lookup(SearchRef)
					// SAFETY: a ref resolves to the node its host created (`Hazel.HostNode`).
					if (Option.isSome(node)) yield* host.focus(node.value as Hazel.HostNode)
					return Component.noop
				})
		}),
	)
}

// SELECTORS

const viewerOf = (props: InboxProps): Viewer => ({
	userId: props.session.user?.id ?? null,
	nowMs: props.nowMs,
})

const stateOf = (model: InboxModel): InboxState => ({ ...model, search: model.search.text })

const selectedIssueOf = (model: InboxModel) => issueById(model, model.selectedId)

const isSelectionVisible = (model: InboxModel, viewer: Viewer) =>
	model.selectedId !== null && rowIds(stateOf(model), viewer).includes(model.selectedId)

const actorOf = (session: Session) =>
	session.organization === null || session.user === null
		? null
		: { organizationId: session.organization.id, userId: session.user.id }

const isTab = Schema.is(Tab)
const isStatus = Schema.is(Customers.IssueStatus)
const isPriority = Schema.is(Customers.IssuePriority)

// COMPONENT

const InboxDef = Hazel.component({
	name: "InboxPage",
	props: InboxProps,
	model: InboxModel,
	message: InboxMessage,
})

type H = Parameters<Parameters<typeof InboxDef.make>[0]["view"]>[0]
type Update = Component.Update<InboxModel, InboxMessage, never, InboxProps>
/** The Commands the update helpers below run. */
type HelperCommand =
	| ReturnType<typeof UpdateIssue.make>
	| ReturnType<typeof FocusSearch.make>
	| ReturnType<typeof Navigate.make>
	| ReturnType<typeof ShowToast.make>
type Step = InboxModel | Component.Step<InboxModel, InboxMessage, never, Command.Requirements<HelperCommand>>

const init = (): InboxModel => ({
	tab: "open",
	filters: DEFAULT_FILTERS,
	search: TextField.empty,
	issues: null,
	accounts: null,
	slas: [],
	channels: [],
	members: [],
	selectedId: null,
})

/** j / k: the next or previous row; from no selection, the first row. */
const move = (model: InboxModel, viewer: Viewer, step: 1 | -1): InboxModel => {
	const ids = rowIds(stateOf(model), viewer)
	if (ids.length === 0) return model
	const index = model.selectedId === null ? -1 : ids.indexOf(model.selectedId)
	const next = index < 0 ? 0 : Math.min(ids.length - 1, Math.max(0, index + step))
	return { ...model, selectedId: ids[next] ?? null }
}

/** The selection, or the first row when there is none (an action key on an unselected inbox). */
const ensureSelection = (model: InboxModel, viewer: Viewer): InboxModel => {
	if (isSelectionVisible(model, viewer)) return model
	const first = rowIds(stateOf(model), viewer)[0]
	return first === undefined ? model : { ...model, selectedId: first }
}

/**
 * Runs an action key on the selected row. A selection the search or filters now hide only moves to
 * the first row: a key never acts on a row the user has not seen selected.
 */
const withSelected = ($: Update, run: (model: InboxModel, issue: IssueRow) => Step): Step => {
	const viewer = viewerOf($.props)
	const isHidden = $.model.selectedId !== null && !isSelectionVisible($.model, viewer)
	const next = ensureSelection($.model, viewer)
	const issue = selectedIssueOf(next)
	return issue === undefined || isHidden ? $.set(next) : run(next, issue)
}

/**
 * Patches the row at once (the collection confirms or rolls it back); when it leaves the tab or the
 * filters, the selection moves to the row that took its place so the keyboard keeps going.
 */
const act = (
	$: Update,
	model: InboxModel,
	issue: IssueRow,
	patch: Partial<IssueRow>,
	command: ReturnType<typeof UpdateIssue.make>,
): Step => {
	const viewer = viewerOf($.props)
	const before = rowIds(stateOf(model), viewer)
	const patched: InboxModel = {
		...model,
		issues: model.issues?.map((row) => (row.id === issue.id ? { ...row, ...patch } : row)) ?? null,
	}
	const after = rowIds(stateOf(patched), viewer)
	const index = before.indexOf(issue.id)
	const neighbour = after.includes(issue.id)
		? issue.id
		: (after[Math.min(Math.max(index, 0), after.length - 1)] ?? null)
	return $.set(model.selectedId === issue.id ? { ...patched, selectedId: neighbour } : patched).run(command)
}

const assign = ($: Update, model: InboxModel, issue: IssueRow, key: string): Step => {
	const actor = actorOf($.props.session)
	if (actor === null) return $.set(model)
	const assigneeUserId: UserId | null | undefined =
		key === ASSIGN_ME
			? actor.userId
			: key === ASSIGN_NONE
				? null
				: model.members.find((member) => member.id === userIdOfAssignKey(key))?.id
	if (assigneeUserId === undefined || assigneeUserId === issue.assigneeUserId) return $.set(model)
	return act(
		$,
		model,
		issue,
		{ assigneeUserId },
		UpdateIssue.make({
			organizationId: actor.organizationId,
			issueId: issue.id,
			actor: actor.userId,
			action: "assign",
			assigneeUserId,
		}),
	)
}

/** Files an issue as not support: closed, under Filtered. */
const file = ($: Update, model: InboxModel, issue: IssueRow): Step => {
	const actor = actorOf($.props.session)
	if (actor === null || isFiltered(issue)) return $.set(model)
	return act(
		$,
		model,
		issue,
		{
			triage: "chatter",
			triagedByUserId: actor.userId,
			status: "closed",
			closedAtMs: issue.closedAtMs ?? $.props.nowMs,
		},
		UpdateIssue.make({
			organizationId: actor.organizationId,
			issueId: issue.id,
			actor: actor.userId,
			action: "file",
			triage: "chatter",
		}),
	)
}

/** Brings a filed issue back as support: waiting on us unless a status is given. Not a reopen. */
const restore = (
	$: Update,
	model: InboxModel,
	issue: IssueRow,
	status: Exclude<Customers.IssueStatus, "closed"> = "waiting_on_us",
): Step => {
	const actor = actorOf($.props.session)
	if (actor === null || !isFiltered(issue)) return $.set(model)
	return act(
		$,
		model,
		issue,
		{ triage: "support", triagedByUserId: actor.userId, status, closedAtMs: null },
		UpdateIssue.make({
			organizationId: actor.organizationId,
			issueId: issue.id,
			actor: actor.userId,
			action: "restore",
			triage: "support",
			status,
		}),
	)
}

const setStatus = ($: Update, model: InboxModel, issue: IssueRow, status: Customers.IssueStatus): Step => {
	const actor = actorOf($.props.session)
	if (actor === null || status === issue.status) return $.set(model)
	// A filed issue has one way out: back to the queue.
	if (isFiltered(issue)) return status === "closed" ? $.set(model) : restore($, model, issue, status)
	const closing = status === "closed"
	return act(
		$,
		model,
		issue,
		{
			status,
			closedAtMs: closing ? $.props.nowMs : null,
			reopenCount: issue.status === "closed" ? issue.reopenCount + 1 : issue.reopenCount,
		},
		UpdateIssue.make({
			organizationId: actor.organizationId,
			issueId: issue.id,
			actor: actor.userId,
			// Closing and reopening say so once the server agrees (`SucceededIssueAction`).
			action: closing ? "close" : issue.status === "closed" ? "reopen" : "status",
			status,
		}),
	)
}

const setPriority = (
	$: Update,
	model: InboxModel,
	issue: IssueRow,
	priority: Customers.IssuePriority,
): Step => {
	const actor = actorOf($.props.session)
	if (actor === null || priority === issue.priority) return $.set(model)
	return act(
		$,
		model,
		issue,
		{ priority },
		UpdateIssue.make({
			organizationId: actor.organizationId,
			issueId: issue.id,
			actor: actor.userId,
			action: "priority",
			priority,
		}),
	)
}

/**
 * The channel the issue's root message is in, where its thread opens from the message. A channel the
 * person does not see (or a demo issue's stand-in) says so instead of opening a channel that never
 * loads; until the channels list answers, the channel opens.
 */
const openThread = ($: Update, model: InboxModel, issue: IssueRow): Step => {
	const orgSlug = $.props.session.orgSlug
	if (orgSlug === null) return $.set(model)
	const isKnown =
		model.channels.length === 0 || model.channels.some((channel) => channel.id === issue.sourceChannelId)
	return isKnown
		? $.set(model).run(
				Navigate.make({ href: channelHref(orgSlug, issue.sourceChannelId), replace: false }),
			)
		: $.set(model).run(
				ShowToast.make({
					toast: errorToast({
						title: "Can't open this conversation",
						description: "Its channel isn't one you can see.",
					}),
				}),
			)
}

const openCustomer = ($: Update, model: InboxModel, issue: IssueRow): Step => {
	const orgSlug = $.props.session.orgSlug
	return orgSlug === null
		? $.set(model)
		: $.set(model).run(
				Navigate.make({ href: `/${orgSlug}/customers/${issue.accountId}`, replace: false }),
			)
}

const ACTION_VERB = {
	assign: "assign",
	status: "change the status of",
	priority: "change the priority of",
	close: "close",
	reopen: "reopen",
	file: "file",
	restore: "restore",
} as const satisfies Record<IssueAction, string>

/** What a settled action says; the quiet ones show in the row itself. */
const SUCCESS_TITLE = {
	assign: null,
	status: null,
	priority: null,
	close: "Issue closed",
	reopen: "Issue reopened",
	file: "Filed as not support",
	restore: "Back in the inbox",
} as const satisfies Record<IssueAction, string | null>

function onKey($: Update, key: InboxKey): Step {
	const viewer = viewerOf($.props)
	const { model } = $
	return Match.value(key).pipe(
		// HAZEL-GAP(pk2-current-row-scroll): today the j/k row scrolls into view.
		Match.when("next", () => $.set(move(model, viewer, 1))),
		Match.when("previous", () => $.set(move(model, viewer, -1))),
		Match.when("deselect", () => $.evolve({ selectedId: null })),
		Match.when("search", () => $.run(FocusSearch.make({}))),
		Match.when("open", () => withSelected($, (next, issue) => openThread($, next, issue))),
		Match.when("openCustomer", () => withSelected($, (next, issue) => openCustomer($, next, issue))),
		// HAZEL-GAP(pk2-menu-open): today A, S and P open the row's Assign, Status and Priority menus; a
		// `menu` has no command to open it, so the keys only select a row.
		Match.when("assign", () => withSelected($, (next) => $.set(next))),
		Match.when("status", () => withSelected($, (next) => $.set(next))),
		Match.when("priority", () => withSelected($, (next) => $.set(next))),
		// A filed row has no assignee to set.
		Match.when("assignToMe", () =>
			withSelected($, (next, issue) =>
				isFiltered(issue) ? $.set(next) : assign($, next, issue, ASSIGN_ME),
			),
		),
		Match.when("close", () =>
			withSelected($, (next, issue) =>
				setStatus($, next, issue, issue.status === "closed" ? "waiting_on_us" : "closed"),
			),
		),
		// One key both ways: file an issue as not support, or bring a filed one back.
		Match.when("notSupport", () =>
			withSelected($, (next, issue) =>
				isFiltered(issue) ? restore($, next, issue) : file($, next, issue),
			),
		),
		Match.exhaustive,
	)
}

/** A row-menu pick on the selected issue. */
const onSelected = ($: Update, run: (issue: IssueRow) => Step): Step => {
	const issue = selectedIssueOf($.model)
	return issue === undefined ? $.model : run(issue)
}

export const InboxPageNoDeps = InboxDef.make({
	init,
	update: {
		UpdatedIssues: ($, { issues }) => $.evolve({ issues }),
		UpdatedAccounts: ($, { accounts }) => $.evolve({ accounts }),
		UpdatedSlas: ($, { slas }) => $.evolve({ slas }),
		UpdatedChannels: ($, { channels }) => $.evolve({ channels }),
		UpdatedMembers: ($, { members }) => $.evolve({ members }),

		PickedTab: ($, { id }) => (isTab(id) ? $.evolve({ tab: id, selectedId: null }) : $.model),
		ChangedSearch: ($, { payload }) =>
			$.evolve({ search: (search) => TextField.changed(search, payload) }),
		SelectedFilter: ($, { id }) => $.evolve({ filters: (filters) => toggleFilter(filters, id) }),
		ClearedFilter: ($, { field }) => $.evolve({ filters: (filters) => clearFilter(filters, field) }),
		PressedClearNarrowing: ($) =>
			$.evolve({ search: (search) => TextField.set(search, ""), filters: clearNarrowing }),
		PressedShowAllAssignees: ($) => $.evolve({ filters: (filters) => clearFilter(filters, "assignee") }),
		PressedCustomers: ($) =>
			$.props.session.orgSlug === null
				? $.model
				: $.run(
						Navigate.make({ href: `/${$.props.session.orgSlug}/customers/list`, replace: false }),
					),

		PressedRow: ($, { issueId }) => {
			const issue = issueById($.model, issueId)
			return $.model.selectedId === issueId && issue !== undefined
				? openThread($, $.model, issue)
				: $.evolve({ selectedId: issueId })
		},
		PressedInboxKey: ($, { key }) => onKey($, key),
		SelectedAssign: ($, { id }) => onSelected($, (issue) => assign($, $.model, issue, id)),
		SelectedStatus: ($, { id }) =>
			onSelected($, (issue) => (isStatus(id) ? setStatus($, $.model, issue, id) : $.model)),
		SelectedPriority: ($, { id }) =>
			onSelected($, (issue) => (isPriority(id) ? setPriority($, $.model, issue, id) : $.model)),

		SucceededIssueAction: ($, { issueId, action }) => {
			const said = SUCCESS_TITLE[action]
			return said === null
				? $.model
				: $.run(
						ShowToast.make({
							toast: successToast(said, issueById($.model, issueId)?.title ?? null),
						}),
					)
		},
		FailedIssueAction: ($, { action, reason }) =>
			$.run(
				ShowToast.make({
					toast: errorToast(
						copyOf(reason, {
							NotFound: {
								title: `Couldn't ${ACTION_VERB[action]} the issue`,
								description: "It was removed in the meantime.",
							},
							Stale: {
								title: `Couldn't ${ACTION_VERB[action]} the issue`,
								description: "That person is no longer in the organization.",
							},
						}),
					),
				}),
			),
	},
	subscriptions: ({ props, model }) => {
		const organizationId = props.session.organization?.id ?? null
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
		return [
			live("issues", (data, org) =>
				makeIssueData(data).issuesStream(org, (issues) => M.UpdatedIssues({ issues })),
			),
			live("accounts", (data, org) =>
				makeCustomerQueries(data).accountsStream(org, (accounts) => M.UpdatedAccounts({ accounts })),
			),
			live("slas", (data, org) =>
				makeSlaQueries(data).issueSlasStream(org, (slas) => M.UpdatedSlas({ slas })),
			),
			live("channels", (data, org) =>
				makeChannelData(data).channelOptionsStream(org, (channels) =>
					M.UpdatedChannels({ channels }),
				),
			),
			live("members", (data, org) =>
				makeCustomerQueries(data).orgMembersStream(org, (members) => M.UpdatedMembers({ members })),
			),
			// The platform skips keys while typing, or while a dialog or an open menu holds the keyboard.
			queueKeys(model.issues !== null, INBOX_KEYS, (key) => M.PressedInboxKey({ key })),
		]
	},
	view: (h, model) => view(h, model),
})

// VIEW

const SHORTCUTS: ReadonlyArray<Shortcut> = [
	{ keys: ["J", "K"], label: "Move" },
	{ keys: ["A"], label: "Assign" },
	{ keys: ["I"], label: "Assign to me" },
	{ keys: ["S"], label: "Status" },
	{ keys: ["P"], label: "Priority" },
	{ keys: ["C"], label: "Close / reopen" },
	{ keys: ["X"], label: "Not support" },
	{ keys: ["Enter"], label: "Open in chat" },
	{ keys: ["O"], label: "Open customer" },
]

/** Today's badge intents per status, as the badge recipe maps them. */
const STATUS_LOOK = {
	new: { tone: "accent", style: "solid" },
	waiting_on_us: { tone: "warning", style: "solid" },
	waiting_on_customer: { tone: "neutral", style: "solid" },
	on_hold: { tone: "neutral", style: "outline" },
	closed: { tone: "success", style: "solid" },
} as const satisfies Record<Customers.IssueStatus, { tone: BadgeTone; style: BadgeStyle }>

export const statusChip = (h: H, status: Customers.IssueStatus) =>
	h.badge
		.tone(STATUS_LOOK[status].tone)
		.style(STATUS_LOOK[status].style)
		.size("small")
		.label(STATUS_LABEL[status])

/** A filed row's chip, where the others show a status: it has none to act on. */
const filteredChip = (h: H) => h.badge.style("outline").size("small").label("Not support")

const channelGlyph = (channel: ChannelOption): IconName =>
	Match.value(channel.origin).pipe(
		Match.when("slack", (): IconName => "slack"),
		Match.when("discord", (): IconName => "discord"),
		Match.orElse((): IconName => (channel.isPrivate ? "lock" : "hashtag")),
	)

/**
 * HAZEL-GAP(pk3-container-columns): today the list lays out by its own width (container queries):
 * Priority from 56rem and an SLA column from 72rem, the chip under the title below that. A table's
 * columns drop by the window, not the table, so the inbox keeps the laptop layout: the SLA chip
 * under the title, no Priority column (the Priority menu and the filter still set and show it).
 */
const COLUMNS = (tab: Tab): ReadonlyArray<Content.TableColumn> => [
	{ key: "customer", label: "Customer", width: "wide" },
	{ key: "issue", label: "Issue", width: "fill" },
	{ key: "status", label: "Status", width: "auto", optional: true },
	{
		key: "age",
		label: tab === "closed" ? "Closed" : tab === "filtered" ? "Filed" : "Waiting",
		align: "end",
		width: "auto",
		// On a phone the SLA chip under the title says how long it has waited.
		optional: true,
	},
	{ key: "assignee", label: "", width: "auto" },
]

const openInChat = (h: H) =>
	queueAction(h, {
		label: "Open in chat",
		icon: "external-link",
		shortcut: "↵",
		onPress: M.PressedInboxKey({ key: "open" }),
	})

/** The selected issue's actions: Assign, Status, Priority, Not support, Open in chat; a filed one's: back to the queue. */
const issueActions = (h: H, model: InboxModel, viewer: Viewer, issue: IssueRow) =>
	isFiltered(issue)
		? [
				queueAction(h, {
					label: "Mark as support",
					icon: "support",
					shortcut: "X",
					onPress: M.PressedInboxKey({ key: "notSupport" }),
				}),
				openInChat(h),
			]
		: [
				h.menu
					.label("Assign")
					.entries(assignEntries(model.members, viewer))
					.trigger(queueAction(h, { label: "Assign", icon: "user", shortcut: "A" }))
					.on("select", ({ id }) => M.SelectedAssign({ id })),
				h.menu
					.label("Status")
					.entries(statusEntries(issue.status))
					.trigger(queueAction(h, { label: "Status", icon: "check", shortcut: "S" }))
					.on("select", ({ id }) => M.SelectedStatus({ id })),
				h.menu
					.label("Priority")
					.entries(priorityEntries(issue.priority))
					.trigger(queueAction(h, { label: "Priority", icon: "chart", shortcut: "P" }))
					.on("select", ({ id }) => M.SelectedPriority({ id })),
				queueAction(h, {
					label: "Not support",
					icon: "eye-off",
					shortcut: "X",
					onPress: M.PressedInboxKey({ key: "notSupport" }),
				}),
				openInChat(h),
			]

interface RowContext {
	readonly nowMs: number
	readonly accountsById: ReadonlyMap<string, AccountRow>
	readonly channelsById: ReadonlyMap<string, ChannelOption>
	readonly membersById: ReadonlyMap<string, MemberRow>
	readonly slasById: ReadonlyMap<string, IssueSlaRow>
	readonly selectedId: string | null
	readonly actions: ReadonlyArray<Hazel.NoTextInput<InboxMessage>>
}

const issueRow = (h: H, issue: IssueRow, context: RowContext) => {
	const account = context.accountsById.get(issue.accountId)
	const name = account?.name ?? "Customer"
	const channel = context.channelsById.get(issue.sourceChannelId)
	const assignee = issue.assigneeUserId === null ? undefined : context.membersById.get(issue.assigneeUserId)
	const isSelected = issue.id === context.selectedId
	const waiting = needsReply(issue)
	const sla = context.slasById.get(issue.id)
	const hasChip = slaDisplayOf(sla, context.nowMs)._tag !== "None"
	const cell = (column: string, ...content: ReadonlyArray<Hazel.NoTextInput<InboxMessage> | null>) =>
		h.tableCell.column(column).children(...content)
	const activity = [
		`${issue.messageCount} message${issue.messageCount === 1 ? "" : "s"}`,
		`opened ${formatRelative(new Date(issue.openedAtMs), new Date(context.nowMs))}`,
		...(issue.reopenCount > 0 ? [`reopened ${issue.reopenCount}×`] : []),
		// Who decided it is not support: trust in the filter starts here.
		...(isFiltered(issue) ? [filedBy(issue, context.membersById)] : []),
	].join(" · ")
	const row = h.tableRow
		.key(issue.id)
		.title(`${name}: ${issue.title}`)
		.current(isSelected)
		.selected(isSelected)
		.on("press", M.PressedRow({ issueId: issue.id }))
	return (isSelected && context.actions.length > 0 ? row.actions(...context.actions) : row).children(
		cell(
			"customer",
			h.stack
				.axis("horizontal")
				.density("compact")
				.align("center")
				.children(
					companyLogo(h, { name, logoUrl: account?.logoUrl ?? null, size: "sm" }),
					h.stack.density("tight").children(
						h.text.strong().truncate().children(name),
						h.stack
							.axis("horizontal")
							.density("tight")
							.align("center")
							.children(
								channel === undefined ? null : h.icon.name(channelGlyph(channel)),
								h.text
									.role("caption")
									.tone("muted")
									.truncate()
									.children(channel?.name ?? "Linked channel"),
							),
					),
				),
		),
		cell(
			"issue",
			h.stack.density("tight").children(
				h.text.truncate().children(issue.title),
				h.stack
					.axis("horizontal")
					.density("compact")
					.align("center")
					.children(
						h.icon.name("chat"),
						h.text.role("caption").tone("muted").truncate().children(activity),
						...issue.tags.map((tag) => h.badge.style("quiet").size("small").label(tag)),
					),
				// The SLA chip under the title (`pk3-container-columns`).
				hasChip
					? h.stack
							.axis("horizontal")
							.children(slaChip(h, { sla, nowMs: context.nowMs, status: issue.status }))
					: null,
			),
		),
		cell(
			"status",
			h.stack
				.axis("horizontal")
				.children(isFiltered(issue) ? filteredChip(h) : statusChip(h, issue.status)),
		),
		cell(
			"age",
			h.text
				.role("caption")
				.tone(waiting ? "warning" : "muted")
				.strong(waiting)
				.numeric()
				.children(ageText(ageFromMs(issue), context.nowMs)),
		),
		cell(
			"assignee",
			personAvatar(
				h,
				assignee === undefined ? null : { name: assignee.name, avatarUrl: assignee.avatarUrl },
			),
		),
	)
}

const subtitleOf = (model: InboxModel, viewer: Viewer): string => {
	if (model.issues === null || model.accounts === null) return "Loading…"
	const state = stateOf(model)
	const issues = visibleIssues(state, viewer)
	if (issues.length === 0 && isNarrowed(state)) return "No issues match your search and filters"
	const slasById = slasByIdOf(model)
	return Match.value(model.tab).pipe(
		Match.when("open", () => {
			if (issues.length === 0) return "Nothing waiting on you"
			const waiting = issues.filter(needsReply).length
			const overdue = issues.filter(
				(issue) => overdueByMs(slasById.get(issue.id), viewer.nowMs) !== null,
			).length
			return [
				`${issues.length} open issue${issues.length === 1 ? "" : "s"}`,
				`${waiting} waiting on us`,
				...(overdue > 0 ? [`${overdue} overdue`] : []),
			].join(" · ")
		}),
		Match.when("on_hold", () => `${issues.length} on hold`),
		Match.when("filtered", () => `${issues.length} filed as not support in the last 30 days`),
		Match.when("closed", () => `${issues.length} closed in the last 30 days`),
		Match.exhaustive,
	)
}

const filterChips = (h: H, model: InboxModel) => {
	const { filters } = model
	const chip = (field: FilterField, label: string, value: string) =>
		filterChip(h, { field: label, operator: "is", value, onRemove: M.ClearedFilter({ field }) })
	return [
		filters.assignee === "anyone" ? null : chip("assignee", "Assignee", ASSIGNEE_LABEL[filters.assignee]),
		filters.waitingOnUs ? chip("waitingOnUs", "Waiting", "On us") : null,
		filters.overdue ? chip("overdue", "SLA", "Overdue") : null,
		filters.status === null ? null : chip("status", "Status", STATUS_LABEL[filters.status]),
		filters.priority === null ? null : chip("priority", "Priority", PRIORITY_LABEL[filters.priority]),
		filters.accountId === null
			? null
			: chip("accountId", "Account", accountsByIdOf(model).get(filters.accountId)?.name ?? "Customer"),
	].filter((chip) => chip !== null)
}

const controls = (h: H, model: InboxModel) =>
	filterBar(h, {
		start: [
			searchBox(h, {
				value: model.search,
				placeholder: "Search issues…",
				onChange: (payload) => M.ChangedSearch({ payload }),
			}).ref(SearchRef),
			...filterChips(h, model),
			h.menu
				.label("Filter")
				.entries(filterEntries(stateOf(model)))
				.trigger(addFilterButton(h))
				.on("select", ({ id }) => M.SelectedFilter({ id })),
		],
	})

/** The queue's empty states: in a card, with the queue's actions under the text. */
const queueEmpty = (
	h: H,
	options: Readonly<{
		key: string
		icon?: IconName
		title: string
		description?: string
		actions?: ReadonlyArray<Hazel.NoTextInput<InboxMessage>>
	}>,
) => {
	const empty = h.emptyState.icon(options.icon).title(options.title).description(options.description)
	return h.frame.key(options.key).children(
		options.actions === undefined || options.actions.length === 0
			? empty
			: empty.action(
					h.stack
						.axis("horizontal")
						.density("compact")
						.children(...options.actions),
				),
	)
}

const list = (h: H, model: InboxModel, viewer: Viewer) => {
	if (model.issues === null || model.accounts === null)
		return queueTable(h, { label: "Issues loading", columns: COLUMNS(model.tab), loading: true }, [])
	const state = stateOf(model)
	const issues = visibleIssues(state, viewer)
	if (model.issues.length === 0)
		return queueEmpty(h, {
			key: "none",
			icon: "support",
			title: "No support issues yet",
			description:
				"An issue opens when a customer starts a conversation in a channel linked to them. Link a customer's channels from their page, or open an issue on any message in chat.",
			actions:
				h.props.session.orgSlug === null
					? []
					: [
							h.button
								.label("Go to customers")
								.variant("outline")
								.size("small")
								.on("press", M.PressedCustomers()),
						],
		})
	if (issues.length === 0 && isNarrowed(state))
		return noResultsState(h, {
			title: "No matches",
			description: "No issues in this tab match your search and filters.",
			onClear: M.PressedClearNarrowing(),
			clearLabel: "Clear search and filters",
		})
	if (issues.length === 0) {
		const others = tabCounts({ ...state, filters: { ...state.filters, assignee: "anyone" } }, viewer)[
			model.tab
		]
		return Match.value(model.tab).pipe(
			Match.when("open", () =>
				queueEmpty(h, {
					key: "zero",
					icon: "check",
					title: "Inbox zero",
					description: "No open issues are waiting on you or unassigned.",
					actions:
						model.filters.assignee !== "anyone" && others > 0
							? [
									queueAction(h, {
										label: `Show all assignees · ${others} open`,
										icon: "user",
										onPress: M.PressedShowAllAssignees(),
									}),
								]
							: [],
				}),
			),
			Match.when("filtered", () =>
				queueEmpty(h, {
					key: "filtered",
					icon: "eye-off",
					title: "Nothing filtered",
					description:
						"Conversations in linked channels that are not support requests (thanks, small talk, anything off-topic) are filed here instead of the queue, for 30 days. Press X on an issue to file it yourself.",
				}),
			),
			Match.when("on_hold", () => queueEmpty(h, { key: "empty", title: "Nothing is on hold." })),
			Match.when("closed", () =>
				queueEmpty(h, { key: "empty", title: "Nothing closed in the last 30 days." }),
			),
			Match.exhaustive,
		)
	}
	const selected = selectedIssueOf(model)
	const context: RowContext = {
		nowMs: viewer.nowMs,
		accountsById: accountsByIdOf(model),
		channelsById: new Map(model.channels.map((channel) => [channel.id, channel])),
		membersById: new Map(model.members.map((member) => [member.id, member])),
		slasById: slasByIdOf(model),
		selectedId: model.selectedId,
		actions: selected === undefined ? [] : issueActions(h, model, viewer, selected),
	}
	return queueTable(
		h,
		{ label: "Support issues", columns: COLUMNS(model.tab) },
		issues.map((issue) => issueRow(h, issue, context)),
	)
}

const view = (h: H, model: InboxModel) => {
	const viewer = viewerOf(h.props)
	const counts = tabCounts(stateOf(model), viewer)
	// HAZEL-GAP(p4-screen-page-column): today's header is a padded, width-capped column under a display title.
	return h.screen
		.key("customers-inbox")
		.surface("page")
		.title("Support inbox")
		.subtitle(subtitleOf(model, viewer))
		.toolbar(
			h.props.session.orgSlug === null
				? null
				: h.button
						.label("Customers")
						.variant("outline")
						.size("small")
						.on("press", M.PressedCustomers()),
		)
		.children(
			h.scroll.inset("page").children(
				h.stack.children(
					viewTabs(h, {
						tabs: [
							{ key: "open", label: "Open", count: counts.open },
							{ key: "on_hold", label: "On hold", count: counts.on_hold },
							{ key: "closed", label: "Closed", count: counts.closed },
							{ key: "filtered", label: "Filtered", count: counts.filtered },
						],
						selected: model.tab,
						onSelect: (tab) => M.PickedTab({ id: tab }),
					}),
					controls(h, model),
					list(h, model, viewer),
					shortcutBar(h, SHORTCUTS),
				),
			),
		)
}

/** The page with its Commands; the host provides `ClientData`, `HazelRpc`, `QueueKeyboard`. */
export const InboxPage = InboxPageNoDeps.pipe(
	Component.provide(Layer.mergeAll(UpdateIssue.layer, FocusSearch.layer)),
)
