import { AppRequest } from "@hazel/shared-screens/app/requests"
import { CallHost } from "@hazel/shared-screens/voice/host"
import { ChannelId } from "@hazel/schema"
import { Effect, Layer, Option, Stream } from "effect"
import { KeyValueStore } from "effect/persistence/KeyValueStore"
import { afterEach, describe, expect, it, vi } from "vitest"
import { publish } from "../root/bus"
import { keptIn, webCallHostLayer } from "./host"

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

	/** What a call that starts to listen now hears first; `undefined` when nothing comes. */
	const listen = Effect.gen(function* () {
		const { requests } = yield* CallHost
		const heard = yield* requests.pipe(Stream.runHead, Effect.timeoutOption("500 millis"))
		return Option.getOrUndefined(Option.flatten(heard))
	})
	const inShell = <A>(effect: Effect.Effect<A, never, CallHost>) =>
		Effect.runPromise(Effect.provide(effect, webCallHostLayer))

	it("keeps a join pressed before the call listens, and passes over what is not for the call", async () => {
		const heard = await inShell(
			Effect.gen(function* () {
				yield* CallHost
				publish({ _tag: "MarkAllRead" })
				pressJoin(1)
				return yield* listen
			}),
		)
		expect(heard).toEqual(joined(1))
	})

	it("starts no call from a join pressed long before a call listens, but still hears the next", async () => {
		vi.useFakeTimers({ toFake: ["Date"], now: 1_000_000 })
		const heard = await inShell(
			Effect.gen(function* () {
				yield* CallHost
				pressJoin(1)
				vi.setSystemTime(1_010_000)
				const old = yield* listen
				vi.setSystemTime(1_010_100)
				pressJoin(2)
				return [old, yield* listen]
			}),
		)
		expect(heard).toEqual([undefined, joined(2)])
	})

	it("starts no call from a join left over from the last shell once the next one's call listens", async () => {
		vi.useFakeTimers({ toFake: ["Date"], now: 1_000_000 })
		const heard = await inShell(
			Effect.gen(function* () {
				yield* CallHost
				pressJoin(1)
				// Both are there when the first call stops; it only took the first.
				pressJoin(2)
				const first = yield* listen
				vi.setSystemTime(1_000_100)
				const left = yield* listen
				vi.setSystemTime(1_000_200)
				pressJoin(3)
				return [first, left, yield* listen]
			}),
		)
		expect(heard).toEqual([joined(1), undefined, joined(3)])
	})
})
