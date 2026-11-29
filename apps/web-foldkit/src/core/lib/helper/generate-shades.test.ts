import { afterEach, describe, expect, test, vi } from "vitest"
import { BUILT_IN_PRESETS } from "~/lib/theme/presets"
import { BRAND_SHADE_KEYS, brandPrimaryCss, brandScaleCss, generateRgbShades } from "./generate-shades"

afterEach(() => {
	vi.restoreAllMocks()
})

describe("brandScaleCss", () => {
	test("points a swatch at its hand-tuned scale", () => {
		expect(brandScaleCss("#099250")).toEqual(
			Object.fromEntries(BRAND_SHADE_KEYS.map((shade) => [shade, `var(--color-green-${shade})`])),
		)
	})

	test("generates every step of any other colour", () => {
		const shades = generateRgbShades("#059669")
		const scale = brandScaleCss("#059669")
		expect(Object.keys(scale ?? {})).toEqual([...BRAND_SHADE_KEYS])
		for (const shade of BRAND_SHADE_KEYS) {
			const { r, g, b } = shades?.[shade] ?? { r: -1, g: -1, b: -1 }
			expect(scale?.[shade]).toBe(`rgb(${r} ${g} ${b})`)
		}
	})

	test("has nothing for a string that is not a hex colour", () => {
		vi.spyOn(console, "error").mockImplementation(() => {})
		expect(brandScaleCss("tomato")).toBeNull()
		expect(brandPrimaryCss("tomato")).toBe("tomato")
	})
})

describe("brandPrimaryCss", () => {
	const primaryOf = (id: string) =>
		brandPrimaryCss(BUILT_IN_PRESETS.find((preset) => preset.id === id)?.customization.primary ?? "")

	test("is the fill the preview paints: step 600 as applied, not the hex picked", () => {
		expect(primaryOf("default")).toBe("var(--color-purple-600)")
		// Picked as #059669, #0EA5E9 and #EA580C: each is applied darker, where white reads on it.
		expect(primaryOf("forest")).toBe("rgb(0 135 94)")
		expect(primaryOf("ocean")).toBe("rgb(0 125 179)")
		expect(primaryOf("sunset")).toBe("rgb(206 74 0)")
		// White already reads on Rose, so it is applied as picked (#E11D48).
		expect(primaryOf("rose")).toBe("rgb(225 29 72)")
	})
})
