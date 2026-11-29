/**
 * A voice call on the web, on either provider `voice.join` hands out (LiveKit or Cloudflare
 * RealtimeKit), behind one shape: `session(credentials)` is a Stream of what the call looks like.
 * Running it joins (mic on), interrupting it leaves. The mic switch arrives on the bus
 * (`VoiceControl`), so the bar's mute never restarts the call.
 *
 * Both SDKs are imported on the first join, so neither weighs on the app's first download. Both
 * run with the browser's echo cancellation, noise suppression and gain control; RealtimeKit also
 * gets its high-bitrate Opus, which it leaves off by default.
 */
import type { VoiceCredentials } from "@hazel/domain/rpc"
import { Effect, Option, Queue, Schema, Stream } from "effect"
import { eventsOf } from "../root/bus"

export const VoicePeer = Schema.Struct({
	/** The user id (both providers carry it as the participant's identity). */
	id: Schema.String,
	name: Schema.String,
	avatarUrl: Schema.NullOr(Schema.String),
	isSelf: Schema.Boolean,
	isMuted: Schema.Boolean,
	isSpeaking: Schema.Boolean,
})
export type VoicePeer = typeof VoicePeer.Type

export const VoiceEvent = Schema.TaggedUnion({
	/** Joined, or back after a reconnect: the people in the call. */
	Connected: { peers: Schema.Array(VoicePeer) },
	/** Someone joined, left, spoke or muted. */
	ChangedPeers: { peers: Schema.Array(VoicePeer) },
	/** The connection dropped and the SDK is getting it back. */
	Reconnecting: {},
	/** The call is over from the provider's side (kicked, ended, or the network gave up). */
	Ended: { reason: Schema.String },
})
export type VoiceEvent = typeof VoiceEvent.Type

/** What an SDK adapter gives the session: its peers now, the mic switch, and leaving. */
interface Adapter {
	readonly peers: () => ReadonlyArray<VoicePeer>
	readonly setMuted: (muted: boolean) => Promise<void>
	readonly leave: () => Promise<void>
}

type Emit = (event: VoiceEvent) => void

const AUDIO_PROCESSING = { echoCancellation: true, noiseSuppression: true, autoGainControl: true } as const

/** How long a RealtimeKit speaker stays lit after its last `activeSpeaker` event. */
const SPEAKING_HOLD_MS = 1200

/** The avatar `voice.join` put in a LiveKit token's metadata (`{ avatarUrl }`). */
const decodeLiveKitMetadata = Schema.decodeUnknownOption(
	Schema.fromJsonString(Schema.Struct({ avatarUrl: Schema.NullOr(Schema.String) })),
)
const avatarOfMetadata = (metadata: string | undefined): string | null =>
	Option.match(decodeLiveKitMetadata(metadata), {
		onNone: () => null,
		onSome: ({ avatarUrl }) => avatarUrl,
	})

const joinLiveKit = async (url: string, token: string, emit: Emit): Promise<Adapter> => {
	const { Room, RoomEvent, Track } = await import("livekit-client")
	const room = new Room({ adaptiveStream: true, dynacast: true, audioCaptureDefaults: AUDIO_PROCESSING })
	// Remote audio plays through elements of our own, off screen; each goes with its track.
	const players = new Set<HTMLMediaElement>()

	const peers = (): ReadonlyArray<VoicePeer> =>
		[room.localParticipant, ...room.remoteParticipants.values()].map((participant) => ({
			id: participant.identity,
			name: participant.name || participant.identity,
			avatarUrl: avatarOfMetadata(participant.metadata),
			isSelf: participant === room.localParticipant,
			isMuted: !participant.isMicrophoneEnabled,
			isSpeaking: participant.isSpeaking,
		}))
	const changed = () => emit({ _tag: "ChangedPeers", peers: peers() })

	room.on(RoomEvent.TrackSubscribed, (track) => {
		if (track.kind !== Track.Kind.Audio) return
		const element = track.attach()
		element.hidden = true
		document.body.appendChild(element)
		players.add(element)
	})
		.on(RoomEvent.TrackUnsubscribed, (track) => {
			for (const element of track.detach()) {
				element.remove()
				players.delete(element)
			}
		})
		.on(RoomEvent.ParticipantConnected, changed)
		.on(RoomEvent.ParticipantDisconnected, changed)
		.on(RoomEvent.ActiveSpeakersChanged, changed)
		.on(RoomEvent.TrackMuted, changed)
		.on(RoomEvent.TrackUnmuted, changed)
		.on(RoomEvent.LocalTrackPublished, changed)
		.on(RoomEvent.Reconnecting, () => emit({ _tag: "Reconnecting" }))
		.on(RoomEvent.Reconnected, () => emit({ _tag: "Connected", peers: peers() }))
		.on(RoomEvent.Disconnected, (reason) =>
			emit({ _tag: "Ended", reason: String(reason ?? "disconnected") }),
		)

	await room.connect(url, token)
	try {
		await room.localParticipant.setMicrophoneEnabled(true)
		// The join came from a click, so the browser lets audio start now.
		await room.startAudio()
	} catch (cause) {
		// A refused mic fails the join: leave the room it already entered.
		await room.disconnect()
		for (const element of players) element.remove()
		players.clear()
		throw cause
	}
	return {
		peers,
		setMuted: async (muted) => {
			await room.localParticipant.setMicrophoneEnabled(!muted)
			changed()
		},
		leave: async () => {
			await room.disconnect()
			for (const element of players) element.remove()
			players.clear()
		},
	}
}

const joinRealtimeKit = async (authToken: string, emit: Emit): Promise<Adapter> => {
	const { default: RealtimeKitClient } = await import("@cloudflare/realtimekit")
	const meeting = await RealtimeKitClient.init({
		authToken,
		defaults: {
			audio: true,
			video: false,
			mediaConfiguration: {
				audio: {
					echoCancellation: true,
					noiseSupression: true,
					autoGainControl: true,
					enableHighBitrate: true,
				},
			},
		},
	})
	// RealtimeKit names one active speaker at a time; each stays lit for a moment after its last.
	const speaking = new Map<string, ReturnType<typeof setTimeout>>()

	const isSpeaking = (peerId: string) => speaking.has(peerId)
	const peers = (): ReadonlyArray<VoicePeer> => {
		const self = meeting.self
		return [
			{
				id: self.customParticipantId || self.userId,
				name: self.name,
				avatarUrl: self.picture || null,
				isSelf: true,
				isMuted: !self.audioEnabled,
				isSpeaking: isSpeaking(self.id),
			},
			...Array.from(meeting.participants.joined.values(), (participant) => ({
				id: participant.customParticipantId ?? participant.userId,
				name: participant.name,
				avatarUrl: participant.picture || null,
				isSelf: false,
				isMuted: !participant.audioEnabled,
				isSpeaking: isSpeaking(participant.id),
			})),
		]
	}
	const changed = () => emit({ _tag: "ChangedPeers", peers: peers() })

	meeting.participants.joined.on("participantJoined", changed)
	meeting.participants.joined.on("participantLeft", changed)
	meeting.participants.joined.on("audioUpdate", changed)
	meeting.self.on("audioUpdate", changed)
	meeting.participants.on("activeSpeaker", ({ peerId }) => {
		const wasSpeaking = speaking.has(peerId)
		clearTimeout(speaking.get(peerId))
		speaking.set(
			peerId,
			setTimeout(() => {
				speaking.delete(peerId)
				changed()
			}, SPEAKING_HOLD_MS),
		)
		if (!wasSpeaking) changed()
	})
	meeting.self.on("roomLeft", ({ state }) => emit({ _tag: "Ended", reason: String(state) }))

	await meeting.join()
	return {
		peers,
		setMuted: async (muted) => {
			await (muted ? meeting.self.disableAudio() : meeting.self.enableAudio())
			changed()
		},
		leave: async () => {
			for (const timer of speaking.values()) clearTimeout(timer)
			speaking.clear()
			await meeting.leave()
		},
	}
}

const join = (credentials: VoiceCredentials, emit: Emit): Promise<Adapter> =>
	credentials._tag === "LiveKit"
		? joinLiveKit(credentials.url, credentials.token, emit)
		: joinRealtimeKit(credentials.authToken, emit)

/** How long a join may take: a blocked mic prompt or an unreachable server never settles alone. */
const JOIN_TIMEOUT_MS = 20_000

/**
 * `join`, failed after `JOIN_TIMEOUT_MS` or once `signal` aborts (the call was left while
 * connecting); a join that lands after either leaves at once, so no room is left joined.
 */
const joinWithin = (credentials: VoiceCredentials, emit: Emit, signal: AbortSignal): Promise<Adapter> =>
	new Promise((resolve, reject) => {
		let settled = false
		const give = (reason: string) => {
			settled = true
			reject(new Error(reason))
		}
		const timer = setTimeout(
			() => give("Joining took too long. Check microphone access and your connection."),
			JOIN_TIMEOUT_MS,
		)
		signal.addEventListener("abort", () => {
			clearTimeout(timer)
			give("The call was left while joining.")
		})
		join(credentials, emit).then(
			(adapter) => {
				clearTimeout(timer)
				if (settled) void adapter.leave().catch(() => undefined)
				else resolve(adapter)
			},
			(error: unknown) => {
				clearTimeout(timer)
				reject(error)
			},
		)
	})

/** A join that failed (the mic refused, the provider unreachable, the token rejected). */
export class VoiceJoinError extends Schema.TaggedError<VoiceJoinError, { readonly brand: unique symbol }>()(
	"VoiceJoinError",
	{
		message: Schema.String,
	},
) {}

/**
 * The call on `credentials`, while the stream runs: `Connected` once joined, then every change.
 * Fails with `VoiceJoinError` when the join does; interrupting it leaves the call.
 */
export const session = (credentials: VoiceCredentials): Stream.Stream<VoiceEvent, VoiceJoinError> =>
	Stream.callback<VoiceEvent, VoiceJoinError>((queue) =>
		Effect.gen(function* () {
			const emit: Emit = (event) => Queue.offerUnsafe(queue, event)
			// The join itself stays interruptible: leaving while it connects aborts it (`joinWithin`
			// then leaves whatever it joins), and a finished join always gets its release.
			const adapter = yield* Effect.acquireRelease(
				Effect.tryPromise({
					try: (signal) => joinWithin(credentials, emit, signal),
					catch: (cause) =>
						new VoiceJoinError({
							message: cause instanceof Error ? cause.message : String(cause),
						}),
				}).pipe(Effect.interruptible),
				(joined) => Effect.promise(() => joined.leave().catch(() => undefined)),
			)
			emit({ _tag: "Connected", peers: adapter.peers() })
			yield* eventsOf("VoiceControl").pipe(
				Stream.runForEach(({ muted }) =>
					Effect.promise(() => adapter.setMuted(muted).catch(() => undefined)),
				),
				Effect.forkScoped,
			)
		}),
	)
