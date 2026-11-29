/**
 * Telling the server the user is in a call, so the sidebar can show who is in each channel's
 * (`voice.heartbeat`, `voice.leave`). The media runs on a hosted provider and Hazel hears nothing
 * of it, so the client says "here" when it connects and every `VOICE_HEARTBEAT_MS` after, and
 * "gone" when it stops. A tab that closes says nothing: the server drops it once the heartbeats
 * stop (`VOICE_PRESENCE_TTL_MS`).
 */
import { HazelRpc } from "@hazel/client-data"
import { VOICE_HEARTBEAT_MS, type VoiceProvider } from "@hazel/domain/rpc"
import type { ChannelId } from "@hazel/schema"
import { Context, Duration, Effect, Layer, Stream } from "effect"

/** The call the user is connected to: the channel and the provider they are on. */
export interface VoicePresenceTarget {
	readonly channelId: ChannelId
	readonly provider: VoiceProvider
}

/** How "here" and "gone" are sent; neither fails (presence is best effort, the call goes on). */
export interface VoicePresenceSender {
	readonly here: (target: VoicePresenceTarget) => Effect.Effect<void>
	readonly gone: (channelId: ChannelId) => Effect.Effect<void>
}

/**
 * The call a Model is announced for: only one that is connected (or finding its way back). A join
 * still under way is not in the room yet.
 */
export const presenceTargetOf = (
	call: {
		readonly channelId: ChannelId
		readonly provider: VoiceProvider
		readonly phase: "Joining" | "Connected" | "Reconnecting"
	} | null,
): VoicePresenceTarget | null =>
	call === null || call.phase === "Joining" ? null : { channelId: call.channelId, provider: call.provider }

/**
 * Runs while the user is in `target`'s call: "here" at once and on every beat, "gone" when it ends
 * (a leave, a call that ended, a switch to another channel or provider). It emits nothing.
 * "Gone" is sent without waiting for its answer, so whatever ends the call is not held up by it.
 */
export const announce = (sender: VoicePresenceSender, target: VoicePresenceTarget): Stream.Stream<never> =>
	Stream.tick(Duration.millis(VOICE_HEARTBEAT_MS)).pipe(
		Stream.mapEffect(() => sender.here(target)),
		Stream.ensuring(Effect.forkDetach(sender.gone(target.channelId))),
		Stream.drain,
	)

/** The sender on the app's RPC client, as one client: every call of this page load shares its id. */
export class VoiceAnnouncer extends Context.Service<VoiceAnnouncer, VoicePresenceSender>()(
	"hazel/voice/VoiceAnnouncer",
) {
	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			const clientId = crypto.randomUUID()
			return {
				here: ({ channelId, provider }) =>
					rpc("voice.heartbeat", { channelId, provider, clientId }).pipe(
						// BOUNDARY: a beat that did not land is made up by the next one.
						Effect.catch((error) => Effect.logWarning("voice.heartbeat failed", error)),
					),
				gone: (channelId) =>
					rpc("voice.leave", { channelId, clientId }).pipe(
						// BOUNDARY: a goodbye that did not land is made up by the server's expiry.
						Effect.catch((error) => Effect.logWarning("voice.leave failed", error)),
					),
			}
		}),
	)
}
