/**
 * One call's LiveKit room, as a scoped resource: `joinCall` connects and opens the mic, and closing
 * its scope leaves (the room, every track it published, the players, the pictures). What the room
 * does is told as `VoiceEvent`s through `emit`; what the app asks of it is the returned `JoinedCall`.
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
import {
	CallCaptureError,
	type CallControlError,
	type CallJoinError,
	CallJoinError as JoinError,
} from "@hazel/shared-screens/voice/media"
import {
	MAX_PEER_VOLUME,
	type NoiseMode,
	type VoiceEvent,
	type VoiceInput,
	type VoicePeer,
	VoiceQuality,
	type VoiceStart,
} from "@hazel/shared-screens/voice/protocol"
import type { LocalVideoTrack, RemoteVideoTrack } from "livekit-client"
import { Effect, FiberSet, Option, Schema } from "effect"
import { AUDIO_PROCESSING } from "../devices"
import { makeVideoKeep } from "../media"
import { namespaced, type StatsEntry } from "../stats"
import { makeCamera } from "./camera"
import { publishCaptured } from "./capture"
import { CaptureCancelled, errorOf, mediaFailureOf, screenFailureOf } from "./failures"
import { makeMic } from "./mic"
import { joinFailed, type LiveKit, sdkCall, skipped } from "./sdk"

/** What a joined room gives the session: its peers now, and the switches. Leaving is its scope's. */
export interface JoinedCall {
	readonly peers: () => ReadonlyArray<VoicePeer>
	/**
	 * The mic's switch. True when the mic was left closed on purpose and the call was already told
	 * why (`InputUnavailable`): that is no failed unmute to report again.
	 */
	readonly setMuted: (muted: boolean) => Effect.Effect<boolean, CallControlError>
	readonly setDeafened: (deafened: boolean) => Effect.Effect<void>
	readonly setPeerVolume: (peer: string, volume: number) => Effect.Effect<void>
	readonly setInput: (device: string | null) => Effect.Effect<void, CallControlError>
	readonly setOutput: (device: string | null) => Effect.Effect<void, CallControlError>
	readonly setCameraDevice: (device: string | null) => Effect.Effect<void, CallCaptureError>
	readonly setNoise: (mode: NoiseMode, retry: boolean) => Effect.Effect<void>
	readonly setGate: (input: VoiceInput) => Effect.Effect<void>
	readonly setTalking: (talking: boolean) => Effect.Effect<void>
	/** The camera on or off; fails when it would not start (refused, or none to use). */
	readonly setCamera: (enabled: boolean) => Effect.Effect<void, CallCaptureError>
	/** Share a screen (the browser asks which) or stop; fails when the capture did not start. */
	readonly setScreenShare: (enabled: boolean) => Effect.Effect<void, CallCaptureError>
	/** Every entry of every peer connection's `getStats()`, ids kept apart per connection. */
	readonly statsEntries: Effect.Effect<ReadonlyArray<StatsEntry>, CallControlError>
}

const clampVolume = (volume: number) => Math.min(MAX_PEER_VOLUME, Math.max(0, volume))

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

/** A camera that did not start, as the browser said why. */
const cameraFailed = (cause: unknown) =>
	new CallCaptureError({ media: "camera", reason: mediaFailureOf(errorOf(cause).name) })

/** A screen capture that did not start; the user closing the picker is no failure. */
const screenFailed = (cause: unknown): CallCaptureError | CaptureCancelled => {
	const reason = screenFailureOf(errorOf(cause))
	return reason === null ? new CaptureCancelled() : new CallCaptureError({ media: "screen", reason })
}

/**
 * Joins the room `credentials` are for, in the caller's scope: closing it leaves, whether the join
 * finished or not (it timed out, or the call was left while it connected or the browser asked for
 * the mic). A muted join never opens the mic; a deafened one never plays a sound.
 */
export const joinCall = Effect.fn("LiveKit.joinCall")(function* (
	sdk: LiveKit,
	{ url, token }: VoiceCredentials,
	start: VoiceStart,
	emit: (event: VoiceEvent) => void,
) {
	const {
		ConnectionState,
		LocalVideoTrack: LocalVideo,
		RemoteAudioTrack,
		RemoteVideoTrack: RemoteVideo,
	} = sdk
	const { Room, RoomEvent, Track } = sdk
	/** What the room does on its own (a newcomer told, the sound let out): stopped once it is left. */
	const fork = yield* FiberSet.makeRuntime<never, void, never>()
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
	const volumes = new Map(
		Object.entries(start.peerVolumes).map(([peer, volume]) => [peer, clampVolume(volume)]),
	)
	const deafenedPeers = new Set<string>()
	let deafened = start.deafened
	// Until the join is done, the room disconnecting is the join failing, which says so itself.
	let joined = false
	/** The room was left (or the join given up on): what the SDK still opens is stopped. */
	let isLeft = false

	// THE PICTURES

	type Video = LocalVideoTrack | RemoteVideoTrack
	const isVideo = (track: unknown): track is Video =>
		track instanceof LocalVideo || track instanceof RemoteVideo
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
	const tell = skipped(
		sdkCall("tell", () =>
			room.localParticipant.publishData(new TextEncoder().encode(encodePeerState({ deafened })), {
				reliable: true,
				topic: STATE_TOPIC,
			}),
		),
	)

	// Sound the browser holds back until a gesture starts on the next press or key, and the call is
	// told meanwhile, so it can show why nobody is heard.
	let isBlocked = false
	const startAudio = skipped(sdkCall("startAudio", () => room.startAudio()))
	const unblock = () => void fork(startAudio)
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

	/** Every track this client published or is publishing, stopped: nothing outlives the call. */
	const stopLocal = () => {
		for (const publication of room.localParticipant.trackPublications.values()) publication.track?.stop()
	}

	// Leaving, from here on: whatever the join reached, the room goes with the scope.
	yield* Effect.addFinalizer(() =>
		Effect.gen(function* () {
			joined = false
			isLeft = true
			// Before the disconnect: a room that is leaving is not sound being held back.
			room.off(RoomEvent.AudioPlaybackStatusChanged, watchPlayback)
			stopUnblocking()
			yield* skipped(sdkCall("leave", () => room.disconnect()))
			// A mic or a camera the SDK opened as the call was left (a prompt answered late) is closed too.
			stopLocal()
			videos.clear()
			for (const element of players) element.remove()
			players.clear()
			playerOf.clear()
		}),
	)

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
			if (deafened) fork(tell)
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

	const mic = yield* makeMic({ sdk, room, url, start, emit, changed, fork })

	/**
	 * `device` (null: the system's) for `kind`. A device that is gone is the system's, as the picker
	 * shows it: a mic is asked for as a preference, not `exact`, so the browser falls back by itself
	 * (when the mic next opens, too); a speaker it refuses is asked for again as the default.
	 */
	const useDevice = (kind: "audioinput" | "audiooutput", device: string | null) =>
		Effect.gen(function* () {
			const isSet =
				device !== null &&
				// `false` is a device other than the one asked for: the system's is used instead.
				(yield* sdkCall("device", () => room.switchActiveDevice(kind, device, false)).pipe(
					Effect.catchTag("CallControlError", () => Effect.succeed(false)),
				))
			if (!isSet) yield* sdkCall("device", () => room.switchActiveDevice(kind, "default", false))
			// A mic that is not open yet is opened on this one.
			if (kind === "audioinput") mic.useDevice(isSet ? device : null)
		})

	/**
	 * A camera switch of the SDK's. One that lands after the call was left (the camera unmuted as the
	 * user hung up) keeps nothing: what it opened is stopped as it lands.
	 */
	const cameraSwitch = (enabled: boolean) =>
		Effect.tryPromise({
			try: () =>
				room.localParticipant.setCameraEnabled(enabled).finally(() => {
					if (isLeft) stopLocal()
				}),
			catch: cameraFailed,
		})

	/** Which camera the call's camera is (`camera.ts`), on LiveKit's publication of it. */
	const camera = yield* makeCamera(
		{
			track: () => {
				const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track
				return track instanceof LocalVideo
					? {
							setDevice: (device) =>
								sdkCall("camera", () => track.setDeviceId({ exact: device })).pipe(
									Effect.catchTag("CallControlError", () => Effect.succeed(false)),
								),
						}
					: undefined
			},
			setEnabled: (enabled, device) =>
				// Off, or on again: the publication is muted and unmuted where it is.
				!enabled || room.localParticipant.getTrackPublication(Track.Source.Camera) !== undefined
					? Effect.asVoid(cameraSwitch(enabled))
					: // Its first capture is this call's to make, not the SDK's: the prompt may be answered
						// after the call was left, and the camera must then not stay on (`capture.ts`).
						publishCaptured({
							acquire: () =>
								sdk
									.createLocalVideoTrack(
										device === null ? undefined : { deviceId: { exact: device } },
									)
									.then((track) => [track]),
							onFailure: cameraFailed,
							publish: (track) =>
								Effect.tryPromise({
									try: () =>
										room.localParticipant.publishTrack(track, {
											source: Track.Source.Camera,
										}),
									catch: cameraFailed,
								}),
						}),
			firstCamera: Effect.tryPromise({
				try: () => navigator.mediaDevices.enumerateDevices(),
				catch: cameraFailed,
			}).pipe(
				Effect.map(
					(list) =>
						list.find((device) => device.kind === "videoinput" && device.deviceId !== "")
							?.deviceId ?? null,
				),
				Effect.catchTag("CallCaptureError", () => Effect.succeed(null)),
			),
		},
		start.cameraId,
	)

	// And it stops at each step: an interrupted join (timed out, or left) leaves through the finalizer.
	yield* Effect.tryPromise({
		try: () => room.connect(url, token),
		catch: (cause) => new JoinError({ reason: "failed", message: errorOf(cause).message }),
	})
	// A muted join never opens the mic: the first unmute asks for it.
	if (!start.muted)
		yield* mic.open.pipe(Effect.catchTag("CallControlError", (error) => Effect.fail(joinFailed(error))))
	// The join came from a click, so the browser normally lets audio start now. Where it does not,
	// the call is joined all the same, and `watchPlayback` starts the sound later.
	yield* startAudio
	watchPlayback()
	if (deafened) fork(tell)
	// After the last step: a disconnect during the mic or audio step (its `Ended` dropped, as the call
	// was not joined yet) fails the join instead of reporting a room that is gone.
	if (room.state !== ConnectionState.Connected)
		return yield* new JoinError({ reason: "failed", message: "The call disconnected while joining." })
	joined = true

	return {
		peers,
		setMuted: (muted) =>
			Effect.gen(function* () {
				if (muted) yield* mic.close
				const isHeldClosed = !muted && !(yield* mic.open)
				changed()
				return isHeldClosed
			}),
		setDeafened: (next) =>
			Effect.suspend(() => {
				deafened = next
				playAll()
				changed()
				return tell
			}),
		setPeerVolume: (peer, volume) =>
			Effect.sync(() => {
				volumes.set(peer, clampVolume(volume))
				play(peer)
			}),
		setInput: (device) => useDevice("audioinput", device),
		setOutput: (device) => useDevice("audiooutput", device),
		setNoise: mic.setNoise,
		setGate: mic.setGate,
		setTalking: mic.setTalking,
		setCamera: (enabled) => Effect.tap(camera.setEnabled(enabled), () => Effect.sync(changed)),
		setCameraDevice: (device) => Effect.tap(camera.setDevice(device), () => Effect.sync(changed)),
		setScreenShare: (enabled) =>
			Effect.gen(function* () {
				// With its sound where the browser offers that (Chromium: a tab's, a ticked box in its
				// picker; Windows: the system's). It is one more audio track of this participant's, so
				// the others hear it at the volume they gave this person, and not at all while deafened.
				const isSharing =
					room.localParticipant.getTrackPublication(Track.Source.ScreenShare) !== undefined
				if (!enabled)
					yield* Effect.tryPromise({
						try: () => room.localParticipant.setScreenShareEnabled(false),
						catch: screenFailed,
					})
				// Captured here, not by the SDK, as the camera is: a picker answered after the call was
				// left shares nothing (`capture.ts`). Each track says what it is (the screen, its sound).
				else if (!isSharing)
					yield* publishCaptured({
						acquire: () => sdk.createLocalScreenTracks({ audio: true }),
						onFailure: screenFailed,
						publish: (track) =>
							Effect.tryPromise({
								try: () => room.localParticipant.publishTrack(track),
								catch: screenFailed,
							}),
					})
				changed()
			}).pipe(Effect.catchTag("CaptureCancelled", () => Effect.void)),
		statsEntries: Effect.gen(function* () {
			const transports = room.engine.pcManager
			return entriesOf(
				yield* sdkCall("stats", () =>
					Promise.all([transports?.publisher.getStats(), transports?.subscriber?.getStats()]),
				),
			)
		}),
	} satisfies JoinedCall
})
