import { Effect, Layer, Option } from "effect"
import { KeyValueStore } from "effect/persistence/KeyValueStore"
import { describe, expect, it } from "vitest"
import { keptIn } from "./host"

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
