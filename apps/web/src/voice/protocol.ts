/**
 * What a voice call says and takes (`engine.ts`): the people in it and the pictures they send, what the session reports
 * (`VoiceEvent`), what the app asks of the running session over the bus (`VoiceControl`), and how the
 * mic is cleaned and gated (`NoiseMode`, `VoiceInput`).
 * Schemas only, so the call component and its tests need no SDK.
 */
import { Schema } from "effect"

export const VoicePeer = Schema.Struct({
	/** The user id (the LiveKit participant's identity). */
	id: Schema.String,
	name: Schema.String,
	avatarUrl: Schema.NullOr(Schema.String),
	isSelf: Schema.Boolean,
	isMuted: Schema.Boolean,
	/** They hear nobody (and their mic is off). Peers say so themselves, so an old client never does. */
	isDeafened: Schema.Boolean,
	isSpeaking: Schema.Boolean,
	/**
	 * Their camera's picture, as the id it is kept under while it plays (`media.ts`); null with the
	 * camera off.
	 */
	cameraTrack: Schema.NullOr(Schema.String),
	/** The screen they share, kept the same way; null while they share none. */
	screenTrack: Schema.NullOr(Schema.String),
})
export type VoicePeer = typeof VoicePeer.Type

/** How LiveKit rates this client's connection; `unknown` until it says. */
export const VoiceQuality = Schema.Literals(["excellent", "good", "poor", "lost", "unknown"])
export type VoiceQuality = typeof VoiceQuality.Type

/** The audio codec in use and what was negotiated for it (`a=fmtp`). */
export const VoiceCodec = Schema.Struct({
	/** `audio/opus`. */
	mimeType: Schema.String,
	clockRate: Schema.NullOr(Schema.Finite),
	channels: Schema.NullOr(Schema.Finite),
	/** The raw `sdpFmtpLine` (`minptime=10;useinbandfec=1`), when the browser reports it. */
	parameters: Schema.NullOr(Schema.String),
})
export type VoiceCodec = typeof VoiceCodec.Type

/**
 * How an ICE candidate was found: on this machine (`host`), through STUN (`srflx`), by the far end
 * seeing us (`prflx`), or on a TURN relay; `unknown` when the browser does not say.
 */
export const CandidateKind = Schema.Literals(["host", "srflx", "prflx", "relay", "unknown"])
export type CandidateKind = typeof CandidateKind.Type

/** The selected ICE candidate pair: how media actually leaves this machine. */
export const VoiceRoute = Schema.Struct({
	local: CandidateKind,
	remote: CandidateKind,
	/** `udp` or `tcp`, between this client and the next hop. */
	protocol: Schema.String,
	/** How this client reaches its TURN server (`udp`, `tcp`, `tls`); null when not relayed. */
	relayProtocol: Schema.NullOr(Schema.String),
})
export type VoiceRoute = typeof VoiceRoute.Type

/** One reading of the connection (`stats.ts`). A null is a number the browser has not reported. */
export const VoiceStats = Schema.Struct({
	rttMs: Schema.NullOr(Schema.Finite),
	jitterMs: Schema.NullOr(Schema.Finite),
	/** Incoming audio lost since the last reading, in percent. */
	lossInPercent: Schema.NullOr(Schema.Finite),
	/** What the far end says it lost of ours, in percent. */
	lossOutPercent: Schema.NullOr(Schema.Finite),
	bitrateOutKbps: Schema.NullOr(Schema.Finite),
	bitrateInKbps: Schema.NullOr(Schema.Finite),
	codec: Schema.NullOr(VoiceCodec),
	route: Schema.NullOr(VoiceRoute),
})
export type VoiceStats = typeof VoiceStats.Type

/**
 * What cleans the mic's sound. `hazel` is Hazel's own filter, an open model run in this browser
 * (`noise-filter.ts`), which needs no server and so works on any LiveKit. `krisp` is LiveKit's Krisp
 * filter, and `krispVoices` its model that also takes out other people talking nearby (background
 * voice cancellation): both run only against LiveKit Cloud. `standard` is the browser's own WebRTC
 * noise suppression; `off` none. Echo cancellation stays on with all five.
 */
export const NoiseMode = Schema.Literals(["hazel", "krisp", "krispVoices", "standard", "off"])
export type NoiseMode = typeof NoiseMode.Type

export const isKrisp = (mode: NoiseMode): mode is "krisp" | "krispVoices" =>
	mode === "krisp" || mode === "krispVoices"

/** The modes a filter in the mic's path runs for (`input-stage.ts`), as against the browser's own. */
export const isFilter = (mode: NoiseMode): mode is "hazel" | "krisp" | "krispVoices" =>
	mode === "hazel" || isKrisp(mode)

/**
 * Whether `url` (a call's server, `wss://…`) is a LiveKit Cloud project's. Krisp runs only against
 * one: it signs in to the project and is billed there, so a self-hosted LiveKit refuses it.
 */
export const isLiveKitCloud = (url: string): boolean => {
	try {
		return new URL(url).hostname.toLowerCase().endsWith(".livekit.cloud")
	} catch {
		return false
	}
}

/**
 * What is asked to clean the mic where Krisp can run or not (`canKrisp`: the server is LiveKit
 * Cloud, and this browser runs it). A Krisp choice kept from elsewhere is Hazel's own filter where
 * Krisp cannot run: the nearest thing to what was asked for, and it runs everywhere.
 */
export const noiseWanted = (chosen: NoiseMode, canKrisp: boolean): NoiseMode =>
	isKrisp(chosen) && !canKrisp ? "hazel" : chosen

/** The two filters that can fail to run: Hazel's own, and Krisp (either of its models). */
export const NoiseFilterName = Schema.Literals(["hazel", "krisp"])
export type NoiseFilterName = typeof NoiseFilterName.Type

/** The filter a mode runs under: both of Krisp's models are Krisp. */
export const filterNameOf = (mode: "hazel" | "krisp" | "krispVoices"): NoiseFilterName =>
	mode === "hazel" ? "hazel" : "krisp"

/** Why a filter is not running: this browser cannot run it, or it would not load or start. */
export const NoiseFallback = Schema.Literals(["unsupported", "failed"])
export type NoiseFallback = typeof NoiseFallback.Type

/**
 * How a call cleans its mic for a choice: the filter to put in the mic's path (null: none), and
 * whether the browser's own noise suppression is on. Never both, so the two do not stack. A filter
 * that already failed on this call (`failed`) is not tried again: the browser's own stands in for
 * it. Echo cancellation is no part of this: it is always on.
 */
export const noisePlan = (
	chosen: NoiseMode,
	canKrisp: boolean,
	failed: ReadonlySet<NoiseFilterName>,
): { readonly filter: "hazel" | "krisp" | "krispVoices" | null; readonly browser: boolean } => {
	const wanted = noiseWanted(chosen, canKrisp)
	const filter = isFilter(wanted) && !failed.has(filterNameOf(wanted)) ? wanted : null
	return { filter, browser: filter === null && wanted !== "off" }
}

/** When the mic sends: whenever it hears enough (`voice`), or only while a key is held. */
export const InputMode = Schema.Literals(["voice", "pushToTalk"])
export type InputMode = typeof InputMode.Type

/**
 * How the open mic decides what to send (`gate.ts`). `sensitivity` is the level a sound must reach
 * in `voice` mode, 0 to 1 on the meter's scale; null is automatic: everything is sent.
 */
export const VoiceInput = Schema.Struct({ mode: InputMode, sensitivity: Schema.NullOr(Schema.Finite) })
export type VoiceInput = typeof VoiceInput.Type

/** The two pictures a person can send: their camera, and a screen (or a window, or a tab). */
export const VoiceMedia = Schema.Literals(["camera", "screen"])
export type VoiceMedia = typeof VoiceMedia.Type

export const MediaFailure = Schema.Literals(["denied", "missing", "failed"])
export type MediaFailure = typeof MediaFailure.Type

/**
 * Why a camera or a screen capture did not start, from the error's name (`getUserMedia` and
 * `getDisplayMedia` reject with a `DOMException`).
 */
export const mediaFailureOf = (errorName: string): MediaFailure =>
	errorName === "NotAllowedError" || errorName === "SecurityError"
		? "denied"
		: errorName === "NotFoundError" || errorName === "OverconstrainedError"
			? "missing"
			: "failed"

/**
 * Nobody closes a screen picker this fast: a capture refused sooner never showed one to close (the
 * system or a policy refused it for the page).
 */
export const PICKER_REFUSED_WITHIN_MS = 500

/**
 * Why a screen capture did not start, or null when the user just closed the browser's picker,
 * which is an answer and no failure. A browser rejects both that and a block the same way
 * (`NotAllowedError`), so they are told apart as LiveKit's own components and others do: Chromium
 * says "by system" in the message when the operating system refused it (macOS's Screen Recording
 * permission), and a refusal that came back before anyone could have closed a picker
 * (`PICKER_REFUSED_WITHIN_MS`) was not the user's. What is left reads as a cancel: a block the
 * browser reports slowly and in the same words as a cancel (Firefox and Safari on macOS do) stays
 * silent, which is the one case this cannot see.
 */
export const screenFailureOf = (error: {
	readonly name: string
	readonly message: string
	readonly elapsedMs: number
}): MediaFailure | null => {
	const reason = mediaFailureOf(error.name)
	if (reason !== "denied") return reason
	// An `AbortError` is no refusal; it lands on `failed` above.
	return /\bsystem\b/i.test(error.message) || error.elapsedMs < PICKER_REFUSED_WITHIN_MS ? "denied" : null
}

export const VoiceEvent = Schema.TaggedUnion({
	/** Joined, or back after a reconnect: the people in the call. */
	Connected: { peers: Schema.Array(VoicePeer) },
	/** Someone joined, left, spoke, muted or deafened. */
	ChangedPeers: { peers: Schema.Array(VoicePeer) },
	/** The connection dropped and the SDK is getting it back. */
	Reconnecting: {},
	/** The call is over from LiveKit's side (kicked, ended, or the network gave up). */
	Ended: { reason: Schema.String },
	ChangedQuality: { quality: VoiceQuality },
	/** A reading, every `STATS_INTERVAL_MS` while `SetSampling` is on. */
	SampledStats: { stats: VoiceStats },
	/**
	 * The mic switch did not take: the SDK refused it, or left the mic as it was. With it, this
	 * client's state as the SDK has it, which is what the call then shows.
	 */
	ControlFailed: {
		control: Schema.Literals(["mute", "unmute"]),
		isMuted: Schema.Boolean,
		isDeafened: Schema.Boolean,
	},
	/** The browser is holding the call's sound back until the next press or key, or no longer is. */
	ChangedPlayback: { isBlocked: Schema.Boolean },
	/**
	 * The filter that was asked for (`filter`) is not running: it would not start, or it stopped. The
	 * session has put the browser's noise suppression on in its place.
	 */
	NoiseUnavailable: { filter: NoiseFilterName, reason: NoiseFallback },
	/**
	 * The gate could not be put in the mic's path, so nothing holds its sound back. A push-to-talk mic
	 * must not be left open: the session muted it, and `isMuted` is the mic as the SDK has it.
	 */
	InputUnavailable: { isMuted: Schema.Boolean },
	/**
	 * The camera or the screen share did not start: the browser refused it (`denied`), there is none
	 * to use (`missing`), or it failed some other way. A screen picker the user closed is no failure,
	 * and is not reported.
	 */
	MediaFailed: { media: VoiceMedia, reason: MediaFailure },
})
export type VoiceEvent = typeof VoiceEvent.Type

/**
 * A peer's local volume: 0 is silent, 1 as sent. No louder: remote audio plays through media
 * elements (so echo cancellation hears it, `engine.ts`), and an element's volume stops at 1.
 */
export const PeerVolume = Schema.Finite
export const MAX_PEER_VOLUME = 1

export const VoiceControl = Schema.TaggedUnion({
	SetMuted: { muted: Schema.Boolean },
	/**
	 * No incoming audio. The mic is `SetMuted`'s; the call sends both. To deafen, the mic goes
	 * first: a deafen is told to the others, so it waits for a mic that is really off.
	 */
	SetDeafened: { deafened: Schema.Boolean },
	/** How loud `peerId` plays here; nobody else hears a difference. */
	SetPeerVolume: { peerId: Schema.String, volume: PeerVolume },
	/** Read the connection's stats while someone is looking at them. */
	SetSampling: { enabled: Schema.Boolean },
	/** Null is the system default. */
	SetInputDevice: { deviceId: Schema.NullOr(Schema.String) },
	SetOutputDevice: { deviceId: Schema.NullOr(Schema.String) },
	/** The camera to use: a camera that is on moves to it, one that is off opens on it. */
	SetCameraDevice: { deviceId: Schema.NullOr(Schema.String) },
	/**
	 * What cleans the mic, on the running call: the choice as it is kept, which the session reads for
	 * its server (`noiseWanted`). `retry` asks for a filter again though it failed on this call (the
	 * user picked it again); what a reconnected session is told again does not.
	 */
	SetNoise: { mode: NoiseMode, retry: Schema.Boolean },
	SetInput: { input: VoiceInput },
	/** The push-to-talk key is down, or up again. Nothing in `voice` mode. */
	SetTalking: { talking: Schema.Boolean },
	/**
	 * The camera on or off. What the call shows is the session's word (`VoicePeer.cameraTrack`), not
	 * this: a camera that would not start is `MediaFailed`.
	 */
	SetCamera: { enabled: Schema.Boolean },
	/**
	 * Start sharing a screen (the browser asks which, and where it can, whether with its sound), or
	 * stop. Shown as `VoicePeer.screenTrack`.
	 */
	SetScreenShare: { enabled: Schema.Boolean },
})
export type VoiceControl = typeof VoiceControl.Type

/** How a session starts: a muted join never opens the mic, a deafened one never plays a sound. */
export interface VoiceStart {
	readonly muted: boolean
	readonly deafened: boolean
	readonly inputId: string | null
	readonly outputId: string | null
	/** The camera a camera turned on opens; the camera itself starts off. */
	readonly cameraId: string | null
	/** How loud each peer plays from their first sound, by peer id (0: silenced here); 1 without one. */
	readonly peerVolumes: Readonly<Record<string, number>>
	readonly noise: NoiseMode
	/** A push-to-talk mic starts closed: no key is down yet. */
	readonly input: VoiceInput
}

/** What this browser can do for the mic, which the settings offer or explain. */
export const VoiceCapabilities = Schema.Struct({
	/**
	 * Krisp runs in this browser (not Safari before 17.4, nor a browser without audio worklets).
	 * Whether it may run on a call is also its server's to say (`isLiveKitCloud`).
	 */
	krisp: Schema.Boolean,
	/** There is a keyboard to hold a key on: not a phone or a tablet. */
	pushToTalk: Schema.Boolean,
	/** The browser can capture a screen (`getDisplayMedia`): not a phone's. */
	screenShare: Schema.Boolean,
})
export type VoiceCapabilities = typeof VoiceCapabilities.Type

export const VoiceDevice = Schema.Struct({ id: Schema.String, label: Schema.String })
export type VoiceDevice = typeof VoiceDevice.Type

/**
 * Whether the page may use the microphone: allowed, refused, not asked yet (`prompt`), or `unknown`
 * where the browser does not say (Firefox and older Safari have no `microphone` permission to query).
 */
export const MicAccess = Schema.Literals(["granted", "denied", "prompt", "unknown"])
export type MicAccess = typeof MicAccess.Type

/** The microphones, speakers and cameras the browser lists now. */
export const VoiceDevices = Schema.Struct({
	inputs: Schema.Array(VoiceDevice),
	outputs: Schema.Array(VoiceDevice),
	cameras: Schema.Array(VoiceDevice),
	/** Whether this browser can send the call's audio to a chosen speaker (`setSinkId`). */
	canPickOutput: Schema.Boolean,
	micAccess: MicAccess,
	/**
	 * Whether the browser lists any microphone, `inputs` or not: a mic it has not identified yet (its
	 * id is empty until the page captured audio once) is no choice to offer, but it is there.
	 */
	hasMic: Schema.Boolean,
})
export type VoiceDevices = typeof VoiceDevices.Type
