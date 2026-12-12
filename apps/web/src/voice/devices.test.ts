import { Effect, Fiber, Stream } from "effect"
import { afterEach, describe, expect, test, vi } from "vitest"
import { devicesOf, inputLevels, krispRunsOn, meterProcessing, micAccessOf } from "./devices"
import { levelOf } from "./gate"
import { micProblemOf, noiseHint, noiseOptions } from "@hazel/shared-screens/voice/VoiceDevicePicker"

describe("devicesOf", () => {
	const listed = [
		{ kind: "audioinput", deviceId: "default", label: "Default - MacBook Pro Microphone" },
		{ kind: "audioinput", deviceId: "mic-1", label: "MacBook Pro Microphone" },
		{ kind: "audioinput", deviceId: "mic-2", label: "Shure MV7" },
		{ kind: "audiooutput", deviceId: "communications", label: "Communications - Speakers" },
		{ kind: "audiooutput", deviceId: "out-1", label: "MacBook Pro Speakers" },
		{ kind: "videoinput", deviceId: "cam-1", label: "FaceTime HD Camera" },
	]

	test("lists microphones, speakers and cameras, without the system's aliases", () => {
		expect(devicesOf(listed, true)).toEqual({
			inputs: [
				{ id: "mic-1", label: "MacBook Pro Microphone" },
				{ id: "mic-2", label: "Shure MV7" },
			],
			outputs: [{ id: "out-1", label: "MacBook Pro Speakers" }],
			cameras: [{ id: "cam-1", label: "FaceTime HD Camera" }],
			canPickOutput: true,
			micAccess: "unknown",
			hasMic: true,
		})
	})

	test("a camera the browser has not named yet (no access so far) is numbered", () => {
		expect(devicesOf([{ kind: "videoinput", deviceId: "cam-9", label: "" }], true).cameras).toEqual([
			{ id: "cam-9", label: "Camera 1" },
		])
	})

	test("a browser that cannot route audio offers no speakers", () => {
		expect(devicesOf(listed, false)).toMatchObject({ outputs: [], canPickOutput: false })
	})

	test("before the page has had the mic, devices have no label: they are numbered", () => {
		const unnamed = [
			{ kind: "audioinput", deviceId: "a", label: "" },
			{ kind: "audioinput", deviceId: "b", label: "" },
		]
		expect(devicesOf(unnamed, true).inputs).toEqual([
			{ id: "a", label: "Microphone 1" },
			{ id: "b", label: "Microphone 2" },
		])
	})
})

describe("micAccessOf", () => {
	test("a permission's state is the mic's access; a browser that has none to ask is unknown", () => {
		expect(micAccessOf("granted")).toBe("granted")
		expect(micAccessOf("denied")).toBe("denied")
		expect(micAccessOf("prompt")).toBe("prompt")
		expect(micAccessOf(undefined)).toBe("unknown")
		expect(devicesOf([], true, "denied").micAccess).toBe("denied")
	})
})

describe("micProblemOf", () => {
	const none = { inputs: [], outputs: [], cameras: [], canPickOutput: true, hasMic: false }

	test("a blocked mic says so, and how to allow it", () => {
		expect(micProblemOf({ ...none, micAccess: "denied" })?.title).toBe("Microphone access is blocked")
	})

	test("no mic at all is said only once the page may list them", () => {
		expect(micProblemOf({ ...none, micAccess: "granted" })?.title).toBe("No microphone found")
		// Before the mic was allowed a browser lists nothing: that is not a missing mic.
		expect(micProblemOf({ ...none, micAccess: "prompt" })).toBeNull()
		expect(micProblemOf({ ...none, micAccess: "unknown" })).toBeNull()
	})

	test("a mic the browser has not identified yet is no missing mic", () => {
		expect(micProblemOf({ ...none, micAccess: "granted", hasMic: true })).toBeNull()
		expect(devicesOf([{ deviceId: "", kind: "audioinput", label: "" }], true)).toMatchObject({
			inputs: [],
			hasMic: true,
		})
	})

	test("nothing is wrong with a mic to test, or before the browser has answered", () => {
		expect(
			micProblemOf({
				...none,
				inputs: [{ id: "mic-1", label: "Mic" }],
				micAccess: "granted",
				hasMic: true,
			}),
		).toBeNull()
		expect(micProblemOf(null)).toBeNull()
	})
})

describe("levelOf", () => {
	const tone = (amplitude: number) =>
		Float32Array.from({ length: 512 }, (_, index) => amplitude * Math.sin(index / 4))

	test("silence is empty, and no samples are silence", () => {
		expect(levelOf(new Float32Array(512))).toBe(0)
		expect(levelOf([])).toBe(0)
	})

	test("a louder mic reads higher, and full scale tops out", () => {
		const whisper = levelOf(tone(0.01))
		const speech = levelOf(tone(0.2))
		expect(whisper).toBeGreaterThan(0)
		expect(speech).toBeGreaterThan(whisper)
		expect(levelOf(tone(1))).toBeLessThanOrEqual(1)
		expect(levelOf(tone(4))).toBe(1)
	})

	test("anything under the floor reads as nothing", () => {
		expect(levelOf(tone(0.0001))).toBe(0)
	})
})

describe("krispRunsOn", () => {
	const safari = (version: string) =>
		`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Safari/605.1.15`

	test("is Safari from 17.4 on, as the filter itself says", () => {
		expect(krispRunsOn(safari("17.3"))).toBe(false)
		expect(krispRunsOn(safari("16.6"))).toBe(false)
		expect(krispRunsOn(safari("17.4"))).toBe(true)
		expect(krispRunsOn(safari("18.1"))).toBe(true)
	})

	test("is every other browser, whose user agents also say Safari", () => {
		expect(
			krispRunsOn(
				"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
			),
		).toBe(true)
		expect(krispRunsOn("Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0")).toBe(
			true,
		)
	})

	test("takes a WebKit browser that hides its version at its word: the session asks the filter", () => {
		expect(
			krispRunsOn(
				"Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1",
			),
		).toBe(true)
	})
})

describe("the meter's capture", () => {
	test("leaves the browser's noise suppression off for Hazel's filter, which the meter runs itself", () => {
		expect(meterProcessing("hazel")).toEqual({
			echoCancellation: true,
			noiseSuppression: false,
			autoGainControl: true,
		})
	})

	test("is cleaned by the browser where the call's mic is, and for Krisp, which needs a call", () => {
		expect(meterProcessing("standard").noiseSuppression).toBe(true)
		expect(meterProcessing("krisp").noiseSuppression).toBe(true)
		expect(meterProcessing("krispVoices").noiseSuppression).toBe(true)
	})

	test("is as the mic gives it with noise suppression off, and keeps echo cancellation", () => {
		expect(meterProcessing("off")).toEqual({
			echoCancellation: true,
			noiseSuppression: false,
			autoGainControl: true,
		})
	})
})

describe("the noise suppression choices", () => {
	const values = (canKrisp: boolean) => noiseOptions(canKrisp).map((choice) => choice.value)

	test("are Hazel's own first, then Krisp's two, the browser's and none, where Krisp can run", () => {
		expect(values(true)).toEqual(["hazel", "krisp", "krispVoices", "standard", "off"])
		expect(noiseOptions(true)[0]?.label).toBe("Hazel (on-device)")
	})

	test("leave Krisp out where it cannot run: a self-hosted server has no use for the choice", () => {
		expect(values(false)).toEqual(["hazel", "standard", "off"])
	})
})

describe("the line under the noise suppression choice", () => {
	test("says what the filter in use does", () => {
		expect(noiseHint("hazel", null, false)).toEqual({
			text: "Removes background noise, on this device.",
			isWarning: false,
		})
		expect(noiseHint("krisp", null, true).text).toBe("Removes background noise around you.")
		expect(noiseHint("krispVoices", null, true).text).toBe("Also removes other people talking near you.")
		expect(noiseHint("standard", null, true).text).toBe("Your browser's own noise suppression.")
		expect(noiseHint("off", null, true).text).toBe("Your microphone is sent as it is.")
	})

	test("is Hazel's for a Krisp choice where Krisp cannot run: that is what runs", () => {
		expect(noiseHint("krisp", null, false).text).toBe("Removes background noise, on this device.")
		expect(noiseHint("krispVoices", null, false).text).toBe("Removes background noise, on this device.")
	})

	test("says why Standard is on when the filter would not start, as something to act on", () => {
		expect(noiseHint("hazel", "failed", false)).toEqual({
			text: "Hazel's noise suppression couldn't start on this call, so Standard is on. Pick Hazel to try again.",
			isWarning: true,
		})
		expect(noiseHint("krisp", "failed", true)).toEqual({
			text: "Krisp couldn't start on this call, so Standard is on. Pick Krisp to try again.",
			isWarning: true,
		})
	})

	test("says a browser cannot run the filter, calmly: there is nothing to retry", () => {
		expect(noiseHint("hazel", "unsupported", false)).toEqual({
			text: "Hazel's noise suppression doesn't run in this browser, so Standard is on.",
			isWarning: false,
		})
		expect(noiseHint("krisp", "unsupported", true)).toEqual({
			text: "Krisp doesn't run in this browser, so Standard is on.",
			isWarning: false,
		})
	})

	test("says nothing of a failure for a choice that needs no filter", () => {
		expect(noiseHint("standard", "failed", true).isWarning).toBe(false)
		expect(noiseHint("off", "failed", false).text).toBe("Your microphone is sent as it is.")
	})
})

describe("inputLevels", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	test("a meter the browser refuses an audio context for stops its mic at once", async () => {
		const stop = vi.fn()
		const stream = { getTracks: () => [{ stop }] }
		vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => stream } })
		// Chromium's limit on audio contexts, or a context the page may not make.
		vi.stubGlobal(
			"AudioContext",
			class {
				constructor() {
					throw new DOMException("too many contexts", "NotSupportedError")
				}
			},
		)
		await Effect.runPromise(
			Effect.gen(function* () {
				const levels = yield* Effect.forkChild(Stream.runDrain(inputLevels(null, "standard")))
				// The level stream is still open (the meter stays empty), yet the mic is no longer capturing.
				yield* Effect.sleep("20 millis")
				expect(stop).toHaveBeenCalledTimes(1)
				yield* Fiber.interrupt(levels)
			}),
		)
		expect(stop).toHaveBeenCalledTimes(1)
	})
})
