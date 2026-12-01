/**
 * The call's chat: the thread of its card (`voice_calls`, the message the call posted in its
 * channel). The call view's "Chat" opens it as a conversation of its own, creating the thread the
 * first time anyone asks (the thread's id is derived from the card, so two people asking at once
 * open the same one).
 *
 * Where there is no thread to open, it opens the call's channel instead, where the card is: a call
 * in a thread (threads do not nest, so the thread is its chat), or a card this page has not loaded.
 */
import { ClientData, HazelRpc } from "@hazel/client-data"
import { derivedThreadChannelId } from "@hazel/domain/thread-id"
import { Navigator } from "@hazel/shared-screens/app/navigator"
import { AppRoute, hrefOf, routeOfPath } from "@hazel/shared-screens/app/route"
import type { ChannelId, MessageId, UserId } from "@hazel/schema"
import { Effect } from "effect"

interface CallChatTarget {
	/** The call's channel. */
	readonly channelId: ChannelId
	/** The call's channel's page (`Call.href`), which also names the organization. */
	readonly href: string
	readonly userId: UserId
}

/** The card of the call going on in `channelId`, if this page has it. */
const liveCallOf = (data: ClientData["Service"], channelId: ChannelId): MessageId | null => {
	for (const call of data.collections.voiceCallCollection.state.values())
		if (call.channelId === channelId && call.endedAt === null) return call.id
	return null
}

/** Opens the call's chat (see the module's comment). */
export const openCallChat = ({ channelId, href, userId }: CallChatTarget) =>
	Effect.gen(function* () {
		const data = yield* ClientData
		const navigator = yield* Navigator
		const rpc = yield* HazelRpc
		const channel = data.collections.channelCollection.state.get(channelId)
		const cardId = liveCallOf(data, channelId)
		const route = routeOfPath(href)
		if (
			channel === undefined ||
			channel.type === "thread" ||
			cardId === null ||
			route._tag !== "ChatChannel"
		)
			return yield* navigator.open(href)
		const threadChannelId = yield* Effect.promise(() => derivedThreadChannelId(cardId))
		const threadHref = hrefOf(
			AppRoute.ChatChannel({ orgSlug: route.orgSlug, channelId: threadChannelId }),
		)
		if (data.collections.channelCollection.state.has(threadChannelId))
			return yield* navigator.open(threadHref)
		yield* data.actions
			.createThreadAction({
				threadChannelId,
				messageId: cardId,
				parentChannelId: channelId,
				organizationId: channel.organizationId,
				currentUserId: userId,
			})
			.pipe(Effect.provideService(HazelRpc, rpc))
		yield* navigator.open(threadHref)
	}).pipe(
		// The card is still in the channel: its thread opens from there.
		Effect.catchCause((cause) =>
			Effect.logWarning("Opening the call's chat failed", cause).pipe(
				Effect.andThen(Effect.flatMap(Navigator, (navigator) => navigator.open(href))),
			),
		),
		Effect.withSpan("Voice.openCallChat", { attributes: { "channel.id": channelId } }),
	)
