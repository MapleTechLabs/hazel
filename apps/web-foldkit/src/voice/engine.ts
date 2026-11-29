/**
 * A voice call on the web, on either provider `voice.join` hands out (LiveKit or Cloudflare
 * RealtimeKit), behind one shape: `session(credentials, start)` is a Stream of what the call looks
 * like (`protocol.ts`). Running it joins, interrupting it leaves. What the app asks of a running
 * call (the mic, deafen, a peer's volume, the devices, stats sampling) arrives on the bus as
 * `VoiceControl`, so no switch ever restarts the call.
 *
 * Both SDKs are imported on the first join, so neither weighs on the app's first download. Both
 * run with the browser's echo cancellation, noise suppression and gain control; RealtimeKit also
 * gets its high-bitrate Opus, which it leaves off by default.
 *
 * Remote audio plays through Web Audio on both, one gain per peer, so a peer's volume goes past
 * 100%: LiveKit mixes it itself (`webAudioMix`), RealtimeKit's core SDK plays nothing on its own, so
 * `makeMixer` does.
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

/** What an SDK adapter gives the session: its peers now, the switches, its stats, and leaving. */
interface Adapter {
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

/** How long a RealtimeKit speaker stays lit after its last `activeSpeaker` event. */
const SPEAKING_HOLD_MS = 1200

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

/** How long LiveKit's gain takes to reach a level it is given (`setTargetAtTime`, 0.1 s constant). */
const GAIN_SETTLE_MS = 400

/** The part of an `AudioContext` `holdUntilSettled` reads: its state and its clock. */
export interface SettleClock {
	readonly state: AudioContextState
	readonly currentTime: number
	addEventListener(type: "statechange", listener: () => void): void
	removeEventListener(type: "statechange", listener: () => void): void
}

/**
 * Silences `source` until the context's clock has run `GAIN_SETTLE_MS`: the time LiveKit's gain
 * takes to reach a peer's saved level. The clock stops while the context is suspended (sound held
 * back), so a suspend before or during the wait holds the peer back until the gain had its time.
 */
export const holdUntilSettled = (context: SettleClock, source: { enabled: boolean }) => {
	source.enabled = false
	let settledAt: number | null = null
	const settle = () => {
		if (context.state !== "running") return
		settledAt ??= context.currentTime + GAIN_SETTLE_MS / 1000
		const remainingMs = (settledAt - context.currentTime) * 1000
		if (remainingMs > 0) {
			setTimeout(settle, remainingMs + 20)
			return
		}
		context.removeEventListener("statechange", settle)
		source.enabled = true
	}
	context.addEventListener("statechange", settle)
	settle()
}

const qualityOf = (value: unknown): VoiceQuality =>
	Option.getOrElse(Schema.decodeUnknownOption(VoiceQuality)(value), () => "unknown" as const)

/** RealtimeKit scores a stream 0 to 10. */
const qualityOfScore = (score: number): VoiceQuality =>
	score >= 7 ? "excellent" : score >= 5 ? "good" : "poor"

/**
 * What a peer tells the others about itself that neither provider carries: that it is deafened.
 * Sent as a data message on change and to each newcomer; a client that never says is not deafened.
 */
const STATE_TOPIC = "hazel.voice.state"
const PeerState = Schema.fromJsonString(Schema.Struct({ deafened: Schema.Boolean }))
const encodePeerState = Schema.encodeSync(PeerState)
const decodePeerState = Schema.decodeUnknownOption(PeerState)
/** RealtimeKit's broadcasts name no sender, so the message says whose state it is. */
const decodeBroadcastState = Schema.decodeUnknownOption(
	Schema.Struct({ peer: Schema.String, deafened: Schema.Boolean }),
)

const entriesOf = (reports: ReadonlyArray<RTCStatsReport | undefined>): ReadonlyArray<StatsEntry> =>
	reports.flatMap((report, index) => {
		const entries: Array<StatsEntry> = []
		report?.forEach((entry: StatsEntry) => entries.push(entry))
		return namespaced(entries, String(index))
	})

// LIVEKIT

/** The avatar `voice.join` put in a LiveKit token's metadata (`{ avatarUrl }`). */
const decodeLiveKitMetadata = Schema.decodeUnknownOption(
	Schema.fromJsonString(Schema.Struct({ avatarUrl: Schema.NullOr(Schema.String) })),
)
const avatarOfMetadata = (metadata: string | undefined): string | null =>
	Option.match(decodeLiveKitMetadata(metadata), {
		onNone: () => null,
		onSome: ({ avatarUrl }) => avatarUrl,
	})

const joinLiveKit = async (
	url: string,
	token: string,
	start: VoiceStart,
	emit: Emit,
	signal: AbortSignal,
): Promise<Adapter> => {
	const { ConnectionState, RemoteAudioTrack, Room, RoomEvent } = await import("livekit-client")
	signal.throwIfAborted()
	// The room's audio context is ours, so whether it runs is ours to read: the room says its sound
	// plays once its (silent) elements do, though a context the browser holds back plays nothing.
	const context = new AudioContext({ latencyHint: "interactive" })
	const room = new Room({
		adaptiveStream: true,
		dynacast: true,
		// An undefined device is the system's, as leaving the key out is.
		audioCaptureDefaults: { ...AUDIO_PROCESSING, deviceId: start.inputId ?? undefined },
		audioOutput: { deviceId: start.outputId ?? undefined },
		// Each remote track through a gain node of that context: volumes past 100%.
		webAudioMix: { audioContext: context },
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
	const unblock = () => {
		// The context in the gesture itself, where a browser accepts it; the room's elements after.
		void context.resume().catch(() => undefined)
		void room.startAudio().catch(() => undefined)
	}
	const stopUnblocking = () => {
		for (const gesture of GESTURES) document.removeEventListener(gesture, unblock)
	}
	const watchPlayback = () => {
		const next = context.state !== "running" || !room.canPlaybackAudio
		if (next === isBlocked) return
		isBlocked = next
		stopUnblocking()
		// Not once: a key that is no gesture to the browser (Escape, Tab) leaves it for the next.
		if (isBlocked) for (const gesture of GESTURES) document.addEventListener(gesture, unblock)
		emit({ _tag: "ChangedPlayback", isBlocked })
	}
	context.addEventListener("statechange", watchPlayback)

	room.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
		if (!(track instanceof RemoteAudioTrack)) return
		const level = levelOf(participant.identity)
		track.setVolume(level)
		const element = track.attach()
		element.hidden = true
		document.body.appendChild(element)
		players.add(element)
		// LiveKit's gain starts at 1 and eases to `level` on the audio context's clock: a peer saved
		// quieter (or muted) stays silent until it got there, so its first sound is at its volume. The
		// clock stands still while the context is suspended (sound held back), so the settling time
		// only starts once it runs.
		if (level !== 1) {
			holdUntilSettled(context, track.mediaStreamTrack)
		}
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
		// Before the disconnect: a context that is closing is not sound being held back.
		context.removeEventListener("statechange", watchPlayback)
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
			// The room leaves a context it was given open.
			await context.close().catch(() => undefined)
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

// REALTIMEKIT

/**
 * RealtimeKit keeps its peer connections to itself, and stats come from nowhere else. While one of
 * its calls runs, `RTCPeerConnection` is a subclass that also notes each connection made; the last
 * call to leave puts the browser's own back. This is the one piece of module state here, and it
 * exists because the SDK looks the constructor up on the global at each call.
 */
const recorders = new Set<Set<RTCPeerConnection>>()
let restorePeerConnection: (() => void) | null = null

const recordPeerConnections = () => {
	const connections = new Set<RTCPeerConnection>()
	recorders.add(connections)
	if (restorePeerConnection === null) {
		const Browser = globalThis.RTCPeerConnection
		const Recording = class extends Browser {
			// The SDK passes a second, legacy constraints argument: forward whatever it gives.
			constructor(...args: ConstructorParameters<typeof Browser>) {
				super(...args)
				for (const recorder of recorders) recorder.add(this)
			}
		}
		globalThis.RTCPeerConnection = Recording
		restorePeerConnection = () => {
			if (globalThis.RTCPeerConnection === Recording) globalThis.RTCPeerConnection = Browser
		}
	}
	return {
		connections,
		release: () => {
			recorders.delete(connections)
			if (recorders.size > 0) return
			restorePeerConnection?.()
			restorePeerConnection = null
		},
	}
}

interface Line {
	readonly trackId: string
	readonly source: MediaStreamAudioSourceNode
	readonly gain: GainNode
	/** Chrome only pulls a remote track into Web Audio while a media element also holds it. */
	readonly element: HTMLAudioElement
}

type SinkContext = AudioContext & { readonly setSinkId: (sinkId: string) => Promise<void> }
const canSetSink = (context: AudioContext): context is SinkContext => "setSinkId" in context

/** Remote tracks through Web Audio: a gain per peer into one master gain, which deafen closes. */
const makeMixer = (start: VoiceStart, emit: Emit) => {
	const context = new AudioContext()
	const master = context.createGain()
	master.gain.value = start.deafened ? 0 : 1
	master.connect(context.destination)
	const lines = new Map<string, Line>()
	const volumes = startVolumes(start)

	// Created in the join's click, so it normally runs. Sound the browser holds back (now or later)
	// starts on the next press, tap or key, and the call is told meanwhile, so it can show why nobody
	// is heard: as the LiveKit path does (`watchPlayback`).
	const resume = () => void context.resume().catch(() => undefined)
	let isBlocked = false
	const stopUnblocking = () => {
		for (const gesture of GESTURES) document.removeEventListener(gesture, resume)
	}
	const watchPlayback = () => {
		const next = context.state !== "running"
		if (next === isBlocked) return
		isBlocked = next
		stopUnblocking()
		// Not once: a key that is no gesture to the browser (Escape, Tab) leaves it for the next.
		if (isBlocked) for (const gesture of GESTURES) document.addEventListener(gesture, resume)
		emit({ _tag: "ChangedPlayback", isBlocked })
	}
	context.addEventListener("statechange", watchPlayback)
	resume()
	watchPlayback()

	const drop = (peerId: string) => {
		const line = lines.get(peerId)
		if (line === undefined) return
		line.source.disconnect()
		line.gain.disconnect()
		line.element.srcObject = null
		lines.delete(peerId)
	}
	const setSink = async (deviceId: string | null) => {
		if (!canSetSink(context)) return
		// A speaker that is gone is the system's (the empty id), as the picker shows it.
		await context.setSinkId(deviceId ?? "").catch(() => context.setSinkId(""))
	}
	if (start.outputId !== null) void setSink(start.outputId).catch(() => undefined)

	return {
		/** Plays exactly `tracks`, keyed by peer; a peer whose track changed is rewired. */
		reconcile: (tracks: ReadonlyMap<string, MediaStreamTrack>) => {
			for (const [peerId, line] of lines) {
				if (tracks.get(peerId)?.id !== line.trackId) drop(peerId)
			}
			for (const [peerId, track] of tracks) {
				if (lines.has(peerId)) continue
				const stream = new MediaStream([track])
				const element = new Audio()
				element.muted = true
				element.srcObject = stream
				void element.play().catch(() => undefined)
				const source = context.createMediaStreamSource(stream)
				const gain = context.createGain()
				gain.gain.value = volumes.get(peerId) ?? 1
				source.connect(gain).connect(master)
				lines.set(peerId, { trackId: track.id, source, gain, element })
			}
		},
		setVolume: (peerId: string, volume: number) => {
			volumes.set(peerId, volume)
			lines.get(peerId)?.gain.gain.setTargetAtTime(volume, context.currentTime, 0.03)
		},
		setDeafened: (deafened: boolean) =>
			master.gain.setTargetAtTime(deafened ? 0 : 1, context.currentTime, 0.03),
		setSink,
		close: () => {
			// Before the close: a context that is closing is not sound being held back.
			context.removeEventListener("statechange", watchPlayback)
			stopUnblocking()
			for (const peerId of Array.from(lines.keys())) drop(peerId)
			void context.close().catch(() => undefined)
		},
	}
}

const joinRealtimeKit = async (
	authToken: string,
	start: VoiceStart,
	emit: Emit,
	signal: AbortSignal,
): Promise<Adapter> => {
	const { default: RealtimeKitClient } = await import("@cloudflare/realtimekit")
	signal.throwIfAborted()
	const recording = recordPeerConnections()
	// RealtimeKit names one active speaker at a time; each stays lit for a moment after its last.
	const speaking = new Map<string, ReturnType<typeof setTimeout>>()
	// Set once there is a mixer: making one can fail (a browser out of audio contexts).
	let closeMixer: (() => void) | null = null
	const release = () => {
		for (const timer of speaking.values()) clearTimeout(timer)
		speaking.clear()
		closeMixer?.()
		recording.release()
	}
	// Set once there is a meeting, so any failure from then on leaves it: a `join()` that rejects
	// too, since leaving is what stops the mic the SDK opened and takes it out of the room.
	let leaveMeeting: (() => Promise<void>) | null = null
	// Until the join is done, the meeting being left is the join failing, which says so itself.
	let joined = false
	try {
		const mixer = makeMixer(start, emit)
		closeMixer = mixer.close
		const meeting = await RealtimeKitClient.init({
			authToken,
			defaults: {
				// A muted join never opens the mic: the first unmute asks for it.
				audio: !start.muted,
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
		leaveMeeting = () => meeting.leave()
		// A join given up on meanwhile (it timed out, or the call was left) stops at each step.
		signal.throwIfAborted()
		const deafenedPeers = new Set<string>()
		let deafened = start.deafened

		const selfId = () => meeting.self.customParticipantId || meeting.self.userId
		const idOf = (participant: { readonly customParticipantId?: string; readonly userId: string }) =>
			participant.customParticipantId ?? participant.userId
		const isSpeaking = (peerId: string) => speaking.has(peerId)
		const peers = (): ReadonlyArray<VoicePeer> => {
			const self = meeting.self
			return [
				{
					id: selfId(),
					name: self.name,
					avatarUrl: self.picture || null,
					isSelf: true,
					isMuted: !self.audioEnabled,
					isDeafened: deafened,
					isSpeaking: isSpeaking(self.id),
				},
				...Array.from(meeting.participants.joined.values(), (participant) => ({
					id: idOf(participant),
					name: participant.name,
					avatarUrl: participant.picture || null,
					isSelf: false,
					isMuted: !participant.audioEnabled,
					isDeafened: deafenedPeers.has(idOf(participant)),
					isSpeaking: isSpeaking(participant.id),
				})),
			]
		}
		const changed = () => emit({ _tag: "ChangedPeers", peers: peers() })
		/** The unmuted peers' tracks into the mixer, then the change. */
		const changedAudio = () => {
			const tracks = new Map<string, MediaStreamTrack>()
			for (const participant of meeting.participants.joined.values()) {
				if (participant.audioEnabled && participant.audioTrack)
					tracks.set(idOf(participant), participant.audioTrack)
			}
			mixer.reconcile(tracks)
			changed()
		}
		const tell = () =>
			meeting.participants
				.broadcastMessage(STATE_TOPIC, { peer: selfId(), deafened })
				.catch(() => undefined)

		meeting.participants.joined.on("participantJoined", () => {
			changedAudio()
			// A newcomer has heard none of the earlier state messages.
			if (deafened) void tell()
		})
		meeting.participants.joined.on("participantLeft", (participant) => {
			deafenedPeers.delete(idOf(participant))
			changedAudio()
		})
		meeting.participants.joined.on("audioUpdate", changedAudio)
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
		meeting.participants.on("broadcastedMessage", ({ type, payload }) => {
			if (type !== STATE_TOPIC) return
			const state = decodeBroadcastState(payload)
			if (Option.isNone(state)) return
			if (state.value.deafened) deafenedPeers.add(state.value.peer)
			else deafenedPeers.delete(state.value.peer)
			changed()
		})
		meeting.self.on("mediaScoreUpdate", ({ kind, score }) => {
			if (kind === "audio") emit({ _tag: "ChangedQuality", quality: qualityOfScore(score) })
		})
		meeting.self.on("roomLeft", ({ state }) => {
			if (joined) emit({ _tag: "Ended", reason: String(state) })
		})

		const setInput = async (deviceId: string | null) => {
			const inputs = await meeting.self.getAudioDevices()
			const listed = (id: string) => inputs.find((input) => input.deviceId === id)
			// A mic that is gone is the system's, as the picker shows it. A browser that lists no
			// `default` device puts the system's first.
			const device =
				(deviceId === null ? undefined : listed(deviceId)) ?? listed("default") ?? inputs[0]
			if (device !== undefined) await meeting.self.setDevice(device)
		}

		// The chosen mic, once there is a mic: while muted none is open, so a choice waits for the unmute.
		let pendingInput: { readonly deviceId: string | null } | null =
			start.inputId === null ? null : { deviceId: start.inputId }
		const applyPendingInput = async () => {
			if (pendingInput === null) return
			const { deviceId } = pendingInput
			pendingInput = null
			await setInput(deviceId).catch(() => undefined)
		}

		await meeting.join()
		signal.throwIfAborted()
		if (!start.muted) await applyPendingInput()
		changedAudio()
		if (deafened) void tell()
		joined = true
		return {
			peers,
			setMuted: async (muted) => {
				await (muted ? meeting.self.disableAudio() : meeting.self.enableAudio())
				if (!muted) await applyPendingInput()
				changed()
			},
			setDeafened: async (next) => {
				deafened = next
				mixer.setDeafened(next)
				changed()
				await tell()
			},
			setPeerVolume: (peerId, volume) => mixer.setVolume(peerId, clampVolume(volume)),
			setInput: async (deviceId) => {
				if (meeting.self.audioEnabled) await setInput(deviceId)
				else pendingInput = { deviceId }
			},
			setOutput: mixer.setSink,
			// One connection's read failing fails the sample (the session then skips it): a partial
			// one would count the missing connection's traffic as new when it is back. A closed
			// connection keeps its place, so the others keep their ids.
			statsEntries: async () =>
				entriesOf(
					await Promise.all(
						Array.from(recording.connections, (connection) =>
							connection.connectionState === "closed" ? undefined : connection.getStats(),
						),
					),
				),
			leave: async () => {
				release()
				await meeting.leave()
			},
		}
	} catch (cause) {
		joined = false
		release()
		// Whatever the meeting got to, leave it, so the mic is not left open or publishing.
		if (leaveMeeting !== null) await leaveMeeting().catch(() => undefined)
		throw cause
	}
}

const join = (
	credentials: VoiceCredentials,
	start: VoiceStart,
	emit: Emit,
	signal: AbortSignal,
): Promise<Adapter> =>
	credentials._tag === "LiveKit"
		? joinLiveKit(credentials.url, credentials.token, start, emit, signal)
		: joinRealtimeKit(credentials.authToken, start, emit, signal)

/** How long a join may take: a blocked mic prompt or an unreachable server never settles alone. */
const JOIN_TIMEOUT_MS = 20_000

/**
 * `join`, failed after `JOIN_TIMEOUT_MS` or once `signal` aborts (the call was left while
 * connecting). The adapter is told (`given`), so it stops at its next step and opens no mic; a join
 * that lands after either leaves at once, so no room is left joined.
 */
const joinWithin = (
	credentials: VoiceCredentials,
	start: VoiceStart,
	emit: Emit,
	signal: AbortSignal,
): Promise<Adapter> =>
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
		join(credentials, start, emit, given.signal).then(
			(adapter) => {
				clearTimeout(timer)
				if (settled) void adapter.leave().catch(() => undefined)
				else {
					joined = true
					resolve(adapter)
				}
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
			const adapter = yield* Effect.acquireRelease(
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
					adapter.statsEntries().catch((): ReadonlyArray<StatsEntry> | null => null),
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
			const self = () => adapter.peers().find((peer) => peer.isSelf)
			const isMicOff = () => self()?.isMuted === true
			/**
			 * The mic switch. A mute that failed leaves the mic live, so it is never quiet: refused
			 * by the SDK, or taken and not done, the call is told (`ControlFailed`) and shows the mic
			 * as it is.
			 */
			const setMuted = (muted: boolean) =>
				Effect.promise(async () => {
					const isDone = await adapter.setMuted(muted).then(
						() => isMicOff() === muted,
						() => false,
					)
					if (isDone) return
					// A mic that would not close is not deafened either: the others read that as off.
					if (muted && self()?.isDeafened === true)
						await adapter.setDeafened(false).catch(() => undefined)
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
						deafened && !isMicOff() ? Effect.void : quietly(() => adapter.setDeafened(deafened)),
					SetPeerVolume: ({ peerId, volume }) =>
						quietly(() => adapter.setPeerVolume(peerId, volume)),
					SetSampling: ({ enabled }) => setSampling(enabled),
					SetInputDevice: ({ deviceId }) => quietly(() => adapter.setInput(deviceId)),
					SetOutputDevice: ({ deviceId }) => quietly(() => adapter.setOutput(deviceId)),
				})
			yield* Stream.fromQueue(controls).pipe(Stream.runForEach(apply), Effect.forkScoped)

			emit({ _tag: "Connected", peers: adapter.peers() })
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
