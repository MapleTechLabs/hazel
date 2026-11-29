import { NotificationPreviews } from "@hazel/shared-screens/my-settings/platform"
import { Effect, Fiber, Stream } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import type { AppShell, ShellSounds } from "./shell"

/** The shell's sounds member over a fake UserDefaults. */
const stored = { json: null as string | null }
const calls: Array<string> = []
const sounds: ShellSounds = {
	settings: () => stored.json,
	setSettings: (json) => {
		stored.json = json
	},
	testSound: () => calls.push("testSound"),
	testNotification: (done) => done(true),
}
const globals = globalThis as { __native?: { shell: Partial<AppShell> } }
globals.__native = { shell: { sounds } }
afterAll(() => {
	delete globals.__native
})

const { notificationPreviewsLayer, soundStore } = await import("./sounds")
const { DEFAULT_SOUND_SETTINGS } = await import("@hazel/shared-screens/app/requests")

describe("soundStore", () => {
	it("starts on the web's defaults, then emits and persists each change", async () => {
		const next = { enabled: false, volume: 0.8, soundFile: "notification03", cooldownMs: 3000 } as const
		const seen = await Effect.runPromise(
			Effect.gen(function* () {
				const fiber = yield* soundStore.changes.pipe(
					Stream.take(2),
					Stream.runCollect,
					Effect.forkChild,
				)
				yield* Effect.yieldNow
				yield* soundStore.set(next)
				return yield* Fiber.join(fiber)
			}),
		)
		expect(Array.from(seen)).toEqual([DEFAULT_SOUND_SETTINGS, next])
		expect(JSON.parse(stored.json ?? "null")).toEqual(next)
	})
})

describe("notificationPreviewsLayer", () => {
	it("asks the shell to play the sound and post the test notification", async () => {
		const shown = await Effect.runPromise(
			Effect.gen(function* () {
				const previews = yield* NotificationPreviews
				yield* previews.testSound
				return yield* previews.testNotification
			}).pipe(Effect.provide(notificationPreviewsLayer)),
		)
		expect(shown).toBe(true)
		expect(calls).toEqual(["testSound"])
	})
})
