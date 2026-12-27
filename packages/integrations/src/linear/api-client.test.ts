import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { afterEach, vi } from "vitest"
import { LinearApiClient } from "./api-client"

afterEach(() => void vi.unstubAllGlobals())

const refusedWith = (message: string) => {
	vi.stubGlobal("fetch", async () => Response.json({ errors: [{ message }] }))
	return Effect.gen(function* () {
		const linear = yield* LinearApiClient
		return yield* Effect.flip(linear.getAccountInfo("token"))
	}).pipe(Effect.provide(LinearApiClient.layer))
}

describe("a refusal of Linear's", () => {
	it.effect("is named by its kind, also when Linear words it the same", () =>
		Effect.gen(function* () {
			for (const message of ["Unauthorized", "Linear authentication failed"]) {
				expect((yield* refusedWith(message)).message).toBe("Linear authentication failed")
			}
		}),
	)

	it.effect("of no known kind keeps none of its text", () =>
		Effect.gen(function* () {
			expect((yield* refusedWith("marker")).message).toBe("Linear refused the request")
		}),
	)
})
