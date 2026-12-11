/**
 * The web's voice call. It draws nothing: the root (`root/app.ts`) wraps the shell in it, so the call
 * outlives every route, and what shows the call reads it from wherever it sits: the sidebar's panel
 * and a phone's bar (`VoicePanel.ts`), the call's full view (`VoiceStage.ts`). They send it what was
 * pressed.
 *
 * A channel header's phone button sends `JoinVoice` (`shared-screens/src/app/requests.ts`); this
 * reads it off the bus, asks `voice.join` for LiveKit's credentials and runs `CallMedia.session` while
 * the call lasts. Joining another channel's call replaces this one and keeps the mic, deafen and
 * volume choices; the camera and a screen share start off on every call. The sidebar's row for this
 * call sends `ShowVoiceCall`, which opens the full view. What the running session is asked goes to
 * `CallMedia.control` (`VoiceControl`): the room it joined lives inside the session's stream.
 *
 * It also holds how the mic is cleaned and when it sends (`settings.ts`, kept per browser), and
 * listens for the push-to-talk key while a call in that mode is connected (`talk-key.ts`).
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { HazelRpc } from "@hazel/client-data"
import { VoiceCredentials } from "@hazel/domain/rpc"
import { ShowToast } from "@hazel/shared-screens/app/requests"
import { VoiceCallGlance } from "@hazel/shared-screens/app/voice"
import { ChannelId } from "@hazel/schema"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Match, Schema, Stream } from "effect"
import { eventsOf } from "../root/bus"
import { AppRoute, hrefOf } from "../route"
import { playCue, VoiceCue } from "./cues"
import { setVoicePresence } from "./presence"
import { CallMedia, type JoinFailureReason } from "@hazel/shared-screens/voice/media"
import { announce, announcedChannelOf, VoiceAnnouncer } from "./announce"
import {
	InputMode,
	isFilter,
	MAX_PEER_VOLUME,
	type MediaFailure,
	NoiseFallback,
	type NoiseFilterName,
	NoiseMode,
	noiseWanted,
	VoiceControl,
	VoiceEvent,
	type VoiceInput,
	type VoiceMedia,
	VoicePeer,
	VoiceQuality,
	type VoiceStart,
	VoiceStats,
} from "@hazel/shared-screens/voice/protocol"
import { liveKitMediaLayer } from "./livekit/session"
import { loadVoiceSettings, saveVoiceSettings, VoiceSettings } from "./settings"
import { talkSignals } from "./talk-key"

/** Why a join failed, for its toast. */
const JoinFailure = Schema.Literals([
	"NotConfigured",
	"Unauthorized",
	"Server",
	"MicBlocked",
	"MicMissing",
	"Media",
])
type JoinFailure = typeof JoinFailure.Type

/** How one peer plays here: `volume` 0 to `MAX_PEER_VOLUME`, and silenced without losing it. */
export const PeerSetting = Schema.Struct({ volume: Schema.Finite, isMuted: Schema.Boolean })
export type PeerSetting = typeof PeerSetting.Type

const DEFAULT_PEER_SETTING: PeerSetting = { volume: 1, isMuted: false }

export const VoiceCallMessage = UiSchema.TaggedEnum({
	RequestedJoin: { channelId: ChannelId, name: Schema.String },
	/** Asked to show `channelId`'s call in full (`ShowVoiceCall`): done when the call is that one. */
	RequestedStage: { channelId: ChannelId },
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

export const settingOf = (settings: Readonly<Record<string, PeerSetting>>, peerId: string): PeerSetting =>
	settings[peerId] ?? DEFAULT_PEER_SETTING

/** What a peer's setting plays at: nothing while silenced. */
const playedVolume = (setting: PeerSetting) => (setting.isMuted ? 0 : setting.volume)

/** The mic is closed when the user muted it, and always while deafened. */
const isMicOff = (model: Pick<VoiceCallModel, "isMuted" | "isDeafened">) => model.isMuted || model.isDeafened

/**
 * The connection is read while its numbers are on screen: a popover, or the call view. A popover
 * left open on an earlier call does not count: only one on this call does.
 */
const isSampling = (model: VoiceCallModel) =>
	model.isStageOpen || (model.call !== null && model.statsFor.includes(model.call.session))

/** `voice.join`, settled into the call's next Message. */
export class FetchVoiceCredentials extends Command.Service<FetchVoiceCredentials>()(
	"hazel/voice/FetchVoiceCredentials",
	{
		args: { session: Schema.Finite, channelId: ChannelId },
		success: VoiceCallMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.map(Effect.service(HazelRpc), (rpc) => ({ session, channelId }) => {
			const failed = (reason: JoinFailure, detail: string) =>
				Effect.succeed(VoiceCallMessage.FailedJoin({ session, reason, detail }))
			return rpc("voice.join", { channelId }).pipe(
				Effect.map((credentials) => VoiceCallMessage.SucceededCredentials({ session, credentials })),
				Effect.catchTags({
					VoiceNotConfiguredError: () => failed("NotConfigured", ""),
					UnauthorizedError: () => failed("Unauthorized", ""),
				}),
				// BOUNDARY: transport and server failures all read as "the server could not" here.
				Effect.tapError((error) => Effect.logWarning("voice.join failed", error)),
				Effect.catch((error) => failed("Server", String(error))),
			)
		}),
	)
}

/** What the running session is asked, in order (`CallMedia.control`). */
export class SendVoiceControls extends Command.Service<SendVoiceControls>()("hazel/voice/SendVoiceControls", {
	args: { controls: Schema.Array(VoiceControl) },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(CallMedia),
			(media) =>
				({ controls }) =>
					Effect.as(Effect.forEach(controls, media.control, { discard: true }), Component.noop),
		),
	)
}

/** The mic's settings, kept for the next page (`settings.ts`). */
export class SaveVoiceSettings extends Command.Service<SaveVoiceSettings>()("hazel/voice/SaveVoiceSettings", {
	args: { settings: VoiceSettings },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(({ settings }) =>
			Effect.sync(() => {
				saveVoiceSettings(settings)
				return Component.noop
			}),
		),
	)
}

/** The call at a glance, to whatever shows it outside the call (`presence.ts`). */
export class ReportVoicePresence extends Command.Service<ReportVoicePresence>()(
	"hazel/voice/ReportVoicePresence",
	{ args: { call: Schema.NullOr(VoiceCallGlance) }, success: Component.Noop },
) {
	static readonly layer = this.toLayer(
		Effect.succeed(({ call }) =>
			Effect.sync(() => {
				setVoicePresence(call)
				return Component.noop
			}),
		),
	)
}

/** A call's sound (`cues.ts`), at the app's sound volume. */
export class PlayVoiceCue extends Command.Service<PlayVoiceCue>()("hazel/voice/PlayVoiceCue", {
	args: { cue: VoiceCue, volume: Schema.Finite },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(({ cue, volume }) =>
			Effect.sync(() => {
				playCue(cue, volume)
				return Component.noop
			}),
		),
	)
}

/** Why a join failed on this device (`CallJoinError`), as the toast says it. */
export const joinFailureOf = (reason: JoinFailureReason): JoinFailure =>
	Match.value(reason).pipe(
		Match.when("micBlocked", () => "MicBlocked" as const),
		Match.when("micMissing", () => "MicMissing" as const),
		Match.whenOr("timedOut", "failed", () => "Media" as const),
		Match.exhaustive,
	)

export const failureToast = (reason: JoinFailure, detail: string) =>
	Match.value(reason).pipe(
		Match.when("NotConfigured", () => ({
			title: "Voice calls aren't set up here",
			description: "This server has no LiveKit keys.",
		})),
		Match.when("Unauthorized", () => ({
			title: "Couldn't join the call",
			description: "You don't have access to this channel.",
		})),
		// A refused or missing mic gets its own words and what to do; anything else is shown as it came.
		Match.when("MicBlocked", () => ({
			title: "Microphone access is blocked",
			description: "Allow the microphone for this site in your browser, then join again.",
		})),
		Match.when("MicMissing", () => ({
			title: "No microphone found",
			description: "Connect one, then join again.",
		})),
		Match.when("Media", () => ({
			title: "Couldn't join the call",
			description: detail || "Check your connection, then try again.",
		})),
		Match.when("Server", () => ({
			title: "Couldn't join the call",
			description: detail || "Try again in a moment.",
		})),
		Match.exhaustive,
	)

/** Why the mic switch failed, for its toast. */
const controlToast = (control: "mute" | "unmute") =>
	Match.value(control).pipe(
		Match.when("mute", () => ({
			title: "Couldn't mute",
			description: "Your microphone is still on. Try again, or leave the call.",
		})),
		Match.when("unmute", () => ({
			title: "Couldn't unmute",
			description: "Check that this site may use your microphone.",
		})),
		Match.exhaustive,
	)

/** A noise filter would not load or start: said once, calmly, with what runs in its place. */
const noiseToast = (filter: NoiseFilterName) => ({
	title: Match.value(filter).pipe(
		Match.when("hazel", () => "Noise suppression couldn't start"),
		Match.when("krisp", () => "Krisp noise suppression couldn't start"),
		Match.exhaustive,
	),
	description: "Your browser's standard noise suppression is on instead.",
})

/** A camera or a screen share that did not start: what happened, and what to do about it. */
const mediaFailedToast = (media: VoiceMedia, reason: MediaFailure) =>
	Match.value(media).pipe(
		Match.when("camera", () =>
			Match.value(reason).pipe(
				Match.when("denied", () => ({
					title: "Camera access is blocked",
					description: "Allow the camera for this site in your browser, then try again.",
				})),
				Match.when("missing", () => ({
					title: "No camera found",
					description: "Connect one, then try again.",
				})),
				Match.when("failed", () => ({
					title: "Couldn't turn the camera on",
					description: "Another app may be using it. Close it, then try again.",
				})),
				Match.exhaustive,
			),
		),
		Match.when("screen", () =>
			Match.value(reason).pipe(
				// Refused before any picker: the system's own permission, not this site's.
				Match.when("denied", () => ({
					title: "Screen sharing is blocked",
					description:
						"Allow your browser to record the screen in your system's privacy settings, then try again.",
				})),
				Match.whenOr("missing", "failed", () => ({
					title: "Couldn't share your screen",
					description: "Try again, or pick another window.",
				})),
				Match.exhaustive,
			),
		),
		Match.exhaustive,
	)

/** The user in their own call; undefined until the session has said who is in it. */
export const selfOf = (call: Pick<Call, "peers">): VoicePeer | undefined =>
	call.peers.find((peer) => peer.isSelf)

/** The gate would not run, by the mode it was for. */
const inputToast = (mode: InputMode) =>
	Match.value(mode).pipe(
		Match.when("pushToTalk", () => ({
			title: "Push to talk couldn't start",
			description: "Your microphone is muted. Switch to voice activity to talk.",
		})),
		Match.when("voice", () => ({
			title: "Input sensitivity couldn't start",
			description: "Your microphone sends everything, as with automatic sensitivity.",
		})),
		Match.exhaustive,
	)

/** The call as a page outside it shows it; null without one. */
export const glanceOf = (model: Pick<VoiceCallModel, "call">): VoiceCallGlance | null =>
	model.call === null
		? null
		: {
				channelId: model.call.channelId,
				name: model.call.name,
				phase: model.call.phase,
				people: model.call.peers.length,
			}

const sameGlance = (a: VoiceCallGlance | null, b: VoiceCallGlance | null) =>
	a === b ||
	(a !== null &&
		b !== null &&
		a.channelId === b.channelId &&
		a.name === b.name &&
		a.phase === b.phase &&
		a.people === b.people)

/** How loud each peer plays, by peer: what a session starts from, before anyone is heard. */
const peerVolumesOf = (model: VoiceCallModel): Readonly<Record<string, number>> =>
	Object.fromEntries(
		Object.entries(model.peerSettings).map(([peerId, setting]) => [peerId, playedVolume(setting)]),
	)

/**
 * The mic and the deafen, in the order the session takes them. Deafening, the mic goes first: the
 * deafen waits for a mic that is off (`protocol.ts`). Undeafening, the deafen goes first, so a mic
 * that then fails to open is reported by a session that is no longer deafened.
 */
const micControls = (model: VoiceCallModel): ReadonlyArray<VoiceControl> => {
	const mic = VoiceControl.cases.SetMuted.make({ muted: isMicOff(model) })
	const deafen = VoiceControl.cases.SetDeafened.make({ deafened: model.isDeafened })
	return model.isDeafened ? [mic, deafen] : [deafen, mic]
}

/** When the open mic sends, as the session takes it. */
const inputOf = (model: Pick<VoiceCallModel, "inputMode" | "sensitivity">): VoiceInput => ({
	mode: model.inputMode,
	sensitivity: model.sensitivity,
})

/** What is kept for the next page. */
const settingsOf = (model: VoiceCallModel): VoiceSettings => ({
	noise: model.noise,
	inputMode: model.inputMode,
	sensitivity: model.sensitivity,
	talkKey: model.talkKey,
})

/**
 * What cleans the mic on this call: the choice as this call's server takes it (`noiseWanted`: Krisp
 * is Hazel's own filter where Krisp cannot run), or the browser's own while the filter asked for is
 * not running.
 */
export const noiseInUse = (
	model: Pick<VoiceCallShared, "noise" | "noiseFallback">,
	canKrisp: boolean,
): NoiseMode => {
	const wanted = noiseWanted(model.noise, canKrisp)
	return isFilter(wanted) && model.noiseFallback !== null ? "standard" : wanted
}

/** Everything a session that connected (or is back after a reconnect) is told again. */
const syncControls = (model: VoiceCallModel): ReadonlyArray<VoiceControl> => [
	// The gate before the mic: a mic that opens now opens behind it.
	VoiceControl.cases.SetInput.make({ input: inputOf(model) }),
	VoiceControl.cases.SetTalking.make({ talking: model.isTalking }),
	...micControls(model),
	VoiceControl.cases.SetNoise.make({ mode: model.noise, retry: false }),
	// Devices picked while joining or reconnecting reach the session once it runs.
	VoiceControl.cases.SetInputDevice.make({ deviceId: model.inputId }),
	VoiceControl.cases.SetOutputDevice.make({ deviceId: model.outputId }),
	VoiceControl.cases.SetCameraDevice.make({ deviceId: model.cameraId }),
	...Object.entries(peerVolumesOf(model)).map(([peerId, volume]) =>
		VoiceControl.cases.SetPeerVolume.make({ peerId, volume }),
	),
	VoiceControl.cases.SetSampling.make({ enabled: isSampling(model) }),
]

/** Who came and who went between two readings of the call, other than the user. */
const arrivalCue = (before: ReadonlyArray<VoicePeer>, after: ReadonlyArray<VoicePeer>): VoiceCue | null => {
	const others = (peers: ReadonlyArray<VoicePeer>) =>
		new Set(peers.filter((peer) => !peer.isSelf).map((peer) => peer.id))
	const was = others(before)
	const now = others(after)
	if (Array.from(now).some((id) => !was.has(id))) return "peerJoined"
	if (Array.from(was).some((id) => !now.has(id))) return "peerLeft"
	return null
}

export const VoiceCallProps = Schema.Struct({
	/** The organization on screen: a joined channel's page is under it. */
	orgSlug: Schema.String,
	/** The app's sound settings: off plays no cue, the volume scales them. */
	soundEnabled: Schema.Boolean,
	soundVolume: Schema.Finite,
})
export type VoiceCallProps = typeof VoiceCallProps.Type

/** The Commands the call issues: each settles into one of its Messages, or into nothing. */
export type VoiceCallCommand = Command.Command<
	VoiceCallMessage | Component.Noop,
	FetchVoiceCredentials | SendVoiceControls | PlayVoiceCue | SaveVoiceSettings | ShowToast
>

/** A Message's result: the next Model and the Commands to run. */
export interface Next {
	readonly model: VoiceCallModel
	readonly commands: ReadonlyArray<VoiceCallCommand>
}

export const initialModel: VoiceCallModel = {
	call: null,
	sessions: 0,
	isMuted: false,
	isDeafened: false,
	isStageOpen: false,
	peerSettings: {},
	inputId: null,
	outputId: null,
	cameraId: null,
	// The best each place has: Krisp on LiveKit Cloud, Hazel's own filter elsewhere (`noiseWanted`).
	noise: "krisp",
	noiseFallback: null,
	hasToldNoise: false,
	hasToldInput: false,
	inputMode: "voice",
	sensitivity: null,
	talkKey: "ControlRight",
	isTalking: false,
	statsFor: [],
}

/** The sensitivity a mic gets when automatic is turned off: above a quiet room, below a voice. */
export const DEFAULT_SENSITIVITY = 0.4

const none: ReadonlyArray<VoiceCallCommand> = []

/**
 * The call's decisions: what a Message makes of the Model, and what the running session is told.
 * Plain data in and out, so they are tested without a component (`VoiceCall.test.ts`).
 */
export const update = (model: VoiceCallModel, message: VoiceCallMessage, props: VoiceCallProps): Next => {
	const call = model.call
	const unchanged: Next = { model, commands: none }
	const cue = (name: VoiceCue): ReadonlyArray<VoiceCallCommand> =>
		props.soundEnabled ? [PlayVoiceCue.make({ cue: name, volume: props.soundVolume })] : none
	/** To the session, which hears nothing until it has connected (it is told everything then). */
	const send = (...controls: ReadonlyArray<VoiceControl>): ReadonlyArray<VoiceCallCommand> =>
		call?.phase === "Connected" && controls.length > 0 ? [SendVoiceControls.make({ controls })] : none
	/** `next`, telling the session when what it should sample changed. */
	const sampled = (next: VoiceCallModel): Next => {
		const enabled = isSampling(next)
		if (enabled === isSampling(model)) return { model: next, commands: none }
		// A reading nobody watches goes stale: the next watcher starts from none.
		const cleared =
			enabled || next.call === null ? next : { ...next, call: { ...next.call, stats: null } }
		return { model: cleared, commands: send(VoiceControl.cases.SetSampling.make({ enabled })) }
	}
	const join = (target: { channelId: ChannelId; name: string }): Next => {
		const next = model.sessions + 1
		return {
			model: {
				...model,
				sessions: next,
				// A new call tries its noise filter again, and starts with no key down.
				noiseFallback: null,
				isTalking: false,
				call: {
					session: next,
					channelId: target.channelId,
					name: target.name,
					// Linked from where it was joined: the organization on screen may be another later.
					href: hrefOf(
						AppRoute.ChatChannel({ orgSlug: props.orgSlug, channelId: target.channelId }),
					),
					phase: "Joining",
					credentials: null,
					quality: "unknown",
					peers: [],
					stats: null,
					isAudioBlocked: false,
				},
			},
			commands: [FetchVoiceCredentials.make({ session: next, channelId: target.channelId })],
		}
	}
	const left = (...commands: ReadonlyArray<VoiceCallCommand>): Next => ({
		model: { ...model, call: null, isStageOpen: false, noiseFallback: null, isTalking: false },
		commands,
	})
	/** `next`, a setting changed: kept for the next page, and the session is told `controls`. */
	const configured = (next: VoiceCallModel, ...controls: ReadonlyArray<VoiceControl>): Next => ({
		model: next,
		commands: [...send(...controls), SaveVoiceSettings.make({ settings: settingsOf(next) })],
	})
	/** `next` with the key up once its mic is off: a muted mic is not talking. */
	const quieted = (next: VoiceCallModel): VoiceCallModel =>
		next.isTalking && isMicOff(next) ? { ...next, isTalking: false } : next
	const talkControl = (next: VoiceCallModel): ReadonlyArray<VoiceControl> =>
		next.isTalking === model.isTalking
			? []
			: [VoiceControl.cases.SetTalking.make({ talking: next.isTalking })]
	const withPeerSetting = (peerId: string, setting: PeerSetting): Next => ({
		model: { ...model, peerSettings: { ...model.peerSettings, [peerId]: setting } },
		commands: send(VoiceControl.cases.SetPeerVolume.make({ peerId, volume: playedVolume(setting) })),
	})

	return VoiceCallMessage.match(message, {
		RequestedJoin: (target) =>
			// Asked for the call it is already in: show it.
			call !== null && call.channelId === target.channelId
				? sampled({ ...model, isStageOpen: true })
				: join(target),
		SucceededCredentials: ({ session: id, credentials }) =>
			call?.session !== id
				? unchanged
				: { model: { ...model, call: { ...call, credentials } }, commands: none },
		FailedJoin: ({ session: id, reason, detail }) =>
			call?.session !== id
				? unchanged
				: left(ShowToast.make({ toast: { intent: "error", ...failureToast(reason, detail) } })),
		ReceivedEvent: ({ session: id, event }) => {
			if (call === null || call.session !== id) return unchanged
			return Match.valueTags(event, {
				Connected: ({ peers }): Next => ({
					model: { ...model, call: { ...call, phase: "Connected", peers } },
					commands: [
						SendVoiceControls.make({ controls: syncControls(model) }),
						// Back after a reconnect is no arrival.
						...(call.phase === "Joining" ? cue("joined") : none),
					],
				}),
				ChangedPeers: ({ peers }): Next => {
					const self = peers.find((peer) => peer.isSelf)
					const arrival = arrivalCue(call.peers, peers)
					return {
						model: {
							...model,
							// The SDK's word on the mic (a mic it could not open stays off); while
							// deafened the mic is off whatever the switch says, so the switch keeps its own.
							isMuted: model.isDeafened || self === undefined ? model.isMuted : self.isMuted,
							call: { ...call, peers },
						},
						commands: arrival === null ? none : cue(arrival),
					}
				},
				// The talk key is only heard while connected, so a reconnect would lose its release: it is
				// let go here, and the `Connected` after it sends the mic closed, not still held.
				Reconnecting: (): Next => ({
					model: { ...model, isTalking: false, call: { ...call, phase: "Reconnecting" } },
					commands: none,
				}),
				// Not the user's doing (leaving is `PressedLeave`): LiveKit closed it, or the network did.
				Ended: () =>
					left(
						ShowToast.make({
							toast: {
								intent: "info",
								title: "The call ended",
								description: "The connection closed. Join again from the channel.",
							},
						}),
						...cue("left"),
					),
				ChangedQuality: ({ quality }): Next => ({
					model: { ...model, call: { ...call, quality } },
					commands: none,
				}),
				SampledStats: ({ stats }): Next =>
					isSampling(model)
						? { model: { ...model, call: { ...call, stats } }, commands: none }
						: unchanged,
				// The switches go back to what the SDK has: a mic that did not close is shown open,
				// and the deafen that went with it is off. As with `ChangedPeers`, the user's own
				// mic switch is kept while the SDK is deafened.
				ControlFailed: ({ control, isMuted, isDeafened }): Next => ({
					model: { ...model, isMuted: isDeafened ? model.isMuted : isMuted, isDeafened },
					commands: [ShowToast.make({ toast: { intent: "error", ...controlToast(control) } })],
				}),
				ChangedPlayback: ({ isBlocked }): Next => ({
					model: { ...model, call: { ...call, isAudioBlocked: isBlocked } },
					commands: none,
				}),
				// The choice stays (the next call tries again); the settings show what runs. A browser
				// that cannot run the filter is no news: the settings say so. A failure is said once.
				NoiseUnavailable: ({ filter, reason }): Next => {
					const tells = reason === "failed" && !model.hasToldNoise
					return {
						model: { ...model, noiseFallback: reason, hasToldNoise: model.hasToldNoise || tells },
						commands: tells
							? [ShowToast.make({ toast: { intent: "info", ...noiseToast(filter) } })]
							: none,
					}
				},
				// Nothing holds the mic's sound back. Push to talk was muted by the session, so it is
				// shown muted; voice activity sends everything, which is automatic sensitivity.
				InputUnavailable: ({ isMuted }): Next => ({
					model:
						model.inputMode === "pushToTalk"
							? {
									...model,
									hasToldInput: true,
									isMuted: model.isDeafened ? model.isMuted : isMuted,
									isTalking: false,
								}
							: { ...model, sensitivity: null, hasToldInput: true },
					// Followed every time (the settings fall back to automatic), said once.
					commands: model.hasToldInput
						? none
						: [ShowToast.make({ toast: { intent: "error", ...inputToast(model.inputMode) } })],
				}),
				// Nothing to put back: the camera and the share are shown from what the people carry.
				MediaFailed: ({ media, reason }): Next => ({
					model,
					commands: [
						ShowToast.make({ toast: { intent: "error", ...mediaFailedToast(media, reason) } }),
					],
				}),
			})
		},
		PressedMute: () => {
			if (call?.phase !== "Connected") return unchanged
			// Unmuting while deafened means "I want to talk": it ends the deafen too.
			const next = quieted(
				model.isDeafened
					? { ...model, isMuted: false, isDeafened: false }
					: { ...model, isMuted: !model.isMuted },
			)
			return {
				model: next,
				// Just the mic, unless a deafen ends with it.
				commands: send(
					...talkControl(next),
					...(model.isDeafened
						? micControls(next)
						: [VoiceControl.cases.SetMuted.make({ muted: isMicOff(next) })]),
				),
			}
		},
		PressedDeafen: () => {
			if (call?.phase !== "Connected") return unchanged
			const next = quieted({ ...model, isDeafened: !model.isDeafened })
			return {
				model: next,
				commands: send(...talkControl(next), ...micControls(next)),
			}
		},
		PressedLeave: () => (call === null ? unchanged : left(...cue("left"))),
		// The session's own word decides which way a press goes, so a camera that never started
		// (refused) is asked for again, not "turned off".
		PressedCamera: () =>
			call?.phase !== "Connected"
				? unchanged
				: {
						model,
						commands: send(
							VoiceControl.cases.SetCamera.make({ enabled: selfOf(call)?.cameraTrack == null }),
						),
					},
		PressedScreenShare: () =>
			call?.phase !== "Connected"
				? unchanged
				: {
						model,
						commands: send(
							VoiceControl.cases.SetScreenShare.make({
								enabled: selfOf(call)?.screenTrack == null,
							}),
						),
					},
		RequestedStage: ({ channelId }) =>
			call === null || call.channelId !== channelId
				? unchanged
				: sampled({ ...model, isStageOpen: true }),
		OpenedStage: () => (call === null ? unchanged : sampled({ ...model, isStageOpen: true })),
		// Asked of a view that is not open (Escape with the call minimised): nothing changes.
		ClosedStage: () => (model.isStageOpen ? sampled({ ...model, isStageOpen: false }) : unchanged),
		ChangedDemand: ({ statsFor }) => sampled({ ...model, statsFor }),
		ChangedPeerVolume: ({ peerId, volume }) =>
			// Moving the slider is asking to hear them: it lifts a mute.
			withPeerSetting(peerId, {
				volume: Math.min(MAX_PEER_VOLUME, Math.max(0, volume)),
				isMuted: false,
			}),
		ToggledPeerMute: ({ peerId }) => {
			const current = settingOf(model.peerSettings, peerId)
			return withPeerSetting(peerId, { ...current, isMuted: !current.isMuted })
		},
		PickedInput: ({ deviceId }) => ({
			model: { ...model, inputId: deviceId },
			commands: send(VoiceControl.cases.SetInputDevice.make({ deviceId })),
		}),
		PickedCamera: ({ deviceId }) => ({
			model: { ...model, cameraId: deviceId },
			commands: send(VoiceControl.cases.SetCameraDevice.make({ deviceId })),
		}),
		PickedOutput: ({ deviceId }) => ({
			model: { ...model, outputId: deviceId },
			commands: send(VoiceControl.cases.SetOutputDevice.make({ deviceId })),
		}),
		// Picking a filter again after it failed asks the session to try again.
		PickedNoise: ({ mode }) =>
			configured(
				{ ...model, noise: mode, noiseFallback: null },
				VoiceControl.cases.SetNoise.make({ mode, retry: true }),
			),
		PickedInputMode: ({ mode }) => {
			if (mode === model.inputMode) return unchanged
			// Another mode starts with no key down.
			const next = { ...model, inputMode: mode, isTalking: false }
			return configured(
				next,
				VoiceControl.cases.SetInput.make({ input: inputOf(next) }),
				VoiceControl.cases.SetTalking.make({ talking: false }),
			)
		},
		ChangedSensitivity: ({ sensitivity }) => {
			const next = {
				...model,
				sensitivity: sensitivity === null ? null : Math.min(1, Math.max(0, sensitivity)),
			}
			return configured(next, VoiceControl.cases.SetInput.make({ input: inputOf(next) }))
		},
		// The old key may be down: with another key bound, its release would never be heard.
		PickedTalkKey: ({ code }) => {
			const next = { ...model, talkKey: code, isTalking: false }
			return configured(next, ...talkControl(next))
		},
		// The key opens a mic that is on, in a call that is connected: muted is muted.
		PressedTalk: () => {
			if (call?.phase !== "Connected" || model.inputMode !== "pushToTalk") return unchanged
			if (model.isTalking || isMicOff(model)) return unchanged
			return {
				model: { ...model, isTalking: true },
				commands: send(VoiceControl.cases.SetTalking.make({ talking: true })),
			}
		},
		ReleasedTalk: () =>
			model.isTalking
				? {
						model: { ...model, isTalking: false },
						commands: send(VoiceControl.cases.SetTalking.make({ talking: false })),
					}
				: unchanged,
	})
}

export const VoiceCall = Hazel.component({
	name: "VoiceCall",
	props: VoiceCallProps,
	model: VoiceCallModel,
	message: VoiceCallMessage,
	shares: {
		value: ({ model }): VoiceCallShared => ({
			call: model.call,
			isMuted: model.isMuted,
			isDeafened: model.isDeafened,
			isStageOpen: model.isStageOpen,
			peerSettings: model.peerSettings,
			inputId: model.inputId,
			outputId: model.outputId,
			cameraId: model.cameraId,
			noise: model.noise,
			noiseFallback: model.noiseFallback,
			inputMode: model.inputMode,
			sensitivity: model.sensitivity,
			talkKey: model.talkKey,
			isTalking: model.isTalking,
		}),
		schema: VoiceCallShared,
		receives: [
			"PressedMute",
			"PressedDeafen",
			"PressedLeave",
			"PressedCamera",
			"PressedScreenShare",
			"OpenedStage",
			"ClosedStage",
			"ChangedPeerVolume",
			"ToggledPeerMute",
			"PickedInput",
			"PickedOutput",
			"PickedCamera",
			"PickedNoise",
			"PickedInputMode",
			"ChangedSensitivity",
			"PickedTalkKey",
		],
		collects: {
			schema: VoiceCallReport,
			onChange: (reports) =>
				VoiceCallMessage.ChangedDemand({
					statsFor: reports.flatMap((report) =>
						report.statsFor === null ? [] : [report.statsFor],
					),
				}),
		},
	},
	// A reload cannot bring a call back: its session is gone with the page.
	restore: false,
}).make({
	// The mic's settings are this browser's, from the last page.
	init: () => ({ ...initialModel, ...loadVoiceSettings() }),
	update: ($, message) => {
		const next = update($.model, message, $.props)
		if (next.model === $.model && next.commands.length === 0) return $.model
		// What a page outside the call shows of it (a header's "In call") follows every change.
		const glance = glanceOf(next.model)
		return sameGlance(glance, glanceOf($.model))
			? $.set(next.model).run(...next.commands)
			: $.set(next.model).run(...next.commands, ReportVoicePresence.make({ call: glance }))
	},
	subscriptions: ({ model }) => {
		const call = model.call
		const credentials = call?.credentials ?? null
		// How the session starts, read when it does: a muted or deafened join never opens up first.
		const start: VoiceStart = {
			muted: isMicOff(model),
			deafened: model.isDeafened,
			inputId: model.inputId,
			outputId: model.outputId,
			cameraId: model.cameraId,
			peerVolumes: peerVolumesOf(model),
			noise: model.noise,
			input: inputOf(model),
		}
		const announced = announcedChannelOf(call)
		// The key is listened for only while it can open a mic: a connected call, in push to talk.
		const talkKey = call?.phase === "Connected" && model.inputMode === "pushToTalk" ? model.talkKey : ""

		return [
			Subscription.make("joinRequests", [], () =>
				eventsOf("AppRequest").pipe(
					Stream.map(({ request }) => request),
					Stream.filter((request) => request._tag === "JoinVoice"),
					Stream.map(({ channelId, name }) => VoiceCallMessage.RequestedJoin({ channelId, name })),
				),
			),
			Subscription.make("stageRequests", [], () =>
				eventsOf("AppRequest").pipe(
					Stream.map(({ request }) => request),
					Stream.filter((request) => request._tag === "ShowVoiceCall"),
					Stream.map(({ channelId }) => VoiceCallMessage.RequestedStage({ channelId })),
				),
			),
			// Emits nothing: when the call's owner goes (signing out), what it last reported of the
			// call goes with it, so no header is left saying "In call".
			Subscription.make("presence", [], () =>
				Stream.never.pipe(Stream.ensuring(Effect.sync(() => setVoicePresence(null)))),
			),
			// Runs while the call has credentials; a new session (or none) ends the old one.
			Subscription.make(
				"session",
				[call === null || credentials === null ? -1 : call.session],
				([id]) =>
					id === -1 || credentials === null
						? Stream.empty
						: Stream.unwrap(
								Effect.map(Effect.service(CallMedia), (media) =>
									media.session(credentials, start),
								),
							).pipe(
								Stream.map((event) => VoiceCallMessage.ReceivedEvent({ session: id, event })),
								Stream.catchTag("CallJoinError", (error) =>
									Stream.make(
										VoiceCallMessage.FailedJoin({
											session: id,
											reason: joinFailureOf(error.reason),
											detail: error.message,
										}),
									),
								),
							),
			),
			Subscription.make("pushToTalk", [talkKey], ([key]) =>
				key === ""
					? Stream.empty
					: talkSignals(key).pipe(
							Stream.map((signal) =>
								signal === "press"
									? VoiceCallMessage.PressedTalk()
									: VoiceCallMessage.ReleasedTalk(),
							),
						),
			),
			// Everyone's sidebar shows who is in this call (`announce.ts`): the server is told while
			// this call is connected.
			Subscription.make("announce", [announced ?? ""], () =>
				announced === null
					? Stream.empty
					: Stream.unwrap(
							Effect.map(Effect.service(VoiceAnnouncer), (sender) =>
								announce(sender, announced),
							),
						),
			),
		]
	},
	parts: () => ({}),
})

/** The call's Commands, on the app's RPC client, and the media its surfaces run on (LiveKit's). */
export const voiceCallLayer = Layer.mergeAll(
	VoiceAnnouncer.layer,
	FetchVoiceCredentials.layer,
	SendVoiceControls.layer,
	SaveVoiceSettings.layer,
	PlayVoiceCue.layer,
	ReportVoicePresence.layer,
).pipe(Layer.provideMerge(liveKitMediaLayer))
