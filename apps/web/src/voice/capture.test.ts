import { describe, expect, test } from "vitest"
import { CallLeft, publishCaptured } from "./capture"

/** A camera or a screen the browser hands over late: never left on after the call. */

const track = (name: string, log: Array<string>) => ({ name, stop: () => void log.push(`stop ${name}`) })
type Track = ReturnType<typeof track>

/** A prompt the test answers when it likes. */
const prompt = <A>() => {
	let answer: (value: A) => void = () => undefined
	const asked = new Promise<A>((resolve) => {
		answer = resolve
	})
	return { asked, answer }
}

describe("a capture for a call", () => {
	test("is published once the browser hands it over, and is then nobody's to stop", async () => {
		const log: Array<string> = []
		const pending = new Set<Track>()
		await publishCaptured<Track>({
			acquire: async () => [track("camera", log)],
			publish: async (captured) => void log.push(`publish ${captured.name}`),
			isLeft: () => false,
			pending,
		})
		expect(log).toEqual(["publish camera"])
		expect(pending.size).toBe(0)
	})

	test("answered after the call was left: stopped at once, and never published", async () => {
		const log: Array<string> = []
		const { asked, answer } = prompt<ReadonlyArray<Track>>()
		let left = false
		const done = publishCaptured<Track>({
			acquire: () => asked,
			publish: async (captured) => void log.push(`publish ${captured.name}`),
			isLeft: () => left,
			pending: new Set(),
		})
		// The camera prompt is open; the user hangs up, then allows the camera.
		left = true
		answer([track("camera", log)])
		await expect(done).rejects.toBeInstanceOf(CallLeft)
		expect(log).toEqual(["stop camera"])
	})

	test("a screen and its sound are both stopped", async () => {
		const log: Array<string> = []
		await expect(
			publishCaptured<Track>({
				acquire: async () => [track("screen", log), track("screen sound", log)],
				publish: async () => undefined,
				isLeft: () => true,
				pending: new Set(),
			}),
		).rejects.toBeInstanceOf(CallLeft)
		expect(log).toEqual(["stop screen", "stop screen sound"])
	})

	test("left while it is being published: in `pending` for the leaving to stop, and stopped after", async () => {
		const log: Array<string> = []
		const pending = new Set<Track>()
		const publishing = prompt<void>()
		let left = false
		const done = publishCaptured<Track>({
			acquire: async () => [track("camera", log)],
			publish: () => publishing.asked,
			isLeft: () => left,
			pending,
		})
		await Promise.resolve()
		await Promise.resolve()
		expect(Array.from(pending, (captured) => captured.name)).toEqual(["camera"])
		left = true
		publishing.answer()
		await expect(done).rejects.toBeInstanceOf(CallLeft)
		expect(log).toEqual(["stop camera"])
		expect(pending.size).toBe(0)
	})

	test("a capture that would not publish is stopped, and the failure is the caller's", async () => {
		const log: Array<string> = []
		const refused = new Error("not allowed to publish")
		await expect(
			publishCaptured<Track>({
				acquire: async () => [track("camera", log)],
				publish: async () => {
					throw refused
				},
				isLeft: () => false,
				pending: new Set(),
			}),
		).rejects.toBe(refused)
		expect(log).toEqual(["stop camera"])
	})

	test("a prompt refused is the caller's to say, with nothing captured", async () => {
		const denied = Object.assign(new Error("denied"), { name: "NotAllowedError" })
		await expect(
			publishCaptured<Track>({
				acquire: async () => {
					throw denied
				},
				publish: async () => undefined,
				isLeft: () => false,
				pending: new Set(),
			}),
		).rejects.toBe(denied)
	})
})
