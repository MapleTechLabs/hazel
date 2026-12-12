/**
 * The call's chat: the thread of its card (`voice_calls`, the message the call posted in its
 * channel), named "Call chat". The call view's "Chat" opens it beside the call (`VoiceStage.ts`),
 * creating the thread the first time anyone asks (the thread's id is derived from the card, so two
 * people asking at once open the same one).
 *
 * Where there is no thread to open, it opens the call's channel instead, where the card is: a call
 * in a thread (threads do not nest, so the thread is its chat), or a card this page has not loaded.
 */
import { ClientData, HazelRpc } from "@hazel/client-data"
import { derivedThreadChannelId } from "@hazel/domain/thread-id"
import { Navigator } from "../app/navigator"
import { routeOfPath } from "../app/route"
import { ChannelId, MessageId, OrganizationId, type UserId } from "@hazel/schema"
import { Effect, Schema } from "effect"

/** The call's chat could not be found (its id could not be derived from the call's card). */
export class CallChatError extends Schema.TaggedError<CallChatError, { readonly brand: unique symbol }>()(
	"CallChatError",
	{ message: Schema.String },
) {}

export interface CallChatTarget {
	/** The call's channel. */
	readonly channelId: ChannelId
	/** The call's channel's page (`Call.href`), which also names the organization. */
	readonly href: string
	readonly userId: UserId
}

/** The call's chat, as the panel beside the call shows it. */
export const CallChat = Schema.Struct({
	threadChannelId: ChannelId,
	/** The call's card, the thread's starter. */
	messageId: MessageId,
	/** The call's channel, where the card is. */
	parentChannelId: ChannelId,
	organizationId: OrganizationId,
	orgSlug: Schema.String,
})
export type CallChat = typeof CallChat.Type

/** The card of the call going on in `channelId`, if this page has it. */
const liveCallOf = (data: ClientData["Service"], channelId: ChannelId): MessageId | null => {
	for (const call of data.collections.voiceCallCollection.state.values())
		if (call.channelId === channelId && call.endedAt === null) return call.id
	return null
}

/**
 * The call's chat, and whether its thread exists yet; null where it has none (see the module's
 * comment), for the caller to open the call's channel instead.
 */
export const resolveCallChat = ({ channelId, href }: CallChatTarget) =>
	Effect.gen(function* () {
		const data = yield* ClientData
		const channel = data.collections.channelCollection.state.get(channelId)
		const cardId = liveCallOf(data, channelId)
		const route = routeOfPath(href)
		if (
			channel === undefined ||
			channel.type === "thread" ||
			cardId === null ||
			route._tag !== "ChatChannel"
		)
			return null
		// Where there is no WebCrypto (JavaScriptCore), the digest dies: the call's channel opens instead.
		const threadChannelId = yield* derivedThreadChannelId(cardId).pipe(
			Effect.catchDefect((cause) =>
				Effect.fail(
					new CallChatError({ message: `Deriving the chat's id failed: ${String(cause)}` }),
				),
			),
		)
		const chat: CallChat = {
			threadChannelId,
			messageId: cardId,
			parentChannelId: channelId,
			organizationId: channel.organizationId,
			orgSlug: route.orgSlug,
		}
		return { chat, exists: data.collections.channelCollection.state.has(threadChannelId) }
	}).pipe(Effect.withSpan("Voice.resolveCallChat", { attributes: { "channel.id": channelId } }))

/** Creates the call's chat (`channel.createThread`, named "Call chat" by the action). */
export const createCallChat = (chat: CallChat, userId: UserId) =>
	Effect.gen(function* () {
		const data = yield* ClientData
		const rpc = yield* HazelRpc
		yield* data.actions
			.createThreadAction({
				threadChannelId: chat.threadChannelId,
				messageId: chat.messageId,
				parentChannelId: chat.parentChannelId,
				organizationId: chat.organizationId,
				currentUserId: userId,
			})
			.pipe(Effect.provideService(HazelRpc, rpc))
	}).pipe(Effect.withSpan("Voice.createCallChat", { attributes: { "channel.id": chat.threadChannelId } }))

/** The call's channel, where its card is: the chat's way in when there is no panel to open. */
export const openCallChannel = (href: string) =>
	Effect.flatMap(Navigator, (navigator) => navigator.open(href))
