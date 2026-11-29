/**
 * A voice call on the web, on LiveKit: `session(credentials, start)` is a Stream of what the call
 * looks like (`protocol.ts`). Running it joins, interrupting it leaves. What the app asks of a
 * running call (the mic, deafen, a peer's volume, the devices, stats sampling) arrives on the bus as
 * `VoiceControl`, so no switch ever restarts the call.
 *
 * LiveKit's SDK is imported on the first join, so it does not weigh on the app's first download. It
 * runs with the browser's echo cancellation, noise suppression and gain control.
 *
 * Remote audio plays through plain media elements, one per track. Not Web Audio: Chrome's echo
 * cancellation only hears what elements play, so audio played through an `AudioContext` comes back
 * through the speakers into the mic and the others hear themselves. An element's volume stops at
 * 100%, so a peer's does too (`MAX_PEER_VOLUME`).
 */
import type { VoiceCredentials } from "@hazel/domain/rpc"
import { Clock, Context, Effect, Fiber, Layer, Match, Option, Queue, Schema, Stream } from "effect"
import { listen } from "../root/bus"
import { AUDIO_PROCESSING, devices, inputLevels } from "./devices"
import {
	MAX_PEER_VOLUME,
	type VoiceControl,
	type VoiceDevices,
	type VoiceEvent,
	type VoicePeer,
	VoiceQuality,
	type VoiceStart,
} from "./protocol"
import { namespaced, type StatsEntry, type StatsTotals, summarize } from "./stats"

/** What a joined room gives the session: its peers now, the switches, its stats, and leaving. */
interface JoinedCall {
	readonly peers: () => ReadonlyArray<VoicePeer>
	readonly setMuted: (muted: boolean) => Promise<void>
	readonly setDeafened: (deafened: boolean) => Promise<void>
	readonly setPeerVolume: (peerId: string, volume: number) => void
	readonly setInput: (deviceId: string | null) => Promise<void>
	readonly setOutput: (deviceId: string | null) => Promise<void>
	/** Every entry of every peer connection's `getStats()`, ids kept apart per connection. */
	readonly statsEntries: () => Promise<ReadonlyArray<StatsEntry>>
	readonly leave: () => Promise<void>
}

type Emit = (event: VoiceEvent) => void

/** How often a watched connection is read. */
export const STATS_INTERVAL_MS = 2000

const clampVolume = (volume: number) => Math.min(MAX_PEER_VOLUME, Math.max(0, volume))

/** The volumes a session starts with (`VoiceStart.peerVolumes`), by peer. */
const startVolumes = (start: VoiceStart) =>
	new Map(Object.entries(start.peerVolumes).map(([peerId, volume]) => [peerId, clampVolume(volume)]))

/**
 * What starts sound a browser held back until the user did something. A touch grants that on
 * release, not on press, so `pointerup` and `touchend` count as well as a mouse's `pointerdown`.
 */
const GESTURES = ["pointerdown", "pointerup", "touchend", "keydown"] as const

const qualityOf = (value: unknown): VoiceQuality =>
	Option.getOrElse(Schema.decodeUnknownOption(VoiceQuality)(value), () => "unknown" as const)

/**
 * What a peer tells the others about itself that LiveKit does not carry: that it is deafened.
 * Sent as a data message on change and to each newcomer; a client that never says is not deafened.
 */
const STATE_TOPIC = "hazel.voice.state"
const PeerState = Schema.fromJsonString(Schema.Struct({ deafened: Schema.Boolean }))
const encodePeerState = Schema.encodeSync(PeerState)
const decodePeerState = Schema.decodeUnknownOption(PeerState)

const entriesOf = (reports: ReadonlyArray<RTCStatsReport | undefined>): ReadonlyArray<StatsEntry> =>
	reports.flatMap((report, index) => {
		const entries: Array<StatsEntry> = []
		report?.forEach((entry: StatsEntry) => entries.push(entry))
		return namespaced(entries, String(index))
	})

/** The avatar `voice.join` put in the token's metadata (`{ avatarUrl }`). */
const decodeMetadata = Schema.decodeUnknownOption(
	Schema.fromJsonString(Schema.Struct({ avatarUrl: Schema.NullOr(Schema.String) })),
)
const avatarOfMetadata = (metadata: string | undefined): string | null =>
	Option.match(decodeMetadata(metadata), {
		onNone: () => null,
		onSome: ({ avatarUrl }) => avatarUrl,
	})

/**
 * Joins the room `credentials` are for. `signal` gives the join up (it timed out, or the call was
 * left): it then stops at its next step, opens no mic and leaves whatever room it entered.
 */
const joinRoom = async (
	{ url, token }: VoiceCredentials,
	start: VoiceStart,
	emit: Emit,
	signal: AbortSignal,
): Promise<JoinedCall> => {
	const { ConnectionState, RemoteAudioTrack, Room, RoomEvent } = await import("livekit-client")
	signal.throwIfAborted()
	const room = new Room({
		adaptiveStream: true,
		dynacast: true,
		// An undefined device is the system's, as leaving the key out is.
		audioCaptureDefaults: { ...AUDIO_PROCESSING, deviceId: start.inputId ?? undefined },
		audioOutput: { deviceId: start.outputId ?? undefined },
		// Elements, not Web Audio: echo cancellation only hears what elements play (see the top).
		webAudioMix: false,
	})
	// Remote audio plays through elements of our own, off screen; each goes with its track.
	const players = new Set<HTMLMediaElement>()
	const volumes = startVolumes(start)
	const deafenedPeers = new Set<string>()
	let deafened = start.deafened
	// Until the join is done, the room disconnecting is the join failing, which says so itself.
	let joined = false

	const peers = (): ReadonlyArray<VoicePeer> =>
		[room.localParticipant, ...room.remoteParticipants.values()].map((participant) => {
			const isSelf = participant === room.localParticipant
			return {
				id: participant.identity,
				name: participant.name || participant.identity,
				avatarUrl: avatarOfMetadata(participant.metadata),
				isSelf,
				isMuted: !participant.isMicrophoneEnabled,
				isDeafened: isSelf ? deafened : deafenedPeers.has(participant.identity),
				isSpeaking: participant.isSpeaking,
			}
		})
	const changed = () => emit({ _tag: "ChangedPeers", peers: peers() })

	/** A peer's volume as it should play now: nothing while deafened. */
	const levelOf = (identity: string) => (deafened ? 0 : (volumes.get(identity) ?? 1))
	/** Every audio track of theirs, whatever its source: the token grants the mic, but none is assumed. */
	const play = (identity: string) => {
		const level = levelOf(identity)
		for (const { track } of room.remoteParticipants.get(identity)?.audioTrackPublications.values() ?? [])
			if (track instanceof RemoteAudioTrack) track.setVolume(level)
	}
	const playAll = () => {
		for (const identity of room.remoteParticipants.keys()) play(identity)
	}
	const tell = () =>
		room.localParticipant
			.publishData(new TextEncoder().encode(encodePeerState({ deafened })), {
				reliable: true,
				topic: STATE_TOPIC,
			})
			.catch(() => undefined)

	// Sound the browser holds back until a gesture starts on the next press or key, and the call is
	// told meanwhile, so it can show why nobody is heard.
	let isBlocked = false
	const unblock = () => void room.startAudio().catch(() => undefined)
	const stopUnblocking = () => {
		for (const gesture of GESTURES) document.removeEventListener(gesture, unblock)
	}
	const watchPlayback = () => {
		const next = !room.canPlaybackAudio
		if (next === isBlocked) return
		isBlocked = next
		stopUnblocking()
		// Not once: a key that is no gesture to the browser (Escape, Tab) leaves it for the next.
		if (isBlocked) for (const gesture of GESTURES) document.addEventListener(gesture, unblock)
		emit({ _tag: "ChangedPlayback", isBlocked })
	}
	room.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
		if (!(track instanceof RemoteAudioTrack)) return
		// Its level before its element: `attach` gives the element that volume, so the first sound is
		// already at this peer's volume.
		track.setVolume(levelOf(participant.identity))
		const element = track.attach()
		element.hidden = true
		document.body.appendChild(element)
		players.add(element)
	})
		.on(RoomEvent.AudioPlaybackStatusChanged, watchPlayback)
		.on(RoomEvent.TrackUnsubscribed, (track) => {
			for (const element of track.detach()) {
				element.remove()
				players.delete(element)
			}
		})
		.on(RoomEvent.ParticipantConnected, () => {
			changed()
			// A newcomer has heard none of the earlier state messages.
			if (deafened) void tell()
		})
		.on(RoomEvent.ParticipantDisconnected, (participant) => {
			// Their volume stays: the call still shows it, and it is theirs again if they come back.
			deafenedPeers.delete(participant.identity)
			changed()
		})
		.on(RoomEvent.ActiveSpeakersChanged, changed)
		.on(RoomEvent.TrackMuted, changed)
		.on(RoomEvent.TrackUnmuted, changed)
		.on(RoomEvent.LocalTrackPublished, changed)
		.on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
			if (topic !== STATE_TOPIC || participant === undefined) return
			const state = decodePeerState(new TextDecoder().decode(payload))
			if (Option.isNone(state)) return
			if (state.value.deafened) deafenedPeers.add(participant.identity)
			else deafenedPeers.delete(participant.identity)
			changed()
		})
		.on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
			if (participant === room.localParticipant)
				emit({ _tag: "ChangedQuality", quality: qualityOf(quality) })
		})
		.on(RoomEvent.Reconnecting, () => emit({ _tag: "Reconnecting" }))
		.on(RoomEvent.Reconnected, () => emit({ _tag: "Connected", peers: peers() }))
		.on(RoomEvent.Disconnected, (reason) => {
			if (joined) emit({ _tag: "Ended", reason: String(reason ?? "disconnected") })
		})

	const dispose = async () => {
		joined = false
		// Before the disconnect: a room that is leaving is not sound being held back.
		room.off(RoomEvent.AudioPlaybackStatusChanged, watchPlayback)
		stopUnblocking()
		try {
			await room.disconnect()
		} finally {
			// A mic that opened after the room was left (its prompt answered late) is closed too.
			for (const publication of room.localParticipant.trackPublications.values())
				publication.track?.stop()
			for (const element of players) element.remove()
			players.clear()
		}
	}

	/**
	 * `deviceId` (null: the system's) for `kind`. A device that is gone is the system's, as the
	 * picker shows it: a mic is asked for as a preference, not `exact`, so the browser falls back by
	 * itself (when the mic next opens, too); a speaker it refuses is asked for again as the default.
	 */
	const useDevice = async (kind: "audioinput" | "audiooutput", deviceId: string | null) => {
		const isSet =
			deviceId !== null &&
			// `false` is a device other than the one asked for: the system's is used instead.
			(await room.switchActiveDevice(kind, deviceId, false).then(
				(isSwitched) => isSwitched,
				() => false,
			))
		if (!isSet) await room.switchActiveDevice(kind, "default", false)
	}

	// A join given up on (it timed out, or the call was left) leaves the room at once, whatever it
	// is waiting on: a connect, or a mic prompt nobody answers.
	const giveUp = () => void dispose().catch(() => undefined)
	signal.addEventListener("abort", giveUp, { once: true })
	try {
		// Inside the `try`: tracks can subscribe (and get players) before a connect that then fails.
		await room.connect(url, token)
		// And it stops at each step: before the mic opens, and before any sound.
		signal.throwIfAborted()
		// A muted join never opens the mic: the first unmute asks for it.
		if (!start.muted) await room.localParticipant.setMicrophoneEnabled(true)
		signal.throwIfAborted()
		// The join came from a click, so the browser normally lets audio start now. Where it does
		// not, the call is joined all the same, and `watchPlayback` starts the sound later.
		await room.startAudio().catch(() => undefined)
		watchPlayback()
		if (deafened) void tell()
		// After the last await: a disconnect during the mic or audio step (its `Ended` dropped, as the
		// call was not joined yet) fails the join instead of reporting a room that is gone.
		if (room.state !== ConnectionState.Connected) throw new Error("The call disconnected while joining.")
	} catch (cause) {
		// A failed connect, a refused mic or a join given up on: leave whatever room it entered.
		await dispose().catch(() => undefined)
		throw cause
	} finally {
		signal.removeEventListener("abort", giveUp)
	}
	joined = true
	return {
		peers,
		setMuted: async (muted) => {
			await room.localParticipant.setMicrophoneEnabled(!muted)
			changed()
		},
		setDeafened: async (next) => {
			deafened = next
			playAll()
			changed()
			await tell()
		},
		setPeerVolume: (peerId, volume) => {
			volumes.set(peerId, clampVolume(volume))
			play(peerId)
		},
		setInput: (deviceId) => useDevice("audioinput", deviceId),
		setOutput: (deviceId) => useDevice("audiooutput", deviceId),
		statsEntries: async () => {
			const transports = room.engine.pcManager
			return entriesOf(
				await Promise.all([transports?.publisher.getStats(), transports?.subscriber?.getStats()]),
			)
		},
		leave: dispose,
	}
}

/** How long a join may take: a blocked mic prompt or an unreachable server never settles alone. */
const JOIN_TIMEOUT_MS = 20_000

/**
 * `joinRoom`, failed after `JOIN_TIMEOUT_MS` or once `signal` aborts (the call was left while
 * connecting). The join is told (`given`), so it stops at its next step and opens no mic; one that
 * lands after either leaves at once, so no room is left joined.
 */
const joinWithin = (
	credentials: VoiceCredentials,
	start: VoiceStart,
	emit: Emit,
	signal: AbortSignal,
): Promise<JoinedCall> =>
	new Promise((resolve, reject) => {
		const given = new AbortController()
		let settled = false
		let joined = false
		const give = (reason: string) => {
			// A join that is done is the session's to leave.
			if (joined || settled) return
			settled = true
			given.abort()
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
		joinRoom(credentials, start, emit, given.signal).then(
			(call) => {
				clearTimeout(timer)
				if (settled) void call.leave().catch(() => undefined)
				else {
					joined = true
					resolve(call)
				}
			},
			(error: unknown) => {
				clearTimeout(timer)
				reject(error)
			},
		)
	})

/** A join that failed (the mic refused, LiveKit unreachable, the token rejected). */
export class VoiceJoinError extends Schema.TaggedError<VoiceJoinError, { readonly brand: unique symbol }>()(
	"VoiceJoinError",
	{
		message: Schema.String,
	},
) {}

/** A switch the SDK refused (a device unplugged, a mic denied) leaves the call as it was. */
const quietly = (run: () => Promise<void> | void) =>
	Effect.promise(async () => {
		try {
			await run()
		} catch {
			// The call keeps its last working state; the next change tries again.
		}
	})

/**
 * The call on `credentials`, while the stream runs: `Connected` once joined, then every change.
 * Fails with `VoiceJoinError` when the join does; interrupting it leaves the call.
 */
const session = (
	credentials: VoiceCredentials,
	start: VoiceStart,
): Stream.Stream<VoiceEvent, VoiceJoinError> =>
	Stream.callback<VoiceEvent, VoiceJoinError>((queue) =>
		Effect.gen(function* () {
			const emit: Emit = (event) => Queue.offerUnsafe(queue, event)
			// The join itself stays interruptible: leaving while it connects aborts it (`joinWithin`
			// then leaves whatever it joins), and a finished join always gets its release.
			const call = yield* Effect.acquireRelease(
				Effect.tryPromise({
					try: (signal) => joinWithin(credentials, start, emit, signal),
					catch: (cause) =>
						new VoiceJoinError({
							message: cause instanceof Error ? cause.message : String(cause),
						}),
				}).pipe(Effect.interruptible),
				(joined) => Effect.promise(() => joined.leave().catch(() => undefined)),
			)

			// Listening before `Connected` goes out: what the call sends in answer to it is heard.
			const controls = yield* Queue.unbounded<VoiceControl>()
			yield* listen((event) => {
				if (event._tag === "VoiceControl") Queue.offerUnsafe(controls, event.control)
			})

			let totals: StatsTotals | null = null
			const sample = Effect.gen(function* () {
				// A failed read (a connection closing) skips the sample: an empty one would zero the
				// totals, and the next rate would be measured from nothing.
				const entries = yield* Effect.promise(() =>
					call.statsEntries().catch((): ReadonlyArray<StatsEntry> | null => null),
				)
				if (entries === null) return
				const reading = summarize(entries, totals, yield* Clock.currentTimeMillis)
				totals = reading.totals
				emit({ _tag: "SampledStats", stats: reading.stats })
			})
			let sampler: Fiber.Fiber<never> | null = null
			const setSampling = (enabled: boolean) =>
				Effect.gen(function* () {
					if (enabled === (sampler !== null)) return
					if (sampler !== null) {
						yield* Fiber.interrupt(sampler)
						sampler = null
						return
					}
					totals = null
					sampler = yield* sample.pipe(
						Effect.andThen(Effect.sleep(STATS_INTERVAL_MS)),
						Effect.forever,
						Effect.forkScoped,
					)
				})

			/** This client as the SDK has it, which a switch that failed did not change. */
			const self = () => call.peers().find((peer) => peer.isSelf)
			const isMicOff = () => self()?.isMuted === true
			/**
			 * The mic switch. A mute that failed leaves the mic live, so it is never quiet: refused
			 * by the SDK, or taken and not done, the call is told (`ControlFailed`) and shows the mic
			 * as it is.
			 */
			const setMuted = (muted: boolean) =>
				Effect.promise(async () => {
					const isDone = await call.setMuted(muted).then(
						() => isMicOff() === muted,
						() => false,
					)
					if (isDone) return
					// A mic that would not close is not deafened either: the others read that as off.
					if (muted && self()?.isDeafened === true)
						await call.setDeafened(false).catch(() => undefined)
					const now = self()
					emit({
						_tag: "ControlFailed",
						control: muted ? "mute" : "unmute",
						// Unknown reads as live: the one wrong answer is a mic shown off that is on.
						isMuted: now?.isMuted ?? false,
						isDeafened: now?.isDeafened ?? false,
					})
				})

			const apply = (control: VoiceControl) =>
				Match.valueTags(control, {
					SetMuted: ({ muted }) => setMuted(muted),
					// Deafened tells the others the mic is off, so it waits for a mic that is. The
					// call sends the mic first then: a mute that failed has already said so.
					SetDeafened: ({ deafened }) =>
						deafened && !isMicOff() ? Effect.void : quietly(() => call.setDeafened(deafened)),
					SetPeerVolume: ({ peerId, volume }) => quietly(() => call.setPeerVolume(peerId, volume)),
					SetSampling: ({ enabled }) => setSampling(enabled),
					SetInputDevice: ({ deviceId }) => quietly(() => call.setInput(deviceId)),
					SetOutputDevice: ({ deviceId }) => quietly(() => call.setOutput(deviceId)),
				})
			yield* Stream.fromQueue(controls).pipe(Stream.runForEach(apply), Effect.forkScoped)

			emit({ _tag: "Connected", peers: call.peers() })
		}),
	)

/**
 * Everything the call's components take from the machine: the call itself, the devices plugged in,
 * and a microphone's level. A service, so a test or a fixture page runs the same components on a
 * call that is scripted.
 */
export class VoiceEngine extends Context.Service<
	VoiceEngine,
	{
		readonly session: (
			credentials: VoiceCredentials,
			start: VoiceStart,
		) => Stream.Stream<VoiceEvent, VoiceJoinError>
		/** The microphones and speakers now, and again whenever one comes or goes. */
		readonly devices: Stream.Stream<VoiceDevices>
		/** Microphone `deviceId`'s level (null: the system's), 0 to 1, while the stream runs. */
		readonly inputLevels: (deviceId: string | null) => Stream.Stream<number>
	}
>()("hazel/voice/VoiceEngine", {
	make: Effect.succeed({ session, devices, inputLevels }),
}) {
	static readonly layer = Layer.effect(this, this.make)
}
