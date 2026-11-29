import { describe, expect, test } from "vitest"
import { devicesOf, levelOf } from "./devices"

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
