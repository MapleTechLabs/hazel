/**
 * The brand scale of a picked colour: twelve steps (25…950) that keep the pick's hue and chroma and
 * sit on the default purple scale's lightness ladder, built in OKLCH so a step's lightness means the
 * same thing at every hue.
 *
 * Step 600 is the `primary` fill and always carries white text, so it is the pick itself when white
 * reads on it at AA, and otherwise the nearest darker colour of the same hue where it does.
 */
import { COLOR_SWATCHES } from "./presets"

export interface RgbColor {
	r: number // 0-255
	g: number // 0-255
	b: number // 0-255
}

/** The brand steps, lightest first. */
export const BRAND_SHADE_KEYS = [
	"25",
	"50",
	"100",
	"200",
	"300",
	"400",
	"500",
	"600",
	"700",
	"800",
	"900",
	"950",
] as const

export type BrandShade = (typeof BRAND_SHADE_KEYS)[number]

export type GeneratedRgbShades = Record<BrandShade, RgbColor>

interface Oklch {
	readonly l: number // 0-1
	readonly c: number
	readonly h: number // radians
}

/** WCAG AA for the white label on `primary`. */
export const MIN_WHITE_ON_PRIMARY = 4.5

const WHITE: RgbColor = { r: 255, g: 255, b: 255 }

/**
 * Each step's OKLCH lightness in the default purple scale (theme.css `--color-purple-*`), and its
 * chroma as a share of step 600's, averaged over the hand-tuned swatch scales.
 */
const LADDER = {
	"25": { l: 0.987, chroma: 0.04 },
	"50": { l: 0.968, chroma: 0.08 },
	"100": { l: 0.942, chroma: 0.17 },
	"200": { l: 0.891, chroma: 0.33 },
	"300": { l: 0.804, chroma: 0.55 },
	"400": { l: 0.698, chroma: 0.79 },
	"500": { l: 0.589, chroma: 0.96 },
	"600": { l: 0.523, chroma: 1 },
	"700": { l: 0.471, chroma: 0.92 },
	"800": { l: 0.415, chroma: 0.77 },
	"900": { l: 0.365, chroma: 0.62 },
	"950": { l: 0.27, chroma: 0.44 },
} satisfies Record<BrandShade, { l: number; chroma: number }>

/** Where step 500 sits between 600 (0) and 400 (1). */
const STEP_500_RISE = (LADDER[500].l - LADDER[600].l) / (LADDER[400].l - LADDER[600].l)

/**
 * Step 600's darkest and lightest. Under the floor a fill sinks into the dark page; over the ceiling
 * step 500 would crowd 400. AA usually stops a light pick before the ceiling does.
 */
const MIN_L_600 = 0.45
const MAX_L_600 = 0.62

/** How far step 600 moves down per try while white does not read on it. */
const L_SEARCH_STEP = 0.004

/** 8-bit rounding moves a lightness by less than this, so a generated step 600 is kept as picked. */
const L_ROUNDING = 0.005

const HEX = /^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

const hexToRgb = (hexColor: string): RgbColor | null => {
	if (!HEX.test(hexColor)) {
		console.error(`Invalid hex color format: "${hexColor}". Must be 3 or 6 hex digits.`)
		return null
	}
	const digits = hexColor.startsWith("#") ? hexColor.slice(1) : hexColor
	const hex = digits.length === 3 ? [...digits].map((char) => char + char).join("") : digits
	return {
		r: Number.parseInt(hex.slice(0, 2), 16),
		g: Number.parseInt(hex.slice(2, 4), 16),
		b: Number.parseInt(hex.slice(4, 6), 16),
	}
}

const rgbToHex = ({ r, g, b }: RgbColor): string =>
	`#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`.toUpperCase()

/** sRGB transfer function, 0-1 both ways. */
const toLinear = (channel: number) =>
	channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4

const toGamma = (channel: number) =>
	channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055

const rgbToOklch = ({ r, g, b }: RgbColor): Oklch => {
	const lr = toLinear(r / 255)
	const lg = toLinear(g / 255)
	const lb = toLinear(b / 255)
	const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
	const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
	const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
	const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
	const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
	return {
		l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		c: Math.hypot(a, bb),
		h: Math.atan2(bb, a),
	}
}

/** Linear sRGB of an OKLCH colour, unclamped: a channel outside 0…1 is outside the gamut. */
const oklchToLinear = ({ l, c, h }: Oklch): readonly [number, number, number] => {
	const a = c * Math.cos(h)
	const b = c * Math.sin(h)
	const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
	const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
	const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
	return [
		4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
		-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
		-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
	]
}

/** Rounding slack: a channel this far out still rounds to 0 or 255. */
const GAMUT_EPSILON = 1e-4

const inGamut = (color: Oklch) =>
	oklchToLinear(color).every((channel) => channel >= -GAMUT_EPSILON && channel <= 1 + GAMUT_EPSILON)

/**
 * The colour in sRGB. One outside the gamut gives up chroma until it fits, which keeps its hue and
 * lightness; clipping its channels would shift both.
 */
const oklchToRgb = (color: Oklch): RgbColor => {
	let fitted = color
	if (!inGamut(color)) {
		let low = 0
		let high = color.c
		for (let i = 0; i < 24; i++) {
			const mid = (low + high) / 2
			if (inGamut({ ...color, c: mid })) low = mid
			else high = mid
		}
		fitted = { ...color, c: low }
	}
	const [r, g, b] = oklchToLinear(fitted).map((channel) =>
		Math.round(toGamma(Math.min(1, Math.max(0, channel))) * 255),
	)
	return { r: r ?? 0, g: g ?? 0, b: b ?? 0 }
}

const relativeLuminance = ({ r, g, b }: RgbColor) =>
	0.2126 * toLinear(r / 255) + 0.7152 * toLinear(g / 255) + 0.0722 * toLinear(b / 255)

/** WCAG 2 contrast ratio of two sRGB colours. */
const contrastRatio = (first: RgbColor, second: RgbColor): number => {
	const a = relativeLuminance(first)
	const b = relativeLuminance(second)
	return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const readsWhite = (color: RgbColor) => contrastRatio(WHITE, color) >= MIN_WHITE_ON_PRIMARY

/**
 * Step 600: the pick itself when its lightness is in range and white reads on it, else the same hue
 * and chroma at the nearest lightness where both hold.
 */
const primaryStep = (picked: RgbColor, lch: Oklch): { readonly l: number; readonly rgb: RgbColor } => {
	const inRange = lch.l >= MIN_L_600 - L_ROUNDING && lch.l <= MAX_L_600 + L_ROUNDING
	if (inRange && readsWhite(picked)) return { l: lch.l, rgb: picked }
	let l = Math.min(MAX_L_600, Math.max(MIN_L_600, lch.l))
	let rgb = oklchToRgb({ ...lch, l })
	// The hover fill is this step mixed with black, so white reads on it wherever it reads here.
	while (!readsWhite(rgb) && l > MIN_L_600) {
		l = Math.max(MIN_L_600, l - L_SEARCH_STEP)
		rgb = oklchToRgb({ ...lch, l })
	}
	return { l, rgb }
}

/**
 * The twelve shades of a brand colour as RGB objects, or `null` for a string that is not a hex
 * colour (`#RRGGBB`, `#RGB`, with or without the `#`).
 */
export function generateRgbShades(inputHexColor: string): GeneratedRgbShades | null {
	const picked = hexToRgb(inputHexColor)
	if (!picked) return null

	const lch = rgbToOklch(picked)
	const primary = primaryStep(picked, lch)
	const tint = (key: BrandShade, l: number) => oklchToRgb({ l, c: lch.c * LADDER[key].chroma, h: lch.h })
	/** The tints keep the ladder's lightness, so they read the same on the dark page at every hue. */
	const light = (key: BrandShade) => tint(key, LADDER[key].l)
	/** The dark steps follow 600 down, so the ladder never folds. */
	const dark = (key: BrandShade) => tint(key, primary.l * (LADDER[key].l / LADDER[600].l))

	return {
		"25": light("25"),
		"50": light("50"),
		"100": light("100"),
		"200": light("200"),
		"300": light("300"),
		"400": light("400"),
		// Step 500 keeps its place between 400 and wherever 600 landed.
		"500": tint("500", primary.l + STEP_500_RISE * (LADDER[400].l - primary.l)),
		"600": primary.rgb,
		"700": dark("700"),
		"800": dark("800"),
		"900": dark("900"),
		"950": dark("950"),
	}
}

/**
 * The `primary` fill a brand colour is applied as: a swatch's own hex (each is step 600 of its
 * hand-tuned scale in theme.css), or the generated step 600 of any other colour. The match is exact,
 * like `applyBrandColor`'s.
 */
export const appliedPrimary = (hexColor: string): string => {
	if (COLOR_SWATCHES.some((swatch) => swatch.hex === hexColor)) return hexColor
	const primary = generateRgbShades(hexColor)?.["600"]
	return primary ? rgbToHex(primary) : hexColor
}
