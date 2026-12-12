/**
 * Telling the server the user is in a call, so the sidebar can show who is in each channel's
 * (`voice.heartbeat`, `voice.leave`). The media runs on LiveKit and Hazel hears nothing of it, so
 * the client says "here" when it connects and every `VOICE_HEARTBEAT_MS` after, and "gone" when it
 * stops. A tab that closes says nothing: the server drops it once the heartbeats
 * stop (`VOICE_PRESENCE_TTL_MS`).
 */
import { HazelRpc } from "@hazel/client-data"
import { VOICE_HEARTBEAT_MS } from "@hazel/domain/rpc"
import { ChannelId } from "@hazel/schema"
import { Context, Duration, Effect, Layer, Option, Schema, Stream } from "effect"
import { CallHost } from "./host"

/** How "here" and "gone" are sent; neither fails (presence is best effort, the call goes on). */
export interface VoicePresenceSender {
	readonly here: (channelId: ChannelId) => Effect.Effect<void>
	readonly gone: (channelId: ChannelId) => Effect.Effect<void>
}

/**
 * The channel whose call a Model is announced in: only a call that is connected (or finding its way
 * back). A join still under way is not in the room yet.
 */
export const announcedChannelOf = (
	call: {
		readonly channelId: ChannelId
		readonly phase: "Joining" | "Connected" | "Reconnecting"
	} | null,
): ChannelId | null => (call === null || call.phase === "Joining" ? null : call.channelId)

/**
 * Runs while the user is in `channelId`'s call: "here" at once and on every beat, "gone" when it
 * ends (a leave, a call that ended, a switch to another channel). It emits nothing. "Gone" is sent
 * without waiting for its answer, so whatever ends the call is not held up by it.
 */
export const announce = (sender: VoicePresenceSender, channelId: ChannelId): Stream.Stream<never> =>
	Stream.tick(Duration.millis(VOICE_HEARTBEAT_MS)).pipe(
		Stream.mapEffect(() => sender.here(channelId)),
		Stream.ensuring(Effect.forkDetach(sender.gone(channelId))),
		Stream.drain,
	)

/** What a tab remembers of its presence: its id, and the call it is announced in (null: none). */
const StoredPresence = Schema.fromJsonString(
	Schema.Struct({ clientId: Schema.String, channelId: Schema.NullOr(ChannelId) }),
)
type StoredPresence = typeof StoredPresence.Type

const decodeStored = Schema.decodeUnknownOption(StoredPresence)
const encodeStored = Schema.encodeSync(StoredPresence)

/**
 * The sender on the app's RPC client, as one client per tab. The tab keeps its id across a reload
 * (`CallHost.announced`; a browser keeps it in its session storage): a reload drops the call, so on start the entry the last page left behind is
 * taken back at once, instead of showing the user in a call they left until it expires.
 */
export class VoiceAnnouncer extends Context.Service<VoiceAnnouncer, VoicePresenceSender>()(
	"hazel/voice/VoiceAnnouncer",
) {
	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			const kept = (yield* CallHost).announced
			const stored = Option.getOrNull(Option.flatMap(yield* kept.read, decodeStored))
			// Storage off (a private window, a full quota): the server's expiry clears the entry instead.
			const writeStored = (presence: StoredPresence) => kept.write(encodeStored(presence))
			const clientId = stored?.clientId ?? crypto.randomUUID()
			const leave = (channelId: ChannelId) =>
				rpc("voice.leave", { channelId, clientId }).pipe(
					// BOUNDARY: a goodbye that did not land is made up by the server's expiry.
					Effect.catch((error) => Effect.logWarning("voice.leave failed", error)),
				)
			// The last page load was in a call: this one is not (a call does not survive a reload).
			if (stored?.channelId != null) yield* Effect.forkDetach(leave(stored.channelId))
			yield* writeStored({ clientId, channelId: null })
			return {
				here: (channelId) =>
					Effect.andThen(
						writeStored({ clientId, channelId }),
						rpc("voice.heartbeat", { channelId, clientId }),
					).pipe(
						// BOUNDARY: a beat that did not land is made up by the next one.
						Effect.catch((error) => Effect.logWarning("voice.heartbeat failed", error)),
					),
				gone: (channelId) =>
					Effect.andThen(writeStored({ clientId, channelId: null }), leave(channelId)),
			}
		}),
	)
}
