/**
 * What a voice call says and takes (`engine.ts`): the people in it, what the session reports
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
 * What cleans the mic's sound. `krisp` is LiveKit's Krisp filter; `krispVoices` its model that also
 * takes out other people talking nearby (background voice cancellation); `standard` the browser's own
 * WebRTC noise suppression; `off` none. Echo cancellation stays on with all four.
 */
export const NoiseMode = Schema.Literals(["krisp", "krispVoices", "standard", "off"])
export type NoiseMode = typeof NoiseMode.Type

export const isKrisp = (mode: NoiseMode) => mode === "krisp" || mode === "krispVoices"

/** Why Krisp is not running: this browser cannot run it, or it would not load or start. */
export const NoiseFallback = Schema.Literals(["unsupported", "failed"])
export type NoiseFallback = typeof NoiseFallback.Type

/** When the mic sends: whenever it hears enough (`voice`), or only while a key is held. */
export const InputMode = Schema.Literals(["voice", "pushToTalk"])
export type InputMode = typeof InputMode.Type

/**
 * How the open mic decides what to send (`gate.ts`). `sensitivity` is the level a sound must reach
 * in `voice` mode, 0 to 1 on the meter's scale; null is automatic: everything is sent.
 */
export const VoiceInput = Schema.Struct({ mode: InputMode, sensitivity: Schema.NullOr(Schema.Finite) })
export type VoiceInput = typeof VoiceInput.Type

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
	/** Krisp is chosen and is not running: the session has put the browser's noise suppression on. */
	NoiseUnavailable: { reason: NoiseFallback },
	/**
	 * The gate could not be put in the mic's path, so nothing holds its sound back. A push-to-talk mic
	 * must not be left open: the session muted it, and `isMuted` is the mic as the SDK has it.
	 */
	InputUnavailable: { isMuted: Schema.Boolean },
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
	/**
	 * What cleans the mic, on the running call. `retry` asks for Krisp again though it failed on this
	 * call (the user picked it again); what a reconnected session is told again does not.
	 */
	SetNoise: { mode: NoiseMode, retry: Schema.Boolean },
	SetInput: { input: VoiceInput },
	/** The push-to-talk key is down, or up again. Nothing in `voice` mode. */
	SetTalking: { talking: Schema.Boolean },
})
export type VoiceControl = typeof VoiceControl.Type

/** How a session starts: a muted join never opens the mic, a deafened one never plays a sound. */
export interface VoiceStart {
	readonly muted: boolean
	readonly deafened: boolean
	readonly inputId: string | null
	readonly outputId: string | null
	/** How loud each peer plays from their first sound, by peer id (0: silenced here); 1 without one. */
	readonly peerVolumes: Readonly<Record<string, number>>
	readonly noise: NoiseMode
	/** A push-to-talk mic starts closed: no key is down yet. */
	readonly input: VoiceInput
}

/** What this browser can do for the mic, which the settings offer or explain. */
export const VoiceCapabilities = Schema.Struct({
	/** Krisp runs here (not Safari before 17.4, nor a browser without audio worklets). */
	krisp: Schema.Boolean,
	/** There is a keyboard to hold a key on: not a phone or a tablet. */
	pushToTalk: Schema.Boolean,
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

/** The microphones and speakers the browser lists now. */
export const VoiceDevices = Schema.Struct({
	inputs: Schema.Array(VoiceDevice),
	outputs: Schema.Array(VoiceDevice),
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
