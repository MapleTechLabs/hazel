/**
 * The brand scale a picked colour is applied as on the web. The ladder itself is shared with the
 * screens (`@hazel/shared-screens/lib/theme/shades`), which judge a colour by the same step 600.
 */
import { BRAND_SHADE_KEYS, type BrandShade, generateRgbShades } from "@hazel/shared-screens/lib/theme/shades"
import { COLOR_SWATCHES } from "~/lib/theme/presets"

export { BRAND_SHADE_KEYS, type BrandShade, generateRgbShades }

const scaleOf = (value: (shade: BrandShade) => string) =>
	Object.fromEntries(BRAND_SHADE_KEYS.map((shade) => [shade, value(shade)])) as Record<BrandShade, string>

/**
 * The CSS value of every `--color-brand-*` step for a picked colour: a swatch's hand-tuned scale by
 * reference (theme.css `--color-<name>-*`), any other colour's generated one. `null` for a string
 * that is not a hex colour.
 */
export const brandScaleCss = (hexColor: string): Record<BrandShade, string> | null => {
	const swatch = COLOR_SWATCHES.find((candidate) => candidate.hex === hexColor)
	if (swatch) return scaleOf((shade) => `var(--color-${swatch.name}-${shade})`)
	const shades = generateRgbShades(hexColor)
	if (!shades) return null
	return scaleOf((shade) => {
		const { r, g, b } = shades[shade]
		return `rgb(${r} ${g} ${b})`
	})
}

/** The `primary` fill a picked colour is applied as (step 600); the colour itself if it is not hex. */
export const brandPrimaryCss = (hexColor: string): string => brandScaleCss(hexColor)?.[600] ?? hexColor
