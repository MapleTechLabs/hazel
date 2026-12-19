import { describe, expect, it } from "vitest"
import { parseColor, toHex } from "../src/style/color.ts"
import { hazelAppSystem } from "../src/style/system.ts"
import { staleOutputs, swiftOptions } from "./generate.ts"
import { tokens } from "../src/style/tokens.ts"
import { generateSwift } from "./swift.ts"
import { colorCss, generateCss, motionAnimation, recipeRules } from "./css.ts"

describe("ui:generate", () => {
	it("leaves src/style/generated current (run `bun run --cwd packages/ui ui:generate`)", () => {
		expect(staleOutputs()).toEqual([])
	})

	it("resolves colours to the values the hybrid measured on the live page (Theme.swift seed)", () => {
		// apps/ios/EffectUiSpike/Theme.swift: Row.label is fg-3, Row.selectedFg is sidebar-primary-fg.
		const swift = generateSwift(hazelAppSystem, swiftOptions)
		expect(swift).toContain("/// `fg-3`: #424245ff / #b1b1b1ff")
		expect(swift).toContain("/// `sidebar-primary-fg`: #5925dcff / #bdb4feff")
		expect(toHex(parseColor("oklch(98.5% 0 none)"))).toBe("#fafafaff")
	})

	it("keeps the seeds' surfaces (styles.css `--overlay`, `--field`) in both themes", () => {
		const swift = generateSwift(hazelAppSystem, swiftOptions)
		expect(swift).toContain("/// `overlay`: #ffffffff / #1e1e1eff")
		expect(swift).toContain("/// `accent-fg`: #5925dcff / #bdb4feff")
	})

	it("writes tracking only for tracked roles, and `code` in the mono family", () => {
		const css = generateCss(hazelAppSystem)
		expect(css).toContain("--ts-text-display-tracking: -0.48px;")
		expect(css).toContain("--ts-text-body-tracking: -0.084px;")
		expect(css).not.toContain("--ts-text-caption-tracking")
		const code = recipeRules(
			{ primitive: "text", parts: {}, base: { root: { text: "code" } }, options: {} },
			new Set(),
		)
		expect(code[0]?.lines).toContain("font-family: var(--ts-font-mono);")
		expect(generateSwift(hazelAppSystem, swiftOptions)).toContain(
			"TypeMetrics(size: 24, lineHeight: 32, tracking: -0.48)",
		)
	})

	it("writes an alpha as a short percentage", () => {
		expect(colorCss({ alpha: [{ literal: "#000" }, 0.07] })).toBe(
			"color-mix(in oklab, #000 7%, transparent)",
		)
	})

	it("keeps hover off touch, and hover and pressed off a `selected` styled beside them", () => {
		const row = recipeRules(
			{
				primitive: "tableRow",
				parts: {},
				base: {},
				options: {},
				states: { hover: { root: { background: "wash" } } },
			},
			new Set(),
		)
		expect(row).toEqual([
			{
				media: ["(hover: hover)"],
				selector: '[data-ts="tableRow"]:hover',
				lines: ["background-color: var(--ts-color-wash);"],
			},
		])
		const chip = recipeRules(
			{
				primitive: "button",
				parts: {},
				base: {
					states: {
						selected: { root: { background: "chip-selected" } },
						hover: { root: { background: "secondary" } },
						pressed: { root: { background: "secondary" } },
						focusVisible: { root: { ring: "ring" } },
					},
				},
				options: {},
				inert: ["disabled"],
			},
			new Set(),
		)
		expect(chip.map((rule) => rule.selector)).toEqual([
			'[data-ts="button"][data-selected]',
			'[data-ts="button"]:hover:not([data-disabled], [data-selected])',
			'[data-ts="button"]:active:not([data-disabled], [data-selected])',
			'[data-ts="button"]:focus-visible:not([data-disabled])',
		])
	})

	it("names `selected` once when the recipe already lists it as inert", () => {
		const row = recipeRules(
			{
				primitive: "tableRow",
				parts: {},
				base: {},
				options: {},
				states: {
					selected: { root: { background: "row-selected" } },
					hover: { root: { background: "wash" } },
					pressed: { root: { background: "wash" } },
					focusVisible: { root: { ring: "ring" } },
				},
				inert: ["selected", "disabled"],
			},
			new Set(),
		)
		expect(row.map((rule) => rule.selector)).toEqual([
			'[data-ts="tableRow"][data-selected]',
			'[data-ts="tableRow"]:hover:not([data-selected], [data-disabled])',
			'[data-ts="tableRow"]:active:not([data-selected], [data-disabled])',
			'[data-ts="tableRow"]:focus-visible:not([data-selected], [data-disabled])',
		])
	})

	it("stops the Swift layers as the CSS does: hover and pressed off a `selected` styled beside them", () => {
		const layersOf = (recipe: (typeof hazelAppSystem.recipes)[number]) =>
			generateSwift(tokens, [recipe])
				.split("\n")
				.filter((line) => line.trim().startsWith("Layer("))
				.map((line) => {
					const states = /states: \[([^\]]*)\]/.exec(line)?.[1] ?? ""
					const unless = /unless: \[([^\]]*)\]/.exec(line)?.[1] ?? ""
					return unless === "" ? states : `${states} unless ${unless}`
				})
		expect(
			layersOf({
				primitive: "button",
				parts: {},
				base: {},
				options: {
					variant: {
						default: "plain",
						values: {
							plain: { states: { pressed: { root: { background: "secondary" } } } },
							chip: {
								states: {
									selected: { root: { background: "chip-selected" } },
									hover: { root: { background: "secondary" } },
									pressed: { root: { background: "secondary" } },
									focusVisible: { root: { ring: "ring" } },
								},
							},
						},
					},
				},
				inert: ["disabled"],
			}),
			// `plain` styles no `selected`, so its press holds on a selected button.
		).toEqual([
			".pressed",
			".selected",
			".hover unless .selected",
			".pressed unless .selected",
			".focusVisible",
		])
		// Recipe-level states stop the whole layer, what it nests included; an inert `selected` is the
		// resolver's, which drops every interaction for it.
		const states = {
			selected: { root: { background: "row-selected" } },
			hover: {
				root: { background: "wash" },
				states: { pressed: { root: { background: "secondary" } } },
			},
		} as const
		expect(layersOf({ primitive: "tableRow", parts: {}, base: {}, options: {}, states })).toEqual([
			".selected",
			".hover unless .selected",
			".hover, .pressed unless .selected",
		])
		expect(
			layersOf({
				primitive: "tableRow",
				parts: {},
				base: {},
				options: {},
				states,
				inert: ["selected"],
			}),
		).toEqual([".selected", ".hover", ".hover, .pressed"])
		// The chip the rule is for: selected and pressed, its tint stays.
		expect(generateSwift(hazelAppSystem, swiftOptions)).toContain(
			'Layer(when: When(options: ["variant": "chip"], flags: [], states: [.pressed], sizeClass: nil), part: nil, style: Style(background: Colors.secondary, color: Colors.fg), unless: [.selected]),',
		)
	})

	it("puts only a recipe-level hover's own rules under the hover media, beside a size class", () => {
		const rules = recipeRules(
			{
				primitive: "item",
				parts: { control: "part" },
				base: {},
				options: {},
				states: {
					hover: {
						root: { background: "wash" },
						regular: { root: { background: "wash-strong" } },
						// What the hovered root does while pressed, or to a part in its own state, is not a
						// hover look: touch keeps it.
						states: { pressed: { root: { background: "secondary" } } },
						partStates: { control: { selected: { root: { color: "fg" } } } },
					},
				},
			},
			new Set(),
		)
		expect(rules.map((rule) => [rule.media.join(" and "), rule.selector])).toEqual([
			["(hover: hover)", '[data-ts="item"]:hover'],
			["(hover: hover) and (width >= 48rem)", '[data-ts="item"]:hover'],
			["", '[data-ts="item"]:hover > [data-ts-part="control"][data-selected]'],
			["", '[data-ts="item"]:hover:active'],
		])
	})

	it("writes the motion layer: keyframes, uses per trigger, today's reduced-motion rule", () => {
		const css = generateCss(hazelAppSystem)
		expect(css).toContain("@keyframes ts-countUp {\n\t0% { opacity: 0; translate: 0px 70%; }\n}")
		expect(css).toContain(
			'[data-ts="toast"] [data-ts-part="panel"][data-motion~="exit"] {\n\tanimation: ts-toastOut var(--ts-duration-fast) var(--ts-ease-in) 0s 1 both;',
		)
		expect(css).toContain('[data-ts="dialog"] [data-ts-part="panel"][data-motion~="enter"]::backdrop')
		expect(css).toContain("animation-duration: 0.01ms !important;")
		expect(css).toContain("--ts-palette-brand-600: var(--color-brand-600, rgb(105 56 239));")
		// A loop has no fill: Reduce Motion's one instant iteration leaves it at its own pose.
		expect(motionAnimation(tokens, "progressSweep")).toMatch(/ infinite none$/)
		const swift = generateSwift(hazelAppSystem, swiftOptions)
		expect(swift).toContain('public static let reduceMotion = "instant"')
		expect(swift).toContain(
			'"toast": [Use(trigger: .enter, motion: toastIn, part: "panel", backdrop: false, regular: nil), Use(trigger: .exit, motion: toastOut, part: "panel", backdrop: false, regular: nil)],',
		)
	})

	it("compiles v2 surfaces, extension recipes, and role recipes to both CSS and SwiftUI", () => {
		const css = generateCss(hazelAppSystem)
		expect(css).toContain('[data-ts-surface="media"]')
		expect(css).toContain('[data-ts="ext"][data-ext="GifPicker"]')
		expect(css).toContain('[data-ts="ext"][data-ext="BrandPanel"]')
		expect(css).toContain('[data-ts="ext"][data-ext="CallVideo"]')
		expect(css).toContain('[data-ts="ext"][data-ext="ShortcutRecorder"]')
		expect(css).toContain('[data-ts="ext"][data-ext="HtmlRender"]')
		expect(css).toContain('[data-ts-role="gifRetry"]')
		expect(css).toContain('[data-ts-role="shortcutCap"]')

		const swift = generateSwift(hazelAppSystem, swiftOptions)
		expect(swift).toContain("public enum SurfaceID")
		expect(swift).toContain('case media = "media"')
		expect(swift).toContain("public enum RecipeTarget")
		expect(swift).toContain('.`extension`("GifPicker")')
		expect(swift).toContain('.role("gifRetry")')
		expect(swift).toContain("var tesseraSurface: TesseraTheme.SurfaceID")
	})
})
