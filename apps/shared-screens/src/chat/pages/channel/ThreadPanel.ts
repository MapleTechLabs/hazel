/**
 * Discord's thread sidebar: the thread's name with its actions (generate a name, rename, follow, open in
 * full view, close), the support issue strip in a linked channel, the thread's own list (its starter
 * message first) and its composer. Keyed by the thread, so another thread starts fresh. Reading it marks
 * it read while the window is focused.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { ClientData, HazelRpc } from "@hazel/client-data"
import { CALL_CHAT_NAME, DEFAULT_THREAD_NAME } from "@hazel/domain/thread-id"
import { ChannelId, ChannelMemberId, MessageId, OrganizationId, UserId } from "@hazel/schema"
import { Tessera } from "@hazel/ui/vocabulary/index"
import { and, eq, isNull } from "@tanstack/db"
import { Effect, Layer, Schema, Stream } from "effect"
import { withData } from "../../../app/live"
import { Navigate, OpenModal, ShowToast } from "../../../app/requests"
import { catchCommon } from "../../../lib/failure-message"
import { ChannelComposer } from "../../composer/ChannelComposer"
import { channelStream } from "../../header/queries"
import { Activity } from "../../messages"
import { IssueControl } from "./IssueControl"
import { PageMessageList } from "./lists"

export const ThreadPanelProps = Schema.Struct({
	threadChannelId: ChannelId,
	/** The message the thread hangs off (its starter, in the parent channel). */
	messageId: MessageId,
	parentChannelId: ChannelId,
	organizationId: OrganizationId,
	userId: UserId,
	orgSlug: Schema.String,
	/** False while `channel.createThread` runs: the composer's sends wait, and there is nothing to follow. */
	ready: Schema.Boolean,
	/** The channel is linked to a customer: the starter is a support issue. */
	linked: Schema.Boolean,
	cdnUrl: Schema.String,
	linkPreviewUrl: Schema.String,
	nowMs: Schema.Finite,
	/** The window is focused: replies shown are read. */
	windowFocused: Schema.Boolean,
	/**
	 * A "Generate thread name" for this thread runs. The page holds it per thread, so closing and
	 * reopening the panel while the name generates neither forgets it nor allows a second one.
	 */
	isNaming: Schema.Boolean,
	/**
	 * Drawn in the call's own view, beside its tiles (`VoiceStage`): the call is already on screen, so
	 * the list does not open with its card, and the bar only closes the chat (the thread's other
	 * actions stay on the card's thread in its channel).
	 */
	inCall: Schema.optionalKey(Schema.Boolean),
})
export type ThreadPanelProps = typeof ThreadPanelProps.Type

export const ThreadPanelMessage = UiSchema.TaggedEnum({
	UpdatedName: { name: Schema.NullOr(Schema.String) },
	/** Whether the starter is a call's card (`voice_calls`): the thread is that call's chat. */
	UpdatedIsCall: { isCall: Schema.Boolean },
	/** The user's membership of the thread (following it); null when none. */
	UpdatedMember: { memberId: Schema.NullOr(ChannelMemberId) },
	UpdatedActivity: { activity: Schema.NullOr(Activity) },
	Focused: {},
	PressedClose: {},
	PressedGenerateName: {},
	PressedRename: {},
	PressedFullView: {},
	PressedFollow: {},
	CompletedFollow: { isFollowing: Schema.Boolean, isSuccess: Schema.Boolean },
	CompletedRead: {},
	/** The thread's list opened an overlay, or closed its last one. */
	ChangedListOverlay: { open: Schema.Boolean },
})
export type ThreadPanelMessage = typeof ThreadPanelMessage.Type

export const ThreadPanelEvents = UiSchema.TaggedEnum({
	RequestedClose: {},
	/** "Generate thread name"; the page runs it unless one runs for this thread. */
	RequestedGenerateName: {},
	/** The thread's list opened an overlay, or closed its last one (the page's keys wait). */
	ChangedOverlay: { open: Schema.Boolean },
})

export const ThreadPanelModel = Schema.Struct({
	name: Schema.NullOr(Schema.String),
	/** Undefined until the membership query answers. */
	memberId: Schema.optional(Schema.NullOr(ChannelMemberId)),
	activity: Schema.NullOr(Activity),
	/** The newest reply the panel has marked read; 0 before the first. */
	readUpToMs: Schema.Finite,
	/** The thread is a call's chat: named for it, and never named by AI. */
	isCall: Schema.Boolean,
})
export type ThreadPanelModel = typeof ThreadPanelModel.Type

/** Follow (join) or unfollow (leave) the thread; the membership query shows the result. */
export class ToggleFollowThread extends Command.Service<ToggleFollowThread>()(
	"hazel/chat/thread/ToggleFollow",
	{ args: { channelId: ChannelId, memberId: Schema.NullOr(ChannelMemberId) }, success: ThreadPanelMessage },
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			const data = yield* ClientData
			return ({ channelId, memberId }) =>
				Effect.suspend((): Effect.Effect<unknown, unknown> =>
					memberId === null
						? rpc("channelMember.create", { channelId })
						: rpc("channelMember.delete", {
								id: memberId,
								organizationId: data.hints.orgOfChannelMember(memberId),
							}),
				).pipe(
					Effect.as(
						ThreadPanelMessage.CompletedFollow({
							isFollowing: memberId === null,
							isSuccess: true,
						}),
					),
					Effect.tapError((error) => Effect.logWarning("follow thread failed", error)),
					Effect.orElseSucceed(() =>
						ThreadPanelMessage.CompletedFollow({
							isFollowing: memberId === null,
							isSuccess: false,
						}),
					),
				)
		}),
	)
}

/** The thread read (Discord reads a thread you have open). Best effort: a failure leaves it unread. */
export class ReadThread extends Command.Service<ReadThread>()("hazel/chat/thread/Read", {
	args: { channelId: ChannelId },
	success: ThreadPanelMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelRpc),
			(rpc) =>
				({ channelId }) =>
					rpc("channelMember.clearNotifications", { channelId }).pipe(
						Effect.tapError((error) => Effect.logWarning("read thread failed", error)),
						Effect.ignore,
						Effect.as(ThreadPanelMessage.CompletedRead()),
					),
		),
	)
}

/** Each failure of "Generate thread name", in today's words. */
const NAME_FAILURES = new Map<string, readonly [string, string]>([
	["ChannelNotFoundError", ["Thread not found", "This thread may have been deleted."]],
	["ThreadChannelNotFoundError", ["Thread not found", "This thread may have been deleted."]],
	[
		"InvalidChannelRequestError",
		["Cannot name this thread", "This channel is not a thread, or its original message is gone."],
	],
	[
		"OriginalMessageNotFoundError",
		["Original message not found", "The message that started this thread could not be found."],
	],
	["ThreadContextQueryError", ["Database error", "Failed to load thread data. Please try again."]],
	[
		"AIProviderUnavailableError",
		["AI service unavailable", "The AI service is temporarily unavailable. Please try again later."],
	],
	["AIRateLimitError", ["AI rate limited", "Please wait a moment and try again."]],
	[
		"AIResponseParseError",
		["AI response error", "The AI returned an unexpected response. Please try again."],
	],
	["ThreadNameUpdateError", ["Update failed", "Failed to save the thread name. Please try again."]],
])

export const nameFailureToast = (failure: string) => {
	const [title, description] = NAME_FAILURES.get(failure) ?? ["Something went wrong", "Please try again."]
	return ShowToast.make({ toast: { intent: "error", title, description } })
}

/**
 * The read step after a change (new replies, the membership, focus back): while the window is
 * focused and someone else wrote after what the panel last marked read, the thread is read now.
 * Only a thread the user follows has a read state: the server refuses the clear for anyone else.
 */
export const readStep = (
	model: ThreadPanelModel,
	props: Pick<ThreadPanelProps, "ready" | "windowFocused" | "userId">,
): { readonly model: ThreadPanelModel; readonly read: boolean } => {
	const newest = model.activity
	if (
		!props.ready ||
		model.memberId == null ||
		!props.windowFocused ||
		newest === null ||
		newest.lastMessageAtMs <= model.readUpToMs
	)
		return { model, read: false }
	return {
		model: { ...model, readUpToMs: newest.lastMessageAtMs },
		read: newest.lastMessageAuthorId !== props.userId,
	}
}

const ownMembershipStream = (channelId: ChannelId, userId: UserId) =>
	withData((data) =>
		data.liveQueryStream<{ id: ChannelMemberId }, ThreadPanelMessage>(
			(q) =>
				q
					.from({ member: data.collections.channelMemberCollection })
					.where(({ member }) =>
						and(
							eq(member.channelId, channelId),
							eq(member.userId, userId),
							isNull(member.deletedAt),
						),
					)
					.select(({ member }) => ({ id: member.id })),
			(rows) => ThreadPanelMessage.UpdatedMember({ memberId: rows[0]?.id ?? null }),
		),
	)

const threadActivityStream = (channelId: ChannelId) =>
	withData((data) =>
		data.liveQueryStream<{ lastMessageAt: Date; lastMessageAuthorId: UserId }, ThreadPanelMessage>(
			(q) =>
				q
					.from({ activity: data.collections.channelActivityCollection })
					.where(({ activity }) => eq(activity.channelId, channelId))
					.select(({ activity }) => ({
						lastMessageAt: activity.lastMessageAt,
						lastMessageAuthorId: activity.lastMessageAuthorId,
					})),
			(rows) => {
				const row = rows[0]
				return ThreadPanelMessage.UpdatedActivity({
					activity:
						row === undefined
							? null
							: {
									lastMessageAtMs: row.lastMessageAt.getTime(),
									lastMessageAuthorId: row.lastMessageAuthorId,
								},
				})
			},
		),
	)

/** Whether `messageId` is a call's card, from the starter's channel's calls. */
const isCallStream = (messageId: MessageId) =>
	withData((data) =>
		data.liveQueryStream<{ id: MessageId }, ThreadPanelMessage>(
			(q) =>
				q
					.from({ call: data.collections.voiceCallCollection })
					.where(({ call }) => eq(call.id, messageId))
					.select(({ call }) => ({ id: call.id })),
			(rows) => ThreadPanelMessage.UpdatedIsCall({ isCall: rows.length > 0 }),
		),
	)

/**
 * The panel's title. A call's chat made before threads were named for it is still called "Thread":
 * it says what it is all the same.
 */
export const threadTitle = (name: string | null, isCall: boolean) =>
	isCall && (name === null || name === "" || name === DEFAULT_THREAD_NAME)
		? CALL_CHAT_NAME
		: name || DEFAULT_THREAD_NAME

/** What a call's chat says beside its call while nobody has written. */
export const CALL_CHAT_EMPTY = {
	title: "No messages yet",
	description: "Share a link or a note with everyone in the call. It stays on the call's card afterwards.",
}

const Def = Tessera.component({
	name: "ThreadPanel",
	props: ThreadPanelProps,
	model: ThreadPanelModel,
	message: ThreadPanelMessage,
	events: ThreadPanelEvents,
})

/** The model after a change, marked read when that is due, with the read to run. */
const reading = Def.update(($) => {
	const step = readStep($.model, $.props)
	return step.read
		? $.evolve({ readUpToMs: () => step.model.readUpToMs }).run(
				ReadThread.make({ channelId: $.props.threadChannelId }),
			)
		: step.model === $.model
			? $.model
			: $.evolve({ readUpToMs: () => step.model.readUpToMs })
})

export const ThreadPanelNoDeps = Def.make({
	init: () => ({ name: null, activity: null, readUpToMs: 0, isCall: false }),
	update: {
		UpdatedName: ($, { name }) => $.evolve({ name: () => name }),
		UpdatedIsCall: ($, { isCall }) => $.evolve({ isCall: () => isCall }),
		UpdatedMember: ($, { memberId }) => {
			const step = readStep({ ...$.model, memberId }, $.props)
			const next = $.evolve({ memberId: () => memberId, readUpToMs: () => step.model.readUpToMs })
			return step.read ? next.run(ReadThread.make({ channelId: $.props.threadChannelId })) : next
		},
		UpdatedActivity: ($, { activity }) => {
			const step = readStep({ ...$.model, activity }, $.props)
			const next = $.evolve({ activity: () => activity, readUpToMs: () => step.model.readUpToMs })
			return step.read ? next.run(ReadThread.make({ channelId: $.props.threadChannelId })) : next
		},
		Focused: reading,
		PressedClose: ($) => $.emit(ThreadPanelEvents.RequestedClose()),
		PressedGenerateName: ($) =>
			$.props.isNaming || $.model.isCall ? $.model : $.emit(ThreadPanelEvents.RequestedGenerateName()),
		PressedRename: ($) =>
			$.run(OpenModal.make({ modal: { _tag: "RenameThread", threadId: $.props.threadChannelId } })),
		PressedFullView: ($) =>
			$.run(
				Navigate.make({
					href: `/${$.props.orgSlug}/chat/${$.props.threadChannelId}`,
					replace: false,
				}),
			),
		PressedFollow: ($) =>
			!$.props.ready || $.model.memberId === undefined
				? $.model
				: $.run(
						ToggleFollowThread.make({
							channelId: $.props.threadChannelId,
							memberId: $.model.memberId,
						}),
					),
		CompletedFollow: ($, { isFollowing, isSuccess }) =>
			$.run(
				ShowToast.make({
					toast: isSuccess
						? {
								intent: "success",
								title: isFollowing ? "Following thread" : "Unfollowed thread",
								description: null,
							}
						: {
								intent: "error",
								title: isFollowing
									? "Couldn't follow the thread"
									: "Couldn't unfollow the thread",
								description: null,
							},
				}),
			),
		CompletedRead: ($) => $.model,
		ChangedListOverlay: ($, { open }) => $.emit(ThreadPanelEvents.ChangedOverlay({ open })),
	},
	subscriptions: ({ props }) => [
		Subscription.make("name", [props.threadChannelId], ([id]) =>
			channelStream(ChannelId.make(id), (channel) =>
				ThreadPanelMessage.UpdatedName({ name: channel?.name ?? null }),
			),
		),
		Subscription.make("call", [props.messageId], ([id]) => isCallStream(MessageId.make(id))),
		// Before `channel.createThread` answered, its object refuses the reads.
		...(props.ready
			? [
					Subscription.make("member", [props.threadChannelId, props.userId], ([id, userId]) =>
						ownMembershipStream(ChannelId.make(id), UserId.make(userId)),
					),
					Subscription.make("activity", [props.threadChannelId], ([id]) =>
						threadActivityStream(ChannelId.make(id)),
					),
				]
			: []),
		Subscription.make("focus", [props.windowFocused], ([focused]) =>
			focused ? Stream.make(ThreadPanelMessage.Focused()) : Stream.empty,
		),
	],
	view: (h, model) => {
		const { props } = h
		const inCall = props.inCall === true
		// Beside its call the panel is a call's chat from its first frame, before the query says so.
		const isCall = model.isCall || inCall
		const following = props.ready && model.memberId !== undefined ? model.memberId !== null : null
		const tool = (
			key: string,
			label: string,
			icon: Parameters<typeof h.button.icon>[0],
			message: ThreadPanelMessage,
		) =>
			h.button
				.key(key)
				.label(label)
				.icon(icon)
				.iconOnly()
				.variant("ghost")
				.size("small")
				.on("press", message)
		return (
			h.screen
				.key("thread-panel")
				.surface("panel")
				// The list over the composer has the whole height and scrolls itself.
				.fill(true)
				// Where the panel covers the page (a phone), its back closes it: the native stack's
				// own, or the bar's on the web.
				.compactBack(!inCall)
				.on("back", ThreadPanelMessage.PressedClose())
				.title(threadTitle(model.name, isCall))
				.toolbar(
					// A call's chat is named for its call: nothing to generate or rename.
					isCall
						? null
						: h.button
								.key("name")
								.label("Generate thread name")
								.icon("pen-sparkle")
								.iconOnly()
								.variant("ghost")
								.size("small")
								.loading(props.isNaming)
								.disabled(props.isNaming)
								.on("press", ThreadPanelMessage.PressedGenerateName()),
					isCall
						? null
						: tool("rename", "Rename thread", "edit", ThreadPanelMessage.PressedRename()),
					// Beside the call the bar only closes the chat: following it and its full view (which
					// would leave the call's view) are the card's thread's, in the channel.
					following === null || inCall
						? null
						: tool(
								"follow",
								following ? "Unfollow thread" : "Follow thread",
								following ? "bell" : "bell-off",
								ThreadPanelMessage.PressedFollow(),
							),
					props.ready && !inCall
						? tool("full", "Open in full view", "maximize", ThreadPanelMessage.PressedFullView())
						: null,
					// Where the panel covers the page (a phone), its back closes it.
					tool(
						"close",
						isCall ? "Close call chat" : "Close thread",
						"close",
						ThreadPanelMessage.PressedClose(),
					).regularOnly(!inCall),
				)
				.children(
					props.linked
						? IssueControl(h, {
								key: props.messageId,
								props: {
									organizationId: props.organizationId,
									channelId: props.parentChannelId,
									rootMessageId: props.messageId,
									userId: props.userId,
									inboxHref: `/${props.orgSlug}/customers/inbox`,
									nowMs: props.nowMs,
								},
							})
						: null,
					// At once, starter and all: until the thread exists the list is `fresh` (no replies, and
					// no reads its object would refuse).
					h.stack.key("thread-list").children(
						PageMessageList(h, {
							key: props.threadChannelId,
							props: {
								channelId: props.threadChannelId,
								userId: props.userId,
								cdnUrl: props.cdnUrl,
								linkPreviewUrl: props.linkPreviewUrl,
								nowMs: props.nowMs,
								// Beside the call its card would say what the tiles already do (and offer
								// to "Open" the view it is in): the chat starts at its first message.
								starterId: inCall ? null : props.messageId,
								threads: false,
								fresh: !props.ready,
								empty: inCall ? CALL_CHAT_EMPTY : null,
							},
							onEmit: {
								// The thread's read state is the panel's own (`readStep`).
								MarkedRead: () => undefined,
								ChangedOverlay: ({ open }) => ThreadPanelMessage.ChangedListOverlay({ open }),
							},
						}),
					),
					h.stack.key("thread-composer").children(
						// Typing starts at once; a send or a file waits for the thread to exist.
						ChannelComposer(h, {
							key: props.threadChannelId,
							props: {
								channelId: props.threadChannelId,
								organizationId: props.organizationId,
								userId: props.userId,
								placeholder: isCall ? "Message the call..." : "Reply in thread...",
								ready: props.ready,
								autoFocus: true,
							},
						}),
					),
				)
		)
	},
})

/** The panel with its Commands; the page provides the data, the RPC and the lists' and composers' hosts. */
export const ThreadPanel = ThreadPanelNoDeps.pipe(
	Component.provide(Layer.mergeAll(ToggleFollowThread.layer, ReadThread.layer)),
)
