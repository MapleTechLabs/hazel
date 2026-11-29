import { describe, expect, test } from "vitest"
import { devicesOf, krispRunsOn, micAccessOf } from "./devices"
import { levelOf } from "./gate"
import { micProblemOf } from "./VoiceDevicePicker"

describe("devicesOf", () => {
	const listed = [
		{ kind: "audioinput", deviceId: "default", label: "Default - MacBook Pro Microphone" },
		{ kind: "audioinput", deviceId: "mic-1", label: "MacBook Pro Microphone" },
		{ kind: "audioinput", deviceId: "mic-2", label: "Shure MV7" },
		{ kind: "audiooutput", deviceId: "communications", label: "Communications - Speakers" },
		{ kind: "audiooutput", deviceId: "out-1", label: "MacBook Pro Speakers" },
		{ kind: "videoinput", deviceId: "cam-1", label: "FaceTime HD Camera" },
	]

	test("lists microphones and speakers, without the system's aliases or cameras", () => {
		expect(devicesOf(listed, true)).toEqual({
			inputs: [
				{ id: "mic-1", label: "MacBook Pro Microphone" },
				{ id: "mic-2", label: "Shure MV7" },
			],
			outputs: [{ id: "out-1", label: "MacBook Pro Speakers" }],
			canPickOutput: true,
			micAccess: "unknown",
			hasMic: true,
		})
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
	const none = { inputs: [], outputs: [], canPickOutput: true, hasMic: false }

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
