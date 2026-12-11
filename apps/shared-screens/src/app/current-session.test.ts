/**
 * The session's pure steps: a workspace picked from the list (`switchStep`), the wait for a
 * just-joined workspace's membership row (`awaitMembership`), and the first workspace of a session
 * that names none (`settled`, `firstMembership`).
 */
import { assert, describe, it } from "@effect/vitest"
import { OrganizationId } from "@hazel/schema"
import { Duration, Effect, Fiber, Option, PubSub, Ref, Stream } from "effect"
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
	/** Lets the streams pass on what they were handed (a few hops between fibers). */
	const flush = Effect.repeat(Effect.yieldNow, { times: 20 })
	/** A hold the test settles and unsettles (sources added later). */
	const hold = () => {
		let isSettled = false
		const listeners = new Set<() => void>()
		return {
			hold: {
				isSettled: () => isSettled,
				subscribe: (onChange: () => void) => {
					listeners.add(onChange)
					return () => void listeners.delete(onChange)
				},
			},
			set: (next: boolean) => {
				isSettled = next
				for (const listener of listeners) listener()
			},
		}
	}

	it.effect("reads nothing before the sources settle, then pins the first membership", () =>
		Effect.gen(function* () {
			const sources = hold()
			const rows = yield* PubSub.unbounded<
				{ readonly organization: { readonly id: OrganizationId } } | undefined
			>()
			const pinned = yield* Ref.make<ReadonlyArray<OrganizationId>>([])
			const seen = yield* Ref.make<ReadonlyArray<OrganizationId | undefined>>([])
			yield* Effect.forkChild(
				Stream.runForEach(
					firstMembership(sources.hold, Stream.fromPubSub(rows), (id) =>
						Ref.update(pinned, (p) => [...p, id]),
					),
					(next) => Ref.update(seen, (s) => [...s, next?.organization.id]),
				),
			)
			yield* flush
			// A partial answer: only the newer workspace has synced.
			yield* PubSub.publish(rows, row(acme))
			yield* flush
			assert.deepStrictEqual(yield* Ref.get(pinned), [])
			// The older one arrives, then the sources settle: it is the first.
			yield* PubSub.publish(rows, row(hazel))
			yield* Effect.sync(() => sources.set(true))
			yield* flush
			assert.deepStrictEqual(yield* Ref.get(pinned), [hazel])
			assert.deepStrictEqual(yield* Ref.get(seen), [hazel])
		}),
	)

	it.effect("settled with none, then sources added later: waits for them again before it pins", () =>
		Effect.gen(function* () {
			const sources = hold()
			const rows = yield* PubSub.unbounded<
				{ readonly organization: { readonly id: OrganizationId } } | undefined
			>()
			const pinned = yield* Ref.make<ReadonlyArray<OrganizationId>>([])
			const seen = yield* Ref.make<ReadonlyArray<OrganizationId | undefined>>([])
			yield* Effect.forkChild(
				Stream.runForEach(
					firstMembership(sources.hold, Stream.fromPubSub(rows), (id) =>
						Ref.update(pinned, (p) => [...p, id]),
					),
					(next) => Ref.update(seen, (s) => [...s, next?.organization.id]),
				),
			)
			yield* flush
			// Settled, in no workspace: a session with none, nothing pinned.
			yield* PubSub.publish(rows, undefined)
			yield* Effect.sync(() => sources.set(true))
			yield* flush
			assert.deepStrictEqual(yield* Ref.get(seen), [undefined])
			// Two workspaces' sources are added (unsettled); the newer one syncs first.
			yield* Effect.sync(() => sources.set(false))
			yield* PubSub.publish(rows, row(acme))
			yield* flush
			assert.deepStrictEqual(yield* Ref.get(pinned), [])
			yield* PubSub.publish(rows, row(hazel))
			yield* Effect.sync(() => sources.set(true))
			yield* flush
			assert.deepStrictEqual(yield* Ref.get(pinned), [hazel])
		}),
	)
})
