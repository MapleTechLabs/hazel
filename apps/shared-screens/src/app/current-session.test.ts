/**
 * The session's pure steps: a workspace picked from the list (`switchStep`) and the wait for a
 * just-joined workspace's membership row (`awaitMembership`).
 */
import { assert, describe, it } from "@effect/vitest"
import { OrganizationId } from "@hazel/schema"
import { Duration, Effect, Fiber, Option, Stream } from "effect"
import { TestClock } from "effect/testing"
import { awaitMembership, switchStep } from "./current-session"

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
