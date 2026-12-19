import { ChannelId } from "@hazel/schema"
import { CallControlError } from "@hazel/shared-screens/voice/media"
import type { VoiceControl, VoiceEvent, VoicePeer, VoiceStart } from "@hazel/shared-screens/voice/protocol"
import { Effect, Fiber, PubSub, Stream } from "effect"
import { describe, expect, test } from "vitest"
import type { JoinedCall } from "./room"
import { type CallJoin, session } from "./session"

const me: VoicePeer = {
	id: "user-1",
	name: "Ada",
	avatarUrl: null,
	isSelf: true,
	isMuted: false,
	isDeafened: false,
	isSpeaking: false,
	cameraTrack: null,
	screenTrack: null,
}

const start: VoiceStart = {
	channelId: ChannelId.make("00000005-0000-4000-8000-000000000001"),
	name: "general",
	muted: false,
	deafened: false,
	inputId: null,
	outputId: null,
	cameraId: null,
	peerVolumes: {},
	noise: "standard",
	input: { mode: "voice", sensitivity: null },
}

/**
 * A joined call whose SDK refuses to mute when `muteRefused`, and whose connection gives one stats
 * entry per read; how many reads there were.
 */
const fakeCall = (muteRefused: boolean) => {
	const state = { self: me, statsReads: 0 }
	const call: JoinedCall = {
		peers: () => [state.self],
		setMuted: (muted) =>
			muteRefused
				? Effect.fail(new CallControlError({ control: "mute", message: "the SDK refused" }))
				: Effect.sync(() => {
						state.self = { ...state.self, isMuted: muted }
						return false
					}),
		setDeafened: () => Effect.void,
		setPeerVolume: () => Effect.void,
		setInput: () => Effect.void,
		setOutput: () => Effect.void,
		setCameraDevice: () => Effect.void,
		setNoise: () => Effect.void,
		setGate: () => Effect.void,
		setTalking: () => Effect.void,
		setCamera: () => Effect.void,
		setScreenShare: () => Effect.void,
		statsEntries: Effect.sync(() => {
			state.statsReads += 1
			return []
		}),
	}
	const join: CallJoin = () => Effect.succeed(call)
	return { state, join }
}

/** The session on `join`, steered by `controls` once connected; what it told the call. */
const run = (
	join: CallJoin,
	controls: ReadonlyArray<VoiceControl>,
	settled: (events: ReadonlyArray<VoiceEvent>) => boolean,
) =>
	Effect.gen(function* () {
		const pubsub = yield* PubSub.unbounded<VoiceControl>()
		const events: Array<VoiceEvent> = []
		const credentials = { url: "wss://calls.example", token: "token", roomName: "room" }
		const fiber = yield* Effect.forkChild(
			Stream.runForEach(session(join, pubsub, credentials, start), (event) =>
				Effect.sync(() => events.push(event)),
			),
		)
		// Connected: the session listens from here.
		while (!events.some((event) => event._tag === "Connected")) yield* Effect.sleep("1 millis")
		for (const control of controls) {
			yield* PubSub.publish(pubsub, control)
			if (control._tag === "SetSampling" && control.enabled) {
				while (!events.some((event) => event._tag === "SampledStats")) yield* Effect.sleep("1 millis")
			}
		}
		while (!settled(events)) yield* Effect.sleep("1 millis")
		yield* Fiber.interrupt(fiber)
		return events
	}).pipe(Effect.timeout("3 seconds"))

describe("the call's session", () => {
	test("a mute the SDK refuses is told, with the mic shown live as it is", async () => {
		const { join } = fakeCall(true)
		const events = await Effect.runPromise(
			run(join, [{ _tag: "SetMuted", muted: true }], (events) =>
				events.some((event) => event._tag === "ControlFailed"),
			),
		)
		expect(events).toContainEqual({
			_tag: "ControlFailed",
			control: "mute",
			isMuted: false,
			isDeafened: false,
		})
	})

	test("a mute that is done is not reported", async () => {
		const { join, state } = fakeCall(false)
		const events = await Effect.runPromise(
			run(join, [{ _tag: "SetMuted", muted: true }], () => state.self.isMuted),
		)
		expect(events.filter((event) => event._tag === "ControlFailed")).toEqual([])
		expect(state.self.isMuted).toBe(true)
	})

	test("sampling reads the connection while on, and stops when turned off", async () => {
		const { join, state } = fakeCall(false)
		const events = await Effect.runPromise(
			run(
				join,
				[
					{ _tag: "SetSampling", enabled: true },
					{ _tag: "SetSampling", enabled: false },
					// Acknowledgement from the same serial control lane.
					{ _tag: "SetMuted", muted: true },
				],
				() => state.self.isMuted,
			),
		)
		const sampled = events.filter((event) => event._tag === "SampledStats")
		expect(sampled).toHaveLength(1)
		expect(state.statsReads).toBe(1)
	})
})
