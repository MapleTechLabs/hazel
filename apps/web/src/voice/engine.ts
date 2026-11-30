/**
 * A voice call on the web, on LiveKit: `session(credentials, start)` is a Stream of what the call
 * looks like (`protocol.ts`). Running it joins, interrupting it leaves. What the app asks of a
 * running call (the mic, deafen, a peer's volume, the devices, stats sampling) arrives on the bus as
 * `VoiceControl`, so no switch ever restarts the call.
 *
 * LiveKit's SDK is imported on the first join, so it does not weigh on the app's first download. It
 * runs with the browser's echo cancellation and gain control. Noise is a filter's to remove: Hazel's
 * own (`noise-filter.ts`, an open model run in this browser, on any LiveKit), or Krisp where the
 * server is LiveKit Cloud and the user chose it. Either is downloaded when a call first wants it, and
 * runs with the browser's own noise suppression off so the two do not stack; without a filter the
 * browser's is on, or none at all (`NoiseMode`). Between the mic and the call sits the input stage
 * (`input-stage.ts`): the filter, then the gate that holds back what is too quiet, or everything
 * until the push-to-talk key is down.
 *
 * Remote audio plays through plain media elements, one per track. Not Web Audio: Chrome's echo
 * cancellation only hears what elements play, so audio played through an `AudioContext` comes back
 * through the speakers into the mic and the others hear themselves. An element's volume stops at
 * 100%, so a peer's does too (`MAX_PEER_VOLUME`).
 *
 * A camera and a shared screen are pictures the call's people carry by id (`VoicePeer.cameraTrack`,
 * `screenTrack`): each video track, the user's own and the others', is kept in `media.ts` while it
 * lasts, and a tile's video plays it from there. Both start off. A screen is shared with its sound
 * where the browser offers it, which plays as that person's voice does: at their volume here.
 */
import type { VoiceCredentials } from "@hazel/domain/rpc"
import { Clock, Context, Effect, Fiber, Layer, Match, Option, Queue, Schema, Stream } from "effect"
import { listen } from "../root/bus"
import {
	AUDIO_PROCESSING,
	capabilities,
	devices,
	inputLevels,
	krispRunsHere,
	runsNoiseFilters,
} from "./devices"
import { makeCamera } from "./camera"
import { CallLeft, publishCaptured } from "./capture"
import { runControls } from "./control-lanes"
import { gateConfigOf } from "./gate"
import { makeVideoKeep } from "./media"
import type { InputStage, NoiseFilterKind } from "./input-stage"
import {
	filterNameOf,
	isLiveKitCloud,
	MAX_PEER_VOLUME,
	mediaFailureOf,
	screenFailureOf,
	type NoiseFallback,
	type NoiseFilterName,
	type NoiseMode,
	noisePlan,
	type VoiceCapabilities,
	type VoiceControl,
	type VoiceDevices,
	type VoiceEvent,
	type VoiceInput,
	type VoiceMedia,
	type VoicePeer,
	VoiceQuality,
	type VoiceStart,
} from "./protocol"
import { namespaced, type StatsEntry, type StatsTotals, summarize } from "./stats"

/** What a joined room gives the session: its peers now, the switches, its stats, and leaving. */
interface JoinedCall {
	readonly peers: () => ReadonlyArray<VoicePeer>
	/**
	 * The mic's switch. True when the mic was left closed on purpose and the call was already told
	 * why (`InputUnavailable`): that is no failed unmute to report again.
	 */
	readonly setMuted: (muted: boolean) => Promise<boolean>
	readonly setDeafened: (deafened: boolean) => Promise<void>
	readonly setPeerVolume: (peerId: string, volume: number) => void
	readonly setInput: (deviceId: string | null) => Promise<void>
	readonly setOutput: (deviceId: string | null) => Promise<void>
	readonly setCameraDevice: (deviceId: string | null) => Promise<void>
	readonly setNoise: (mode: NoiseMode, retry: boolean) => Promise<void>
	readonly setGate: (input: VoiceInput) => Promise<void>
	readonly setTalking: (talking: boolean) => Promise<void>
	/** The camera on or off; rejects when it would not start (refused, or none to use). */
	readonly setCamera: (enabled: boolean) => Promise<void>
	/** Share a screen (the browser asks which) or stop; rejects when the capture did not start. */
	readonly setScreenShare: (enabled: boolean) => Promise<void>
	/** Every entry of every peer connection's `getStats()`, ids kept apart per connection. */
	readonly statsEntries: () => Promise<ReadonlyArray<StatsEntry>>
	readonly leave: () => Promise<void>
}

type Emit = (event: VoiceEvent) => void

/** How often a watched connection is read. */
export const STATS_INTERVAL_MS = 2000

/** How long a filter may take to load its model and start, before the browser's own is used. */
const FILTER_TIMEOUT_MS = 15_000

/** The filter does not run in this browser, as against one it would not load or start in. */
class FilterUnsupported extends Error {}

/** `work`, given up on after `ms`. What it was doing goes on: its owner cancels it. */
const within = <A>(work: Promise<A>, ms: number): Promise<A> =>
	new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("Timed out.")), ms)
		work.then(
			(value) => {
				clearTimeout(timer)
				resolve(value)
			},
			(cause: unknown) => {
				clearTimeout(timer)
				reject(cause)
			},
		)
	})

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
	const {
		ConnectionState,
		createLocalAudioTrack,
		createLocalScreenTracks,
		createLocalVideoTrack,
		LocalAudioTrack,
		LocalVideoTrack,
		RemoteAudioTrack,
		RemoteVideoTrack,
		Room,
		RoomEvent,
		Track,
	} = await import("livekit-client")
	signal.throwIfAborted()
	const room = new Room({
		adaptiveStream: true,
		dynacast: true,
		// An undefined device is the system's, as leaving the key out is.
		audioCaptureDefaults: {
			...AUDIO_PROCESSING,
			noiseSuppression: start.noise !== "off",
			deviceId: start.inputId ?? undefined,
		},
		audioOutput: { deviceId: start.outputId ?? undefined },
		// Elements, not Web Audio: echo cancellation only hears what elements play (see the top).
		webAudioMix: false,
	})
	// Remote audio plays through elements of our own, off screen; each goes with its track.
	const players = new Set<HTMLMediaElement>()
	/** Each remote audio track's own player, so it goes with its track whatever the SDK detached. */
	const playerOf = new Map<object, HTMLMediaElement>()
	const volumes = startVolumes(start)
	const deafenedPeers = new Set<string>()
	let deafened = start.deafened
	// Until the join is done, the room disconnecting is the join failing, which says so itself.
	let joined = false

	// THE PICTURES

	type Video = InstanceType<typeof LocalVideoTrack> | InstanceType<typeof RemoteVideoTrack>
	const isVideo = (track: unknown): track is Video =>
		track instanceof LocalVideoTrack || track instanceof RemoteVideoTrack
	/**
	 * Each video track playing in this call, kept for the tiles under its id (`media.ts`). LiveKit
	 * attaches the element itself: it sends a picture, at the size it is drawn, only to elements it
	 * knows of (adaptive stream).
	 */
	const videos = makeVideoKeep<Video>((track) => ({
		attach: (element) => void track.attach(element),
		detach: (element) => void track.detach(element),
	}))
	type Participant = (typeof room)["localParticipant"] | ReturnType<typeof remotes>[number]
	const remotes = () => Array.from(room.remoteParticipants.values())
	/** A participant's camera or shared screen as it plays now; null when off, or not here yet. */
	const pictureOf = (
		participant: Participant,
		source: (typeof Track.Source)["Camera"] | (typeof Track.Source)["ScreenShare"],
	): string | null => {
		const publication = participant.getTrackPublication(source)
		const track = publication?.track
		return publication === undefined || publication.isMuted || !isVideo(track) ? null : videos.idOf(track)
	}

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
				cameraTrack: pictureOf(participant, Track.Source.Camera),
				screenTrack: pictureOf(participant, Track.Source.ScreenShare),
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
		// A camera or a screen: the people now carry it, and a tile plays it.
		if (isVideo(track)) return changed()
		if (!(track instanceof RemoteAudioTrack)) return
		// Its level before its element: `attach` gives the element that volume, so the first sound is
		// already at this peer's volume.
		track.setVolume(levelOf(participant.identity))
		const element = track.attach()
		element.hidden = true
		document.body.appendChild(element)
		players.add(element)
		playerOf.set(track, element)
	})
		.on(RoomEvent.AudioPlaybackStatusChanged, watchPlayback)
		.on(RoomEvent.TrackUnsubscribed, (track) => {
			// A picture's elements are its tiles', which go with the people's next state. Ended, not
			// only dropped: LiveKit says so while the publication still names the track (it is taken
			// off after this event), and the people read now must not carry it, or keep it again.
			if (isVideo(track)) {
				videos.end(track)
				return changed()
			}
			// The SDK may have let go of the element already (an unpublished track, a stopped share's
			// sound): the one made for this track goes too, not only what `detach` still names.
			const own = playerOf.get(track)
			playerOf.delete(track)
			for (const element of [...track.detach(), ...(own === undefined ? [] : [own])]) {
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
		// The camera going, or a share stopped here or from the browser's own "Stop sharing".
		.on(RoomEvent.LocalTrackUnpublished, (publication) => {
			// Dropped, not ended: a reconnect publishes the same track again.
			if (isVideo(publication.track)) videos.drop(publication.track)
			changed()
		})
		// A remote camera or share taken down: its publication is gone from the participant now.
		.on(RoomEvent.TrackUnpublished, changed)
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

	// THE MIC

	type Mic = InstanceType<typeof LocalAudioTrack>
	let noise = start.noise
	let input = start.input
	// A push-to-talk mic starts closed: no key is down yet.
	let talking = false
	let micDeviceId = start.inputId
	/** Krisp may run on this call: its server is LiveKit Cloud, and this browser runs it. */
	const canKrisp = isLiveKitCloud(url) && krispRunsHere()
	/** Why a filter is not tried again on this call, by filter; absent while it has not failed. */
	const down = new Map<NoiseFilterName, NoiseFallback>()
	let stage: InputStage | null = null
	let installing: Promise<InputStage | null> | null = null
	/** A mic that is open and not published yet, for a call left in between. */
	let opening: Mic | null = null
	/** The room was left (or the join given up on): a mic the browser hands over now is not opened. */
	let isLeft = false

	const micTrack = () => {
		const track = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track
		return track instanceof LocalAudioTrack ? track : undefined
	}
	const gateNow = () => gateConfigOf(input, talking)

	/**
	 * The stage's filter stopped on its own and is out of the path: its model crashed, or it would
	 * not follow the mic onto another device. Not tried again on this call; the browser's own noise
	 * suppression, which was turned off for it, takes over, and the call is told.
	 */
	const noiseLost = (kind: NoiseFilterKind): void => {
		if (down.has(filterNameOf(kind))) return
		fellBack(kind, "failed")
		void applyNoise()
	}

	/**
	 * The input stage in `track`'s path, put there if it is not. Once in, it stays for the track's
	 * life: with nothing to do it passes the mic through. Null when the browser will not run it.
	 */
	const ensureStage = (track: Mic): Promise<InputStage | null> => {
		if (stage !== null && track.getProcessor() === stage) return Promise.resolve(stage)
		installing ??= (async () => {
			try {
				const { InputStage: Stage } = await import("./input-stage")
				const next = new Stage(gateNow(), noiseLost)
				await track.setProcessor(next)
				// As the key and the settings are now, not as they were when it started loading.
				next.setGate(gateNow())
				stage = next
				return next
			} catch {
				stage = null
				return null
			} finally {
				installing = null
			}
		})()
		return installing
	}

	/**
	 * The gate as the settings and the key want it; true while the mic may be open. A gate the
	 * browser will not run holds nothing back: voice activity then sends everything, and a
	 * push-to-talk mic is muted, because it must never be open with no key down. The call is told.
	 */
	const applyGate = async (): Promise<boolean> => {
		const track = micTrack()
		if (track === undefined) return true
		if (stage !== null && track.getProcessor() === stage) {
			stage.setGate(gateNow())
			return true
		}
		if (gateNow().kind === "open") return true
		const installed = await ensureStage(track)
		if (installed !== null) return true
		const mustClose = input.mode === "pushToTalk"
		if (mustClose) await room.localParticipant.setMicrophoneEnabled(false).catch(() => undefined)
		// Voice activity goes on without its gate, as the call now shows it.
		else input = { ...input, sensitivity: null }
		// Every time: the call drops the sensitivity it shows each time the gate is given up (the
		// toast, once, is the call's to say).
		emit({ _tag: "InputUnavailable", isMuted: !room.localParticipant.isMicrophoneEnabled })
		changed()
		return !mustClose
	}

	/**
	 * The browser's own noise suppression on the mic's capture, `on` or off (its voice isolation
	 * with it, where a browser has one). Changed on the live capture where the browser does that.
	 * Chromium does not: the setting reads back unchanged, and the mic is then opened again with it,
	 * which the stage follows (`InputStage.restart`). Echo cancellation and gain control stay on.
	 */
	const setCaptureNoise = async (track: Mic, on: boolean) => {
		const processing = {
			echoCancellation: true,
			autoGainControl: true,
			noiseSuppression: on,
			voiceIsolation: on,
		}
		await track.applyConstraints(processing).catch(() => undefined)
		const settings = track.getSourceTrackSettings()
		// A browser that does not report the setting is taken at its word.
		if (settings.noiseSuppression === undefined || settings.noiseSuppression === on) return
		await track.restartTrack({ ...processing, deviceId: settings.deviceId })
	}

	/** What makes the filter `kind`, once its code is here; rejects where it cannot run. */
	const filterOf = async (kind: NoiseFilterKind) => {
		if (kind === "hazel") {
			if (!runsNoiseFilters()) throw new FilterUnsupported()
			const { HazelNoiseFilter } = await import("./noise-filter")
			return (onCrash: () => void) => new HazelNoiseFilter(onCrash)
		}
		const { isKrispNoiseFilterSupported, KrispNoiseFilter } = await import("@livekit/krisp-noise-filter")
		if (!isKrispNoiseFilterSupported()) throw new FilterUnsupported()
		return () => KrispNoiseFilter({ useBVC: kind === "krispVoices" })
	}

	/** The filter `kind` before the gate; rejects when it will not run. */
	const setFilter = async (track: Mic, kind: NoiseFilterKind) => {
		const make = await filterOf(kind)
		const installed = await ensureStage(track)
		if (installed === null) throw new Error("The mic's input stage did not start.")
		if (installed.noise === kind) return
		await within(installed.setNoise({ kind, make }), FILTER_TIMEOUT_MS)
	}

	/** `kind` is not running, and why: the call is told, and it is not tried again on this call. */
	const fellBack = (kind: NoiseFilterKind, reason: NoiseFallback) => {
		const filter = filterNameOf(kind)
		down.set(filter, reason)
		emit({ _tag: "NoiseUnavailable", filter, reason })
	}

	const cleanNoise = async () => {
		const track = micTrack()
		if (track === undefined) return
		const { filter: kind } = noisePlan(noise, canKrisp, new Set(down.keys()))
		try {
			if (kind !== null) {
				await setFilter(track, kind)
				// The filter cleans the mic from here: the browser's own is turned off so the two do
				// not stack (Krisp asks for that itself as it starts, which not every browser does on
				// a live capture), and a mic opened again later (another device) stays without it.
				return await setCaptureNoise(track, false)
			}
		} catch (cause) {
			// The mic was closed, or the call left, while it loaded: nothing failed.
			if (kind === null || micTrack() !== track) return
			fellBack(kind, cause instanceof FilterUnsupported ? "unsupported" : "failed")
		}
		// Without a filter (not chosen, or not running): the browser's own on, unless the user wants
		// none, and then the filter out of the path. In that order, so the mic is not sent uncleaned
		// in between. Planned again: the filter may just have failed.
		await setCaptureNoise(track, noisePlan(noise, canKrisp, new Set(down.keys())).browser).catch(
			() => undefined,
		)
		await stage?.setNoise(null).catch(() => undefined)
	}
	/** One change of filter at a time: a second choice waits for the first to land. */
	let noiseJobs: Promise<void> = Promise.resolve()
	const applyNoise = (): Promise<void> => {
		const run = () => cleanNoise().catch(() => undefined)
		noiseJobs = noiseJobs.then(run, run)
		return noiseJobs
	}
	/**
	 * The mic, open and sending. The first time, it is captured and published here, not by the SDK's
	 * switch: a gated mic (a sensitivity, push to talk) is published muted and unmuted once the gate
	 * is in its path, so not a sound leaves before it. The noise filter follows on its own: its model
	 * takes a moment, and until it runs the browser's noise suppression does. False when the mic was left
	 * closed: push to talk with no gate to hold it (`applyGate` said so).
	 */
	const openMic = async (): Promise<boolean> => {
		if (micTrack() === undefined) {
			// The browser's own noise suppression until the filter runs, unless the user wants none.
			const track = await createLocalAudioTrack({
				...AUDIO_PROCESSING,
				noiseSuppression: noise !== "off",
				voiceIsolation: noise !== "off",
				deviceId: micDeviceId ?? undefined,
			})
			opening = track
			const isGated = gateNow().kind !== "open"
			try {
				// The call was left while the browser asked for the mic.
				if (isLeft) throw new Error("The call was left before the microphone opened.")
				if (isGated) await track.mute()
				await room.localParticipant.publishTrack(track, { source: Track.Source.Microphone })
			} catch (cause) {
				track.stop()
				throw cause
			} finally {
				opening = null
			}
			const mayOpen = !isGated || (await applyGate())
			void applyNoise()
			if (!isGated || !mayOpen) return mayOpen
		}
		// A mic published earlier opens behind its gate too, or not at all.
		else if (!(await applyGate())) return false
		await room.localParticipant.setMicrophoneEnabled(true)
		return true
	}

	const dispose = async () => {
		joined = false
		isLeft = true
		// Before the disconnect: a room that is leaving is not sound being held back.
		room.off(RoomEvent.AudioPlaybackStatusChanged, watchPlayback)
		stopUnblocking()
		try {
			await room.disconnect()
		} finally {
			// A mic that opened after the room was left (its prompt answered late) is closed too.
			for (const publication of room.localParticipant.trackPublications.values())
				publication.track?.stop()
			opening?.stop()
			// A camera or a screen the browser handed over and the room has not taken yet.
			for (const track of capturing) track.stop()
			capturing.clear()
			stage = null
			videos.clear()
			for (const element of players) element.remove()
			players.clear()
			playerOf.clear()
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
		// A mic that is not open yet is opened on this one.
		if (kind === "audioinput") micDeviceId = isSet ? deviceId : null
	}

	/** A camera or a screen captured and not published yet, for a call left in between. */
	const capturing = new Set<{ readonly stop: () => void }>()
	/**
	 * After anything that may have started a capture: a call that was left meanwhile keeps none of
	 * it (a camera unmuted as the user hung up).
	 */
	const stopIfLeft = () => {
		if (!isLeft) return
		for (const publication of room.localParticipant.trackPublications.values()) publication.track?.stop()
		throw new CallLeft()
	}

	/** Which camera the call's camera is (`camera.ts`), on LiveKit's publication of it. */
	const camera = makeCamera(
		{
			track: () => {
				const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track
				return track instanceof LocalVideoTrack
					? { setDevice: (deviceId) => track.setDeviceId({ exact: deviceId }) }
					: undefined
			},
			setEnabled: async (enabled, deviceId) => {
				const published = room.localParticipant.getTrackPublication(Track.Source.Camera)
				// Off, or on again: the publication is muted and unmuted where it is.
				if (!enabled || published !== undefined) {
					await room.localParticipant.setCameraEnabled(enabled)
					return stopIfLeft()
				}
				// Its first capture is this call's to make, not the SDK's: the prompt may be answered
				// after the call was left, and the camera must then not stay on (`capture.ts`).
				await publishCaptured({
					acquire: async () => [
						await createLocalVideoTrack(
							deviceId === null ? undefined : { deviceId: { exact: deviceId } },
						),
					],
					publish: async (track) => {
						await room.localParticipant.publishTrack(track, { source: Track.Source.Camera })
					},
					isLeft: () => isLeft,
					pending: capturing,
				})
			},
			firstCamera: async () =>
				(await navigator.mediaDevices.enumerateDevices()).find(
					(device) => device.kind === "videoinput" && device.deviceId !== "",
				)?.deviceId ?? null,
		},
		start.cameraId,
	)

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
		if (!start.muted) await openMic()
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
			if (muted) await room.localParticipant.setMicrophoneEnabled(false)
			const isHeldClosed = !muted && !(await openMic())
			changed()
			return isHeldClosed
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
		setNoise: (mode, retry) => {
			// A filter chosen again is tried again; what a reconnect repeats is not.
			if (retry) down.clear()
			noise = mode
			return applyNoise()
		},
		setGate: async (next) => {
			input = next
			// Another mode starts with no key down.
			if (next.mode !== "pushToTalk") talking = false
			await applyGate()
		},
		setTalking: async (next) => {
			talking = next
			await applyGate()
		},
		setCamera: async (enabled) => {
			await camera.setEnabled(enabled)
			changed()
		},
		setCameraDevice: async (deviceId) => {
			await camera.setDevice(deviceId)
			changed()
		},
		setScreenShare: async (enabled) => {
			// With its sound where the browser offers that (Chromium: a tab's, a ticked box in its
			// picker; Windows: the system's). It is one more audio track of this participant's, so
			// the others hear it at the volume they gave this person, and not at all while deafened.
			const isSharing =
				room.localParticipant.getTrackPublication(Track.Source.ScreenShare) !== undefined
			if (!enabled) await room.localParticipant.setScreenShareEnabled(false)
			// Captured here, not by the SDK, as the camera is: a picker answered after the call was
			// left shares nothing (`capture.ts`). Each track says what it is (the screen, its sound).
			else if (!isSharing)
				await publishCaptured({
					acquire: () => createLocalScreenTracks({ audio: true }),
					publish: async (track) => {
						await room.localParticipant.publishTrack(track)
					},
					isLeft: () => isLeft,
					pending: capturing,
				})
			changed()
		},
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
						(isExplained) => isExplained || isMicOff() === muted,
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

			/**
			 * The camera or a screen share. One that would not start is told to the call, which shows
			 * what the people carry and so never a camera that is not on. A screen picker the user
			 * closed is their answer, not a failure (`screenFailureOf` tells it from a block).
			 */
			const setMedia = (media: VoiceMedia, run: () => Promise<void>) =>
				Effect.promise(async () => {
					try {
						await run()
					} catch (cause) {
						// The call was left while the browser asked: nothing failed.
						if (cause instanceof CallLeft) return
						const name = cause instanceof Error ? cause.name : ""
						const reason =
							media === "screen"
								? screenFailureOf({
										name,
										message: cause instanceof Error ? cause.message : "",
									})
								: mediaFailureOf(name)
						if (reason !== null) emit({ _tag: "MediaFailed", media, reason })
					}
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
					// Said when it fails: a camera that was on and could not be moved anywhere is off now.
					SetCameraDevice: ({ deviceId }) =>
						setMedia("camera", () => call.setCameraDevice(deviceId)),
					// Not waited for: a filter's model takes a moment, and the key must not wait on it.
					SetNoise: ({ mode, retry }) =>
						Effect.sync(() => void call.setNoise(mode, retry).catch(() => undefined)),
					SetInput: ({ input }) => quietly(() => call.setGate(input)),
					SetTalking: ({ talking }) => quietly(() => call.setTalking(talking)),
					SetCamera: ({ enabled }) => setMedia("camera", () => call.setCamera(enabled)),
					SetScreenShare: ({ enabled }) => setMedia("screen", () => call.setScreenShare(enabled)),
				})
			// The camera and a screen share in lanes of their own: a prompt or a picker left open
			// holds back no mute (`control-lanes.ts`).
			yield* runControls(controls, apply)

			emit({ _tag: "Connected", peers: call.peers() })
		}),
	)

/**
 * Everything the call's components take from the machine: the call itself, the devices plugged in,
 * a microphone's level, and what this browser can do for the mic. A service, so a test or a fixture page runs the same components on a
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
		/**
		 * Microphone `deviceId`'s level (null: the system's), 0 to 1, while the stream runs, cleaned
		 * as `noise` cleans the call's mic.
		 */
		readonly inputLevels: (deviceId: string | null, noise: NoiseMode) => Stream.Stream<number>
		/** Whether Krisp runs in this browser, and whether there is a key to hold. */
		readonly capabilities: Effect.Effect<VoiceCapabilities>
	}
>()("hazel/voice/VoiceEngine", {
	make: Effect.succeed({ session, devices, inputLevels, capabilities }),
}) {
	static readonly layer = Layer.effect(this, this.make)
}
