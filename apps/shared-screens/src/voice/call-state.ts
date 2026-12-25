/**
 * The voice call's state (`VoiceCall.ts`): what it is sent, what it holds, and what its readers see.
 */
import { UiSchema } from "@effect/ui"
import { VoiceCredentials } from "@hazel/domain/rpc"
import { ChannelId } from "@hazel/schema"
import { Match, Schema } from "effect"
import {
	InputMode,
	NoiseFallback,
	NoiseMode,
	VoiceEvent,
	VoicePeer,
	VoiceQuality,
	VoiceStats,
} from "./protocol"
import { VoiceSettings } from "./settings"

/** Why a join failed, for its toast. */
export const JoinFailure = Schema.Literals([
	"NotConfigured",
	"Unauthorized",
	"Server",
	"MicBlocked",
	"MicMissing",
	"Media",
])
export type JoinFailure = typeof JoinFailure.Type

/** How one peer plays here: `volume` 0 to `MAX_PEER_VOLUME`, and silenced without losing it. */
export const PeerSetting = Schema.Struct({ volume: Schema.Finite, isMuted: Schema.Boolean })
export type PeerSetting = typeof PeerSetting.Type

const DEFAULT_PEER_SETTING: PeerSetting = { volume: 1, isMuted: false }

export const VoiceCallMessage = UiSchema.TaggedEnum({
	/** The mic's settings the host kept (`settings.ts`), read as the call starts. */
	LoadedSettings: { settings: VoiceSettings },
	RequestedJoin: { channelId: ChannelId, name: Schema.String },
	/** Asked to show `channelId`'s call in full (`ShowVoiceCall`): done when the call is that one. */
	RequestedStage: { channelId: ChannelId },
	/** The host hung `channelId`'s call up (`LeaveVoice`): a leave, when the call is that one. */
	RequestedLeave: { channelId: ChannelId },
	/** The host's own mute button (`SetVoiceMuted`): the mic button, when it would change the mic. */
	RequestedMute: { muted: Schema.Boolean },
	SucceededCredentials: { session: Schema.Finite, credentials: VoiceCredentials },
	FailedJoin: { session: Schema.Finite, reason: JoinFailure, detail: Schema.String },
	ReceivedEvent: { session: Schema.Finite, event: VoiceEvent },
	PressedMute: {},
	PressedDeafen: {},
	PressedLeave: {},
	/** The camera, and sharing a screen: each press turns it the other way from what the call shows. */
	PressedCamera: {},
	PressedScreenShare: {},
	OpenedStage: {},
	ClosedStage: {},
	/** The app went to another page: the view steps aside, unless it was opened on that page. */
	LeftPage: {},
	ChangedPeerVolume: { peerId: Schema.String, volume: Schema.Finite },
	ToggledPeerMute: { peerId: Schema.String },
	PickedInput: { deviceId: Schema.NullOr(Schema.String) },
	PickedOutput: { deviceId: Schema.NullOr(Schema.String) },
	PickedCamera: { deviceId: Schema.NullOr(Schema.String) },
	PickedNoise: { mode: NoiseMode },
	PickedInputMode: { mode: InputMode },
	/** 0 to 1 on the meter's scale; null is automatic. */
	ChangedSensitivity: { sensitivity: Schema.NullOr(Schema.Finite) },
	PickedTalkKey: { code: Schema.String },
	/** The push-to-talk key went down, and up again (or the window lost the focus). */
	PressedTalk: {},
	ReleasedTalk: {},
	/** The calls (by session) whose numbers a reader shows (`shares.collects`); a stale one is ignored. */
	ChangedDemand: { statsFor: Schema.Array(Schema.Finite) },
})
export type VoiceCallMessage = typeof VoiceCallMessage.Type

const Call = Schema.Struct({
	/** Bumped by every join, so answers and events of a replaced call are dropped. */
	session: Schema.Finite,
	channelId: ChannelId,
	/** The channel's title when the call was joined, and its page. */
	name: Schema.String,
	href: Schema.String,
	phase: Schema.Literals(["Joining", "Connected", "Reconnecting"]),
	/** Null until `voice.join` answers; then the session runs. */
	credentials: Schema.NullOr(VoiceCredentials),
	quality: VoiceQuality,
	peers: Schema.Array(VoicePeer),
	/** The last reading while someone watches the connection; null otherwise. */
	stats: Schema.NullOr(VoiceStats),
	/** The browser holds the call's sound back until the next press or key. */
	isAudioBlocked: Schema.Boolean,
})
export type Call = typeof Call.Type

export const VoiceCallModel = Schema.Struct({
	call: Schema.NullOr(Call),
	sessions: Schema.Finite,
	/** The user's mic switch. The mic is also off while deafened, whatever this says. */
	isMuted: Schema.Boolean,
	isDeafened: Schema.Boolean,
	isStageOpen: Schema.Boolean,
	/** The page (`routeKey`) the view was last opened over. */
	stageRoute: Schema.NullOr(Schema.String),
	/** By user id (a peer's id), so a choice outlives the call it was made in. */
	peerSettings: Schema.Record(Schema.String, PeerSetting),
	/** Null is the system's default device. */
	inputId: Schema.NullOr(Schema.String),
	outputId: Schema.NullOr(Schema.String),
	cameraId: Schema.NullOr(Schema.String),
	/** What cleans the mic, as chosen. What runs can differ: `noiseInUse`. */
	noise: NoiseMode,
	/**
	 * Why the filter asked for (Hazel's own, or Krisp) is not running on this call; null while it
	 * is, or none is asked for.
	 */
	noiseFallback: Schema.NullOr(NoiseFallback),
	/** A filter failing was said once; a second call that fails only shows it in the settings. */
	hasToldNoise: Schema.Boolean,
	/** Whether the user was told the input stage (sensitivity, push to talk) would not run: once. */
	hasToldInput: Schema.Boolean,
	inputMode: InputMode,
	/** The level a sound must reach to be sent, 0 to 1 on the meter's scale; null is automatic. */
	sensitivity: Schema.NullOr(Schema.Finite),
	/** The push-to-talk key, a `KeyboardEvent.code`. */
	talkKey: Schema.String,
	/** The push-to-talk key is down. */
	isTalking: Schema.Boolean,
	/** The calls (by session) whose connection numbers a reader has on screen. */
	statsFor: Schema.Array(Schema.Finite),
})
export type VoiceCallModel = typeof VoiceCallModel.Type

/** What the call's readers see. */
export const VoiceCallShared = Schema.Struct({
	call: Schema.NullOr(Call),
	isMuted: Schema.Boolean,
	isDeafened: Schema.Boolean,
	isStageOpen: Schema.Boolean,
	peerSettings: Schema.Record(Schema.String, PeerSetting),
	inputId: Schema.NullOr(Schema.String),
	outputId: Schema.NullOr(Schema.String),
	cameraId: Schema.NullOr(Schema.String),
	noise: NoiseMode,
	noiseFallback: Schema.NullOr(NoiseFallback),
	inputMode: InputMode,
	sensitivity: Schema.NullOr(Schema.Finite),
	talkKey: Schema.String,
	isTalking: Schema.Boolean,
})
export type VoiceCallShared = typeof VoiceCallShared.Type

/** One change made in the audio settings, as the surface holding them passes it on to the call. */
export const AudioSetting = Schema.TaggedUnion({
	Input: { deviceId: Schema.NullOr(Schema.String) },
	Output: { deviceId: Schema.NullOr(Schema.String) },
	Camera: { deviceId: Schema.NullOr(Schema.String) },
	Noise: { mode: NoiseMode },
	InputMode: { mode: InputMode },
	Sensitivity: { sensitivity: Schema.NullOr(Schema.Finite) },
	TalkKey: { code: Schema.String },
})
export type AudioSetting = typeof AudioSetting.Type

/** What the call is sent for a change made in the audio settings. */
export const settingMessage = (setting: AudioSetting) =>
	Match.valueTags(setting, {
		Input: ({ deviceId }) => VoiceCallMessage.PickedInput({ deviceId }),
		Output: ({ deviceId }) => VoiceCallMessage.PickedOutput({ deviceId }),
		Camera: ({ deviceId }) => VoiceCallMessage.PickedCamera({ deviceId }),
		Noise: ({ mode }) => VoiceCallMessage.PickedNoise({ mode }),
		InputMode: ({ mode }) => VoiceCallMessage.PickedInputMode({ mode }),
		Sensitivity: ({ sensitivity }) => VoiceCallMessage.ChangedSensitivity({ sensitivity }),
		TalkKey: ({ code }) => VoiceCallMessage.PickedTalkKey({ code }),
	})

/** What a reader tells the call: which call's connection numbers it shows, if any. */
export const VoiceCallReport = Schema.Struct({ statsFor: Schema.NullOr(Schema.Finite) })

export const settingOf = (settings: Readonly<Record<string, PeerSetting>>, peer: string): PeerSetting =>
	settings[peer] ?? DEFAULT_PEER_SETTING

/** What a peer's setting plays at: nothing while silenced. */
export const playedVolume = (setting: PeerSetting) => (setting.isMuted ? 0 : setting.volume)

/** The mic is closed when the user muted it, and always while deafened. */
export const isMicOff = (model: Pick<VoiceCallModel, "isMuted" | "isDeafened">) =>
	model.isMuted || model.isDeafened

/**
 * The connection is read while its numbers are on screen: a popover, or the call view. A popover
 * left open on an earlier call does not count: only one on this call does.
 */
export const isSampling = (model: VoiceCallModel) =>
	model.isStageOpen || (model.call !== null && model.statsFor.includes(model.call.session))
