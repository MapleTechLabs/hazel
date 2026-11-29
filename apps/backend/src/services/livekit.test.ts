import { ConfigProvider, Effect, Layer } from "effect"
import { describe, expect, it } from "vitest"
import { LiveKit } from "./livekit"

const KEYS = {
	LIVEKIT_URL: "wss://livekit.test",
	LIVEKIT_API_KEY: "lk-key",
	LIVEKIT_API_SECRET: "lk-secret",
}

const participant = { identity: "user-1", name: "Ada Lovelace", avatarUrl: null }

/** A token asked of a LiveKit service configured with `config`: its answer, or the error's tag. */
const accessToken = (config: Record<string, string>) =>
	Effect.runPromise(
		Effect.gen(function* () {
			const liveKit = yield* LiveKit
			return yield* liveKit.accessToken("hazel-room", participant)
		}).pipe(
			Effect.catchTag("VoiceNotConfiguredError", (error) => Effect.succeed(error._tag)),
			Effect.provide(
				LiveKit.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(config)))),
			),
		),
	)

describe("LiveKit", () => {
	it("hands out the server's URL and a token when every key is set", async () => {
		const answer = await accessToken(KEYS)
		expect(answer).toMatchObject({ url: "wss://livekit.test" })
	})

	it.each(Object.keys(KEYS))("is not configured without %s", async (missing) => {
		const config = Object.fromEntries(Object.entries(KEYS).filter(([name]) => name !== missing))
		expect(await accessToken(config)).toBe("VoiceNotConfiguredError")
	})
})
