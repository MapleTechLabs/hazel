import { describe, expect, it } from "@effect/vitest"
import {
	composeStyles,
	createEngine,
	createHazelTheme,
	hazelAppStyles,
	hazelAppThemes,
	hazelStyles,
	hazelTokens,
	mediaTheme,
	toHex,
} from "./index.ts"

describe("Hazel style engine", () => {
	it("resolves chip interaction precedence with disabled inertness and selected over hover", () => {
		const engine = createEngine(hazelTokens)
		const chip = hazelStyles.button({ variant: "chip" })
		const rest = engine.resolve(chip)
		const hovered = engine.resolve(chip, { states: ["hover"] })
		const selected = engine.resolve(chip, { states: ["selected"] })
		const selectedHover = engine.resolve(chip, { states: ["selected", "hover"] })
		const disabledHover = engine.resolve(chip, { states: ["disabled", "hover"] })

		expect(toHex(hovered.background!)).not.toBe(toHex(rest.background!))
		expect(toHex(selectedHover.background!)).toBe(toHex(selected.background!))
		expect(disabledHover.opacity).toBe(0.5)
		expect(toHex(disabledHover.background!)).toBe(toHex(rest.background!))
	})

	it("resolves mediaTheme overrides for dark-over-media chrome in both schemes", () => {
		const engine = createEngine(hazelTokens)
		const fg = engine.resolveColor(hazelTokens.color.fg, { colorScheme: "light", theme: mediaTheme })
		const bg = engine.resolveColor(hazelTokens.color.bg, { colorScheme: "light", theme: mediaTheme })
		expect(toHex(fg)).toBe("#ffffffff")
		expect(toHex(bg)).toBe("#000000ff")
	})

	it("builds scoped themes via createHazelTheme for custom brand, gray palette, and radius", () => {
		const custom = createHazelTheme(
			{ primary: "#099250", grayPalette: "gray-warm", radius: "round" },
			{ name: "emerald-round" },
		)
		const engine = createEngine(hazelTokens)
		const primary = engine.resolveColor(hazelTokens.color.primary, {
			colorScheme: "light",
			theme: custom,
		})
		expect(toHex(primary)).toBe("#099250ff")
		const btn = engine.resolve(hazelStyles.button({ variant: "primary" }), { theme: custom })
		expect(btn.radiusTopStart).toBe(12)
	})

	it("resolves Hazel extension styles including shortcutCap variants and gifRetry", () => {
		const engine = createEngine(hazelTokens)
		const capDefault = engine.resolve(hazelAppStyles.shortcutCap())
		const capEmphasized = engine.resolve(hazelAppStyles.shortcutCap({ emphasized: true }))
		expect(toHex(capDefault.color!)).not.toBe(toHex(capEmphasized.color!))
		expect(toHex(capEmphasized.color!)).toBe(
			toHex(engine.resolveColor(hazelTokens.color.primary, { colorScheme: "light" })),
		)

		const retry = engine.resolve(hazelAppStyles.gifRetry)
		expect(retry.height).toBe(32)
		const denseRetry = engine.resolve(hazelAppStyles.gifRetry, { theme: hazelAppThemes.dense })
		expect(denseRetry.paddingStart).toBe(8)
	})

	it("interns composed styles deterministically", () => {
		const a = composeStyles(hazelStyles.card, hazelAppStyles.message({ pinned: true }))
		const b = composeStyles(hazelStyles.card, hazelAppStyles.message({ pinned: true }))
		expect(a).toBe(b)
	})
})
