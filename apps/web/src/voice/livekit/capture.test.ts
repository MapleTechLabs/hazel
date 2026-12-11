import { Deferred, Effect, Exit, Fiber } from "effect"
import { describe, expect, test } from "vitest"
import { publishCaptured } from "./capture"

/** A camera or a screen the browser hands over late: never left on after the call. */

const track = (name: string, log: Array<string>) => ({ name, stop: () => void log.push(`stop ${name}`) })
type Track = ReturnType<typeof track>

/** A prompt the test answers when it likes. */
const prompt = <A>() => {
	const answered = Deferred.makeUnsafe<A>()
	return {
		asked: Effect.runPromise(Deferred.await(answered)),
		answer: (value: A) => Deferred.doneUnsafe(answered, Exit.succeed(value)),
	}
}

const failed = (cause: unknown) => ({ _tag: "Failed" as const, cause })
const turn = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("a capture for a call", () => {
	test("is published once the browser hands it over, and is then nobody's to stop", async () => {
		const log: Array<string> = []
		await Effect.runPromise(
			publishCaptured<Track, ReturnType<typeof failed>>({
				acquire: async () => [track("camera", log)],
				onFailure: failed,
				publish: (captured) => Effect.sync(() => void log.push(`publish ${captured.name}`)),
			}),
		)
		expect(log).toEqual(["publish camera"])
	})

	test("answered after the call was left: stopped at once, and never published", async () => {
		const log: Array<string> = []
		const { asked, answer } = prompt<ReadonlyArray<Track>>()
		const fiber = Effect.runFork(
			publishCaptured<Track, ReturnType<typeof failed>>({
				acquire: () => asked,
				onFailure: failed,
				publish: (captured) => Effect.sync(() => void log.push(`publish ${captured.name}`)),
			}),
		)
		// The camera prompt is open; the user hangs up, then allows the camera.
		await Effect.runPromise(Fiber.interrupt(fiber))
		answer([track("camera", log)])
		await turn()
		expect(log).toEqual(["stop camera"])
	})

	test("left while it is being published: a screen and its sound are both stopped", async () => {
		const log: Array<string> = []
		const publishing = prompt<void>()
		const fiber = Effect.runFork(
			publishCaptured<Track, ReturnType<typeof failed>>({
				acquire: async () => [track("screen", log), track("screen sound", log)],
				onFailure: failed,
				publish: () => Effect.promise(() => publishing.asked),
			}),
		)
		await turn()
		await Effect.runPromise(Fiber.interrupt(fiber))
		expect(log).toEqual(["stop screen", "stop screen sound"])
	})

	test("a capture that would not publish is stopped, and the failure is the caller's", async () => {
		const log: Array<string> = []
		const exit = await Effect.runPromiseExit(
			publishCaptured<Track, ReturnType<typeof failed>>({
				acquire: async () => [track("camera", log)],
				onFailure: failed,
				publish: () => Effect.fail(failed("not allowed to publish")),
			}),
		)
		expect(exit).toEqual(Exit.fail(failed("not allowed to publish")))
		expect(log).toEqual(["stop camera"])
	})

	test("a prompt refused is the caller's to say, with nothing captured", async () => {
		const denied = Object.assign(new Error("denied"), { name: "NotAllowedError" })
		const exit = await Effect.runPromiseExit(
			publishCaptured<Track, ReturnType<typeof failed>>({
				acquire: async () => {
					throw denied
				},
				onFailure: failed,
				publish: () => Effect.void,
			}),
		)
		expect(exit).toEqual(Exit.fail(failed(denied)))
	})

	test("an acquire that throws before it returns a promise is refused the same way", async () => {
		const broken = new Error("no devices")
		const exit = await Effect.runPromiseExit(
			publishCaptured<Track, ReturnType<typeof failed>>({
				acquire: () => {
					throw broken
				},
				onFailure: failed,
				publish: () => Effect.void,
			}),
		)
		expect(exit).toEqual(Exit.fail(failed(broken)))
	})
})
