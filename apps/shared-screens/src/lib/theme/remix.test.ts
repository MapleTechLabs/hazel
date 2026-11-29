import { afterEach, describe, expect, test, vi } from "vitest"
import { COLOR_SWATCHES } from "./presets"
import {
	generateRemixOptions,
	generateRemixTheme,
	getContrastRatio,
	hasGoodContrast,
	hslToHex,
} from "./remix"
import { appliedPrimary } from "./shades"

/** `Math.random` from a fixed seed (mulberry32), so a failure names a colour that can be replayed. */
const seedRandom = (seed: number) => {
	let state = seed
	vi.spyOn(Math, "random").mockImplementation(() => {
		state = (state + 0x6d2b79f5) | 0
		let t = Math.imul(state ^ (state >>> 15), 1 | state)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	})
}

afterEach(() => {
	vi.restoreAllMocks()
})

describe("hasGoodContrast", () => {
	test("asks for white on the fill, whatever black would do", () => {
		const orange = COLOR_SWATCHES.find((swatch) => swatch.name === "orange")?.hex ?? ""
		// The orange swatch is applied as is: black reads on it (5.3 to 1), white does not (4.0).
		expect(getContrastRatio(orange, "#000000")).toBeGreaterThan(4.5)
		expect(getContrastRatio(orange, "#FFFFFF")).toBeLessThan(4.5)
		expect(hasGoodContrast(orange)).toBe(false)
		expect(hasGoodContrast("#6938EF")).toBe(true)
	})

	test("judges the colour that is applied, not the hex picked", () => {
		// White fails on this yellow (1.1 to 1), and it is applied as a gold white reads on.
		const yellow = "#FFF200"
		expect(getContrastRatio(yellow, "#FFFFFF")).toBeLessThan(4.5)
		expect(getContrastRatio(appliedPrimary(yellow), "#FFFFFF")).toBeGreaterThanOrEqual(4.5)
		expect(hasGoodContrast(yellow)).toBe(true)
		expect(hasGoodContrast(yellow, 7)).toBe(false)
	})
})

describe("generateRemixTheme", () => {
	test("offers the colour it applies, with white reading on it", () => {
		seedRandom(7)
		for (let i = 0; i < 200; i++) {
			const { primary } = generateRemixTheme()
			expect(primary).toMatch(/^#[0-9A-F]{6}$/)
			expect(appliedPrimary(primary), primary).toBe(primary)
			expect(getContrastRatio(primary, "#FFFFFF"), primary).toBeGreaterThanOrEqual(4.5)
		}
	})

	test("covers the hues white does not read on as picked", () => {
		// hue, saturation, lightness, then the radius: a yellow at 55% lightness.
		const picks = [1 / 6, 0.6, 0.67, 0.4]
		vi.spyOn(Math, "random").mockImplementation(() => picks.shift() ?? 0)
		const picked = hslToHex({ h: 1 / 6, s: 0.75, l: 0.55 })
		expect(getContrastRatio(picked, "#FFFFFF")).toBeLessThan(4.5)
		const theme = generateRemixTheme()
		expect(theme.primary).toBe(appliedPrimary(picked))
		expect(theme.radius).toBe("normal")
	})
})

describe("generateRemixOptions", () => {
	test("returns as many themes as asked for", () => {
		seedRandom(11)
		expect(generateRemixOptions(4)).toHaveLength(4)
		expect(generateRemixOptions(1)).toHaveLength(1)
	})
})
