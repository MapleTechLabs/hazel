// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import type { Command as UiCommand } from "@effect/ui"
import { LiveKitCredentials } from "@hazel/domain/rpc"
import { ShowToast } from "@hazel/shared-screens/app/requests"
import { ChannelId } from "@hazel/schema"
import { describe, expect, test } from "vitest"
import { Command, given, message, story } from "../test/story"
import type { VoiceControl, VoiceEvent, VoicePeer, VoiceStats } from "./protocol"
import {
	failureToast,
	FetchVoiceCredentials,
	glanceOf,
	initialModel,
	nextSessionOf,
	otherProvider,
	PlayVoiceCue,
	SendVoiceControls,
	settingOf,
	update,
	VoiceCallMessage as M,
	type VoiceCallMessage,
	type VoiceCallModel,
	type VoiceCallProps,
} from "./VoiceCall"

/** The call's decisions: what a press changes, and what the running session is told. */

const channelId = ChannelId.make("00000000-0000-4000-8000-000000000001")
const otherChannelId = ChannelId.make("00000000-0000-4000-8000-000000000002")
const props: VoiceCallProps = { orgSlug: "hazel", soundEnabled: true, soundVolume: 0.5 }
const credentials = new LiveKitCredentials({ url: "wss://fixture", token: "t", roomName: "r" })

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

/** What a fresh call tells the session once it connects: nothing off, nothing watched. */
const SYNCED: ReadonlyArray<VoiceControl> = [
	{ _tag: "SetDeafened", deafened: false },
	{ _tag: "SetMuted", muted: false },
	{ _tag: "SetInputDevice", deviceId: null },
	{ _tag: "SetOutputDevice", deviceId: null },
	{ _tag: "SetSampling", enabled: false },
]

/** Asked to join `general` on LiveKit: `voice.join` is out. */
const joining: ReadonlyArray<Step> = [
	on(M.RequestedJoin({ channelId, provider: "livekit", name: "general" })),
	issued(FetchVoiceCredentials.make({ session: 1, channelId, provider: "livekit" })),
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
	test("asks for the provider's credentials and waits, named for the channel and linked to its page", () => {
		expect(run(joining).call).toMatchObject({
			session: 1,
			name: "general",
			href: `/hazel/chat/${channelId}`,
			provider: "livekit",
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

	test("a refused join ends the call with a toast naming the provider", () => {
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
						title: "LiveKit isn't set up here",
						description: "This workspace has no LiveKit keys. Try RealtimeKit.",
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
			on(M.RequestedJoin({ channelId: otherChannelId, provider: "livekit", name: "design" })),
			issued(
				FetchVoiceCredentials.make({ session: 2, channelId: otherChannelId, provider: "livekit" }),
			),
			event(1, { _tag: "Connected", peers: [ada] }),
		])
		expect(model.call).toMatchObject({ session: 2, name: "design", phase: "Joining" })
	})

	test("asked for the call it is already in, it opens the call view and starts reading the connection", () => {
		const model = run([
			...connected,
			on(M.RequestedJoin({ channelId, provider: "livekit", name: "general" })),
			sent({ _tag: "SetSampling", enabled: true }),
		])
		expect(model.isStageOpen).toBe(true)
		expect(model.sessions).toBe(1)
	})
})

describe("switching provider", () => {
	test("rejoins the same channel on the other one, keeping the mic, deafen and volumes", () => {
		expect(otherProvider("livekit")).toBe("realtimekit")
		expect(otherProvider("realtimekit")).toBe("livekit")
		const switched: ReadonlyArray<Step> = [
			...connected,
			on(M.PressedMute()),
			sent({ _tag: "SetMuted", muted: true }),
			heard,
			on(M.ChangedPeerVolume({ peerId: "grace", volume: 0.5 })),
			sent({ _tag: "SetPeerVolume", peerId: "grace", volume: 0.5 }),
			heard,
			on(M.PressedSwitchProvider()),
			issued(FetchVoiceCredentials.make({ session: 2, channelId, provider: "realtimekit" })),
		]
		const model = run(switched)
		expect(model.call).toMatchObject({
			session: 2,
			name: "general",
			provider: "realtimekit",
			phase: "Joining",
			peers: [],
		})
		expect(model.isMuted).toBe(true)

		// The organization on screen changed since the join: the call's page is still its own.
		const elsewhere = update(run(connected), M.PressedSwitchProvider(), { ...props, orgSlug: "maple" })
		expect(elsewhere.model.call).toMatchObject({
			provider: "realtimekit",
			href: `/hazel/chat/${channelId}`,
		})

		// The new session starts muted, and hears the kept volume once it connects.
		run([
			...switched,
			answered(FetchVoiceCredentials, M.SucceededCredentials({ session: 2, credentials })),
			event(2, { _tag: "Connected", peers: [{ ...ada, isMuted: true }] }),
			issued(
				controls(
					{ _tag: "SetDeafened", deafened: false },
					{ _tag: "SetMuted", muted: true },
					{ _tag: "SetInputDevice", deviceId: null },
					{ _tag: "SetOutputDevice", deviceId: null },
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
				{ _tag: "SetMuted", muted: true },
				{ _tag: "SetDeafened", deafened: true },
				{ _tag: "SetInputDevice", deviceId: null },
				{ _tag: "SetOutputDevice", deviceId: null },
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

	test("the provider's word on the mic wins, except while deafened", () => {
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
		])
		expect(model).toMatchObject({ inputId: "mic-2", outputId: null })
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
					{ _tag: "SetDeafened", deafened: false },
					{ _tag: "SetMuted", muted: false },
					{ _tag: "SetInputDevice", deviceId: "mic-2" },
					{ _tag: "SetOutputDevice", deviceId: null },
					{ _tag: "SetSampling", enabled: false },
				),
				cue("joined"),
			),
		])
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

	test("a call the provider ended says so", () => {
		const model = run([
			...connected,
			event(1, { _tag: "Ended", reason: "kicked" }),
			issued(
				ShowToast.make({
					toast: {
						intent: "info",
						title: "The call ended",
						description: "LiveKit closed the connection. Join again from the channel.",
					},
				}),
				cue("left"),
			),
		])
		expect(model.call).toBeNull()
	})
})

describe("a join that failed, in words", () => {
	test("a refused mic says how to allow it, whatever the browser called it", () => {
		for (const detail of ["Permission denied", "NotAllowedError: Permission dismissed"])
			expect(failureToast("livekit", "Media", detail)).toEqual({
				title: "Microphone access is blocked",
				description: "Allow the microphone for this site in your browser, then join again.",
			})
	})

	test("a missing mic says to connect one", () => {
		expect(failureToast("realtimekit", "Media", "Requested device not found").title).toBe(
			"No microphone found",
		)
	})

	test("anything else is shown as it came, under the provider's name", () => {
		expect(failureToast("realtimekit", "Media", "Joining took too long.")).toEqual({
			title: "Couldn't join on RealtimeKit",
			description: "Joining took too long.",
		})
		expect(failureToast("livekit", "Provider", "").description).toBe("Try again in a moment.")
	})

	test("a provider with no keys points at the other one", () => {
		expect(failureToast("realtimekit", "NotConfigured", "").description).toBe(
			"This workspace has no RealtimeKit keys. Try LiveKit.",
		)
	})
})

describe("the call at a glance", () => {
	test("no call, no glance; a call says where, on what, and how many are in it", () => {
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
			provider: "livekit",
			phase: "Connected",
			people: 3,
		})
	})

	test("a switch of provider starts the session `nextSessionOf` names", () => {
		const before = run([...connected])
		const call = before.call
		if (call === null) throw new Error("expected a call")
		expect(call.session).toBe(1)
		const after = update(before, M.PressedSwitchProvider(), props).model
		// The literal next session: a rule that kept the current one would never restart the stream.
		expect(after.call?.session).toBe(2)
		// And the header, which names the session it waits for, names the same one.
		expect(nextSessionOf(call)).toBe(2)
	})
})
