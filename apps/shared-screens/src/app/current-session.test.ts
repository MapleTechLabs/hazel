/**
 * The session's pure steps: a workspace picked from the list (`switchStep`), the wait for a
 * just-joined workspace's membership row (`awaitMembership`), and the first workspace of a session
 * that names none (`settled`, `firstMembership`).
 */
import { assert, describe, it } from "@effect/vitest"
import { OrganizationId } from "@hazel/schema"
import { Deferred, Duration, Effect, Fiber, Option, Ref, Stream } from "effect"
import { TestClock } from "effect/testing"
import { awaitMembership, firstMembership, settled, switchStep } from "./current-session"

const hazel = OrganizationId.make("00000002-0000-4000-8000-000000000001")
const acme = OrganizationId.make("00000002-0000-4000-8000-000000000002")

describe("switchStep", () => {
	it("a workspace with no slug opens its setup step", () => {
		assert.deepStrictEqual(
			switchStep({ current: hazel, isIn: false, organizationId: hazel, slug: null }),
			{
				_tag: "SetUp",
			},
		)
	})

	it("the workspace the session is in goes back (More's list)", () => {
		assert.deepStrictEqual(
			switchStep({ current: hazel, isIn: true, organizationId: hazel, slug: "hazel" }),
			{
				_tag: "Back",
			},
		)
	})

	it("the same workspace while its membership is missing is asked again, never a back", () => {
		assert.deepStrictEqual(
			switchStep({ current: hazel, isIn: false, organizationId: hazel, slug: "hazel" }),
			{
				_tag: "Enter",
			},
		)
		assert.deepStrictEqual(
			switchStep({ current: hazel, isIn: true, organizationId: acme, slug: "acme" }),
			{
				_tag: "Enter",
			},
		)
	})
})

describe("awaitMembership", () => {
	it.effect("waits past an empty answer for the row that follows (a workspace just joined)", () =>
		Effect.gen(function* () {
			const found = yield* awaitMembership(Stream.make(undefined, undefined, acme), Duration.seconds(5))
			assert.deepStrictEqual(found, Option.some(acme))
		}),
	)

	it.effect("none once the wait is over", () =>
		Effect.gen(function* () {
			const fiber = yield* Effect.forkChild(
				awaitMembership(Stream.concat(Stream.make(undefined), Stream.never), Duration.seconds(5)),
			)
			yield* TestClock.adjust(Duration.seconds(5))
			assert.deepStrictEqual(yield* Fiber.join(fiber), Option.none())
		}),
	)
})

describe("settled", () => {
	it.effect("waits for the hold to settle, and is done at once when it has", () =>
		Effect.gen(function* () {
			let isSettled = false
			const listeners = new Set<() => void>()
			const hold = {
				isSettled: () => isSettled,
				subscribe: (onChange: () => void) => {
					listeners.add(onChange)
					return () => listeners.delete(onChange)
				},
			}
			const fiber = yield* Effect.forkChild(settled(hold))
			yield* Effect.yieldNow
			assert.isUndefined(fiber.pollUnsafe())
			isSettled = true
			for (const listener of listeners) listener()
			yield* Fiber.join(fiber)
			assert.strictEqual(listeners.size, 0)
			yield* settled(hold)
		}),
	)
})

describe("firstMembership", () => {
	const row = (id: OrganizationId) => ({ organization: { id } })

	it.effect("reads nothing before the sources settle, then pins the first membership", () =>
		Effect.gen(function* () {
			const gate = yield* Deferred.make<void>()
			const pinned = yield* Ref.make<OrganizationId | null>(null)
			// A partial answer first (only the newer workspace), then the settled one.
			const fiber = yield* Effect.forkChild(
				Stream.runCollect(
					firstMembership(Deferred.await(gate), Stream.make(row(hazel)), (id) =>
						Ref.set(pinned, id),
					),
				),
			)
			yield* Effect.yieldNow
			assert.isUndefined(fiber.pollUnsafe())
			assert.strictEqual(yield* Ref.get(pinned), null)
			yield* Deferred.succeed(gate, undefined)
			assert.deepStrictEqual(yield* Fiber.join(fiber), [row(hazel)])
			assert.strictEqual(yield* Ref.get(pinned), hazel)
		}),
	)

	it.effect("pins nothing while the user is in no workspace", () =>
		Effect.gen(function* () {
			const pinned = yield* Ref.make<OrganizationId | null>(null)
			const rows = yield* Stream.runCollect(
				firstMembership(Effect.void, Stream.make(undefined), (id) => Ref.set(pinned, id)),
			)
			assert.deepStrictEqual(rows, [undefined])
			assert.strictEqual(yield* Ref.get(pinned), null)
		}),
	)
})
