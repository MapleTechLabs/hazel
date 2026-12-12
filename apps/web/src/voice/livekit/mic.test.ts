import { ChannelId } from "@hazel/schema"
import type { VoiceEvent, VoiceStart } from "@hazel/shared-screens/voice/protocol"
import type { Room } from "livekit-client"
import { Effect, Fiber } from "effect"
import { describe, expect, test } from "vitest"
import type { NoiseFilter, NoiseFilterKind } from "../input-stage"
import { type MicPlatform, makeMic } from "./mic"
import type { LiveKit } from "./sdk"

/**
 * The input stage as far as the mic uses it: the filter it holds, what it was asked, and how it
 * reports a filter that stopped on its own (`lose`, as the real stage does when its model crashes).
 */
class FakeStage {
	noise: NoiseFilterKind | null = null
	readonly noiseCalls: Array<NoiseFilterKind | null> = []
	constructor(
		readonly filterStarts: boolean,
		readonly onLost: (kind: NoiseFilterKind) => void,
	) {}
	/** The running filter crashed: out of the path, and the mic is told. */
	lose() {
		const kind = this.noise
		this.noise = null
		if (kind !== null) this.onLost(kind)
	}
	setGate() {}
	async setNoise(next: { readonly kind: NoiseFilterKind } | null) {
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
			function Stage(_gate: unknown, onLost: (kind: NoiseFilterKind) => void) {
				const stage = new FakeStage(filterStarts, onLost)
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
		/** The browser's suppression asked for, in order. */
		readonly suppression: Array<boolean> = []
		getProcessor = () => this.processor
		setProcessor = async (processor: unknown) => {
			this.processor = processor
		}
		applyConstraints = async (constraints: { readonly noiseSuppression: boolean }) => {
			this.suppression.push(constraints.noiseSuppression)
		}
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
 * The mic on `call`, its noise set to Hazel's filter; what the call was told. `then` runs after,
 * and the work it forked is awaited too.
 */
const chooseHazel = (
	call: ReturnType<typeof fakeCall>,
	platform: MicPlatform,
	then: () => void = () => undefined,
) =>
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
		then()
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
		expect(call.track.suppression).toEqual([false])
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
		// Out of the path once it failed, and the browser's suppression back on in its place.
		expect(made[0]?.noiseCalls).toEqual(["hazel", null])
		expect(call.track.suppression).toEqual([true])
	})

	test("a filter that crashes mid-call is taken out, the browser's suppression is back, and the call is told", async () => {
		const call = fakeCall(false)
		const { platform, made } = fakePlatform(true)
		const events = await Effect.runPromise(chooseHazel(call, platform, () => made[0]?.lose()))
		expect(events).toContainEqual({ _tag: "NoiseUnavailable", filter: "hazel", reason: "failed" })
		// Off beside the running filter, then on again once it crashed.
		expect(call.track.suppression).toEqual([false, true])
		expect(made[0]?.noise).toBe(null)
		expect(made[0]?.noiseCalls).toEqual(["hazel", null])
	})
})
