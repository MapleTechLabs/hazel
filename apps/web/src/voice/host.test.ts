import { AppRequest } from "@hazel/shared-screens/app/requests"
import type { CallRequest } from "@hazel/shared-screens/voice/host"
import { ChannelId } from "@hazel/schema"
import { Effect, Layer, Option, Stream } from "effect"
import { KeyValueStore } from "effect/persistence/KeyValueStore"
import { afterEach, describe, expect, it, vi } from "vitest"
import { publish } from "../root/bus"
import { callRequests, keptIn } from "./host"

/** A browser that throws on reaching its storage (a sandboxed frame, blocked site data). */
const refused = Layer.sync(KeyValueStore)(() => {
	throw new DOMException("The operation is insecure.", "SecurityError")
})

describe("a call's kept text", () => {
	it("keeps it in memory where the browser refuses the storage, so the host still builds", async () => {
		const text = await Effect.runPromise(
			Effect.gen(function* () {
				const kept = yield* keptIn(refused, "hazel.voice.settings")
				yield* kept.write("{}")
				return yield* kept.read
			}),
		)
		expect(text).toEqual(Option.some("{}"))
	})
})

describe("the calls asked for on the bus", () => {
	afterEach(() => {
		vi.useRealTimers()
	})

	const channelOf = (n: number) => ChannelId.make(`0000000${n}-0000-4000-8000-000000000001`)
	const pressJoin = (n: number) =>
		publish({
			_tag: "AppRequest",
			request: AppRequest.JoinVoice({ channelId: channelOf(n), name: "general" }),
		})
	const joined = (n: number) => AppRequest.JoinVoice({ channelId: channelOf(n), name: "general" })

	/** What a call that listens now hears first. */
	const firstHeard = (requests: Stream.Stream<CallRequest>) =>
		requests.pipe(
			Stream.take(1),
			Stream.runCollect,
			Effect.map((heard) => Array.from(heard)),
		)

	it("passes over a join pressed long before a call listens", async () => {
		vi.useFakeTimers({ toFake: ["Date"], now: 1_000_000 })
		const heard = await Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const requests = yield* callRequests
					pressJoin(1)
					vi.setSystemTime(1_010_000)
					pressJoin(2)
					return yield* firstHeard(requests)
				}),
			),
		)
		expect(heard).toEqual([joined(2)])
	})

	it("passes over a join pressed in the last shell once the next one's call listens", async () => {
		vi.useFakeTimers({ toFake: ["Date"], now: 1_000_000 })
		const heard = await Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const requests = yield* callRequests
					pressJoin(1)
					// Both are there when the first call stops; it only took the first.
					pressJoin(2)
					const first = yield* firstHeard(requests)
					vi.setSystemTime(1_000_100)
					pressJoin(3)
					return [first, yield* firstHeard(requests)]
				}),
			),
		)
		expect(heard).toEqual([[joined(1)], [joined(3)]])
	})

	it("keeps a join pressed before the call listens, and passes over what is not for the call", async () => {
		const channelId = ChannelId.make("00000001-0000-4000-8000-000000000001")
		const heard = await Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const requests = yield* callRequests
					publish({ _tag: "MarkAllRead" })
					publish({
						_tag: "AppRequest",
						request: AppRequest.JoinVoice({ channelId, name: "general" }),
					})
					return yield* requests.pipe(Stream.take(1), Stream.runCollect)
				}),
			),
		)
		expect(Array.from(heard)).toEqual([AppRequest.JoinVoice({ channelId, name: "general" })])
	})
})
