import { afterEach, describe, expect, test, vi } from "vitest"
import { BUILT_IN_PRESETS, COLOR_SWATCHES } from "./presets"
import { getContrastRatio, hslToHex } from "./remix"
import { appliedPrimary, BRAND_SHADE_KEYS, generateRgbShades, type RgbColor } from "./shades"

const WHITE = "#FFFFFF"
/** The dark page (`--color-ink-*`'s base) the link ink and the focus ring sit on. */
const DARK_PAGE = "#131313"

const hexOf = ({ r, g, b }: RgbColor) =>
	`#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`

const rgbOf = (hex: string): RgbColor => ({
	r: Number.parseInt(hex.slice(1, 3), 16),
	g: Number.parseInt(hex.slice(3, 5), 16),
	b: Number.parseInt(hex.slice(5, 7), 16),
})

/** OKLCH of an sRGB colour, written out here so the ladder is not checked with its own maths. */
const oklchOf = ({ r, g, b }: RgbColor) => {
	const linear = (channel: number) => {
		const c = channel / 255
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
	}
	const [lr, lg, lb] = [linear(r), linear(g), linear(b)]
	const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
	const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
	const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
	const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
	const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
	return {
		l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		c: Math.hypot(a, bb),
		h: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360,
	}
}

const hueDistance = (first: number, second: number) => {
	const distance = Math.abs(first - second) % 360
	return Math.min(distance, 360 - distance)
}

const shadesOf = (hex: string) => {
	const shades = generateRgbShades(hex)
	if (!shades) throw new Error(`no shades for ${hex}`)
	return shades
}

const presetHexes = BUILT_IN_PRESETS.map((preset) => preset.customization.primary)
const grays = ["#000000", "#333333", "#808080", "#C0C0C0", "#FFFFFF"]

/** Every 15° of hue at several saturations and lightnesses, the preset colours and the grays. */
const sweep = [
	...Array.from({ length: 24 }, (_, i) => i / 24).flatMap((h) =>
		[0.15, 0.4, 0.7, 1].flatMap((s) =>
			[0.12, 0.3, 0.45, 0.55, 0.7, 0.9].map((l) => hslToHex({ h, s, l })),
		),
	),
	...presetHexes,
	...grays,
]

afterEach(() => {
	vi.restoreAllMocks()
})

describe("generateRgbShades", () => {
	test("returns the twelve steps as 8-bit sRGB", () => {
		for (const hex of sweep) {
			const shades = shadesOf(hex)
			expect(Object.keys(shades)).toEqual([...BRAND_SHADE_KEYS])
			for (const { r, g, b } of Object.values(shades)) {
				for (const channel of [r, g, b]) {
					expect(Number.isInteger(channel)).toBe(true)
					expect(channel).toBeGreaterThanOrEqual(0)
					expect(channel).toBeLessThanOrEqual(255)
				}
			}
		}
	})

	test("white reads on step 600, the primary fill", () => {
		for (const hex of sweep) {
			const ratio = getContrastRatio(WHITE, hexOf(shadesOf(hex)[600]))
			expect(ratio, hex).toBeGreaterThanOrEqual(4.5)
		}
	})

	test("step 700 reads on white, as link ink in light mode", () => {
		for (const hex of sweep) {
			const ratio = getContrastRatio(hexOf(shadesOf(hex)[700]), WHITE)
			expect(ratio, hex).toBeGreaterThanOrEqual(4.5)
		}
	})

	test("step 300 reads on the dark page, as link ink in dark mode", () => {
		for (const hex of sweep) {
			const ratio = getContrastRatio(hexOf(shadesOf(hex)[300]), DARK_PAGE)
			expect(ratio, hex).toBeGreaterThanOrEqual(4.5)
		}
	})

	test("step 400 shows on the dark page, as the focus ring", () => {
		for (const hex of sweep) {
			const ratio = getContrastRatio(hexOf(shadesOf(hex)[400]), DARK_PAGE)
			expect(ratio, hex).toBeGreaterThanOrEqual(3)
		}
	})

	test("gets darker at every step from 25 to 950", () => {
		for (const hex of sweep) {
			const shades = shadesOf(hex)
			const lightness = BRAND_SHADE_KEYS.map((key) => oklchOf(shades[key]).l)
			for (let i = 1; i < lightness.length; i++) {
				expect(lightness[i], `${hex} at ${BRAND_SHADE_KEYS[i]}`).toBeLessThan(lightness[i - 1] ?? 1)
			}
		}
	})

	test("keeps the picked hue at every step with colour in it", () => {
		for (const hex of sweep) {
			const picked = oklchOf(rgbOf(hex))
			if (picked.c < 0.04) continue
			for (const [key, shade] of Object.entries(shadesOf(hex))) {
				const { c, h } = oklchOf(shade)
				// Under this chroma 8-bit rounding alone turns the hue by several degrees.
				if (c < 0.04) continue
				expect(hueDistance(h, picked.h), `${hex} at ${key}`).toBeLessThan(3)
			}
		}
	})

	test("never adds chroma to the pick, so the tints are not clipped into another colour", () => {
		for (const hex of sweep) {
			const picked = oklchOf(rgbOf(hex))
			const shades = shadesOf(hex)
			for (const key of BRAND_SHADE_KEYS) {
				expect(oklchOf(shades[key]).c, `${hex} at ${key}`).toBeLessThan(picked.c + 0.01)
			}
			// A clipped channel would pull a tint off the ladder's lightness.
			expect(oklchOf(shades[300]).l, hex).toBeCloseTo(0.804, 2)
			expect(oklchOf(shades[400]).l, hex).toBeCloseTo(0.698, 2)
		}
	})

	test("keeps a gray gray", () => {
		for (const hex of grays) {
			for (const { r, g, b } of Object.values(shadesOf(hex))) {
				expect(Math.max(r, g, b) - Math.min(r, g, b), hex).toBeLessThanOrEqual(1)
			}
		}
		// A near gray keeps its undertone and gains no colour.
		for (const shade of Object.values(shadesOf("#7A7F87"))) {
			expect(oklchOf(shade).c).toBeLessThan(0.02)
		}
	})

	test("applies a pick white already reads on as step 600 itself", () => {
		expect(hexOf(shadesOf("#E11D48")[600])).toBe("#e11d48")
		expect(hexOf(shadesOf("#6938EF")[600])).toBe("#6938ef")
		expect(hexOf(shadesOf("#444CE7")[600])).toBe("#444ce7")
	})

	test("darkens a pick white does not read on, and never lightens one into another colour", () => {
		// Forest, Ocean and Sunset: 3.8, 2.8 and 3.6 to 1 under white as picked.
		for (const hex of ["#059669", "#0EA5E9", "#EA580C"]) {
			const picked = oklchOf(rgbOf(hex))
			const primary = oklchOf(shadesOf(hex)[600])
			expect(getContrastRatio(WHITE, hex)).toBeLessThan(4.5)
			expect(primary.l).toBeLessThan(picked.l)
			expect(primary.l).toBeGreaterThan(0.5)
			expect(hueDistance(primary.h, picked.h)).toBeLessThan(3)
		}
	})

	test("lifts a pick too dark for a fill on the dark page", () => {
		const primary = oklchOf(shadesOf("#0B1437")[600])
		expect(primary.l).toBeGreaterThan(0.44)
		expect(primary.l).toBeLessThan(0.46)
	})

	test("is settled: a generated step 600 generates itself", () => {
		for (const hex of sweep) {
			const primary = hexOf(shadesOf(hex)[600])
			expect(hexOf(shadesOf(primary)[600]), hex).toBe(primary)
		}
	})

	test("reads short and bare hex, and refuses anything else", () => {
		expect(generateRgbShades("#f00")).toEqual(generateRgbShades("#FF0000"))
		expect(generateRgbShades("ff0000")).toEqual(generateRgbShades("#FF0000"))
		const error = vi.spyOn(console, "error").mockImplementation(() => {})
		for (const text of ["", "#12", "#12345", "#GGGGGG", "rgb(1 2 3)", "#1234567"]) {
			expect(generateRgbShades(text), text).toBeNull()
		}
		expect(error).toHaveBeenCalledTimes(6)
	})
})

describe("appliedPrimary", () => {
	test("is a swatch's own hex: step 600 of its hand-tuned scale", () => {
		for (const swatch of COLOR_SWATCHES) expect(appliedPrimary(swatch.hex)).toBe(swatch.hex)
	})

	test("is the generated step 600 of any other colour", () => {
		expect(appliedPrimary("#E11D48")).toBe("#E11D48")
		for (const hex of ["#059669", "#0EA5E9", "#EA580C"]) {
			expect(appliedPrimary(hex)).toBe(hexOf(shadesOf(hex)[600]).toUpperCase())
			expect(getContrastRatio(WHITE, appliedPrimary(hex))).toBeGreaterThanOrEqual(4.5)
		}
	})

	test("leaves a string that is not a colour alone", () => {
		vi.spyOn(console, "error").mockImplementation(() => {})
		expect(appliedPrimary("tomato")).toBe("tomato")
	})
})
