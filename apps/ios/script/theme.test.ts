import type { ThemePreference } from "@hazel/shared-screens/app/requests"
import { Effect, Fiber, Stream } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import type { ShellTheme } from "./shell"

/** The shell's theme store, as `ThemeSettings` keeps it: what was applied, last first. */
const applied: Array<{ preference: string; palette: string }> = []
const stored: ThemePreference = {
	mode: "dark",
	customization: { primary: "#1570EF" as never, grayPalette: "gray-warm", radius: "round" },
}
const theme: ShellTheme = {
	stored: () => JSON.stringify(stored),
	apply: (preference, palette) => void applied.push({ preference, palette }),
}
;(globalThis as { __native?: unknown }).__native = { shell: { theme } }
afterAll(() => {
	delete (globalThis as { __native?: unknown }).__native
})

describe("themeStore", () => {
	it("starts from the stored preference, re-applies it, then applies, keeps and emits each set", async () => {
		const { themeStore } = await import("./theme")
		const next: ThemePreference = {
			...stored,
			mode: "light",
			customization: { ...stored.customization, radius: "tight" },
		}
		const seen = await Effect.runPromise(
			Effect.gen(function* () {
				const fiber = yield* themeStore.changes.pipe(
					Stream.take(2),
					Stream.runCollect,
					Effect.forkChild,
				)
				yield* Effect.yieldNow
				yield* themeStore.set(next)
				return Array.from(yield* Fiber.join(fiber))
			}),
		)
		expect(seen).toEqual([stored, next])
		expect(applied.map((a) => JSON.parse(a.preference))).toEqual([stored, next])
		const first = JSON.parse(applied[0]?.palette ?? "{}")
		expect(first.radiusScale).toBe(1.5)
		// The blue swatch's 600 (rgb 21 112 239) is the primary in both appearances.
		expect(first.colors.primary.slice(0, 3)).toEqual([0.082353, 0.439216, 0.937255])
		expect(JSON.parse(applied[1]?.palette ?? "{}").radiusScale).toBe(0.5)
	})
})
