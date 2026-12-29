import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import {
	StyleContractError,
	type Style,
	StyleEngine,
	createHazelTheme,
	hazel,
	hazelApp,
	hazelAppLayouts,
	hazelAppStyles,
	hazelAppThemes,
	hazelAppTokens,
	hazelLayouts,
	hazelStyles,
	hazelThemes,
	hazelTokens,
	mediaTheme,
	style,
	toHex,
} from "./index.ts"

describe("Hazel strict design system", () => {
	it("resolves chip interaction precedence with disabled inertness and selected over hover", () => {
		const engine = StyleEngine.make(hazelTokens)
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
		const engine = StyleEngine.make(hazelAppTokens)
		const fg = engine.resolveColor(hazelAppTokens.color.fg, { colorScheme: "light", theme: mediaTheme })
		const bg = engine.resolveColor(hazelAppTokens.color.bg, { colorScheme: "light", theme: mediaTheme })
		expect(toHex(fg)).toBe("#ffffffff")
		expect(toHex(bg)).toBe("#000000ff")
	})

	it("draws a selected segment and the account card in the dark theme's own grey", () => {
		const engine = StyleEngine.make(hazelAppTokens)
		const dark = (name: "segment-selected" | "account-card" | "account-card-hover") =>
			toHex(engine.resolveColor(hazelAppTokens.color[name], { colorScheme: "dark" }))
		expect(dark("segment-selected")).toBe("#2e2e2eff")
		expect(dark("account-card")).toBe("#2e2e2e33")
		expect(dark("account-card-hover")).toBe("#2e2e2e80")
	})

	it("builds scoped branded themes via createHazelTheme for custom brand, gray palette, and radius", () => {
		const custom = createHazelTheme(
			{ primary: "#099250", grayPalette: "gray-warm", radius: "round" },
			{ name: "emerald-round" },
		)
		expect(hazel.isTheme(custom)).toBe(true)
		expect(() => hazel.assertTheme(custom)).not.toThrow()

		const engine = StyleEngine.make(hazelTokens)
		const primary = engine.resolveColor(hazelTokens.color.primary, {
			colorScheme: "light",
			theme: custom,
		})
		expect(toHex(primary)).toBe("#099250ff")
		const btn = engine.resolve(hazelStyles.button({ variant: "primary" }), { theme: custom })
		expect(btn.radiusTopStart).toBe(12)
	})

	it("resolves strict Hazel application styles including shortcutCap variants and gifRetry", () => {
		const engine = StyleEngine.make(hazelAppTokens)
		const capDefault = engine.resolve(hazelAppStyles.shortcutCap())
		const capEmphasized = engine.resolve(hazelAppStyles.shortcutCap({ emphasized: true }))
		expect(toHex(capDefault.color!)).not.toBe(toHex(capEmphasized.color!))
		expect(toHex(capEmphasized.color!)).toBe(
			toHex(engine.resolveColor(hazelAppTokens.color.primary, { colorScheme: "light" })),
		)

		const retry = engine.resolve(hazelAppStyles.gifRetry)
		expect(retry.height).toBe(32)
		const denseRetry = engine.resolve(hazelAppStyles.gifRetry, { theme: hazelAppThemes.dense })
		expect(denseRetry.paddingStart).toBe(8)
	})

	it("interns composed branded styles deterministically", () => {
		const a = hazelApp.composeStyles(hazelAppStyles.gifPanel, hazelAppStyles.message({ pinned: true }))
		const b = hazelApp.composeStyles(hazelAppStyles.gifPanel, hazelAppStyles.message({ pinned: true }))
		expect(a).toBe(b)
		expect(hazelApp.isStyle(a)).toBe(true)
	})

	it("validates every exported Hazel and HazelApp style, layout, and theme", () => {
		for (const [name, entry] of Object.entries(hazelStyles)) {
			const compiled: Style =
				typeof entry === "function"
					? "$dynamic" in entry
						? (entry as (value: number) => Style)(50)
						: (entry as () => Style)()
					: entry
			expect(() => hazel.assertStyle(compiled, `hazelStyles.${name}`)).not.toThrow()
		}
		for (const [name, layout] of Object.entries(hazelLayouts)) {
			expect(hazel.isLayoutStyle(layout), `hazelLayouts.${name}`).toBe(true)
		}
		for (const [name, theme] of Object.entries(hazelThemes)) {
			expect(() => hazel.assertTheme(theme, `hazelThemes.${name}`)).not.toThrow()
		}

		for (const [name, entry] of Object.entries(hazelAppStyles)) {
			const compiled: Style = typeof entry === "function" ? (entry as () => Style)() : entry
			expect(() => hazelApp.assertStyle(compiled, `hazelAppStyles.${name}`)).not.toThrow()
		}
		for (const [name, layout] of Object.entries(hazelAppLayouts)) {
			expect(hazelApp.isLayoutStyle(layout), `hazelAppLayouts.${name}`).toBe(true)
		}
		for (const [name, theme] of Object.entries(hazelAppThemes)) {
			expect(() => hazelApp.assertTheme(theme, `hazelAppThemes.${name}`)).not.toThrow()
		}
	})

	it("rejects raw unbranded styles and component repaint overrides at runtime", () => {
		const unbranded = style({ background: "#ff0000" })
		expect(hazel.isStyle(unbranded)).toBe(false)
		expect(hazelApp.isStyle(unbranded)).toBe(false)
		expect(() => hazel.assertStyle(unbranded)).toThrow(StyleContractError)
		expect(() => hazelApp.assertStyle(unbranded)).toThrow(StyleContractError)

		const BadgeChip = hazel.component({
			props: { label: Schema.String },
			view: (h, props) =>
				h.box.style(hazelStyles.badge({ tone: "accent", pill: true })).children(h.text(props.label)),
		})
		expect(() => BadgeChip({ label: "OK", style: hazelLayouts.shrink0 })).not.toThrow()
		expect(() =>
			// @ts-expect-error intentionally passing a paint style to verify runtime layout-slot enforcement
			BadgeChip({ label: "Bad", style: hazelStyles.card }),
		).toThrow(StyleContractError)
	})
})
