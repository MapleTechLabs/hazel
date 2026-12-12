import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { makeAccessTokenCache } from "./access-token-cache"

describe("the access token cache", () => {
	it("answers unavailable when the exchange dies, and the next read exchanges again", async () => {
		let calls = 0
		const answer = await Effect.runPromise(
			Effect.gen(function* () {
				const cache = yield* makeAccessTokenCache({
					// A keychain read that throws: a defect, not a typed failure.
					exchange: Effect.suspend(() => {
						calls++
						return calls === 1
							? Effect.die(new Error("keychain"))
							: Effect.succeed({ _tag: "Token" as const, token: "t", expiresInMs: 60 * 60_000 })
					}),
					timeout: "5 seconds",
				})
				const first = yield* cache.read
				const second = yield* cache.read
				return [first, second]
			}).pipe(Effect.timeout("2 seconds")),
		)
		expect(answer).toEqual(["unavailable", "t"])
	})
})
