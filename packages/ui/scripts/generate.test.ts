import { describe, expect, it } from "@effect/vitest"
import { compileJsonResult, generateJson, readJson } from "@mapletechlabs/tessera/json"
import { Effect, Result } from "effect"
import { parseColor, toHex } from "@mapletechlabs/tessera/style/color"
import { createEngine, createTheme } from "../src/style/index.ts"
import {
	hazelAppStyles,
	hazelAppThemes,
	hazelAppTokens,
	hazelStyles,
	hazelTokens,
} from "../src/style/hazel.ts"
import { compileCssResult, generateCss } from "@mapletechlabs/tessera/css"
import { cssOptions, outputs, staleOutputs, swiftOptions } from "./generate.ts"
import { compileSwiftResult, generateSwift } from "@mapletechlabs/tessera/swift"

describe("ui:generate", () => {
	it.effect(
		"leaves generated CSS and HazelUI Swift outputs current (run `bun run --cwd packages/ui ui:generate`)",
		() =>
			Effect.gen(function* () {
				const list = yield* outputs
				expect(list.map((entry) => entry.path.split("/").at(-1))).toEqual([
					"tokens.css",
					"TesseraTheme.generated.swift",
					"Registry.generated.swift",
				])
				expect(yield* staleOutputs).toEqual([])
			}),
	)

	it("resolves Hazel semantic colors to the exact expected light/dark sRGB pairs", () => {
		const engine = createEngine(hazelTokens)
		const fg3 = engine.resolvePair("fg-3")
		expect([toHex(fg3.light), toHex(fg3.dark)]).toEqual(["#424245ff", "#b1b1b1ff"])
		const sidebarPrimaryFg = engine.resolvePair("sidebar-primary-fg")
		expect([toHex(sidebarPrimaryFg.light), toHex(sidebarPrimaryFg.dark)]).toEqual([
			"#5925dcff",
			"#bdb4feff",
		])
		const overlay = engine.resolvePair("overlay")
		expect([toHex(overlay.light), toHex(overlay.dark)]).toEqual(["#ffffffff", "#1e1e1eff"])
		expect(toHex(parseColor("oklch(98.5% 0 none)"))).toBe("#fafafaff")
	})

	it.effect("generates CSS with root tokens, scoped themes, keyframes, and atomic rules", () =>
		Effect.gen(function* () {
			const css = yield* generateCss({ ...cssOptions, layers: true })
			expect(css).toContain("@layer ts.reset, ts.tokens, ts.base")
			expect(css).toContain("--ts-text-ls-display: -0.48px;")
			expect(css).toContain("--ts-text-ls-body: -0.084px;")
			expect(css).toContain("--ts-text-font-code: var(--ts-font-mono);")
			expect(css).toContain(`data-ts-theme="${hazelAppThemes.dense.id}"`)
			expect(css).toContain(`data-ts-theme="${hazelAppThemes.media.id}"`)
			expect(css).toContain("--ts-space-2: 5px;")
			expect(css).toContain("--ts-duration-fast: 75ms;")
			expect(css).toContain("@keyframes ts-kf-drop")
			expect(css).toContain("@media (hover: hover)")
			expect(css).toContain("@media (prefers-reduced-motion: reduce)")
		}),
	)

	it.effect("generates Swift 6 TesseraTheme with scoped themes, text roles, and materials", () =>
		Effect.gen(function* () {
			const swift = yield* generateSwift(swiftOptions)
			expect(swift).toContain("public enum TesseraTheme")
			expect(swift).toContain("public struct ThemedColor: Sendable, Hashable, ShapeStyle")
			expect(swift).toContain("public static let dense = ThemeID(")
			expect(swift).toContain("public static let media = ThemeID(")
			expect(swift).toContain("public static func material(_ name: String, theme: ThemeID = .root)")
			expect(swift).toContain('"2": 5,')
			expect(swift).toContain('"fast": 75,')
		}),
	)

	it.effect("round-trips JSON v4 with strict schema validation", () =>
		Effect.gen(function* () {
			const text = yield* generateJson({
				tokens: hazelAppTokens,
				themes: [hazelAppThemes.dense, hazelAppThemes.media],
				styles: {
					saveBtn: hazelStyles.button({ variant: "primary", size: "small" }),
					shortcutCap: hazelAppStyles.shortcutCap({ emphasized: true }),
				},
			})
			const artifact = yield* readJson(text)
			expect(artifact.kind).toBe("tessera.style")
			expect(artifact.version).toBe(4)
			expect(artifact.root.space?.["2"]).toBe(8)
			expect(artifact.themes[0]?.space?.["2"]).toBe(5)
			expect(artifact.styles.saveBtn?.$style).toBe(true)
			expect(artifact.styles.shortcutCap?.$style).toBe(true)
		}),
	)

	it("returns Result.fail when a theme introduces a color cycle across CSS, Swift, and JSON compilers", () => {
		const cyclic = createTheme(hazelTokens, (t) => ({
			name: "cyclic",
			color: {
				bg: t.color.fg,
				fg: t.color.bg,
			},
		}))
		expect(Result.isFailure(compileCssResult({ tokens: hazelTokens, themes: [cyclic] }))).toBe(true)
		expect(Result.isFailure(compileSwiftResult({ tokens: hazelTokens, themes: [cyclic] }))).toBe(true)
		expect(Result.isFailure(compileJsonResult({ tokens: hazelTokens, themes: [cyclic] }))).toBe(true)
	})
})
