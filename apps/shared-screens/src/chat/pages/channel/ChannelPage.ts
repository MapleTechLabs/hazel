/**
 * `/$orgSlug/chat/$id` with its Messages, Files and All media tabs, on every host: the channel header
 * (a phone's bar), the tab bar, then the message list over the composer (a join banner for someone not
 * in the channel), or the files pages. Its panel, a thread or the channel's details, is beside it on a
 * wide screen (a thread's resizable) and pushed over it where screens stack (`splitView`'s detail);
 * over it the viewer of a message's pictures. The page owns the channel's shortcuts, typing outside any
 * field, and clearing the channel's notifications while it is read (`notification-clear.ts`).
 */
import { channelContext, PageContext } from "../../../app/page-context"
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { ClientData, HazelRpc } from "@hazel/client-data"
import { threadChannelIdOf } from "@hazel/domain/thread-id"
import { ChannelId, MessageId, OrganizationId, UserId } from "@hazel/schema"
import { Content, Tessera } from "@hazel/ui/vocabulary/index"
import { and, eq, isNull } from "@tanstack/db"
import { Duration, Effect, Layer, Match, Schema, Stream } from "effect"
import * as Digest from "effect/crypto/Digest"
import { isInFront } from "../../../app/in-front"
import { withData } from "../../../app/live"
import { Navigate, ShowToast } from "../../../app/requests"
import { ChannelDetails } from "../../../channel-settings/ChannelDetails"
import { catchCommon } from "../../../lib/failure-message"
import { ChannelComposer } from "../../composer/ChannelComposer"
import { ComposerRequests, type ComposerRequest } from "../../composer/host"
import {
	FileActionOutcome,
	isFileAction,
	outcomeToast,
	RunFileAction,
	viewerEntries,
} from "../../files/actions"
import { filesHref, mediaHref } from "../../files/viewer"
import { ChannelHeader, channelHeaderLayer } from "../../header/ChannelHeader"
import { JoinBanner, joinBannerLayer } from "../../header/JoinBanner"
import { channelStream, customerStream } from "../../header/queries"
import { activityStream, MessageListControl, readPositionStream } from "../../live"
import { Activity, type ListCommand } from "../../messages"
import { FilesPage } from "../files/FilesPage"
import { MediaPage } from "../files/media/MediaPage"
import {
	ChannelHotkey,
	ChannelKeys,
	ChannelPageEvents,
	ChannelPageHost,
	GlobalInput,
	PageEvent,
	pageComposerHostLayer,
	pageInFront,
	pageListHostLayer,
} from "./host"
import { ChannelPageOrg, PageMessageList } from "./lists"
import * as NotificationClear from "./notification-clear"
import { nameFailureToast, ThreadPanel } from "./ThreadPanel"

export const ChannelTab = Schema.Literals(["messages", "files", "media"])
export type ChannelTab = typeof ChannelTab.Type

export const ChannelPageProps = Schema.Struct({
	orgSlug: Schema.String,
	channelId: ChannelId,
	tab: ChannelTab,
	organizationId: OrganizationId,
	userId: UserId,
	cdnUrl: Schema.String,
	linkPreviewUrl: Schema.String,
	nowMs: Schema.Finite,
	/** The user's keys for the page's shortcuts. */
	keys: ChannelKeys,
	/** A modal or the command palette holds the keyboard. */
	overlayOpen: Schema.Boolean,
	/** Signed in with the organization loaded: the channel's notifications can be cleared. */
	ready: Schema.Boolean,
})
export type ChannelPageProps = typeof ChannelPageProps.Type

/** `isThreadCreating`: the panel opens on the derived id while `channel.createThread` runs. */
export const ThreadCreation = Schema.Literals(["Creating", "Created"])

export const OpenThread = Schema.Struct({
	threadChannelId: ChannelId,
	/** The message the thread hangs off. */
	messageId: MessageId,
	creation: ThreadCreation,
})
export type OpenThread = typeof OpenThread.Type

export const PageChannel = Schema.Struct({ type: Schema.String, name: Schema.String })

export const ChannelMember = Schema.Struct({ userId: UserId, notificationCount: Schema.Finite })

export const ChannelPageModel = Schema.Struct({
	channel: Schema.NullOr(PageChannel),
	/** Null until the members query answers. */
	members: Schema.NullOr(Schema.Array(ChannelMember)),
	/** Linked to a customer: a thread's starter is a support issue. */
	linked: Schema.Boolean,
	/** The channel's newest message and the user's read position, once their queries answered. */
	activity: Schema.optional(Schema.NullOr(Activity)),
	readUpToMs: Schema.optional(Schema.NullOr(Schema.Finite)),
	notifications: NotificationClear.Model,
	thread: Schema.NullOr(OpenThread),
	/**
	 * The message whose thread id is being looked up (`FindThreadId`), so a lookup something else
	 * replaced (the details, another thread, the panel closed) opens nothing when it answers.
	 */
	findingThreadOf: Schema.NullOr(MessageId),
	/** The channel's details are open in the panel (a thread replaces them, and they a thread). */
	details: Schema.Boolean,
	/** The thread panel's width, the same for every thread; null until read from storage. */
	threadWidth: Schema.NullOr(Schema.Finite),
	/** The viewer over a message's pictures and videos. */
	viewer: Schema.NullOr(Schema.Struct({ items: Schema.Array(Content.Attachment), index: Schema.Finite })),
	/**
	 * The page's parts with an overlay open (`OverlaySource`): a list's reaction picker, profile card,
	 * action sheet or render fullscreen, a composer's emoji or GIF picker. Today's `hasOpenDialog`.
	 */
	overlays: Schema.Array(Schema.String),
	/**
	 * Threads whose "Generate thread name" runs. Held here, not in the panel, so a panel closed and
	 * reopened meanwhile still shows it running and can't start a second one.
	 */
	namingThreadIds: Schema.Array(ChannelId),
})
export type ChannelPageModel = typeof ChannelPageModel.Type

export const ClearFailure = Schema.Literals(["ChannelNotFound", "Other"])

export const ChannelPageMessage = UiSchema.TaggedEnum({
	UpdatedChannel: { channel: Schema.NullOr(PageChannel) },
	UpdatedMembers: { members: Schema.Array(ChannelMember) },
	UpdatedLinked: { linked: Schema.Boolean },
	UpdatedActivity: { activity: Schema.NullOr(Activity) },
	UpdatedReadPosition: { readUpToMs: Schema.NullOr(Schema.Finite) },
	ChangedReady: { ready: Schema.Boolean },
	ChangedFocus: { focused: Schema.Boolean },
	ChangedInFront: { inFront: Schema.Boolean },
	ReceivedEvent: { event: PageEvent },
	PressedHotkey: { action: ChannelHotkey },
	Typed: { input: GlobalInput },
	ChangedTab: { id: Schema.String },
	/** The list's bar "Mark as read". */
	MarkedRead: {},
	ClosedThread: {},
	ClosedDetails: {},
	/** The panel's own dismissal (a swipe back, Escape, a scrim): whichever it shows closes. */
	DismissedPanel: {},
	ResizedThread: { width: Schema.Finite },
	LoadedThreadWidth: { width: Schema.NullOr(Schema.Finite) },
	ChangedViewer: { index: Schema.Finite },
	SelectedViewerEntry: { id: Schema.String },
	DismissedViewer: {},
	CompletedFileAction: { outcome: FileActionOutcome },
	SucceededClear: { channelId: ChannelId },
	FailedClear: { channelId: ChannelId, reason: ClearFailure },
	ElapsedRetry: { channelId: ChannelId },
	/** The derived id of the thread a message starts, and whether that thread exists already. */
	FoundThreadId: { messageId: MessageId, threadChannelId: ChannelId, exists: Schema.Boolean },
	SucceededCreateThread: { threadChannelId: ChannelId },
	FailedCreateThread: { threadChannelId: ChannelId, reason: Schema.String },
	/** A part of the page (`OverlaySource`) opened its overlay, or closed its last one. */
	ChangedOverlay: { source: Schema.String, open: Schema.Boolean },
	RequestedGenerateThreadName: { threadChannelId: ChannelId },
	/** The thread name generated (`failure` null) or failed with that error's tag. */
	CompletedGenerateThreadName: { threadChannelId: ChannelId, failure: Schema.NullOr(Schema.String) },
	CompletedCommand: {},
})
export type ChannelPageMessage = typeof ChannelPageMessage.Type

const M = ChannelPageMessage
const done = () => M.CompletedCommand()

// COMMANDS

/** "Generate thread name" (`channel.generateName`): its failure's tag, or null. */
export class GenerateThreadName extends Command.Service<GenerateThreadName>()(
	"hazel/chat/thread/GenerateName",
	{ args: { channelId: ChannelId }, success: ChannelPageMessage },
) {
	static readonly layer = this.toLayer(
		Effect.map(Effect.service(HazelRpc), (rpc) => ({ channelId }) => {
			const failedWith = (error: { readonly _tag: string }) =>
				Effect.succeed(
					M.CompletedGenerateThreadName({ threadChannelId: channelId, failure: error._tag }),
				)
			return rpc("channel.generateName", { channelId }).pipe(
				Effect.as(M.CompletedGenerateThreadName({ threadChannelId: channelId, failure: null })),
				// Each failure by its tag; the toast words it (`nameFailureToast`).
				Effect.catchTags({
					ChannelNotFoundError: failedWith,
					ThreadChannelNotFoundError: failedWith,
					InvalidChannelRequestError: failedWith,
					OriginalMessageNotFoundError: failedWith,
					ThreadContextQueryError: failedWith,
					AIProviderUnavailableError: failedWith,
					AIRateLimitError: failedWith,
					AIResponseParseError: failedWith,
					ThreadNameUpdateError: failedWith,
				}),
				catchCommon(() =>
					M.CompletedGenerateThreadName({ threadChannelId: channelId, failure: "Unexpected" }),
				),
			)
		}),
	)
}

/**
 * Clears the channel's notifications and resolves once the write has synced back, so the member row
 * (and the badge the machine reads) already reflects it. A sync that does not arrive in time still
 * counts as cleared: the server took the write.
 */
export class ClearChannelNotifications extends Command.Service<ClearChannelNotifications>()(
	"hazel/chat/channel/ClearNotifications",
	{ args: { channelId: ChannelId }, success: ChannelPageMessage },
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			const data = yield* ClientData
			return ({ channelId }) =>
				rpc("channelMember.clearNotifications", { channelId }).pipe(
					Effect.tap(({ transactionId }) =>
						Effect.ignore(
							data.collections.channelMemberCollection.utils.awaitSeqEffect(transactionId),
						),
					),
					Effect.as(M.SucceededClear({ channelId })),
					Effect.catchTag("ChannelNotFoundError", () =>
						Effect.succeed(M.FailedClear({ channelId, reason: "ChannelNotFound" })),
					),
					// BOUNDARY: best effort, like today: no toast, the machine retries after a backoff.
					catchCommon(() => M.FailedClear({ channelId, reason: "Other" })),
				)
		}),
	)
}

export class WaitClearRetry extends Command.Service<WaitClearRetry>()("hazel/chat/channel/WaitClearRetry", {
	args: { channelId: ChannelId, delayMs: Schema.Finite },
	success: ChannelPageMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(({ channelId, delayMs }) =>
			Effect.sleep(Duration.millis(delayMs)).pipe(Effect.as(M.ElapsedRetry({ channelId }))),
		),
	)
}

/** Asks the list of `channelId` (`MessageListControl`). */
export class AskList extends Command.Service<AskList>()("hazel/chat/channel/AskList", {
	args: { channelId: ChannelId, command: Schema.declare((_: unknown): _ is ListCommand => true) },
	success: ChannelPageMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(MessageListControl),
			(control) =>
				({ channelId, command }) =>
					Effect.as(control.send(channelId, command), done()),
		),
	)
}

/** Asks the composer of `channelId` (`ComposerRequests`). */
export class AskComposer extends Command.Service<AskComposer>()("hazel/chat/channel/AskComposer", {
	args: { channelId: ChannelId, request: Schema.declare((_: unknown): _ is ComposerRequest => true) },
	success: ChannelPageMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(ComposerRequests),
			(requests) =>
				({ channelId, request }) =>
					Effect.as(requests.send(channelId, request), done()),
		),
	)
}

/** The pins shortcut, for the header's pins (they own the popover). */
export class PressPins extends Command.Service<PressPins>()("hazel/chat/channel/PressPins", {
	args: {},
	success: ChannelPageMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(ChannelPageEvents),
			(events) => () => Effect.as(events.publish({ _tag: "PinsHotkey" }), done()),
		),
	)
}

/** The id a message's thread gets (`threadChannelIdOf`, on the host's `Digest`), and whether that thread is synced already. */
export class FindThreadId extends Command.Service<FindThreadId>()("hazel/chat/channel/FindThreadId", {
	args: { messageId: MessageId },
	success: ChannelPageMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const data = yield* ClientData
			const digest = yield* Digest.Digest
			return ({ messageId }) =>
				threadChannelIdOf(messageId).pipe(
					Effect.provideService(Digest.Digest, digest),
					Effect.map((threadChannelId) =>
						M.FoundThreadId({
							messageId,
							threadChannelId,
							exists: data.collections.channelCollection.state.has(threadChannelId),
						}),
					),
				)
		}),
	)
}

/** `channel.createThread`, optimistic: the thread and the user's membership appear at once. */
export class CreateThread extends Command.Service<CreateThread>()("hazel/chat/channel/CreateThread", {
	args: {
		threadChannelId: ChannelId,
		messageId: MessageId,
		parentChannelId: ChannelId,
		organizationId: OrganizationId,
		currentUserId: UserId,
	},
	success: ChannelPageMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const data = yield* ClientData
			const rpc = yield* HazelRpc
			return (args) => {
				const failed = (reason: string) =>
					M.FailedCreateThread({ threadChannelId: args.threadChannelId, reason })
				return data.actions.createThreadAction(args).pipe(
					Effect.provideService(HazelRpc, rpc),
					Effect.as(M.SucceededCreateThread({ threadChannelId: args.threadChannelId })),
					// The optimistic thread rolls back; the toast words the failure by its tag.
					Effect.catchTags({
						MessageNotFoundError: (error) => Effect.succeed(failed(error._tag)),
						NestedThreadError: (error) => Effect.succeed(failed(error._tag)),
						InvalidChannelRequestError: (error) => Effect.succeed(failed(error._tag)),
					}),
					catchCommon((reason) => failed(reason)),
				)
			}
		}),
	)
}

export class LoadThreadWidth extends Command.Service<LoadThreadWidth>()(
	"hazel/chat/channel/LoadThreadWidth",
	{
		args: {},
		success: ChannelPageMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(ChannelPageHost),
			(host) => () => Effect.map(host.readThreadWidth, (width) => M.LoadedThreadWidth({ width })),
		),
	)
}

export class SaveThreadWidth extends Command.Service<SaveThreadWidth>()(
	"hazel/chat/channel/SaveThreadWidth",
	{
		args: { width: Schema.Finite },
		success: ChannelPageMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(ChannelPageHost),
			(host) =>
				({ width }) =>
					Effect.as(host.saveThreadWidth(width), done()),
		),
	)
}

// LOGIC

/** Thread panel widths (Discord's thread sidebar): today's 480 default, 360 floor and 1200 for keys. */
export const DEFAULT_THREAD_WIDTH = 480
export const MIN_THREAD_WIDTH = 360
export const MAX_THREAD_WIDTH = 1200
/** The channel always keeps this much room beside the panel. */
export const MIN_CHANNEL_WIDTH = 400

/** Someone else wrote after `readUpToMs`. Muting does not matter: opening the channel still reads it. */
export const hasNewSince = (activity: typeof Activity.Type | null, readUpToMs: number, userId: UserId) =>
	activity !== null && activity.lastMessageAuthorId !== userId && activity.lastMessageAtMs > readUpToMs

/**
 * `useIsChannelMember`: unknown until the members query has answered. A thread has no join step:
 * its access is the parent channel's, so anyone who can open it counts as a member.
 */
export const isMemberOf = (model: ChannelPageModel, userId: UserId): boolean | null =>
	model.channel?.type === "thread"
		? true
		: model.members === null
			? null
			: model.members.some((member) => member.userId === userId)

/** What there is to read: the user's unread notifications, and one more while someone else wrote after their read position. */
export const ownUnread = (model: ChannelPageModel, userId: UserId) => {
	const own = model.members?.find((member) => member.userId === userId)
	const hasNew =
		model.readUpToMs !== undefined &&
		model.readUpToMs !== null &&
		hasNewSince(model.activity ?? null, model.readUpToMs, userId)
	return (own?.notificationCount ?? 0) + (hasNew ? 1 : 0)
}

/** A part of the page that can hold an overlay open: the channel's list and composer, the thread's. */
export const OverlaySource = {
	list: "list",
	composer: "composer",
	threadList: "thread-list",
	threadComposer: "thread-composer",
} as const

/**
 * A dialog of the page holds the keyboard (today's `hasOpenDialog`): the viewer, or an overlay of
 * the channel's list or composer, or of the open thread's. The page's keys wait, typing goes nowhere.
 */
export const hasOpenDialog = (model: ChannelPageModel): boolean =>
	model.viewer !== null ||
	model.overlays.some(
		(source) =>
			model.thread !== null ||
			(source !== OverlaySource.threadList && source !== OverlaySource.threadComposer),
	)

/** `source` opened its overlay, or closed its last one. */
export const withOverlay = (overlays: ReadonlyArray<string>, source: string, open: boolean) =>
	open === overlays.includes(source)
		? overlays
		: open
			? [...overlays, source]
			: overlays.filter((each) => each !== source)

/** The thread closed: its list and composer go with it, so do their overlays. */
export const withoutThread = (model: ChannelPageModel): ChannelPageModel => ({
	...model,
	thread: null,
	findingThreadOf: null,
	overlays: withOverlay(
		withOverlay(model.overlays, OverlaySource.threadList, false),
		OverlaySource.threadComposer,
		false,
	),
})

/** The composer typing and the pickers' keys go to: the open thread's, else the channel's. */
export const focusedComposerOf = (model: ChannelPageModel, channelId: ChannelId): ChannelId =>
	model.thread?.threadChannelId ?? channelId

type Step = {
	readonly model: ChannelPageModel
	readonly commands: ReadonlyArray<
		ReturnType<(typeof ClearChannelNotifications | typeof WaitClearRetry)["make"]>
	>
}

/** Feeds one event to the clear machine and turns its effect into a Command. */
export const stepNotifications = (
	model: ChannelPageModel,
	channelId: ChannelId,
	event: NotificationClear.Event,
): Step => {
	const next = NotificationClear.transition(model.notifications, event)
	const command =
		next.effect === null
			? null
			: next.effect._tag === "Send"
				? ClearChannelNotifications.make({ channelId })
				: WaitClearRetry.make({ channelId, delayMs: next.effect.delayMs })
	return {
		model: next.model === model.notifications ? model : { ...model, notifications: next.model },
		commands: command === null ? [] : [command],
	}
}

/** After a read position or activity: captured once both have answered, then the unread count. */
const syncRead = (model: ChannelPageModel, channelId: ChannelId, userId: UserId): Step => {
	const capture =
		model.notifications.isCaptured || model.activity === undefined || model.readUpToMs === undefined
			? { model, commands: [] }
			: stepNotifications(model, channelId, { _tag: "Captured" })
	const unread = stepNotifications(capture.model, channelId, {
		_tag: "ChangedUnread",
		unread: ownUnread(capture.model, userId),
	})
	return { model: unread.model, commands: [...capture.commands, ...unread.commands] }
}

const tabHref = (props: ChannelPageProps, id: string) =>
	id === "files"
		? filesHref(props.orgSlug, props.channelId)
		: id === "media"
			? mediaHref(props.orgSlug, props.channelId)
			: `/${props.orgSlug}/chat/${props.channelId}`

const TABS: ReadonlyArray<Content.Tab> = [
	{ id: "messages", label: "Messages", icon: "messages" },
	{ id: "files", label: "Files", icon: "folders" },
]

const createThreadFailure = (reason: string) =>
	Match.value(reason).pipe(
		Match.when(
			"MessageNotFoundError",
			() => ["Message not found", "The message no longer exists"] as const,
		),
		Match.when(
			"NestedThreadError",
			() => ["Cannot create thread", "Threads cannot be created within threads"] as const,
		),
		Match.when(
			"InvalidChannelRequestError",
			() => ["Cannot create thread", "This message can't start a thread."] as const,
		),
		Match.orElse(() => ["Something went wrong", "Please try again."] as const),
	)

const errorToast = (title: string, description: string | null) =>
	ShowToast.make({ toast: { intent: "error", title, description } })

// QUERIES

const membersStream = (channelId: ChannelId) =>
	withData((data) =>
		data.liveQueryStream<{ userId: UserId; notificationCount: number }, ChannelPageMessage>(
			(q) =>
				q
					.from({ member: data.collections.channelMemberCollection })
					.where(({ member }) => and(eq(member.channelId, channelId), isNull(member.deletedAt)))
					.select(({ member }) => ({
						userId: member.userId,
						notificationCount: member.notificationCount,
					})),
			(rows) =>
				M.UpdatedMembers({
					members: rows.map((row) => ({
						userId: row.userId,
						notificationCount: row.notificationCount ?? 0,
					})),
				}),
		),
	)

// VIEW PARTS

/** The header with the page's pins: a pin's jump goes to the page's list, the shortcut opens the pins. */
const PageChannelHeader = Component.provide(ChannelHeader, (props) =>
	Layer.unwrap(
		Effect.gen(function* () {
			const data = yield* ClientData
			const rpc = yield* HazelRpc
			const control = yield* MessageListControl
			const events = yield* ChannelPageEvents
			return channelHeaderLayer(data, rpc, {
				// Run by the pins' Command, in the component's runtime.
				jumpToMessage: (messageId) => control.send(props.channelId, { _tag: "JumpTo", messageId }),
				pinsHotkey: events.events.pipe(
					Stream.filter((event) => event._tag === "PinsHotkey"),
					Stream.map(() => undefined),
				),
				openDetails: events.publish({ _tag: "OpenDetails" }),
			})
		}),
	),
)

const PageJoinBanner = Component.provide(
	JoinBanner,
	Layer.unwrap(
		Effect.gen(function* () {
			const data = yield* ClientData
			const rpc = yield* HazelRpc
			return joinBannerLayer(data, rpc)
		}),
	),
)

const Def = Tessera.component({
	name: "ChannelPage",
	props: ChannelPageProps,
	model: ChannelPageModel,
	message: ChannelPageMessage,
	// The AI panel's "where the member is": this channel, by name once its row arrived.
	reads: {
		pageContext: {
			owner: PageContext,
			optional: true,
			report: (model, props) =>
				channelContext(props.orgSlug, { id: props.channelId, name: model.channel?.name ?? null }),
		},
	},
})

export const ChannelPageNoDeps = Def.make({
	init: () => ({
		channel: null,
		members: null,
		linked: false,
		notifications: NotificationClear.init({ isFocused: true }),
		thread: null,
		findingThreadOf: null,
		details: false,
		threadWidth: null,
		viewer: null,
		overlays: [],
		namingThreadIds: [],
	}),
	update: {
		UpdatedChannel: ($, { channel }) => $.evolve({ channel: () => channel }),
		UpdatedMembers: ($, { members }) => {
			const step = syncRead({ ...$.model, members }, $.props.channelId, $.props.userId)
			return $.set(step.model).run(...step.commands)
		},
		UpdatedLinked: ($, { linked }) => $.evolve({ linked: () => linked }),
		UpdatedActivity: ($, { activity }) => {
			const step = syncRead({ ...$.model, activity }, $.props.channelId, $.props.userId)
			return $.set(step.model).run(...step.commands)
		},
		UpdatedReadPosition: ($, { readUpToMs }) => {
			const step = syncRead({ ...$.model, readUpToMs }, $.props.channelId, $.props.userId)
			return $.set(step.model).run(...step.commands)
		},
		ChangedReady: ($, { ready }) => {
			const step = stepNotifications($.model, $.props.channelId, {
				_tag: "ChangedReady",
				isReady: ready,
			})
			return $.set(step.model).run(...step.commands)
		},
		ChangedFocus: ($, { focused }) => {
			const step = stepNotifications($.model, $.props.channelId, {
				_tag: "ChangedFocus",
				isFocused: focused,
			})
			return $.set(step.model).run(...step.commands)
		},
		ChangedInFront: ($, { inFront }) => {
			const step = stepNotifications($.model, $.props.channelId, {
				_tag: "ChangedInFront",
				isInFront: inFront,
			})
			return $.set(step.model).run(...step.commands)
		},
		MarkedRead: ($) => {
			const step = stepNotifications($.model, $.props.channelId, { _tag: "MarkedRead" })
			return $.set(step.model).run(...step.commands)
		},
		ReceivedEvent: ($, { event }) =>
			Match.valueTags(event, {
				OpenThread: ({ channelId, messageId, threadChannelId }) => {
					const thread = $.model.thread
					if (threadChannelId !== null && channelId === $.props.channelId)
						return thread?.threadChannelId === threadChannelId && thread.messageId === messageId
							? $.model
							: $.evolve({
									thread: () => ({
										threadChannelId,
										messageId,
										creation: "Created" as const,
									}),
									findingThreadOf: () => null,
									details: () => false,
								}).run(...($.model.threadWidth === null ? [LoadThreadWidth.make({})] : []))
					if (channelId !== $.props.channelId || $.model.channel?.type === "thread")
						return $.run(errorToast("Cannot create threads within threads", null))
					return $.evolve({ findingThreadOf: () => messageId }).run(
						FindThreadId.make({ messageId }),
					)
				},
				OpenMedia: ({ items, index }) => $.evolve({ viewer: () => ({ items, index }) }),
				// The details replace an open thread, as the thread's list and composer go with it.
				OpenDetails: () => $.set(withoutThread({ ...$.model, details: true })),
				// A send scrolls the sending list (the channel's or the thread's) to its end and reads it (the
				// "New" line goes); Escape with nothing to cancel marks the channel read.
				Composer: ({ notice }) =>
					Match.valueTags(notice, {
						Sent: ({ channelId }) =>
							$.run(
								AskList.make({ channelId, command: { _tag: "MarkRead" } }),
								AskList.make({ channelId, command: { _tag: "ScrollToEnd" } }),
							),
						// As the Mark-as-read hotkey: the list drops its "New" line and bar. The clear machine is
						// the page channel's, so only its Escape goes through it (and its in-flight guard); the
						// thread's composer clears the thread itself.
						Escaped: ({ channelId }) => {
							const markRead = AskList.make({ channelId, command: { _tag: "MarkRead" } })
							if (channelId !== $.props.channelId)
								return $.run(markRead, ClearChannelNotifications.make({ channelId }))
							const step = stepNotifications($.model, channelId, { _tag: "MarkedRead" })
							return $.set(step.model).run(markRead, ...step.commands)
						},
						Left: () => $.model,
						Picker: ({ channelId, open }) => {
							const source =
								channelId === $.props.channelId
									? OverlaySource.composer
									: channelId === $.model.thread?.threadChannelId
										? OverlaySource.threadComposer
										: null
							return source === null
								? $.model
								: $.evolve({ overlays: (overlays) => withOverlay(overlays, source, open) })
						},
					}),
				PinsHotkey: () => $.model,
			}),
		PressedHotkey: ($, { action }) => {
			const target = focusedComposerOf($.model, $.props.channelId)
			const ask = (request: ComposerRequest) => $.run(AskComposer.make({ channelId: target, request }))
			const list = (command: ListCommand) =>
				$.run(AskList.make({ channelId: $.props.channelId, command }))
			return Match.value(action).pipe(
				Match.when("EmojiPicker", () => ask({ _tag: "OpenEmojiPicker" })),
				Match.when("GifPicker", () => ask({ _tag: "OpenGifPicker" })),
				Match.when("Upload", () => ask({ _tag: "Attach" })),
				Match.when("Pins", () => $.run(PressPins.make({}))),
				Match.when("ScrollUp", () => list({ _tag: "Page", direction: "up" })),
				Match.when("ScrollDown", () => list({ _tag: "Page", direction: "down" })),
				Match.when("MarkRead", () => {
					const step = stepNotifications($.model, $.props.channelId, { _tag: "MarkedRead" })
					return $.set(step.model).run(
						AskList.make({ channelId: $.props.channelId, command: { _tag: "MarkRead" } }),
						...step.commands,
					)
				}),
				Match.exhaustive,
			)
		},
		Typed: ($, { input }) =>
			$.run(
				AskComposer.make({
					channelId: focusedComposerOf($.model, $.props.channelId),
					request:
						input._tag === "Text"
							? { _tag: "InsertText", text: input.text }
							: { _tag: "AddFiles", files: input.files },
				}),
			),
		// All media shows under Files, which goes back to the files list from there.
		ChangedTab: ($, { id }) =>
			id === $.props.tab
				? $.model
				: $.run(Navigate.make({ href: tabHref($.props, id), replace: false })),
		RequestedGenerateThreadName: ($, { threadChannelId }) =>
			$.model.namingThreadIds.includes(threadChannelId)
				? $.model
				: $.evolve({ namingThreadIds: (ids) => [...ids, threadChannelId] }).run(
						GenerateThreadName.make({ channelId: threadChannelId }),
					),
		CompletedGenerateThreadName: ($, { threadChannelId, failure }) => {
			const settled = $.evolve({
				namingThreadIds: (ids) => ids.filter((id) => id !== threadChannelId),
			})
			return failure === null ? settled : settled.run(nameFailureToast(failure))
		},
		ClosedThread: ($) => $.set(withoutThread($.model)),
		ClosedDetails: ($) => $.evolve({ details: () => false }),
		DismissedPanel: ($) => $.set(withoutThread({ ...$.model, details: false })),
		ChangedOverlay: ($, { source, open }) =>
			$.evolve({ overlays: (overlays) => withOverlay(overlays, source, open) }),
		// A drag beside the details is not the thread's width.
		ResizedThread: ($, { width }) =>
			$.model.thread === null
				? $.model
				: $.evolve({ threadWidth: () => width }).run(SaveThreadWidth.make({ width })),
		// A drag before the read answered wins over the stored width.
		LoadedThreadWidth: ($, { width }) =>
			width === null || $.model.threadWidth !== null
				? $.model
				: $.evolve({
						threadWidth: () => Math.min(MAX_THREAD_WIDTH, Math.max(MIN_THREAD_WIDTH, width)),
					}),
		ChangedViewer: ($, { index }) =>
			$.model.viewer === null
				? $.model
				: $.evolve({ viewer: (viewer) => (viewer === null ? null : { ...viewer, index }) }),
		SelectedViewerEntry: ($, { id }) => {
			const item = $.model.viewer?.items[$.model.viewer.index]
			return item === undefined || item.url === undefined || !isFileAction(id)
				? $.model
				: $.run(
						RunFileAction.make({ action: id, url: item.url, fileName: item.name }).pipe(
							Command.map((outcome) => M.CompletedFileAction({ outcome })),
						),
					)
		},
		DismissedViewer: ($) => $.evolve({ viewer: () => null }),
		CompletedFileAction: ($, { outcome }) => {
			const toast = outcomeToast(outcome, true)
			return toast === null ? $.model : $.run(ShowToast.make({ toast }))
		},
		SucceededClear: ($, { channelId }) => {
			if (channelId !== $.props.channelId) return $.model
			const step = stepNotifications($.model, channelId, { _tag: "Succeeded" })
			return $.set(step.model).run(...step.commands)
		},
		FailedClear: ($, { channelId, reason }) => {
			if (channelId !== $.props.channelId) return $.model
			const step = stepNotifications($.model, channelId, {
				_tag: "Failed",
				isChannelGone: reason === "ChannelNotFound",
			})
			return $.set(step.model).run(...step.commands)
		},
		ElapsedRetry: ($, { channelId }) => {
			if (channelId !== $.props.channelId) return $.model
			const step = stepNotifications($.model, channelId, { _tag: "ElapsedRetry" })
			return $.set(step.model).run(...step.commands)
		},
		// The same message's thread already opening here, or made already (its link not in yet).
		FoundThreadId: ($, { messageId, threadChannelId, exists }) => {
			// A lookup replaced since (the details opened, the panel closed, another thread) opens nothing.
			if ($.model.findingThreadOf !== messageId) return $.model
			if ($.model.thread?.threadChannelId === threadChannelId)
				return $.evolve({ findingThreadOf: () => null })
			const width = $.model.threadWidth === null ? [LoadThreadWidth.make({})] : []
			if (exists)
				return $.evolve({
					thread: () => ({ threadChannelId, messageId, creation: "Created" as const }),
					findingThreadOf: () => null,
					details: () => false,
				}).run(...width)
			return $.evolve({
				thread: () => ({ threadChannelId, messageId, creation: "Creating" as const }),
				findingThreadOf: () => null,
				details: () => false,
			}).run(
				...width,
				CreateThread.make({
					threadChannelId,
					messageId,
					parentChannelId: $.props.channelId,
					organizationId: $.props.organizationId,
					currentUserId: $.props.userId,
				}),
			)
		},
		SucceededCreateThread: ($, { threadChannelId }) =>
			$.model.thread?.threadChannelId === threadChannelId
				? $.evolve({
						thread: (thread) =>
							thread === null ? null : { ...thread, creation: "Created" as const },
					})
				: $.model,
		FailedCreateThread: ($, { threadChannelId, reason }) => {
			const [title, description] = createThreadFailure(reason)
			return $.evolve({
				thread: (thread) => (thread?.threadChannelId === threadChannelId ? null : thread),
			}).run(errorToast(title, description))
		},
		CompletedCommand: ($) => $.model,
	},
	subscriptions: ({ props, model }) => {
		const isMember = isMemberOf(model, props.userId)
		const active = props.tab === "messages" && isMember !== false && !props.overlayOpen
		const dialogOpen = hasOpenDialog(model)
		const host = <A>(use: (host: ChannelPageHost["Service"]) => Stream.Stream<A>) =>
			Stream.unwrap(Effect.map(Effect.service(ChannelPageHost), use))
		return [
			Subscription.make("channel", [props.channelId], ([channelId]) =>
				channelStream(ChannelId.make(channelId), (channel) =>
					M.UpdatedChannel({
						channel: channel === null ? null : { type: channel.type, name: channel.name },
					}),
				),
			),
			Subscription.make("members", [props.channelId], ([channelId]) =>
				membersStream(ChannelId.make(channelId)),
			),
			Subscription.make("customer", [props.channelId], ([channelId]) =>
				customerStream(ChannelId.make(channelId), (customer) =>
					M.UpdatedLinked({ linked: customer !== null }),
				),
			),
			Subscription.make("activity", [props.channelId], ([channelId]) =>
				activityStream(ChannelId.make(channelId)).pipe(
					Stream.filter((message) => message._tag === "UpdatedActivity"),
					Stream.map((message) => M.UpdatedActivity({ activity: message.activity })),
				),
			),
			Subscription.make("readPosition", [props.channelId, props.userId], ([channelId, userId]) =>
				readPositionStream(ChannelId.make(channelId), UserId.make(userId)).pipe(
					Stream.filter((message) => message._tag === "UpdatedReadPosition"),
					Stream.map((message) => M.UpdatedReadPosition({ readUpToMs: message.readUpToMs })),
				),
			),
			Subscription.make("ready", [props.ready], ([ready]) => Stream.make(M.ChangedReady({ ready }))),
			Subscription.make("events", [], () =>
				Stream.unwrap(
					Effect.map(Effect.service(ChannelPageEvents), (events) =>
						events.events.pipe(Stream.map((event) => M.ReceivedEvent({ event }))),
					),
				),
			),
			// Focused: the window is, and this page is the screen in front (a phone keeps a page alive
			// under one pushed over it, and in other tabs, where it must not clear what it shows).
			Subscription.make("focus", [tabHref(props, props.tab)], ([href]) =>
				host((found) =>
					Stream.zipLatestWith(
						found.windowFocus,
						isInFront(href),
						(window, front) => window && front,
					),
				).pipe(
					Stream.changes,
					Stream.map((focused) => M.ChangedFocus({ focused })),
				),
			),
			// In front: a covered page owes its first clear (and a retry) until it is shown again; a
			// phone's thread or details panel, pushed over the messages, covers it too.
			Subscription.make(
				"in-front",
				[tabHref(props, props.tab), model.details || model.thread !== null],
				([href, isPanelOpen]) =>
					pageInFront(href, isPanelOpen).pipe(
						Stream.map((inFront) => M.ChangedInFront({ inFront })),
					),
			),
			Subscription.make(
				"hotkeys",
				[active, dialogOpen, JSON.stringify(props.keys)],
				([isActive, isDialogOpen]) =>
					isActive
						? host((found) =>
								found
									.hotkeys(props.keys, isDialogOpen)
									.pipe(Stream.map((action) => M.PressedHotkey({ action }))),
							)
						: Stream.empty,
			),
			Subscription.make("typing", [active && !dialogOpen], ([isActive]) =>
				isActive
					? host((found) => found.typing.pipe(Stream.map((input) => M.Typed({ input }))))
					: Stream.empty,
			),
		]
	},
	view: (h, model) => {
		const { props } = h
		const isMember = isMemberOf(model, props.userId)
		const thread = model.thread
		const content =
			props.tab !== "messages"
				? [
						h.stack.key("channel-files").children(
							props.tab === "files"
								? FilesPage(h, {
										key: props.channelId,
										props: {
											channelId: props.channelId,
											orgSlug: props.orgSlug,
											cdnUrl: props.cdnUrl,
										},
									})
								: MediaPage(h, {
										key: props.channelId,
										props: {
											channelId: props.channelId,
											orgSlug: props.orgSlug,
											cdnUrl: props.cdnUrl,
										},
									}),
						),
					]
				: isMember === false
					? [
							h.stack.key("channel-join").children(
								PageJoinBanner(h, {
									key: props.channelId,
									props: { channelId: props.channelId, userId: props.userId },
								}),
							),
						]
					: [
							h.stack.key("channel-list").children(
								PageMessageList(h, {
									key: props.channelId,
									props: {
										channelId: props.channelId,
										userId: props.userId,
										cdnUrl: props.cdnUrl,
										linkPreviewUrl: props.linkPreviewUrl,
										nowMs: props.nowMs,
									},
									onEmit: {
										MarkedRead: () => M.MarkedRead(),
										ChangedOverlay: ({ open }) =>
											M.ChangedOverlay({ source: OverlaySource.list, open }),
									},
								}),
							),
							h.stack.key("channel-composer").children(
								ChannelComposer(h, {
									key: props.channelId,
									props: {
										channelId: props.channelId,
										organizationId: props.organizationId,
										userId: props.userId,
										placeholder: "Type a message...",
										ready: true,
										autoFocus: false,
									},
								}),
							),
						]
		const viewer = model.viewer
		const column = h.stack
			.key("channel-column")
			.density("none")
			.children(
				h.stack.key("channel-header").children(
					PageChannelHeader(h, {
						key: props.channelId,
						props: {
							channelId: props.channelId,
							organizationId: props.organizationId,
							userId: props.userId,
							orgSlug: props.orgSlug,
							nowMs: props.nowMs,
						},
					}),
				),
				h.tabBar
					.annotate(Tessera.Presentation, "custom")
					.key("channel-tabs")
					.appearance("page")
					.tabs(TABS.map((tab) => ({ ...tab, href: tabHref(props, tab.id) })))
					.selected(props.tab === "messages" ? "messages" : "files")
					.on("change", ({ id }) => M.ChangedTab({ id })),
				...content,
				h.lightbox
					.key("channel-viewer")
					.open(viewer !== null)
					.items(viewer?.items ?? [])
					.index(viewer?.index ?? 0)
					.entries(viewerEntries)
					.on("change", ({ index }) => M.ChangedViewer({ index }))
					.on("select", ({ id }) => M.SelectedViewerEntry({ id }))
					.on("dismiss", () => M.DismissedViewer()),
			)
		const split = h.splitView
			.key("channel-split")
			// Only the thread's panel is resized (its width is kept for every thread); the details are not.
			.resizable(thread !== null)
			.resizeLabel("Resize thread panel")
			.detailWidth(model.threadWidth ?? DEFAULT_THREAD_WIDTH)
			.detailMin(MIN_THREAD_WIDTH)
			.detailMax(MAX_THREAD_WIDTH)
			.contentMin(MIN_CHANNEL_WIDTH)
			.on("resize", ({ width }) => M.ResizedThread({ width }))
			.on("dismissDetail", () => M.DismissedPanel())
		const details = model.details
			? h.screen
					.key("details-panel")
					.surface("panel")
					.title("Details")
					// Where the panel covers the page (a phone), its back closes it.
					.compactBack(true)
					.on("back", M.ClosedDetails())
					.toolbar(
						h.button
							.key("close")
							.label("Close details")
							.icon("close")
							.iconOnly()
							.variant("ghost")
							.size("small")
							.regularOnly()
							.on("press", M.ClosedDetails()),
					)
					.children(
						// A panel's content pads itself: the page's gutter, as the details page has.
						h.stack
							.key("details-body")
							.inset("page")
							.children(
								ChannelDetails(h, {
									key: props.channelId,
									props: { orgSlug: props.orgSlug, channelId: props.channelId },
								}),
							),
					)
			: null
		return (
			thread === null
				? details === null
					? split
					: split.detail(details)
				: split.detail(
						ThreadPanel(h, {
							key: thread.threadChannelId,
							props: {
								threadChannelId: thread.threadChannelId,
								messageId: thread.messageId,
								parentChannelId: props.channelId,
								organizationId: props.organizationId,
								userId: props.userId,
								orgSlug: props.orgSlug,
								ready: thread.creation === "Created",
								linked: model.linked && model.channel?.type !== "thread",
								cdnUrl: props.cdnUrl,
								linkPreviewUrl: props.linkPreviewUrl,
								nowMs: props.nowMs,
								windowFocused: model.notifications.isFocused,
								isNaming: model.namingThreadIds.includes(thread.threadChannelId),
							},
							onEmit: {
								RequestedClose: () => M.ClosedThread(),
								RequestedGenerateName: () =>
									M.RequestedGenerateThreadName({
										threadChannelId: thread.threadChannelId,
									}),
								ChangedOverlay: ({ open }) =>
									M.ChangedOverlay({ source: OverlaySource.threadList, open }),
							},
						}),
					)
		).children(column)
	},
})

/**
 * The page with its Commands and the hosts of its lists and composers. The platform provides
 * `ChannelPageHost`, its SHA-256 (`Digest`, for a thread's id), the list and composer hubs
 * (`channelPageHubsLayer`; the page makes its own events hub), the data, the RPC, the composer's files,
 * drafts and bot commands, `FilesHost`, `Clipboard`, `Navigator` and the app's requests.
 */
export const ChannelPage = Component.provide(ChannelPageNoDeps, (props) =>
	Layer.mergeAll(
		ClearChannelNotifications.layer,
		WaitClearRetry.layer,
		AskList.layer,
		AskComposer.layer,
		PressPins.layer,
		FindThreadId.layer,
		CreateThread.layer,
		GenerateThreadName.layer,
		LoadThreadWidth.layer,
		SaveThreadWidth.layer,
		RunFileAction.layer,
		pageComposerHostLayer,
		pageListHostLayer,
		Layer.succeed(ChannelPageOrg, { orgSlug: props.orgSlug }),
	).pipe(
		// This page's own events: its header, lists and composers publish to it, and it hears no other
		// page's (a phone keeps a page alive under the one pushed over it).
		Layer.provideMerge(ChannelPageEvents.perPage()),
	),
)
