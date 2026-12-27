import type { Command as UiCommand } from "@effect/ui"
import type { VoiceCredentials } from "@hazel/domain/rpc"
import { ShowToast } from "../app/requests"
import { ChannelId } from "@hazel/schema"
import { describe, expect, test } from "vitest"
import { Command, given, message, model as inspect, story } from "../test/story"
import type { VoiceControl, VoiceEvent, VoicePeer, VoiceStats } from "./protocol"
import type { VoiceSettings } from "./settings"
import { FetchVoiceCredentials, PlayVoiceCue, SaveVoiceSettings, SendVoiceControls } from "./call-commands"
import {
	settingMessage,
	settingOf,
	VoiceCallMessage as M,
	type VoiceCallMessage,
	type VoiceCallModel,
} from "./call-state"
import { failureToast, joinFailureOf } from "./call-toasts"
import { glanceOf, initialModel, noiseInUse, update, type VoiceCallProps } from "./VoiceCall"

/** The call's decisions: what a press changes, and what the running session is told. */

const channelId = ChannelId.make("00000000-0000-4000-8000-000000000001")
const otherChannelId = ChannelId.make("00000000-0000-4000-8000-000000000002")
const props: VoiceCallProps = { orgSlug: "hazel", soundEnabled: true, soundVolume: 0.5, routeKey: "general" }
const credentials: VoiceCredentials = { url: "wss://fixture", token: "t", roomName: "r" }

/** The reducer harness's steps (`test/story.ts`), at the call's Model and Messages. */
const on = (sent: VoiceCallMessage) => message<VoiceCallModel, VoiceCallMessage>(sent)
type Step = ReturnType<typeof on>
/** A Command as the harness compares it: by name and args. */
interface Issued {
	readonly name: string
	readonly args?: unknown
}
type Definition = Parameters<typeof UiCommand.nameOf>[0]
const issued = (...commands: ReadonlyArray<Issued>): Step => Command.expectExact(...commands)
const quiet: Step = Command.expectNone()
/** A look at the Model between two steps. */
const model_ = (check: (model: VoiceCallModel) => void): Step =>
	inspect<VoiceCallModel, VoiceCallMessage>(check)
const answered = (definition: Definition, result: VoiceCallMessage): Step =>
	Command.resolve(definition, result)
const done = (definition: Definition): Step => Command.complete(definition)

/** The steps from a fresh call, on `as` props; the Model they end on. */
const run = (steps: ReadonlyArray<Step>, as: VoiceCallProps = props): VoiceCallModel =>
	story<VoiceCallModel, VoiceCallMessage>(
		(model, sent) => update(model, sent, as),
		given(initialModel),
		...steps,
	)

const peer = (id: string, state: Partial<VoicePeer> = {}): VoicePeer => ({
	id,
	name: id,
	avatarUrl: null,
	isSelf: false,
	isMuted: false,
	isDeafened: false,
	isSpeaking: false,
	cameraTrack: null,
	screenTrack: null,
	...state,
})
const ada = peer("ada", { isSelf: true })
const grace = peer("grace")

const reading: VoiceStats = {
	rttMs: 20,
	jitterMs: 2,
	lossInPercent: 0,
	lossOutPercent: 0,
	bitrateOutKbps: 32,
	bitrateInKbps: 30,
	codec: null,
	route: null,
}

const controls = (...asked: ReadonlyArray<VoiceControl>) => SendVoiceControls.make({ controls: asked })
const cue = (name: Parameters<typeof PlayVoiceCue.make>[0]["cue"]) =>
	PlayVoiceCue.make({ cue: name, volume: props.soundVolume })

/**
 * The gate as a fresh call sets it (voice activity, automatic: open), and Hazel's own noise filter,
 * not asked for again.
 */
const GATE: ReadonlyArray<VoiceControl> = [
	{ _tag: "SetInput", input: { mode: "voice", sensitivity: null } },
	{ _tag: "SetTalking", talking: false },
]
const NOISE: VoiceControl = { _tag: "SetNoise", mode: "krisp", retry: false }

/** What a fresh call tells the session once it connects: nothing off, nothing watched. */
const SYNCED: ReadonlyArray<VoiceControl> = [
	...GATE,
	{ _tag: "SetDeafened", deafened: false },
	{ _tag: "SetMuted", muted: false },
	NOISE,
	{ _tag: "SetInputDevice", deviceId: null },
	{ _tag: "SetOutputDevice", deviceId: null },
	{ _tag: "SetCameraDevice", deviceId: null },
	{ _tag: "SetSampling", enabled: false },
]

/** Asked to join `general`: `voice.join` is out. */
const joining: ReadonlyArray<Step> = [
	on(M.RequestedJoin({ channelId, name: "general" })),
	issued(FetchVoiceCredentials.make({ session: 1, channelId })),
]

/** In the call with Grace: the session heard the call's wishes and the join sounded. */
const connected: ReadonlyArray<Step> = [
	...joining,
	answered(FetchVoiceCredentials, M.SucceededCredentials({ session: 1, credentials })),
	on(M.ReceivedEvent({ session: 1, event: { _tag: "Connected", peers: [ada, grace] } })),
	issued(controls(...SYNCED), cue("joined")),
	done(SendVoiceControls),
	done(PlayVoiceCue),
]

const event = (session: number, payload: VoiceEvent) => on(M.ReceivedEvent({ session, event: payload }))
/** The session was asked exactly this. */
const sent = (...asked: ReadonlyArray<VoiceControl>) => issued(controls(...asked))
const heard = done(SendVoiceControls)

describe("joining", () => {
	test("asks for the call's credentials and waits, named for the channel and linked to its page", () => {
		expect(run(joining).call).toMatchObject({
			session: 1,
			name: "general",
			href: `/hazel/chat/${channelId}`,
			phase: "Joining",
			credentials: null,
		})
	})

	test("connects, tells the session what it wants, and sounds the join", () => {
		expect(run(connected).call).toMatchObject({ phase: "Connected", peers: [ada, grace] })
	})

	test("back after a reconnect is no arrival: the session is told again, without the sound", () => {
		run([
			...connected,
			event(1, { _tag: "Reconnecting" }),
			event(1, { _tag: "Connected", peers: [ada] }),
			sent(...SYNCED),
		])
	})

	test("a join where voice is not set up ends the call with a toast saying so", () => {
		const model = run([
			...joining,
			answered(
				FetchVoiceCredentials,
				M.FailedJoin({ session: 1, reason: "NotConfigured", detail: "" }),
			),
			issued(
				ShowToast.make({
					toast: {
						intent: "error",
						title: "Voice calls aren't set up here",
						description: "This server has no LiveKit keys.",
					},
				}),
			),
		])
		expect(model.call).toBeNull()
	})

	test("an answer for a call that was replaced is dropped", () => {
		const model = run([
			...joining,
			answered(FetchVoiceCredentials, M.SucceededCredentials({ session: 1, credentials })),
			on(M.RequestedJoin({ channelId: otherChannelId, name: "design" })),
			issued(FetchVoiceCredentials.make({ session: 2, channelId: otherChannelId })),
			event(1, { _tag: "Connected", peers: [ada] }),
		])
		expect(model.call).toMatchObject({ session: 2, name: "design", phase: "Joining" })
	})

	test("asked for the call it is already in, it opens the call view and starts reading the connection", () => {
		const model = run([
			...connected,
			on(M.RequestedJoin({ channelId, name: "general" })),
			sent({ _tag: "SetSampling", enabled: true }),
		])
		expect(model.isStageOpen).toBe(true)
		expect(model.sessions).toBe(1)
	})
})

describe("joining another channel's call", () => {
	test("replaces this one, keeping the mic, deafen and volumes", () => {
		const moved: ReadonlyArray<Step> = [
			...connected,
			on(M.PressedMute()),
			sent({ _tag: "SetMuted", muted: true }),
			heard,
			on(M.ChangedPeerVolume({ peerId: "grace", volume: 0.5 })),
			sent({ _tag: "SetPeerVolume", peerId: "grace", volume: 0.5 }),
			heard,
			on(M.RequestedJoin({ channelId: otherChannelId, name: "design" })),
			issued(FetchVoiceCredentials.make({ session: 2, channelId: otherChannelId })),
		]
		const model = run(moved)
		expect(model.call).toMatchObject({
			session: 2,
			name: "design",
			href: `/hazel/chat/${otherChannelId}`,
			phase: "Joining",
			peers: [],
		})
		expect(model.isMuted).toBe(true)

		// The new session starts muted, and hears the kept volume once it connects.
		run([
			...moved,
			answered(FetchVoiceCredentials, M.SucceededCredentials({ session: 2, credentials })),
			event(2, { _tag: "Connected", peers: [{ ...ada, isMuted: true }] }),
			issued(
				controls(
					...GATE,
					{ _tag: "SetDeafened", deafened: false },
					{ _tag: "SetMuted", muted: true },
					NOISE,
					{ _tag: "SetInputDevice", deviceId: null },
					{ _tag: "SetOutputDevice", deviceId: null },
					{ _tag: "SetCameraDevice", deviceId: null },
					{ _tag: "SetPeerVolume", peerId: "grace", volume: 0.5 },
					{ _tag: "SetSampling", enabled: false },
				),
				cue("joined"),
			),
		])
	})
})

describe("blocked playback", () => {
	test("is shown while the browser holds the sound back, and cleared once it plays", () => {
		const blocked = [...connected, event(1, { _tag: "ChangedPlayback", isBlocked: true }), quiet]
		expect(run(blocked).call?.isAudioBlocked).toBe(true)
		expect(
			run([...blocked, event(1, { _tag: "ChangedPlayback", isBlocked: false })]).call?.isAudioBlocked,
		).toBe(false)
	})
})

const MUTE_FAILED = {
	title: "Couldn't mute",
	description: "Your microphone is still on. Try again, or leave the call.",
}
const UNMUTE_FAILED = {
	title: "Couldn't unmute",
	description: "Check that this site may use your microphone.",
}
const failed = (said: { readonly title: string; readonly description: string }) =>
	ShowToast.make({ toast: { intent: "error", ...said } })

describe("the mic and deafen", () => {
	test("nothing is pressed while the call is still connecting", () => {
		expect(run([...joining, on(M.PressedMute()), on(M.PressedDeafen())])).toMatchObject({
			isMuted: false,
			isDeafened: false,
		})
	})

	test("deafen closes the sound and the mic together, and undeafen gives the mic back", () => {
		const deafened: ReadonlyArray<Step> = [
			...connected,
			on(M.PressedDeafen()),
			sent({ _tag: "SetMuted", muted: true }, { _tag: "SetDeafened", deafened: true }),
			heard,
		]
		// The user's own mic switch is untouched: it is the deafen that holds the mic off.
		expect(run(deafened)).toMatchObject({ isMuted: false, isDeafened: true })
		run([
			...deafened,
			on(M.PressedDeafen()),
			sent({ _tag: "SetDeafened", deafened: false }, { _tag: "SetMuted", muted: false }),
		])
	})

	test("a mic muted before deafening stays muted after", () => {
		const model = run([
			...connected,
			on(M.PressedMute()),
			sent({ _tag: "SetMuted", muted: true }),
			heard,
			on(M.PressedDeafen()),
			sent({ _tag: "SetMuted", muted: true }, { _tag: "SetDeafened", deafened: true }),
			heard,
			on(M.PressedDeafen()),
			sent({ _tag: "SetDeafened", deafened: false }, { _tag: "SetMuted", muted: true }),
		])
		expect(model).toMatchObject({ isMuted: true, isDeafened: false })
	})

	test("unmuting while deafened ends the deafen too", () => {
		const model = run([
			...connected,
			on(M.PressedDeafen()),
			sent({ _tag: "SetMuted", muted: true }, { _tag: "SetDeafened", deafened: true }),
			heard,
			on(M.PressedMute()),
			sent({ _tag: "SetDeafened", deafened: false }, { _tag: "SetMuted", muted: false }),
		])
		expect(model).toMatchObject({ isMuted: false, isDeafened: false })
	})

	test("back from a reconnect while deafened, the session hears the mic before the deafen", () => {
		run([
			...connected,
			on(M.PressedDeafen()),
			sent({ _tag: "SetMuted", muted: true }, { _tag: "SetDeafened", deafened: true }),
			heard,
			event(1, { _tag: "Reconnecting" }),
			event(1, { _tag: "Connected", peers: [ada] }),
			sent(
				...GATE,
				{ _tag: "SetMuted", muted: true },
				{ _tag: "SetDeafened", deafened: true },
				NOISE,
				{ _tag: "SetInputDevice", deviceId: null },
				{ _tag: "SetOutputDevice", deviceId: null },
				{ _tag: "SetCameraDevice", deviceId: null },
				{ _tag: "SetSampling", enabled: false },
			),
		])
	})

	test("a mute the SDK refused is not shown as muted: the switch goes back and says so", () => {
		const model = run([
			...connected,
			on(M.PressedMute()),
			sent({ _tag: "SetMuted", muted: true }),
			heard,
			event(1, { _tag: "ControlFailed", control: "mute", isMuted: false, isDeafened: false }),
			issued(failed(MUTE_FAILED)),
		])
		expect(model).toMatchObject({ isMuted: false, isDeafened: false })
	})

	test("a deafen whose mute failed is taken back with it: the mic is sent first, and is still on", () => {
		const model = run([
			...connected,
			on(M.PressedDeafen()),
			sent({ _tag: "SetMuted", muted: true }, { _tag: "SetDeafened", deafened: true }),
			heard,
			event(1, { _tag: "ControlFailed", control: "mute", isMuted: false, isDeafened: false }),
			issued(failed(MUTE_FAILED)),
		])
		expect(model).toMatchObject({ isMuted: false, isDeafened: false })
	})

	test("a mic that would not open stays shown as off", () => {
		const model = run([
			...connected,
			on(M.PressedMute()),
			sent({ _tag: "SetMuted", muted: true }),
			heard,
			event(1, { _tag: "ChangedPeers", peers: [{ ...ada, isMuted: true }, grace] }),
			on(M.PressedMute()),
			sent({ _tag: "SetMuted", muted: false }),
			heard,
			event(1, { _tag: "ControlFailed", control: "unmute", isMuted: true, isDeafened: false }),
			issued(failed(UNMUTE_FAILED)),
		])
		expect(model).toMatchObject({ isMuted: true, isDeafened: false })
	})

	test("a failure while the SDK is deafened keeps the user's own mic switch", () => {
		const model = run([
			...connected,
			on(M.PressedDeafen()),
			sent({ _tag: "SetMuted", muted: true }, { _tag: "SetDeafened", deafened: true }),
			heard,
			event(1, { _tag: "ControlFailed", control: "unmute", isMuted: true, isDeafened: true }),
			issued(failed(UNMUTE_FAILED)),
		])
		expect(model).toMatchObject({ isMuted: false, isDeafened: true })
	})

	test("the SDK's word on the mic wins, except while deafened", () => {
		const muted = { _tag: "ChangedPeers" as const, peers: [{ ...ada, isMuted: true }, grace] }
		expect(run([...connected, event(1, muted)]).isMuted).toBe(true)
		const deafened = run([
			...connected,
			on(M.PressedDeafen()),
			sent({ _tag: "SetMuted", muted: true }, { _tag: "SetDeafened", deafened: true }),
			heard,
			event(1, muted),
		])
		expect(deafened.isMuted).toBe(false)
	})
})

describe("a peer's volume", () => {
	test("is clamped to 0 to 100%, kept by user id, and sent to the session", () => {
		const model = run([
			...connected,
			on(M.ChangedPeerVolume({ peerId: "grace", volume: 3 })),
			sent({ _tag: "SetPeerVolume", peerId: "grace", volume: 1 }),
		])
		expect(settingOf(model.peerSettings, "grace")).toEqual({ volume: 1, isMuted: false })
		expect(settingOf(model.peerSettings, "linus")).toEqual({ volume: 1, isMuted: false })
	})

	test("muting for me plays nothing and remembers the volume; moving the slider lifts the mute", () => {
		const silenced: ReadonlyArray<Step> = [
			...connected,
			on(M.ChangedPeerVolume({ peerId: "grace", volume: 0.5 })),
			sent({ _tag: "SetPeerVolume", peerId: "grace", volume: 0.5 }),
			heard,
			on(M.ToggledPeerMute({ peerId: "grace" })),
			sent({ _tag: "SetPeerVolume", peerId: "grace", volume: 0 }),
			heard,
		]
		expect(settingOf(run(silenced).peerSettings, "grace")).toEqual({ volume: 0.5, isMuted: true })
		const model = run([
			...silenced,
			on(M.ToggledPeerMute({ peerId: "grace" })),
			sent({ _tag: "SetPeerVolume", peerId: "grace", volume: 0.5 }),
			heard,
			on(M.ToggledPeerMute({ peerId: "grace" })),
			sent({ _tag: "SetPeerVolume", peerId: "grace", volume: 0 }),
			heard,
			on(M.ChangedPeerVolume({ peerId: "grace", volume: 0.8 })),
			sent({ _tag: "SetPeerVolume", peerId: "grace", volume: 0.8 }),
		])
		expect(settingOf(model.peerSettings, "grace")).toEqual({ volume: 0.8, isMuted: false })
	})

	test("set with no call running, it is kept for the next one and nothing is sent", () => {
		const model = run([on(M.ChangedPeerVolume({ peerId: "grace", volume: 0.6 })), quiet])
		expect(settingOf(model.peerSettings, "grace").volume).toBe(0.6)
	})
})

describe("the connection's numbers", () => {
	test("are read only while someone shows them, and forgotten after", () => {
		const watching: ReadonlyArray<Step> = [
			...connected,
			on(M.ChangedDemand({ statsFor: [1] })),
			sent({ _tag: "SetSampling", enabled: true }),
			heard,
			event(1, { _tag: "SampledStats", stats: reading }),
		]
		expect(run(watching).call?.stats).toEqual(reading)
		const closed = run([
			...watching,
			on(M.ChangedDemand({ statsFor: [] })),
			sent({ _tag: "SetSampling", enabled: false }),
		])
		expect(closed.call?.stats).toBeNull()
	})

	test("the call view and a popover together sample once, until both are closed", () => {
		run([
			...connected,
			on(M.OpenedStage()),
			sent({ _tag: "SetSampling", enabled: true }),
			heard,
			on(M.ChangedDemand({ statsFor: [1] })),
			on(M.ClosedStage()),
			quiet,
			on(M.ChangedDemand({ statsFor: [] })),
			sent({ _tag: "SetSampling", enabled: false }),
		])
	})

	test("a popover left open on an earlier call does not sample the next one", () => {
		const model = run([...connected, on(M.ChangedDemand({ statsFor: [0] })), quiet])
		expect(model.call?.stats).toBeNull()
	})

	test("a reading that lands after the last watcher left is dropped", () => {
		expect(run([...connected, event(1, { _tag: "SampledStats", stats: reading })]).call?.stats).toBeNull()
	})
})

describe("devices", () => {
	test("a pick is remembered and sent to the running session", () => {
		const model = run([
			...connected,
			on(M.PickedInput({ deviceId: "mic-2" })),
			sent({ _tag: "SetInputDevice", deviceId: "mic-2" }),
			heard,
			on(M.PickedOutput({ deviceId: null })),
			sent({ _tag: "SetOutputDevice", deviceId: null }),
			heard,
			on(M.PickedCamera({ deviceId: "cam-2" })),
			sent({ _tag: "SetCameraDevice", deviceId: "cam-2" }),
		])
		expect(model).toMatchObject({ inputId: "mic-2", outputId: null, cameraId: "cam-2" })
	})
	test("a pick made while joining reaches the session once it connects", () => {
		run([
			...joining,
			// Not sent: no session runs yet.
			on(M.PickedInput({ deviceId: "mic-2" })),
			answered(FetchVoiceCredentials, M.SucceededCredentials({ session: 1, credentials })),
			on(M.ReceivedEvent({ session: 1, event: { _tag: "Connected", peers: [ada, grace] } })),
			issued(
				controls(
					...GATE,
					{ _tag: "SetDeafened", deafened: false },
					{ _tag: "SetMuted", muted: false },
					NOISE,
					{ _tag: "SetInputDevice", deviceId: "mic-2" },
					{ _tag: "SetOutputDevice", deviceId: null },
					{ _tag: "SetCameraDevice", deviceId: null },
					{ _tag: "SetSampling", enabled: false },
				),
				cue("joined"),
			),
		])
	})
})

/** The settings as a fresh call has them, with `changed` on top: what is kept for the next page. */
const saved = (changed: Partial<VoiceSettings> = {}) =>
	SaveVoiceSettings.make({
		settings: {
			noise: initialModel.noise,
			inputMode: initialModel.inputMode,
			sensitivity: initialModel.sensitivity,
			talkKey: initialModel.talkKey,
			...changed,
		},
	})
const kept = done(SaveVoiceSettings)

describe("noise suppression", () => {
	test("a session starts with the choice, and a pick reaches the running one and is kept", () => {
		const model = run([
			...connected,
			on(M.PickedNoise({ mode: "krispVoices" })),
			// Asked for by the user: tried even if it failed before on this call.
			issued(
				controls({ _tag: "SetNoise", mode: "krispVoices", retry: true }),
				saved({ noise: "krispVoices" }),
			),
			heard,
			kept,
			on(M.PickedNoise({ mode: "off" })),
			issued(controls({ _tag: "SetNoise", mode: "off", retry: true }), saved({ noise: "off" })),
		])
		expect(model.noise).toBe("off")
	})

	test("a pick made outside a connected call is kept, and reaches the next session", () => {
		run([
			given(initialModel),
			on(M.PickedNoise({ mode: "standard" })),
			issued(saved({ noise: "standard" })),
			kept,
			...joining,
			answered(FetchVoiceCredentials, M.SucceededCredentials({ session: 1, credentials })),
			event(1, { _tag: "Connected", peers: [ada] }),
			issued(
				controls(
					...GATE,
					{ _tag: "SetDeafened", deafened: false },
					{ _tag: "SetMuted", muted: false },
					{ _tag: "SetNoise", mode: "standard", retry: false },
					{ _tag: "SetInputDevice", deviceId: null },
					{ _tag: "SetOutputDevice", deviceId: null },
					{ _tag: "SetCameraDevice", deviceId: null },
					{ _tag: "SetSampling", enabled: false },
				),
				cue("joined"),
			),
		])
	})

	test("a fresh call asks for Krisp: it runs on LiveKit Cloud, and Hazel's own filter elsewhere", () => {
		expect(initialModel.noise).toBe("krisp")
		expect(noiseInUse(initialModel, true)).toBe("krisp")
		expect(noiseInUse(initialModel, false)).toBe("hazel")
	})

	test("Hazel's filter that would not start is said once, and the choice stays", () => {
		const failed: ReadonlyArray<Step> = [
			...connected,
			event(1, { _tag: "NoiseUnavailable", filter: "hazel", reason: "failed" }),
			issued(
				ShowToast.make({
					toast: {
						intent: "info",
						title: "Noise suppression couldn't start",
						description: "Your browser's standard noise suppression is on instead.",
					},
				}),
			),
			done(ShowToast),
		]
		const model = run(failed)
		// The next call tries it again; this one runs the browser's own.
		// The choice (Krisp, run here as Hazel's own filter) stays as it was made.
		expect(model).toMatchObject({ noise: "krisp", noiseFallback: "failed", hasToldNoise: true })
		expect(noiseInUse(model, false)).toBe("standard")

		// Another call where it fails says nothing more: the settings show it.
		const again = run([
			...failed,
			on(M.RequestedJoin({ channelId: otherChannelId, name: "design" })),
			issued(FetchVoiceCredentials.make({ session: 2, channelId: otherChannelId })),
			model_((joined) => expect(joined.noiseFallback).toBeNull()),
			answered(FetchVoiceCredentials, M.SucceededCredentials({ session: 2, credentials })),
			event(2, { _tag: "NoiseUnavailable", filter: "hazel", reason: "failed" }),
			quiet,
		])
		expect(again.noiseFallback).toBe("failed")
	})

	test("Krisp that would not start is said as Krisp's, and the choice stays Krisp", () => {
		const model = run([
			...connected,
			on(M.PickedNoise({ mode: "krisp" })),
			issued(controls({ _tag: "SetNoise", mode: "krisp", retry: true }), saved({ noise: "krisp" })),
			heard,
			kept,
			event(1, { _tag: "NoiseUnavailable", filter: "krisp", reason: "failed" }),
			issued(
				ShowToast.make({
					toast: {
						intent: "info",
						title: "Krisp noise suppression couldn't start",
						description: "Your browser's standard noise suppression is on instead.",
					},
				}),
			),
			done(ShowToast),
		])
		expect(model).toMatchObject({ noise: "krisp", noiseFallback: "failed", hasToldNoise: true })
		expect(noiseInUse(model, true)).toBe("standard")
	})

	test("a browser that cannot run the filter is no news: nothing is said", () => {
		const model = run([
			...connected,
			event(1, { _tag: "NoiseUnavailable", filter: "hazel", reason: "unsupported" }),
			quiet,
		])
		expect(model).toMatchObject({ noiseFallback: "unsupported", hasToldNoise: false })
	})

	test("picking the filter again after it failed asks the session to try again", () => {
		const model = run([
			...connected,
			event(1, { _tag: "NoiseUnavailable", filter: "hazel", reason: "failed" }),
			done(ShowToast),
			// The same choice again (the default, Krisp, run here as Hazel's own filter).
			on(M.PickedNoise({ mode: "krisp" })),
			issued(controls({ _tag: "SetNoise", mode: "krisp", retry: true }), saved()),
		])
		expect(model.noiseFallback).toBeNull()
	})

	test("what runs is the choice where it can run", () => {
		expect(noiseInUse({ noise: "hazel", noiseFallback: null }, false)).toBe("hazel")
		expect(noiseInUse({ noise: "hazel", noiseFallback: null }, true)).toBe("hazel")
		expect(noiseInUse({ noise: "krisp", noiseFallback: null }, true)).toBe("krisp")
		expect(noiseInUse({ noise: "krispVoices", noiseFallback: null }, true)).toBe("krispVoices")
	})

	test("a Krisp choice is Hazel's own filter where Krisp cannot run: a self-hosted server, or this browser", () => {
		expect(noiseInUse({ noise: "krisp", noiseFallback: null }, false)).toBe("hazel")
		expect(noiseInUse({ noise: "krispVoices", noiseFallback: null }, false)).toBe("hazel")
	})

	test("the browser's own runs while the filter asked for does not", () => {
		expect(noiseInUse({ noise: "hazel", noiseFallback: "failed" }, false)).toBe("standard")
		expect(noiseInUse({ noise: "hazel", noiseFallback: "unsupported" }, true)).toBe("standard")
		expect(noiseInUse({ noise: "krisp", noiseFallback: "failed" }, true)).toBe("standard")
		// A Krisp choice read as Hazel's filter, which then failed.
		expect(noiseInUse({ noise: "krisp", noiseFallback: "failed" }, false)).toBe("standard")
		// Off and Standard are never replaced.
		expect(noiseInUse({ noise: "off", noiseFallback: "failed" }, false)).toBe("off")
		expect(noiseInUse({ noise: "standard", noiseFallback: null }, false)).toBe("standard")
	})
})

describe("input sensitivity", () => {
	test("a sensitivity gates the running session's mic and is kept; automatic opens it again", () => {
		const model = run([
			...connected,
			on(M.ChangedSensitivity({ sensitivity: 0.4 })),
			issued(
				controls({ _tag: "SetInput", input: { mode: "voice", sensitivity: 0.4 } }),
				saved({ sensitivity: 0.4 }),
			),
			heard,
			kept,
			on(M.ChangedSensitivity({ sensitivity: null })),
			issued(controls({ _tag: "SetInput", input: { mode: "voice", sensitivity: null } }), saved()),
		])
		expect(model.sensitivity).toBeNull()
	})

	test("stays on the meter's scale", () => {
		expect(run([...connected, on(M.ChangedSensitivity({ sensitivity: 4 }))]).sensitivity).toBe(1)
		expect(run([...connected, on(M.ChangedSensitivity({ sensitivity: -1 }))]).sensitivity).toBe(0)
	})

	test("a gate the browser will not run is automatic again, and says so", () => {
		const model = run([
			...connected,
			on(M.ChangedSensitivity({ sensitivity: 0.4 })),
			heard,
			kept,
			event(1, { _tag: "InputUnavailable", isMuted: false }),
			issued(
				ShowToast.make({
					toast: {
						intent: "error",
						title: "Input sensitivity couldn't start",
						description: "Your microphone sends everything, as with automatic sensitivity.",
					},
				}),
			),
		])
		expect(model).toMatchObject({ sensitivity: null, isMuted: false })
	})

	test("set again after that, it falls back again, without a second toast", () => {
		const model = run([
			...connected,
			on(M.ChangedSensitivity({ sensitivity: 0.4 })),
			heard,
			kept,
			event(1, { _tag: "InputUnavailable", isMuted: false }),
			done(ShowToast),
			on(M.ChangedSensitivity({ sensitivity: 0.6 })),
			heard,
			kept,
			event(1, { _tag: "InputUnavailable", isMuted: false }),
			quiet,
		])
		// The settings show automatic again, as the mic sends everything.
		expect(model).toMatchObject({ sensitivity: null, hasToldInput: true })
	})
})

describe("push to talk", () => {
	/** In a connected call with push to talk on: the session's gate waits for the key. */
	const armed: ReadonlyArray<Step> = [
		...connected,
		on(M.PickedInputMode({ mode: "pushToTalk" })),
		issued(
			controls(
				{ _tag: "SetInput", input: { mode: "pushToTalk", sensitivity: null } },
				{ _tag: "SetTalking", talking: false },
			),
			saved({ inputMode: "pushToTalk" }),
		),
		heard,
		kept,
	]
	const press = [on(M.PressedTalk()), sent({ _tag: "SetTalking", talking: true }), heard]

	test("the key opens the mic while it is held, and closes it when it is let go", () => {
		expect(run([...armed, ...press]).isTalking).toBe(true)
		const model = run([
			...armed,
			...press,
			on(M.ReleasedTalk()),
			sent({ _tag: "SetTalking", talking: false }),
		])
		expect(model).toMatchObject({ isTalking: false, isMuted: false })
	})

	test("a key already held, or let go twice (the window lost the focus too), asks nothing more", () => {
		run([
			...armed,
			...press,
			on(M.PressedTalk()),
			quiet,
			on(M.ReleasedTalk()),
			heard,
			on(M.ReleasedTalk()),
			quiet,
		])
	})

	test("does nothing in voice activity, or before the call has connected", () => {
		expect(run([...connected, on(M.PressedTalk()), quiet]).isTalking).toBe(false)
		expect(
			run([
				given<VoiceCallModel, VoiceCallMessage>({ ...initialModel, inputMode: "pushToTalk" }),
				...joining,
				on(M.PressedTalk()),
				issued(FetchVoiceCredentials.make({ session: 1, channelId })),
			]).isTalking,
		).toBe(false)
	})

	test("muted is muted: the key does not open a mic that is off", () => {
		const muted = [...armed, on(M.PressedMute()), sent({ _tag: "SetMuted", muted: true }), heard]
		expect(run([...muted, on(M.PressedTalk()), quiet]).isTalking).toBe(false)
	})

	test("muting or deafening while the key is held lets it go", () => {
		const muted = run([
			...armed,
			...press,
			on(M.PressedMute()),
			sent({ _tag: "SetTalking", talking: false }, { _tag: "SetMuted", muted: true }),
		])
		expect(muted).toMatchObject({ isTalking: false, isMuted: true })
		const deafened = run([
			...armed,
			...press,
			on(M.PressedDeafen()),
			sent(
				{ _tag: "SetTalking", talking: false },
				{ _tag: "SetMuted", muted: true },
				{ _tag: "SetDeafened", deafened: true },
			),
		])
		expect(deafened).toMatchObject({ isTalking: false, isDeafened: true })
	})

	test("back to voice activity, or onto another key, lets a held key go", () => {
		const voice = run([
			...armed,
			...press,
			on(M.PickedInputMode({ mode: "voice" })),
			issued(
				controls(
					{ _tag: "SetInput", input: { mode: "voice", sensitivity: null } },
					{ _tag: "SetTalking", talking: false },
				),
				saved(),
			),
		])
		expect(voice).toMatchObject({ inputMode: "voice", isTalking: false })
		const rebound = run([
			...armed,
			...press,
			on(M.PickedTalkKey({ code: "Backquote" })),
			issued(
				controls({ _tag: "SetTalking", talking: false }),
				saved({ inputMode: "pushToTalk", talkKey: "Backquote" }),
			),
		])
		expect(rebound).toMatchObject({ talkKey: "Backquote", isTalking: false })
	})

	test("a session comes back with the gate before the mic, and a key held across the drop let go", () => {
		// The key is only heard while connected: its release during the reconnect never arrives, so
		// the reconnect lets it go, and the session comes back with the mic closed, not still held.
		run([
			...armed,
			...press,
			event(1, { _tag: "Reconnecting" }),
			event(1, { _tag: "Connected", peers: [ada] }),
			sent(
				{ _tag: "SetInput", input: { mode: "pushToTalk", sensitivity: null } },
				{ _tag: "SetTalking", talking: false },
				{ _tag: "SetDeafened", deafened: false },
				{ _tag: "SetMuted", muted: false },
				NOISE,
				{ _tag: "SetInputDevice", deviceId: null },
				{ _tag: "SetOutputDevice", deviceId: null },
				{ _tag: "SetCameraDevice", deviceId: null },
				{ _tag: "SetSampling", enabled: false },
			),
		])
	})

	test("leaving, or joining another call, lets the key go: the next call starts closed", () => {
		expect(run([...armed, ...press, on(M.PressedLeave())]).isTalking).toBe(false)
		expect(
			run([...armed, ...press, on(M.RequestedJoin({ channelId: otherChannelId, name: "design" }))])
				.isTalking,
		).toBe(false)
	})

	test("a gate the browser will not run leaves the mic muted, not open, and says so", () => {
		const model = run([
			...armed,
			event(1, { _tag: "InputUnavailable", isMuted: true }),
			issued(
				ShowToast.make({
					toast: {
						intent: "error",
						title: "Push to talk couldn't start",
						description: "Your microphone is muted. Switch to voice activity to talk.",
					},
				}),
			),
		])
		expect(model).toMatchObject({ inputMode: "pushToTalk", isMuted: true, isTalking: false })
	})
})

describe("the audio settings' changes", () => {
	test("each becomes the call's own message", () => {
		expect(settingMessage({ _tag: "Input", deviceId: "mic-2" })).toEqual(
			M.PickedInput({ deviceId: "mic-2" }),
		)
		expect(settingMessage({ _tag: "Output", deviceId: null })).toEqual(M.PickedOutput({ deviceId: null }))
		expect(settingMessage({ _tag: "Noise", mode: "off" })).toEqual(M.PickedNoise({ mode: "off" }))
		expect(settingMessage({ _tag: "InputMode", mode: "pushToTalk" })).toEqual(
			M.PickedInputMode({ mode: "pushToTalk" }),
		)
		expect(settingMessage({ _tag: "Sensitivity", sensitivity: 0.3 })).toEqual(
			M.ChangedSensitivity({ sensitivity: 0.3 }),
		)
		expect(settingMessage({ _tag: "TalkKey", code: "F8" })).toEqual(M.PickedTalkKey({ code: "F8" }))
	})
})

describe("sounds and leaving", () => {
	test("someone arriving or going is heard; someone speaking is not", () => {
		const linus = peer("linus")
		run([
			...connected,
			event(1, { _tag: "ChangedPeers", peers: [ada, grace, linus] }),
			issued(cue("peerJoined")),
			done(PlayVoiceCue),
			event(1, { _tag: "ChangedPeers", peers: [ada, { ...grace, isSpeaking: true }, linus] }),
			quiet,
			event(1, { _tag: "ChangedPeers", peers: [ada, linus] }),
			issued(cue("peerLeft")),
		])
	})

	test("with the app's sounds off, nothing plays", () => {
		run(
			[
				...joining,
				answered(FetchVoiceCredentials, M.SucceededCredentials({ session: 1, credentials })),
				event(1, { _tag: "Connected", peers: [ada] }),
				sent(...SYNCED),
				heard,
				on(M.PressedLeave()),
				quiet,
			],
			{ ...props, soundEnabled: false },
		)
	})

	test("disconnecting ends the call and closes the call view, keeping the mic's state for the next", () => {
		const model = run([
			...connected,
			on(M.OpenedStage()),
			sent({ _tag: "SetSampling", enabled: true }),
			heard,
			on(M.PressedMute()),
			sent({ _tag: "SetMuted", muted: true }),
			heard,
			on(M.PressedLeave()),
			issued(cue("left")),
		])
		expect(model).toMatchObject({ call: null, isStageOpen: false, isMuted: true })
	})

	test("a call that ended on its own says so", () => {
		const model = run([
			...connected,
			event(1, { _tag: "Ended", reason: "kicked" }),
			issued(
				ShowToast.make({
					toast: {
						intent: "info",
						title: "The call ended",
						description: "The connection closed. Join again from the channel.",
					},
				}),
				cue("left"),
			),
		])
		expect(model.call).toBeNull()
	})
})

describe("a join that failed, in words", () => {
	test("each reason a join failed on this device has its own toast", () => {
		expect(joinFailureOf("micBlocked")).toBe("MicBlocked")
		expect(joinFailureOf("micMissing")).toBe("MicMissing")
		expect(joinFailureOf("timedOut")).toBe("Media")
		expect(joinFailureOf("failed")).toBe("Media")
	})

	test("a refused mic says how to allow it", () => {
		expect(failureToast("MicBlocked", "")).toEqual({
			title: "Microphone access is blocked",
			description: "Allow the microphone in your browser or device settings, then join again.",
		})
	})

	test("a missing mic says to connect one", () => {
		expect(failureToast("MicMissing", "").title).toBe("No microphone found")
	})

	test("anything else is shown as it came", () => {
		expect(failureToast("Media", "Joining took too long.")).toEqual({
			title: "Couldn't join the call",
			description: "Joining took too long.",
		})
		expect(failureToast("Server", "").description).toBe("Try again in a moment.")
	})

	test("a server without LiveKit keys says voice is not set up", () => {
		expect(failureToast("NotConfigured", "")).toEqual({
			title: "Voice calls aren't set up here",
			description: "This server has no LiveKit keys.",
		})
	})
})

describe("the camera and a shared screen", () => {
	const withCamera = { ...ada, cameraTrack: "video-1" }
	const withScreen = { ...ada, screenTrack: "video-2" }

	test("a press asks the session for the camera, and the model waits for its word", () => {
		const model = run([
			...connected,
			on(M.PressedCamera()),
			sent({ _tag: "SetCamera", enabled: true }),
			heard,
		])
		// Nothing says the camera is on until the session carries its picture.
		expect(model.call?.peers.find((each) => each.isSelf)?.cameraTrack).toBeNull()
	})

	test("with the camera on, the press turns it off; a camera that never started is asked for again", () => {
		run([
			...connected,
			on(M.PressedCamera()),
			sent({ _tag: "SetCamera", enabled: true }),
			heard,
			// Refused: no picture came, so the next press asks again.
			on(M.PressedCamera()),
			sent({ _tag: "SetCamera", enabled: true }),
			heard,
			event(1, { _tag: "ChangedPeers", peers: [withCamera, grace] }),
			on(M.PressedCamera()),
			sent({ _tag: "SetCamera", enabled: false }),
		])
	})

	test("sharing a screen is asked for, and stopped while one is shared", () => {
		run([
			...connected,
			on(M.PressedScreenShare()),
			sent({ _tag: "SetScreenShare", enabled: true }),
			heard,
			event(1, { _tag: "ChangedPeers", peers: [withScreen, grace] }),
			on(M.PressedScreenShare()),
			sent({ _tag: "SetScreenShare", enabled: false }),
		])
	})

	test("neither is asked of a call that has not connected", () => {
		// While joining, only the join's own credential fetch is out: neither press adds a control.
		const fetching = issued(FetchVoiceCredentials.make({ session: 1, channelId }))
		run([...joining, on(M.PressedCamera()), fetching, on(M.PressedScreenShare()), fetching])
		run([
			...connected,
			event(1, { _tag: "Reconnecting" }),
			on(M.PressedCamera()),
			quiet,
			on(M.PressedScreenShare()),
			quiet,
		])
	})

	test("a camera that would not start says why, by what went wrong", () => {
		for (const [reason, said] of [
			[
				"denied",
				{
					title: "Camera access is blocked",
					description: "Allow the camera in your browser or device settings, then try again.",
				},
			],
			["missing", { title: "No camera found", description: "Connect one, then try again." }],
			[
				"failed",
				{
					title: "Couldn't turn the camera on",
					description: "Another app may be using it. Close it, then try again.",
				},
			],
		] as const) {
			const model = run([
				...connected,
				event(1, { _tag: "MediaFailed", media: "camera", reason }),
				issued(failed(said)),
			])
			// Nothing to put back: the call never showed the camera on.
			expect(model.call?.peers).toEqual([ada, grace])
		}
	})

	test("a camera picked before it is on is the one a new call's session is told", () => {
		const model = run([
			...joining,
			on(M.PickedCamera({ deviceId: "cam-2" })),
			answered(FetchVoiceCredentials, M.SucceededCredentials({ session: 1, credentials })),
			on(M.ReceivedEvent({ session: 1, event: { _tag: "Connected", peers: [ada, grace] } })),
			issued(
				controls(
					...SYNCED.map((control) =>
						control._tag === "SetCameraDevice" ? { ...control, deviceId: "cam-2" } : control,
					),
				),
				cue("joined"),
			),
		])
		expect(model.cameraId).toBe("cam-2")
	})

	test("a screen share the system blocked says where to allow it", () => {
		run([
			...connected,
			event(1, { _tag: "MediaFailed", media: "screen", reason: "denied" }),
			issued(
				failed({
					title: "Screen sharing is blocked",
					description:
						"Allow your browser to record the screen in your system's privacy settings, then try again.",
				}),
			),
		])
	})

	test("a screen share that failed says so; one of an earlier call says nothing", () => {
		run([
			...connected,
			event(1, { _tag: "MediaFailed", media: "screen", reason: "failed" }),
			issued(
				failed({
					title: "Couldn't share your screen",
					description: "Try Share screen again.",
				}),
			),
		])
		run([...connected, event(7, { _tag: "MediaFailed", media: "screen", reason: "failed" }), quiet])
	})

	test("another person's camera and screen are theirs: the user's own buttons do not follow them", () => {
		run([
			...connected,
			event(1, {
				_tag: "ChangedPeers",
				peers: [ada, { ...grace, cameraTrack: "video-3", screenTrack: "video-4" }],
			}),
			on(M.PressedCamera()),
			sent({ _tag: "SetCamera", enabled: true }),
			heard,
			on(M.PressedScreenShare()),
			sent({ _tag: "SetScreenShare", enabled: true }),
		])
	})

	test("a new call starts with neither: nothing of the last call's camera is asked of it", () => {
		const otherJoin = M.RequestedJoin({ channelId: otherChannelId, name: "design" })
		run([
			...connected,
			event(1, { _tag: "ChangedPeers", peers: [withCamera, grace] }),
			on(otherJoin),
			issued(FetchVoiceCredentials.make({ session: 2, channelId: otherChannelId })),
			answered(FetchVoiceCredentials, M.SucceededCredentials({ session: 2, credentials })),
			on(M.ReceivedEvent({ session: 2, event: { _tag: "Connected", peers: [ada] } })),
			// The same wishes as a fresh call: the mic's and the devices', no camera, no screen.
			issued(controls(...SYNCED), cue("joined")),
		])
	})
})

describe("the call's full view", () => {
	test("the sidebar's call row opens it for the call the user is in", () => {
		const model = run([
			...connected,
			on(M.RequestedStage({ channelId })),
			// Open, its numbers are read.
			sent({ _tag: "SetSampling", enabled: true }),
		])
		expect(model.isStageOpen).toBe(true)
	})

	test("asked for another channel's call, or with no call, it opens nothing and joins nothing", () => {
		expect(
			run([...connected, on(M.RequestedStage({ channelId: otherChannelId })), quiet]).isStageOpen,
		).toBe(false)
		const idle = run([on(M.RequestedStage({ channelId })), quiet])
		expect(idle).toMatchObject({ call: null, isStageOpen: false })
	})

	test("a page change closes it, but not when it was opened on the new page before that was told", () => {
		const elsewhere = { ...props, routeKey: "design" }
		const inCall = run([...connected])
		const open = update(inCall, M.RequestedStage({ channelId }), props).model
		expect(open.isStageOpen).toBe(true)
		// Told again on the page it is open over (as the view mounts): it stays.
		expect(update(open, M.LeftPage(), props).model.isStageOpen).toBe(true)
		expect(update(open, M.LeftPage(), elsewhere).model.isStageOpen).toBe(false)

		const reopened = update(inCall, M.RequestedStage({ channelId }), elsewhere).model
		expect(update(reopened, M.LeftPage(), elsewhere).model.isStageOpen).toBe(true)
	})
})

describe("the call at a glance", () => {
	test("no call, no glance; a call says where and how many are in it", () => {
		expect(glanceOf(initialModel)).toBeNull()
		const model = run([
			...connected,
			event(1, { _tag: "ChangedPeers", peers: [ada, grace, peer("linus")] }),
			issued(cue("peerJoined")),
			done(PlayVoiceCue),
		])
		expect(glanceOf(model)).toEqual({
			channelId,
			name: "general",
			phase: "Connected",
			people: 3,
		})
	})
})

describe("the host's own call screen", () => {
	test("a hang-up there leaves the call it names, and only that one", () => {
		run([...connected, on(M.RequestedLeave({ channelId: otherChannelId })), quiet])
		const model = run([...connected, on(M.RequestedLeave({ channelId })), issued(cue("left"))])
		expect(model.call).toBeNull()
	})

	test("a join hung up before it connected leaves without a sound", () => {
		const model = run([...joining, on(M.RequestedLeave({ channelId }))])
		expect(model.call).toBeNull()
	})

	test("its mute button is the mic button, and only when it changes the mic", () => {
		const muted = run([
			...connected,
			on(M.RequestedMute({ muted: true })),
			sent({ _tag: "SetMuted", muted: true }),
			heard,
			on(M.RequestedMute({ muted: true })),
			quiet,
		])
		expect(muted.isMuted).toBe(true)
		// Unmuting while deafened ends the deafen too.
		const back = run([
			...connected,
			on(M.PressedDeafen()),
			sent({ _tag: "SetMuted", muted: true }, { _tag: "SetDeafened", deafened: true }),
			heard,
			on(M.RequestedMute({ muted: false })),
			sent({ _tag: "SetDeafened", deafened: false }, { _tag: "SetMuted", muted: false }),
			heard,
		])
		expect(back).toMatchObject({ isMuted: false, isDeafened: false })
	})

	test("a mute pressed there while deafened is kept, so undeafening leaves the mic shut", () => {
		const model = run([
			...connected,
			on(M.PressedDeafen()),
			sent({ _tag: "SetMuted", muted: true }, { _tag: "SetDeafened", deafened: true }),
			heard,
			// The deafen already holds the mic off: nothing for the session.
			on(M.RequestedMute({ muted: true })),
			quiet,
			model_((m) => expect(m).toMatchObject({ isMuted: true, isDeafened: true })),
			on(M.RequestedMute({ muted: true })),
			quiet,
			on(M.PressedDeafen()),
			sent({ _tag: "SetDeafened", deafened: false }, { _tag: "SetMuted", muted: true }),
			heard,
		])
		expect(model).toMatchObject({ isMuted: true, isDeafened: false })
	})

	test("pressed while joining, it holds for the session that connects", () => {
		const model = run([...joining, on(M.RequestedMute({ muted: true }))])
		expect(model.isMuted).toBe(true)
	})
})
