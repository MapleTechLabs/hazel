/**
 * What the call's full view (`VoiceStage.ts`) is sent, and its Commands: finding and making the
 * call's chat (`call-chat.ts`).
 */
import { Command, UiSchema } from "@effect/ui"
import { ClientData, HazelRpc } from "@hazel/client-data"
import { ChannelId, UserId } from "@hazel/schema"
import { Effect, Layer, Schema } from "effect"
import { Navigator } from "../app/navigator"
import { AudioSetting } from "./call-state"
import { CallChat, createCallChat, openCallChannel, resolveCallChat } from "./call-chat"

export const Layout = Schema.Literals(["gallery", "spotlight"])

export const VoiceStageMessage = UiSchema.TaggedEnum({
	/** Back to the page: the minimise button, Escape, or the app going somewhere else. */
	Dismissed: {},
	/** The header's "Chat": the call's chat beside the call, or closed again when it is open. */
	PressedChat: { session: Schema.Finite, channelId: ChannelId, href: Schema.String, userId: UserId },
	/** The call's chat, found; `exists` false while its thread is still to be made. */
	ResolvedChat: { session: Schema.Finite, chat: CallChat, exists: Schema.Boolean, userId: UserId },
	/** The call has no chat of its own: its channel opened instead, so the view stepped aside. */
	OpenedCallChannel: {},
	CreatedChat: { session: Schema.Finite },
	FailedCreateChat: { session: Schema.Finite },
	/** The chat panel's close, or its sheet swiped away on a phone. */
	ClosedChat: {},
	ResizedChat: { width: Schema.Finite },
	ChangedWindowFocus: { isFocused: Schema.Boolean },
	PressedVolume: { session: Schema.Finite, peerId: Schema.String },
	DismissedVolume: {},
	ChangedVolume: { peerId: Schema.String, percent: Schema.Finite },
	ToggledPeerMute: { peerId: Schema.String },
	/** A pick in a tile's right-click menu; `peerId` is whose tile (or screen) it is. */
	SelectedTileEntry: {
		session: Schema.Finite,
		tileId: Schema.String,
		peerId: Schema.String,
		id: Schema.String,
	},
	/** The page under the view changed. */
	LeftPage: {},
	PressedDevices: { session: Schema.Finite },
	DismissedDevices: {},
	ChangedSetting: { setting: AudioSetting },
	PressedMute: {},
	PressedDeafen: {},
	PressedCamera: {},
	PressedScreenShare: {},
	PressedLeave: {},
	/** A tile's pin, or a strip's tile pressed: show it large, or stop when it is the pinned one. */
	PressedPin: { session: Schema.Finite, tileId: Schema.String },
	/** The header's switch, with the screens shared when it was pressed (`stage-layout.ts`). */
	PickedLayout: { session: Schema.Finite, layout: Layout, shares: Schema.String },
	LearnedScreenShare: { canShare: Schema.Boolean },
})
export type VoiceStageMessage = typeof VoiceStageMessage.Type

const M = VoiceStageMessage

/**
 * Finds the call's chat (`call-chat.ts`); where the call has none, opens its channel instead. A
 * failure opens the channel too: the card is there, and its thread opens from it.
 */
export class ResolveCallChat extends Command.Service<ResolveCallChat>()("hazel/voice/ResolveCallChat", {
	args: { session: Schema.Finite, channelId: ChannelId, href: Schema.String, userId: UserId },
	success: VoiceStageMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const data = yield* ClientData
			const navigator = yield* Navigator
			return ({ session, channelId, href, userId }) => {
				const toChannel: Effect.Effect<VoiceStageMessage, never, Navigator> = openCallChannel(
					href,
				).pipe(Effect.as(M.OpenedCallChannel()))
				return resolveCallChat({ channelId, href, userId }).pipe(
					Effect.flatMap((found): Effect.Effect<VoiceStageMessage, never, Navigator> =>
						found === null
							? toChannel
							: Effect.succeed(
									M.ResolvedChat({
										session,
										chat: found.chat,
										exists: found.exists,
										userId,
									}),
								),
					),
					Effect.catchTag("CallChatError", (error) =>
						Effect.logWarning("Opening the call's chat failed", error).pipe(
							Effect.andThen(toChannel),
						),
					),
					Effect.provideService(ClientData, data),
					Effect.provideService(Navigator, navigator),
				)
			}
		}),
	)
}

/** Makes the call's chat (`call-chat.ts`); the panel's sends wait on it. */
export class CreateCallChat extends Command.Service<CreateCallChat>()("hazel/voice/CreateCallChat", {
	args: { session: Schema.Finite, chat: CallChat, userId: UserId },
	success: VoiceStageMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const data = yield* ClientData
			const rpc = yield* HazelRpc
			return ({ session, chat, userId }) =>
				createCallChat(chat, userId).pipe(
					Effect.as(M.CreatedChat({ session })),
					// The optimistic thread rolls back; the panel closes, and Chat can be pressed again.
					// BOUNDARY: whatever refused the thread, the panel closes and Chat can be pressed again.
					Effect.catch((error) =>
						Effect.logWarning("Creating the call's chat failed", error).pipe(
							Effect.as(M.FailedCreateChat({ session })),
						),
					),
					Effect.provideService(ClientData, data),
					Effect.provideService(HazelRpc, rpc),
				)
		}),
	)
}

/** The view's own Commands; the root provides the app's data and the Router's navigator to them. */
export const callChatCommandsLayer = Layer.mergeAll(ResolveCallChat.layer, CreateCallChat.layer)
