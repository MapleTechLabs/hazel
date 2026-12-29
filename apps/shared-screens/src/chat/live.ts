/**
 * The message list's data over `@hazel/client-data` and its Commands. One messages query per channel
 * follows a window (`MessageWindows`), so paging moves rows instead of rebuilding it.
 */
import { Command, Renderer } from "@effect/ui"
import { ClientData, HazelRpc, type LiveQueryWindow, liveQueryChangeSetStream } from "@hazel/client-data"
import type { MessageEmbed } from "@hazel/domain/models"
import type { MessageNotFoundError, PinnedMessageNotFoundError } from "@hazel/domain/rpc"
import { ChannelId, MessageId, type OrganizationId, PinnedMessageId, UserId } from "@hazel/schema"
import { Tessera } from "@hazel/ui/vocabulary/index"
import { and, eq, inArray, isNull } from "@tanstack/db"
import {
	Clock,
	Context,
	Duration,
	Effect,
	Layer,
	Option,
	PubSub,
	Queue,
	Result,
	Schedule,
	Schema,
	Stream,
} from "effect"
import { makeChatAuthorData } from "../customers/data/chat-authors"
import { HostRequest, type ListCommand, MessageListMessage } from "./messages"
import { richPartsOf } from "./rich/embeds"
import { GetHtmlRenderUrl } from "./rich/html-renders"
import { LiveConnection, type LiveReply, liveEventStream } from "./rich/live-replies"
import { unfurlLayer } from "./rich/unfurls"
import type { ChatMessage } from "./rows"
import { catchCommonWith, type CommonError } from "../lib/failure-message"

/** Messages the list holds at first, and how many more each page adds. */
export const PAGE_SIZE = 50

// ---------------------------------------------------------------------------
// the window
// ---------------------------------------------------------------------------

/** Each channel's current window, and who follows it: one per mounted list. */
export class MessageWindows extends Context.Service<MessageWindows>()("hazel/chat/MessageWindows", {
	make: Effect.sync(() => {
		const windows = new Map<ChannelId, LiveQueryWindow>()
		const listeners = new Map<ChannelId, Set<(window: LiveQueryWindow) => void>>()
		const read = (channelId: ChannelId): LiveQueryWindow =>
			windows.get(channelId) ?? { offset: 0, limit: PAGE_SIZE }
		const set = (channelId: ChannelId, window: LiveQueryWindow) => {
			windows.set(channelId, window)
			for (const listener of listeners.get(channelId) ?? []) listener(window)
		}
		const changes = (channelId: ChannelId): Stream.Stream<LiveQueryWindow> =>
			Stream.callback<LiveQueryWindow>((queue) =>
				Effect.acquireRelease(
					Effect.sync(() => {
						const listener = (window: LiveQueryWindow) => {
							Queue.offerUnsafe(queue, window)
						}
						let set = listeners.get(channelId)
						if (set === undefined) listeners.set(channelId, (set = new Set()))
						set.add(listener)
						return listener
					}),
					(listener) => Effect.sync(() => listeners.get(channelId)?.delete(listener)),
				).pipe(Effect.flatMap(() => Effect.never)),
			)
		return { read, set, changes }
	}),
}) {
	static readonly layer = Layer.effect(this, this.make)
}

/** Moves the channel's window to its newest `limit` messages. */
export class MoveWindow extends Command.Service<MoveWindow>()("hazel/chat/MoveWindow", {
	args: { channelId: ChannelId, limit: Schema.Finite },
	success: MessageListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const windows = yield* MessageWindows
			return ({ channelId, limit }) =>
				Effect.sync(() => {
					windows.set(channelId, { offset: 0, limit })
					return MessageListMessage.CompletedCommand()
				})
		}),
	)
}

// ---------------------------------------------------------------------------
// queries
// ---------------------------------------------------------------------------

type Data = ClientData["Service"]

const withData = <A>(f: (data: Data) => Stream.Stream<A>) =>
	Stream.unwrap(
		Effect.map(
			ClientData.useSync((data) => data),
			f,
		),
	)

interface MessageRow {
	readonly id: MessageId
	readonly channelId: ChannelId
	readonly authorId: UserId
	readonly content: string
	readonly embeds?: ReadonlyArray<MessageEmbed.MessageEmbed> | null
	readonly replyToMessageId?: MessageId | null
	readonly threadChannelId?: ChannelId | null
	readonly createdAt: Date
	readonly updatedAt?: Date | null
	readonly pinned?: { readonly id: string } | null
	readonly call?: {
		readonly startedAt: Date
		readonly endedAt?: Date | null
		readonly presentIds: ReadonlyArray<UserId>
		readonly joinedIds: ReadonlyArray<UserId>
	} | null
}

export const toChatMessage = (row: MessageRow): ChatMessage => ({
	id: row.id,
	channelId: row.channelId,
	authorId: row.authorId,
	content: row.content,
	createdAtMs: row.createdAt.getTime(),
	updatedAtMs: row.updatedAt?.getTime() ?? null,
	replyToMessageId: row.replyToMessageId ?? null,
	threadChannelId: row.threadChannelId ?? null,
	isPinned: row.pinned?.id !== undefined,
	pinnedId: row.pinned?.id ?? null,
	rich: richPartsOf(row.id, row.content, row.embeds),
	call:
		row.call === null || row.call === undefined
			? null
			: {
					startedAtMs: row.call.startedAt.getTime(),
					endedAtMs: row.call.endedAt?.getTime() ?? null,
					presentIds: row.call.presentIds,
					joinedIds: row.call.joinedIds,
				},
})

/** The channel's messages newest first, following the window; change sets after the first. */
export const messagesStream = (channelId: ChannelId) =>
	Stream.unwrap(
		Effect.gen(function* () {
			const data = yield* ClientData.useSync((data) => data)
			const windows = yield* MessageWindows
			// A fresh mount starts at the first page again.
			windows.set(channelId, { offset: 0, limit: PAGE_SIZE })
			const { messageCollection, pinnedMessageCollection, voiceCallCollection } = data.collections
			return liveQueryChangeSetStream<MessageRow, MessageListMessage, MessageId>(
				(q, { limit, offset }) =>
					q
						.from({ message: messageCollection })
						.leftJoin({ pinned: pinnedMessageCollection }, ({ message, pinned }) =>
							eq(message.id, pinned.messageId),
						)
						// A call's card: its record shares the message's id.
						.leftJoin({ call: voiceCallCollection }, ({ message, call }) =>
							eq(message.id, call.id),
						)
						.where(({ message }) => eq(message.channelId, channelId))
						.select(({ message, pinned, call }) => ({ ...message, pinned, call }))
						.orderBy(({ message }) => message.createdAt, "desc")
						.limit(limit)
						.offset(offset),
				windows.read(channelId),
				() => windows.read(channelId),
				windows.changes(channelId),
				(row) => row.id,
				({ order, upserts }) =>
					MessageListMessage.UpdatedMessages({ order, upserts: upserts.map(toChatMessage) }),
			)
		}),
	)

/** Holds the newest `count` messages loaded (paging older ones in) and reports whether more exist. */
export const historyStream = (channelId: ChannelId, count: number) =>
	withData((data) =>
		Stream.unwrap(
			Effect.map(
				Effect.acquireRelease(
					Effect.sync(() =>
						data.collections.messageCollection.utils.retainHistory(channelId, count),
					),
					(demand) => Effect.sync(() => demand.release()),
				),
				() =>
					Stream.fromEffectSchedule(
						Effect.sync(
							() =>
								data.collections.messageCollection.utils.historyOf(channelId)?.hasMore ??
								true,
						),
						Schedule.spaced(Duration.millis(250)),
					).pipe(
						Stream.changes,
						Stream.map((hasMore) => MessageListMessage.UpdatedHistory({ hasMore })),
					),
			),
		),
	)

export const reactionsStream = (channelId: ChannelId) =>
	withData((data) =>
		data.liveQueryStream<{ messageId: MessageId; userId: UserId; emoji: string }, MessageListMessage>(
			(q) =>
				q
					.from({ reaction: data.collections.messageReactionCollection })
					.where(({ reaction }) => eq(reaction.channelId, channelId))
					.orderBy(({ reaction }) => reaction.createdAt, "asc"),
			(rows) =>
				MessageListMessage.UpdatedReactions({
					reactions: rows.map(({ messageId, userId, emoji }) => ({ messageId, userId, emoji })),
				}),
		),
	)

interface UserRow {
	readonly id: UserId
	readonly firstName: string
	readonly lastName: string
	readonly avatarUrl?: string | null
	readonly userType: string
	readonly email?: string | null
	readonly timezone?: string | null
}

export const usersStream = withData((data) =>
	data.liveQueryStream<UserRow, MessageListMessage>(
		(q) => q.from({ user: data.collections.userCollection }),
		(rows) =>
			MessageListMessage.UpdatedUsers({
				users: rows.map((user) => ({
					id: user.id,
					firstName: user.firstName,
					lastName: user.lastName,
					avatarUrl: user.avatarUrl ?? null,
					userType: user.userType,
					email: user.email ?? null,
					timezone: user.timezone ?? null,
				})),
			}),
	),
)

interface PresenceRow {
	readonly status: string
	readonly statusEmoji?: string | null
	readonly customMessage?: string | null
	readonly statusExpiresAt?: Date | null
}

/** The presence of the person whose profile card is open (today's `presenceStream`, one person). */
export const profilePresenceStream = (userId: UserId) =>
	withData((data) =>
		data.liveQueryStream<PresenceRow, MessageListMessage>(
			(q) =>
				q
					.from({ presence: data.collections.userPresenceStatusCollection })
					.where(({ presence }) => eq(presence.userId, userId))
					.orderBy(({ presence }) => presence.updatedAt, "desc"),
			(rows) => {
				const row = rows[0]
				return MessageListMessage.UpdatedProfilePresence({
					presence:
						row === undefined
							? null
							: {
									status: row.status,
									statusEmoji: row.statusEmoji ?? null,
									customMessage: row.customMessage ?? null,
									statusExpiresAtMs: row.statusExpiresAt?.getTime() ?? null,
								},
				})
			},
		),
	)

export const botsStream = withData((data) =>
	data.liveQueryStream<{ userId: UserId; name: string }, MessageListMessage>(
		(q) =>
			q
				.from({ bot: data.collections.botCollection })
				.where(({ bot }) => isNull(bot.deletedAt))
				.select(({ bot }) => ({ userId: bot.userId, name: bot.name })),
		(rows) =>
			MessageListMessage.UpdatedBots({ bots: rows.map((row) => ({ id: row.userId, name: row.name })) }),
	),
)

/** Who is the customer's in this channel, while it (or, for a thread, its parent) is linked to one. */
export const customerAuthorsStream = (channelId: ChannelId) =>
	withData((data) => {
		const { linkedChannelAuthorsStream } = makeChatAuthorData(data)
		return data
			.liveQueryStream<
				{ organizationId: OrganizationId; parentChannelId: ChannelId | null },
				{ organizationId: OrganizationId; parentChannelId: ChannelId | null } | null
			>(
				(q) =>
					q
						.from({ channel: data.collections.channelCollection })
						.where(({ channel }) => eq(channel.id, channelId))
						.select(({ channel }) => ({
							organizationId: channel.organizationId,
							parentChannelId: channel.parentChannelId,
						})),
				(rows) => rows[0] ?? null,
			)
			.pipe(
				Stream.changes,
				Stream.switchMap((channel) =>
					channel === null
						? Stream.make(MessageListMessage.UpdatedCustomerAuthors({ authors: null }))
						: linkedChannelAuthorsStream(
								channel.organizationId,
								channel.parentChannelId === null
									? [channelId]
									: [channelId, channel.parentChannelId],
								(authors) => MessageListMessage.UpdatedCustomerAuthors({ authors }),
							),
				),
			)
	})

/** An attachment's file: its own url, else the CDN's copy (today's `getAttachmentUrl`). */
export const attachmentsStream = (channelId: ChannelId, cdnUrl: string) =>
	withData((data) =>
		data.liveQueryStream<
			{
				id: string
				messageId?: MessageId | null
				fileName: string
				fileSize: number
				externalUrl?: string | null
			},
			MessageListMessage
		>(
			(q) =>
				q
					.from({ attachment: data.collections.attachmentCollection })
					.where(({ attachment }) => eq(attachment.channelId, channelId))
					.orderBy(({ attachment }) => attachment.uploadedAt, "asc"),
			(rows) =>
				MessageListMessage.UpdatedAttachments({
					attachments: rows.map((row) => ({
						id: row.id,
						messageId: row.messageId ?? null,
						fileName: row.fileName,
						fileSize: row.fileSize,
						url: row.externalUrl?.trim() || `${cdnUrl}/${row.id}`,
					})),
				}),
		),
	)

/** The thread cards' names. */
export const threadNamesStream = (threadIds: ReadonlyArray<ChannelId>) =>
	threadIds.length === 0
		? Stream.make(MessageListMessage.UpdatedThreadNames({ threads: [] }))
		: withData((data) =>
				data.liveQueryStream<{ id: ChannelId; name: string }, MessageListMessage>(
					(q) =>
						q
							.from({ channel: data.collections.channelCollection })
							.where(({ channel }) => inArray(channel.id, [...threadIds])),
					(rows) =>
						MessageListMessage.UpdatedThreadNames({
							threads: rows.map((row) => ({ id: row.id, name: row.name })),
						}),
				),
			)

/** The thread cards' messages: their count and newest message. */
const threadMessagesQuery = (threadIds: ReadonlyArray<ChannelId>) =>
	threadIds.length === 0
		? Stream.make(MessageListMessage.UpdatedThreadMessages({ messages: [] }))
		: withData((data) =>
				data.liveQueryStream<
					{ channelId: ChannelId; authorId: UserId; content: string; createdAt: Date },
					MessageListMessage
				>(
					(q) =>
						q
							.from({ message: data.collections.messageCollection })
							.where(({ message }) => inArray(message.channelId, [...threadIds]))
							.orderBy(({ message }) => message.createdAt, "desc"),
					(rows) =>
						MessageListMessage.UpdatedThreadMessages({
							messages: rows.map((row) => ({
								channelId: row.channelId,
								authorId: row.authorId,
								content: row.content,
								createdAtMs: row.createdAt.getTime(),
							})),
						}),
				),
			)

/** The thread cards' messages, each thread's channel source held open meanwhile (nothing else may). */
export const threadMessagesStream = (threadIds: ReadonlyArray<ChannelId>) =>
	threadIds.length === 0
		? threadMessagesQuery(threadIds)
		: Stream.merge(
				threadMessagesQuery(threadIds),
				withData((data) => data.retainChannels(threadIds) as Stream.Stream<never>),
			)

/** Replied-to messages, held loaded even when older than the window. */
export const replyTargetsStream = (channelId: ChannelId, ids: ReadonlyArray<MessageId>) =>
	ids.length === 0
		? Stream.make(MessageListMessage.UpdatedReplyTargets({ targets: [] }))
		: withData((data) =>
				Stream.unwrap(
					Effect.map(
						Effect.acquireRelease(
							Effect.sync(() =>
								data.collections.messageCollection.utils.loadByIds(channelId, ids),
							),
							(demand) => Effect.sync(() => demand.release()),
						),
						() =>
							data.liveQueryStream<
								{ id: MessageId; authorId: UserId; content: string },
								MessageListMessage
							>(
								(q) =>
									q
										.from({ message: data.collections.messageCollection })
										.where(({ message }) => inArray(message.id, [...ids])),
								(rows) =>
									MessageListMessage.UpdatedReplyTargets({
										targets: rows.map(({ id, authorId, content }) => ({
											id,
											authorId,
											content,
										})),
									}),
							),
					),
				),
			)

/** The user's read position (today's `readPositionStream`); null while they are not a member. */
export const readPositionStream = (channelId: ChannelId, userId: UserId) =>
	withData((data) => {
		const c = data.collections
		return data.liveQueryStream<
			{ joinedAt: Date; lastReadAt: Date | null | undefined; readStateSince: Date | null | undefined },
			MessageListMessage
		>(
			(q) =>
				q
					.from({ member: c.channelMemberCollection })
					.innerJoin({ channel: c.channelCollection }, ({ member, channel }) =>
						eq(channel.id, member.channelId),
					)
					.innerJoin({ organization: c.organizationCollection }, ({ channel, organization }) =>
						eq(organization.id, channel.organizationId),
					)
					.leftJoin({ read: c.channelReadStateCollection }, ({ member, read }) =>
						eq(read.channelId, member.channelId),
					)
					.where(({ member }) =>
						and(
							eq(member.channelId, channelId),
							eq(member.userId, userId),
							isNull(member.deletedAt),
						),
					)
					.select(({ member, organization, read }) => ({
						joinedAt: member.joinedAt,
						lastReadAt: read?.lastReadAt,
						readStateSince: organization.readStateSince,
					})),
			(rows) => {
				const row = rows[0]
				return MessageListMessage.UpdatedReadPosition({
					readUpToMs:
						row === undefined
							? null
							: (row.lastReadAt?.getTime() ??
								Math.max(row.joinedAt.getTime(), row.readStateSince?.getTime() ?? 0)),
				})
			},
			{ holdEmptyUntil: data.orgSourcesSettled },
		)
	})

/** The channel's newest message, which says whether anything is new since the read position. */
export const activityStream = (channelId: ChannelId) =>
	withData((data) =>
		data.liveQueryStream<{ lastMessageAt: Date; lastMessageAuthorId: UserId }, MessageListMessage>(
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
				return MessageListMessage.UpdatedActivity({
					activity:
						row === undefined
							? null
							: {
									lastMessageAtMs: row.lastMessageAt.getTime(),
									lastMessageAuthorId: row.lastMessageAuthorId,
								},
				})
			},
			// Before the org's sources settle, no row is not yet "no message".
			{ holdEmptyUntil: data.orgSourcesSettled },
		),
	)

/** Relative times (the thread cards') move on once a minute. */
export const clockStream = Stream.fromEffectSchedule(
	Effect.map(Clock.currentTimeMillis, (nowMs) => MessageListMessage.Ticked({ nowMs })),
	Schedule.spaced(Duration.minutes(1)),
)

// ---------------------------------------------------------------------------
// commands
// ---------------------------------------------------------------------------

/** Mutations fail quietly here: the optimistic row rolls back, which is what the user sees. */
const quietly = <R>(
	effect: Effect.Effect<unknown, CommonError | MessageNotFoundError | PinnedMessageNotFoundError, R>,
) =>
	effect.pipe(
		// BOUNDARY: a failed toggle or pin rolls its optimistic row back; nothing else to show.
		Effect.tapCause((cause) => Effect.logWarning("message list action failed", cause)),
		// The message or pin went away meanwhile: the row is gone too.
		Effect.catchTags({
			MessageNotFoundError: () => Effect.void,
			PinnedMessageNotFoundError: () => Effect.void,
		}),
		catchCommonWith(() => Effect.void),
		Effect.as(MessageListMessage.CompletedCommand()),
	)

/** Adds or removes the user's reaction (`messageReaction.toggle`, optimistic). */
export class ToggleReaction extends Command.Service<ToggleReaction>()("hazel/chat/ToggleReaction", {
	args: { messageId: MessageId, channelId: ChannelId, userId: UserId, emoji: Schema.String },
	success: MessageListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const data = yield* ClientData
			const rpc = yield* HazelRpc
			return (args) =>
				quietly(data.actions.toggleReactionAction(args).pipe(Effect.provideService(HazelRpc, rpc)))
		}),
	)
}

/** Pins a message, or unpins it by its pin's id. */
export class TogglePin extends Command.Service<TogglePin>()("hazel/chat/TogglePin", {
	args: {
		messageId: MessageId,
		channelId: ChannelId,
		userId: UserId,
		pinnedId: Schema.NullOr(Schema.String),
	},
	success: MessageListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const data = yield* ClientData
			const rpc = yield* HazelRpc
			return ({ messageId, channelId, userId, pinnedId }) =>
				pinnedId === null
					? quietly(
							data.actions
								.pinMessageAction({ messageId, channelId, userId })
								.pipe(Effect.provideService(HazelRpc, rpc)),
						)
					: quietly(
							data.actions
								.unpinMessageAction({ pinnedMessageId: PinnedMessageId.make(pinnedId) })
								.pipe(Effect.provideService(HazelRpc, rpc)),
						)
		}),
	)
}

/** The most a locate asks for at once, and how many such pages it loads before giving up. */
const LOCATE_PAGE_SIZE = 200
const LOCATE_MAX_PAGES = 50

/**
 * How many of the channel's messages are newer than `messageId`, once its history is held back to
 * it (today's `locateMessage`): a reply target loaded by id sits alone, older than the held history,
 * so pages are loaded until they reach it. Null when the message is not held, or the history cannot
 * be paged that far now.
 */
export class LocateMessage extends Command.Service<LocateMessage>()("hazel/chat/LocateMessage", {
	args: { channelId: ChannelId, messageId: MessageId },
	success: MessageListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(Effect.service(ClientData), (data) => ({ channelId, messageId }) => {
			const messages = data.collections.messageCollection
			const located = (newerCount: number | null) =>
				MessageListMessage.LocatedJump({ messageId, newerCount })
			return Effect.gen(function* () {
				for (let page = 0; page <= LOCATE_MAX_PAGES; page++) {
					const target = messages.get(messageId)
					if (target === undefined || target.channelId !== channelId) return located(null)
					const createdAtMs = target.createdAt.getTime()
					let newerCount = 0
					for (const row of messages.state.values())
						if (row.channelId === channelId && row.createdAt.getTime() > createdAtMs) newerCount++
					const history = messages.utils.historyOf(channelId)
					// Held from the newest message down past the target, or nothing older to load.
					if (history === undefined || history.loaded > newerCount || !history.hasMore)
						return located(newerCount)
					yield* Effect.tryPromise(() =>
						messages.utils.loadOlder(channelId, LOCATE_PAGE_SIZE),
					).pipe(Effect.orElseSucceed(() => false))
					// No page came (offline, rate limited): asking again at once would only spin.
					if ((messages.utils.historyOf(channelId)?.loaded ?? 0) <= history.loaded)
						return located(null)
				}
				return located(null)
			})
		}),
	)
}

/** How long a jumped-to row stays highlighted, so the eye finds where the jump landed. */
export const HIGHLIGHT_MS = 1600

/** Ends the highlight of `messageId` once it has shown. */
export class EndHighlight extends Command.Service<EndHighlight>()("hazel/chat/EndHighlight", {
	args: { messageId: MessageId, attempt: Schema.Int },
	success: MessageListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(({ messageId, attempt }) =>
			Effect.sleep(Duration.millis(HIGHLIGHT_MS)).pipe(
				Effect.as(MessageListMessage.EndedHighlight({ messageId, attempt })),
			),
		),
	)
}

/** Hands a request to the host: the composer, threads, links, profiles and dialogs are its own. */
export class RequestHost extends Command.Service<RequestHost>()("hazel/chat/RequestHost", {
	args: { request: HostRequest },
	success: MessageListMessage,
}) {
	static readonly layerWith = (handle: (request: HostRequest) => Effect.Effect<void>) =>
		this.toLayer(
			Effect.succeed(({ request }) =>
				Effect.as(handle(request), MessageListMessage.CompletedCommand()),
			),
		)
}

/** The list, so a Command can scroll it. */
export const ListRef = Renderer.ref("MessageList.list")

/** Scrolls the list to a keyed row (the "New" line, a reply's message); `center` for a jump. */
export class ScrollToRow extends Command.Service<ScrollToRow>()("hazel/chat/ScrollToRow", {
	args: {
		key: Schema.String,
		center: Schema.optionalKey(Schema.Boolean),
		attempt: Schema.optionalKey(Schema.Int),
	},
	success: MessageListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const host = yield* Tessera.ElementCommands
			return ({ key, center, attempt }) =>
				Effect.gen(function* () {
					const refs = yield* Renderer.Refs
					const node = yield* refs.lookup(ListRef)
					// SAFETY: a ref resolves to the node its host created (`Tessera.HostNode`).
					if (center && attempt !== undefined) {
						const result = Option.isSome(node)
							? yield* Effect.result(
									host.revealRow(node.value as Tessera.HostNode, {
										key,
										center: true,
									}),
								)
							: undefined
						return MessageListMessage.ScrollFinished({
							attempt,
							key,
							applied:
								result !== undefined &&
								Result.isSuccess(result) &&
								result.success.key === key,
						})
					}
					if (Option.isSome(node))
						yield* host.scrollTo(node.value as Tessera.HostNode, { key }).pipe(Effect.ignore)
					return MessageListMessage.CompletedCommand()
				})
		}),
	)
}

/** Scrolls the list by a page, or to its end. */
export class ScrollList extends Command.Service<ScrollList>()("hazel/chat/ScrollList", {
	args: { to: Schema.Literals(["up", "down", "end"]) },
	success: MessageListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const host = yield* Tessera.ElementCommands
			return ({ to }) =>
				Effect.gen(function* () {
					const refs = yield* Renderer.Refs
					const node = yield* refs.lookup(ListRef)
					// SAFETY: a ref resolves to the node its host created (`Tessera.HostNode`).
					if (Option.isSome(node))
						yield* host
							.scrollTo(
								node.value as Tessera.HostNode,
								to === "end" ? { to: "end" } : { page: to },
							)
							.pipe(Effect.ignore)
					return MessageListMessage.CompletedCommand()
				})
		}),
	)
}

/**
 * What the page around the lists asks of them (`ListCommand`), by channel: one hub per app, so a
 * page asks the list of its own channel. Optional: a list without one (the phone's) hears nothing.
 */
export class MessageListControl extends Context.Service<
	MessageListControl,
	{
		readonly send: (channelId: ChannelId, command: ListCommand) => Effect.Effect<void>
		readonly of: (channelId: ChannelId) => Stream.Stream<ListCommand>
	}
>()("hazel/chat/MessageListControl") {
	static readonly layer = Layer.effect(
		this,
		Effect.map(
			PubSub.unbounded<{ readonly channelId: ChannelId; readonly command: ListCommand }>(),
			(hub) => ({
				send: (channelId: ChannelId, command: ListCommand) =>
					Effect.asVoid(PubSub.publish(hub, { channelId, command })),
				of: (channelId: ChannelId) =>
					Stream.fromPubSub(hub).pipe(
						Stream.filter((entry) => entry.channelId === channelId),
						Stream.map((entry) => entry.command),
					),
			}),
		),
	)
}

/** The page's requests to the list of `channelId`, when the host has a `MessageListControl`. */
export const controlStream = (channelId: ChannelId) =>
	Stream.unwrap(
		Effect.map(Effect.serviceOption(MessageListControl), (control) =>
			Option.match(control, {
				onNone: () => Stream.empty,
				onSome: (found) =>
					found
						.of(channelId)
						.pipe(Stream.map((command) => MessageListMessage.ReceivedControl({ command }))),
			}),
		),
	)

/** A thread's starter message, which lives in the parent channel (the thread panel's first row). */
/** A thread starter's reactions (in the parent channel, which the thread's own query leaves out). */
export const starterReactionsStream = (messageId: MessageId) =>
	withData((data) =>
		data.liveQueryStream<{ messageId: MessageId; userId: UserId; emoji: string }, MessageListMessage>(
			(q) =>
				q
					.from({ reaction: data.collections.messageReactionCollection })
					.where(({ reaction }) => eq(reaction.messageId, messageId))
					.orderBy(({ reaction }) => reaction.createdAt, "asc"),
			(rows) =>
				MessageListMessage.UpdatedStarterReactions({
					reactions: rows.map(({ messageId, userId, emoji }) => ({ messageId, userId, emoji })),
				}),
		),
	)

/** A thread starter's files (in the parent channel). */
export const starterAttachmentsStream = (messageId: MessageId, cdnUrl: string) =>
	withData((data) =>
		data.liveQueryStream<
			{
				id: string
				messageId?: MessageId | null
				fileName: string
				fileSize: number
				externalUrl?: string | null
			},
			MessageListMessage
		>(
			(q) =>
				q
					.from({ attachment: data.collections.attachmentCollection })
					.where(({ attachment }) => eq(attachment.messageId, messageId))
					.orderBy(({ attachment }) => attachment.uploadedAt, "asc"),
			(rows) =>
				MessageListMessage.UpdatedStarterAttachments({
					attachments: rows.map((row) => ({
						id: row.id,
						messageId: row.messageId ?? null,
						fileName: row.fileName,
						fileSize: row.fileSize,
						url: row.externalUrl?.trim() || `${cdnUrl}/${row.id}`,
					})),
				}),
		),
	)

export const starterStream = (messageId: MessageId) =>
	withData((data) =>
		data.liveQueryStream<MessageRow, MessageListMessage>(
			(q) =>
				q
					.from({ message: data.collections.messageCollection })
					// A call's thread starts at its card.
					.leftJoin({ call: data.collections.voiceCallCollection }, ({ message, call }) =>
						eq(message.id, call.id),
					)
					.where(({ message }) => eq(message.id, messageId))
					.select(({ message, call }) => ({ ...message, call })),
			(rows) => {
				const row = rows[0]
				return MessageListMessage.UpdatedStarter({
					message: row === undefined ? null : toChatMessage(row),
				})
			},
		),
	)

/** Selects a row's text natively (a message menu's "Select Text"; iOS). */
export class SelectRowText extends Command.Service<SelectRowText>()("hazel/chat/SelectRowText", {
	args: { key: Schema.String },
	success: MessageListMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const host = yield* Tessera.ElementCommands
			return ({ key }) =>
				Effect.gen(function* () {
					const refs = yield* Renderer.Refs
					const node = yield* refs.lookup(ListRef)
					// SAFETY: a ref resolves to the node its host created (`Tessera.HostNode`).
					if (Option.isSome(node))
						yield* host
							.scrollTo(node.value as Tessera.HostNode, { key, selectText: true })
							.pipe(Effect.ignore)
					return MessageListMessage.CompletedCommand()
				})
		}),
	)
}

/** What a host provides: its data instance, its RPC client, and what it does with row requests. */
export const messageListLayer = (
	data: ClientData["Service"],
	rpc: HazelRpc["Service"],
	handle: (request: HostRequest) => Effect.Effect<void>,
	live: LiveConnection["Service"],
) =>
	Layer.mergeAll(
		MoveWindow.layer,
		ToggleReaction.layer,
		TogglePin.layer,
		ScrollToRow.layer,
		ScrollList.layer,
		SelectRowText.layer,
		LocateMessage.layer,
		EndHighlight.layer,
		RequestHost.layerWith(handle),
		unfurlLayer,
		GetHtmlRenderUrl.layer,
	).pipe(
		Layer.provideMerge(
			Layer.mergeAll(
				MessageWindows.layer,
				Layer.succeed(ClientData, data),
				Layer.succeed(HazelRpc, rpc),
				Layer.succeed(LiveConnection, live),
			),
		),
	)

/** One live reply's events as the list's messages (a Subscription per reply keeps its socket). */
export const liveStream = (reply: LiveReply) =>
	liveEventStream(reply).pipe(
		Stream.map((event) => MessageListMessage.ReceivedLiveEvent({ messageId: reply.messageId, event })),
	)
