import type { VoiceEvent, VoiceStart } from "@hazel/shared-screens/voice/protocol"
import type { Room } from "livekit-client"
import { Effect, Fiber } from "effect"
import { describe, expect, test } from "vitest"
import type { NoiseFilter } from "../input-stage"
import { type MicPlatform, makeMic } from "./mic"
import type { LiveKit } from "./sdk"

/** The input stage as far as the mic uses it: the filter it holds, and what it was asked. */
class FakeStage {
	noise: string | null = null
	readonly noiseCalls: Array<string | null> = []
	constructor(readonly filterStarts: boolean) {}
	setGate() {}
	async setNoise(next: { readonly kind: string } | null) {
		this.noiseCalls.push(next?.kind ?? null)
		if (next !== null && !this.filterStarts) throw new Error("the model would not load")
		this.noise = next?.kind ?? null
	}
}

/** A browser that runs Hazel's filter, whose model starts or not; the stage it made, once made. */
const fakePlatform = (filterStarts: boolean) => {
	const made: Array<FakeStage> = []
	const platform: MicPlatform = {
		runsNoiseFilters: () => true,
		krispRunsHere: () => false,
		// SAFETY: the stage only hands the filter maker on to `setNoise`, which never calls it here.
		loadHazelFilter: async () => () => ({}) as NoiseFilter,
		loadKrisp: async () => null,
		loadStage: async () =>
			// SAFETY: `FakeStage` has the members of `InputStage` the mic calls (`noise`, `setGate`,
			// `setNoise`); the mic never reads the processor members LiveKit uses.
			function Stage() {
				const stage = new FakeStage(filterStarts)
				made.push(stage)
				return stage
			} as never,
	}
	return { platform, made }
}

/**
 * A published mic on a capture that behaves as Chromium's does: the browser's suppression reads
 * back unchanged, so turning it off restarts the capture, which `restartRefused` makes fail.
 */
const fakeCall = (restartRefused: boolean) => {
	class LocalAudioTrack {
		processor: unknown = undefined
		readonly restarts: Array<unknown> = []
		getProcessor = () => this.processor
		setProcessor = async (processor: unknown) => {
			this.processor = processor
		}
		applyConstraints = async () => undefined
		getSourceTrackSettings = () => ({ noiseSuppression: true, deviceId: "mic-1" })
		restartTrack = async (constraints: unknown) => {
			this.restarts.push(constraints)
			if (restartRefused) throw new Error("NotReadableError: the device is in use")
		}
	}
	const track = new LocalAudioTrack()
	// SAFETY: on the noise path the mic reads only `LocalAudioTrack` and `Track.Source` of the SDK.
	const sdk: LiveKit = { LocalAudioTrack, Track: { Source: { Microphone: "microphone" } } } as never
	// SAFETY: on the noise path the mic reads only its publication from the room.
	const room: Room = {
		localParticipant: { getTrackPublication: () => ({ track }), isMicrophoneEnabled: true },
	} as never
	return { sdk, room, track }
}

const start: VoiceStart = {
	muted: false,
	deafened: false,
	inputId: null,
	outputId: null,
	cameraId: null,
	peerVolumes: {},
	noise: "standard",
	input: { mode: "voice", sensitivity: null },
}

/** The mic on `call`, its noise set to Hazel's filter; what the call was told. */
const chooseHazel = (call: ReturnType<typeof fakeCall>, platform: MicPlatform) =>
	Effect.gen(function* () {
		const events: Array<VoiceEvent> = []
		const forked: Array<Fiber.Fiber<void>> = []
		const mic = yield* makeMic({
			sdk: call.sdk,
			room: call.room,
			url: "wss://self-hosted.example",
			start,
			emit: (event) => events.push(event),
			changed: () => undefined,
			fork: (effect) => {
				const fiber = Effect.runFork(effect)
				forked.push(fiber)
				return fiber
			},
			platform,
		})
		yield* mic.setNoise("hazel", false)
		yield* Fiber.joinAll(forked)
		return events
	})

describe("the mic's noise filter", () => {
	test("a capture that refuses to drop its own suppression leaves the running filter on", async () => {
		const call = fakeCall(true)
		const { platform, made } = fakePlatform(true)
		const events = await Effect.runPromise(chooseHazel(call, platform))
		// The restart was tried, and refused.
		expect(call.track.restarts).toHaveLength(1)
		// Not blamed on the filter: nothing told, and the filter stays in the path.
		expect(events.filter((event) => event._tag === "NoiseUnavailable")).toEqual([])
		expect(made[0]?.noiseCalls).toEqual(["hazel"])
		expect(made[0]?.noise).toBe("hazel")
	})

	test("a filter that will not start falls back to the browser's, and the call is told", async () => {
		const call = fakeCall(false)
		const { platform, made } = fakePlatform(false)
		const events = await Effect.runPromise(chooseHazel(call, platform))
		expect(events).toContainEqual({ _tag: "NoiseUnavailable", filter: "hazel", reason: "failed" })
		// Out of the path once it failed.
		expect(made[0]?.noiseCalls).toEqual(["hazel", null])
	})
})
