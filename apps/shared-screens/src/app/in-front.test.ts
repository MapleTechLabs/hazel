/**
 * `isInFront`: a page is in front while the shell's front screen is its own (a query aside), not
 * while another is pushed over it or another tab shows; with no `ScreenInFront`, always.
 */
import { Effect, Fiber, Stream } from "effect"
import { describe, expect, it } from "vitest"
import { isInFront, ScreenInFront } from "./in-front"

const channel = "/acme/chat/c1"

describe("isInFront", () => {
	it("is always in front on a host that keeps no screen out of sight", async () => {
		const seen = await Effect.runPromise(Stream.runCollect(isInFront(channel)))
		expect(seen).toEqual([true])
	})

	it("follows the screen in front", async () => {
		const seen = await Effect.runPromise(
			Effect.gen(function* () {
				const front = yield* ScreenInFront
				const fiber = yield* Effect.forkChild(Stream.runCollect(Stream.take(isInFront(channel), 4)))
				yield* Effect.yieldNow
				yield* front.set(channel) // still in front: no change
				yield* Effect.yieldNow
				yield* front.set("/acme/chat/c1/files") // pushed over it
				yield* Effect.yieldNow
				yield* front.set(`${channel}?messageId=m1`) // back, at a message
				yield* Effect.yieldNow
				yield* front.set("/acme/activity") // another tab
				return yield* Fiber.join(fiber)
			}).pipe(Effect.provide(ScreenInFront.layer)),
		)
		expect(seen).toEqual([true, false, true, false])
	})
})
