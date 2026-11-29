/**
 * Telling the server the user is in a call, so the sidebar can show who is in each channel's
 * (`voice.heartbeat`, `voice.leave`). The media runs on a hosted provider and Hazel hears nothing
 * of it, so the client says "here" when it connects and every `VOICE_HEARTBEAT_MS` after, and
 * "gone" when it stops. A tab that closes says nothing: the server drops it once the heartbeats
 * stop (`VOICE_PRESENCE_TTL_MS`).
 */
import { HazelRpc } from "@hazel/client-data"
import { VOICE_HEARTBEAT_MS, type VoiceProvider } from "@hazel/domain/rpc"
import { ChannelId } from "@hazel/schema"
import { Context, Duration, Effect, Layer, Option, Schema, Stream } from "effect"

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

/** Where a tab keeps its presence id and the call it last said "here" for, across reloads. */
const STORAGE_KEY = "hazel.voice.presence"

/** What a tab remembers of its presence: its id, and the call it is announced in (null: none). */
interface StoredPresence {
	readonly clientId: string
	readonly channelId: ChannelId | null
}

const readStored = (): StoredPresence | null => {
	try {
		const raw = globalThis.sessionStorage?.getItem(STORAGE_KEY)
		if (raw === null || raw === undefined) return null
		const parsed: unknown = JSON.parse(raw)
		return Option.getOrNull(decodeStored(parsed))
	} catch {
		return null
	}
}

const decodeStored = Schema.decodeUnknownOption(
	Schema.Struct({ clientId: Schema.String, channelId: Schema.NullOr(ChannelId) }),
)

const writeStored = (stored: StoredPresence) =>
	Effect.sync(() => {
		try {
			globalThis.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(stored))
		} catch {
			// Storage off (a private window, a full quota): the server's expiry clears the entry instead.
		}
	})

/**
 * The sender on the app's RPC client, as one client per tab. The tab keeps its id across a reload
 * (`sessionStorage`): a reload drops the call, so on start the entry the last page left behind is
 * taken back at once, instead of showing the user in a call they left until it expires.
 */
export class VoiceAnnouncer extends Context.Service<VoiceAnnouncer, VoicePresenceSender>()(
	"hazel/voice/VoiceAnnouncer",
) {
	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			const stored = readStored()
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
				here: ({ channelId, provider }) =>
					Effect.andThen(
						writeStored({ clientId, channelId }),
						rpc("voice.heartbeat", { channelId, provider, clientId }),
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
