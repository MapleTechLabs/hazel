import { AppRequest } from "@hazel/shared-screens/app/requests"
import { ChannelId } from "@hazel/schema"
import { Effect, Layer, Option, Stream } from "effect"
import { KeyValueStore } from "effect/persistence/KeyValueStore"
import { describe, expect, it } from "vitest"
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
