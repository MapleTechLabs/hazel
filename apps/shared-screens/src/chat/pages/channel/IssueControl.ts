// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The support issue of an open thread (`docs/customers/issues.md`, today's `page/chat/issue-control.ts`):
 * in a channel linked to a customer, a top-level message and its thread are an issue. The thread
 * panel shows its status and assignee as two quiet chips with menus, its SLA chip, and "Open in
 * inbox"; a thread with no issue yet (or one filed as not support) offers "Create issue".
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { ClientData, HazelRpc } from "@hazel/client-data"
import * as Customers from "@hazel/domain/customers"
import { ChannelId, CustomerIssueId, MessageId, OrganizationId, UserId } from "@hazel/schema"
import type { Content } from "@hazel/ui/vocabulary/index"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Match, Schema, Stream } from "effect"
import { withData } from "../../../app/live"
import { ShowToast } from "../../../app/requests"
import { catchCommon } from "../../../modals/feedback"
import {
	isFiltered,
	type IssueChange,
	ISSUE_STATUSES,
	IssueRow,
	makeIssueData,
	STATUS_LABEL,
} from "../../../customers/data/issues"
import { makeCustomerQueries, MemberRow } from "../../../customers/data/queries"
import { IssueSlaRow, makeSlaQueries } from "../../../customers/data/sla"
import { slaChip } from "../../../customers/ui/sla-chip"

export const IssueFailure = Schema.Literals(["NotFound", "InvalidRequest", "Other"])
export type IssueFailure = typeof IssueFailure.Type

export const IssueControlMessage = UiSchema.TaggedEnum({
	UpdatedIssue: { issue: Schema.NullOr(IssueRow) },
	UpdatedSla: { issueId: CustomerIssueId, sla: Schema.NullOr(IssueSlaRow) },
	UpdatedMembers: { members: Schema.Array(MemberRow) },
	SelectedStatus: { id: Schema.String },
	SelectedAssignee: { id: Schema.String },
	PressedCreate: {},
	SucceededUpdate: {},
	FailedUpdate: { reason: IssueFailure },
	SucceededCreate: {},
	FailedCreate: { reason: IssueFailure },
})
export type IssueControlMessage = typeof IssueControlMessage.Type

export const IssueControlProps = Schema.Struct({
	organizationId: OrganizationId,
	/** The linked channel the thread hangs off. */
	channelId: ChannelId,
	/** The thread's starter message: the issue's root. */
	rootMessageId: MessageId,
	userId: UserId,
	inboxHref: Schema.String,
	/** The shell's clock, which the SLA chip counts down with. */
	nowMs: Schema.Finite,
})
export type IssueControlProps = typeof IssueControlProps.Type

export const IssueControlModel = Schema.Struct({
	issue: Schema.NullOr(IssueRow),
	sla: Schema.NullOr(IssueSlaRow),
	/** The issue query has answered: until then neither the chips nor "Create issue" show. */
	hasLoaded: Schema.Boolean,
	/** "Create issue" is running; cleared when it settles or the issue arrives. */
	isCreating: Schema.Boolean,
	members: Schema.Array(MemberRow),
})
export type IssueControlModel = typeof IssueControlModel.Type

/** A status or assignee change: the synced row changes at once, then the RPC. */
export class UpdateThreadIssue extends Command.Service<UpdateThreadIssue>()("hazel/chat/thread/UpdateIssue", {
	args: {
		organizationId: OrganizationId,
		issueId: CustomerIssueId,
		actor: UserId,
		status: Schema.optionalKey(Customers.IssueStatus),
		assigneeUserId: Schema.optionalKey(Schema.NullOr(UserId)),
	},
	success: IssueControlMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const data = yield* ClientData
			const rpc = yield* HazelRpc
			const issues = makeIssueData(data)
			return ({ organizationId, issueId, actor, status, assigneeUserId }) => {
				const change: IssueChange = {}
				if (status !== undefined) change.status = status
				if (assigneeUserId !== undefined) change.assigneeUserId = assigneeUserId
				return issues.updateIssueAction({ organizationId, issueId, actor, change }).pipe(
					Effect.provideService(HazelRpc, rpc),
					Effect.as(IssueControlMessage.SucceededUpdate()),
					// The optimistic row rolls back; the toast says which of three it was.
					Effect.catchTags({
						CustomersNotFoundError: () =>
							Effect.succeed(IssueControlMessage.FailedUpdate({ reason: "NotFound" })),
						CustomersInvalidRequestError: () =>
							Effect.succeed(IssueControlMessage.FailedUpdate({ reason: "InvalidRequest" })),
					}),
					catchCommon(() => IssueControlMessage.FailedUpdate({ reason: "Other" })),
				)
			}
		}),
	)
}

/** "Create issue" on the thread's starter message; the server answers an existing issue as it is. */
export class CreateThreadIssue extends Command.Service<CreateThreadIssue>()("hazel/chat/thread/CreateIssue", {
	args: { organizationId: OrganizationId, channelId: ChannelId, messageId: MessageId },
	success: IssueControlMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const data = yield* ClientData
			const rpc = yield* HazelRpc
			const issues = makeIssueData(data)
			return (args) =>
				issues.createIssueFromMessageAction(args).pipe(
					Effect.provideService(HazelRpc, rpc),
					Effect.as(IssueControlMessage.SucceededCreate()),
					// Nothing changed locally; the toast says why.
					Effect.catchTags({
						CustomersNotFoundError: () =>
							Effect.succeed(IssueControlMessage.FailedCreate({ reason: "NotFound" })),
						CustomersInvalidRequestError: () =>
							Effect.succeed(IssueControlMessage.FailedCreate({ reason: "InvalidRequest" })),
					}),
					catchCommon(() => IssueControlMessage.FailedCreate({ reason: "Other" })),
				)
		}),
	)
}

export const ASSIGN_ME = "me"
export const ASSIGN_NONE = "none"
const ASSIGN_USER = "user:"

/** The assignee a menu entry names: a user, nobody (null), or no change (undefined). */
export const assigneeOfEntry = (
	id: string,
	members: ReadonlyArray<MemberRow>,
	userId: UserId,
): UserId | null | undefined => {
	if (id === ASSIGN_ME) return userId
	if (id === ASSIGN_NONE) return null
	if (!id.startsWith(ASSIGN_USER)) return undefined
	const picked = id.slice(ASSIGN_USER.length)
	return members.find((member) => member.id === picked)?.id
}

const isStatus = (id: string): id is Customers.IssueStatus =>
	(ISSUE_STATUSES as ReadonlyArray<string>).includes(id)

/** The issue the strip shows: one filed as not support is a conversation in chat. */
export const shownIssueOf = (model: IssueControlModel) =>
	model.issue !== null && isFiltered(model.issue) ? null : model.issue

const updateToast = (reason: IssueFailure) =>
	ShowToast.make({
		toast: Match.value(reason).pipe(
			Match.when("NotFound", () => ({
				intent: "error" as const,
				title: "Issue not found",
				description: "It may have been deleted.",
			})),
			Match.when("InvalidRequest", () => ({
				intent: "error" as const,
				title: "Couldn't update the issue",
				description: "That member may have left the organization.",
			})),
			Match.orElse(() => ({
				intent: "error" as const,
				title: "Something went wrong",
				description: "Please try again.",
			})),
		),
	})

const createToast = (reason: IssueFailure) =>
	ShowToast.make({
		toast: Match.value(reason).pipe(
			Match.when("NotFound", () => ({
				intent: "error" as const,
				title: "Message not found",
				description: "This message may have been deleted.",
			})),
			Match.when("InvalidRequest", () => ({
				intent: "error" as const,
				title: "Couldn't create an issue",
				description: "Issues open on top-level messages of channels linked to a customer.",
			})),
			Match.orElse(() => ({
				intent: "error" as const,
				title: "Something went wrong",
				description: "Please try again.",
			})),
		),
	})

const assigneeName = (issue: IssueRow, members: ReadonlyArray<MemberRow>, userId: UserId) =>
	issue.assigneeUserId === null
		? "Unassigned"
		: issue.assigneeUserId === userId
			? "You"
			: (members.find((member) => member.id === issue.assigneeUserId)?.name ?? "Assigned")

const statusEntries = (issue: IssueRow): Content.MenuGroups => [
	{
		entries: ISSUE_STATUSES.map((status) => ({
			id: status,
			label: STATUS_LABEL[status],
			checked: status === issue.status ? true : undefined,
		})),
	},
]

const assignEntries = (
	issue: IssueRow,
	members: ReadonlyArray<MemberRow>,
	userId: UserId,
): Content.MenuGroups => [
	{
		entries: [
			{
				id: ASSIGN_ME,
				label: "Assign to me",
				checked: issue.assigneeUserId === userId ? true : undefined,
			},
			{ id: ASSIGN_NONE, label: "Unassign" },
		],
	},
	{
		title: "Team",
		entries: members
			.filter((member) => member.id !== userId)
			.map((member) => ({
				id: `${ASSIGN_USER}${member.id}`,
				label: member.name,
				checked: issue.assigneeUserId === member.id ? true : undefined,
			})),
	},
]

export const IssueControlNoDeps = Hazel.component({
	name: "IssueControl",
	props: IssueControlProps,
	model: IssueControlModel,
	message: IssueControlMessage,
}).make({
	init: () => ({ issue: null, sla: null, hasLoaded: false, isCreating: false, members: [] }),
	update: {
		UpdatedIssue: ($, { issue }) =>
			$.evolve({
				issue: () => issue,
				sla: (sla) => (sla !== null && sla.id === issue?.id ? sla : null),
				hasLoaded: () => true,
				// Still creating until the issue is there (a filed one is being brought back).
				isCreating: (isCreating) => isCreating && (issue === null || isFiltered(issue)),
			}),
		UpdatedSla: ($, { issueId, sla }) =>
			$.model.issue?.id === issueId ? $.evolve({ sla: () => sla }) : $.model,
		UpdatedMembers: ($, { members }) => $.evolve({ members: () => members }),
		SelectedStatus: ($, { id }) => {
			const issue = $.model.issue
			return issue === null || !isStatus(id) || issue.status === id
				? $.model
				: $.run(
						UpdateThreadIssue.make({
							organizationId: $.props.organizationId,
							issueId: issue.id,
							actor: $.props.userId,
							status: id,
						}),
					)
		},
		SelectedAssignee: ($, { id }) => {
			const issue = $.model.issue
			const assigneeUserId = assigneeOfEntry(id, $.model.members, $.props.userId)
			return issue === null || assigneeUserId === undefined || issue.assigneeUserId === assigneeUserId
				? $.model
				: $.run(
						UpdateThreadIssue.make({
							organizationId: $.props.organizationId,
							issueId: issue.id,
							actor: $.props.userId,
							assigneeUserId,
						}),
					)
		},
		PressedCreate: ($) =>
			$.model.isCreating || shownIssueOf($.model) !== null
				? $.model
				: $.evolve({ isCreating: () => true }).run(
						CreateThreadIssue.make({
							organizationId: $.props.organizationId,
							channelId: $.props.channelId,
							messageId: $.props.rootMessageId,
						}),
					),
		SucceededUpdate: ($) => $.model,
		FailedUpdate: ($, { reason }) => $.run(updateToast(reason)),
		SucceededCreate: ($) =>
			$.evolve({ isCreating: () => false }).run(
				ShowToast.make({
					toast: {
						intent: "success",
						title: "Issue created",
						description: "Find it in the support inbox.",
					},
				}),
			),
		FailedCreate: ($, { reason }) => $.evolve({ isCreating: () => false }).run(createToast(reason)),
	},
	subscriptions: ({ props, model }) => [
		Subscription.make(
			"issue",
			[props.organizationId, props.channelId, props.rootMessageId],
			([organizationId, channelId, rootMessageId]) =>
				withData((data) =>
					makeIssueData(data).issueAtMessageStream(
						OrganizationId.make(organizationId),
						ChannelId.make(channelId),
						MessageId.make(rootMessageId),
						(issue) => IssueControlMessage.UpdatedIssue({ issue }),
					),
				),
		),
		Subscription.make("sla", [props.organizationId, model.issue?.id ?? ""], ([organizationId, issueId]) =>
			issueId === ""
				? Stream.empty
				: withData((data) =>
						makeSlaQueries(data).issueSlaStream(
							OrganizationId.make(organizationId),
							CustomerIssueId.make(issueId),
							(sla) =>
								IssueControlMessage.UpdatedSla({
									issueId: CustomerIssueId.make(issueId),
									sla,
								}),
						),
					),
		),
		Subscription.make("members", [props.organizationId], ([organizationId]) =>
			withData((data) =>
				makeCustomerQueries(data).orgMembersStream(OrganizationId.make(organizationId), (members) =>
					IssueControlMessage.UpdatedMembers({ members }),
				),
			),
		),
	],
	view: (h, model) => {
		const { props } = h
		if (!model.hasLoaded) return h.stack.key("issue-control")
		const issue = shownIssueOf(model)
		// HAZEL-GAP(p4-issue-status-dot): today's status chip leads with a coloured dot; the menu's check marks the status.
		const children =
			issue === null
				? [
						h.button
							.key("create")
							.label(model.isCreating ? "Creating issue..." : "Create issue")
							.icon("plus-circle")
							.variant("ghost")
							.size("xsmall")
							.loading(model.isCreating)
							.on("press", IssueControlMessage.PressedCreate()),
					]
				: [
						h.menu
							.key("status")
							.label(`Status: ${STATUS_LABEL[issue.status]}`)
							.entries(statusEntries(issue))
							.trigger(
								h.button
									.label(STATUS_LABEL[issue.status])
									.trailingIcon("chevron-down")
									.variant("ghost")
									.size("xsmall"),
							)
							.on("select", ({ id }) => IssueControlMessage.SelectedStatus({ id })),
						h.menu
							.key("assignee")
							.label(`Assignee: ${assigneeName(issue, model.members, props.userId)}`)
							.entries(assignEntries(issue, model.members, props.userId))
							.trigger(
								h.button
									.label(assigneeName(issue, model.members, props.userId))
									.icon("user")
									.trailingIcon("chevron-down")
									.variant("ghost")
									.size("xsmall"),
							)
							.on("select", ({ id }) => IssueControlMessage.SelectedAssignee({ id })),
						slaChip(h, { sla: model.sla ?? undefined, nowMs: props.nowMs, status: issue.status }),
						h.spacer,
						h.link
							.key("inbox")
							.label("Open in inbox")
							.href(props.inboxHref)
							.tone("muted")
							.icon("support"),
					]
		return h.stack
			.key("issue-control")
			.axis("horizontal")
			.align("center")
			.density("tight")
			.wrap()
			.inset("bar")
			.children(...children)
	},
})

/** The strip with its Commands, on the host's `ClientData` and `HazelRpc`. */
export const IssueControl = IssueControlNoDeps.pipe(
	Component.provide(Layer.mergeAll(UpdateThreadIssue.layer, CreateThreadIssue.layer)),
)
