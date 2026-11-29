import { mixOklab, parseColor, type Rgba, transparent } from "./style/color.ts"
import type { ColorExpr, Tokens } from "./style/schema.ts"
import { tokens as hazelTokens } from "./style/tokens.ts"

/**
 * The app's theme customization (brand colour, gray palette, radius) as the tokens it changes: the
 * one place the derivation lives. The web sets it as CSS variables (`web-foldkit/src/core/lib/theme/
 * apply.ts`); the phone resolves it here to sRGB tables and hands them to HazelUI (`apps/ios/script/
 * theme.ts`); the generator writes the default theme's table into `HazelTheme.generated.swift`.
 */

export const GRAY_PALETTES = [
	"gray",
	"gray-blue",
	"gray-cool",
	"gray-modern",
	"gray-neutral",
	"gray-iron",
	"gray-true",
	"gray-warm",
	"gray-zinc",
] as const
export type GrayPalette = (typeof GRAY_PALETTES)[number]

export const RADIUS_PRESETS = ["tight", "normal", "round", "full"] as const
export type RadiusPreset = (typeof RADIUS_PRESETS)[number]

export interface ThemeCustomization {
	/** `#rrggbb`. */
	readonly primary: string
	readonly grayPalette: GrayPalette
	readonly radius: RadiusPreset
}

/** The default preset's customization (`shared-screens/src/lib/theme/presets.ts`). */
export const DEFAULT_THEME_CUSTOMIZATION = {
	primary: "#6938EF",
	grayPalette: "gray-neutral",
	radius: "normal",
} as const satisfies ThemeCustomization

/** A scale's steps, lightest first. */
export const SHADE_KEYS = [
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
export type ShadeKey = (typeof SHADE_KEYS)[number]

type Scale = ReadonlyArray<readonly [number, number, number]>

/**
 * The Untitled UI scales the theme draws (the same values as `web-foldkit/src/core/styles/theme.css`
 * `--color-<name>-*`; the theme sets these, not those): the gray palettes and the brand swatches. sRGB 0-255, in
 * `SHADE_KEYS` order.
 */
export const SCALES = {
	gray: [
		[253, 253, 253],
		[250, 250, 250],
		[245, 245, 245],
		[233, 234, 235],
		[213, 215, 218],
		[164, 167, 174],
		[113, 118, 128],
		[83, 88, 98],
		[65, 70, 81],
		[37, 43, 55],
		[24, 29, 39],
		[10, 13, 18],
	],
	"gray-blue": [
		[252, 252, 253],
		[248, 249, 252],
		[234, 236, 245],
		[213, 217, 235],
		[179, 184, 219],
		[113, 123, 188],
		[78, 91, 166],
		[62, 71, 132],
		[54, 63, 114],
		[41, 48, 86],
		[16, 19, 35],
		[13, 15, 28],
	],
	"gray-cool": [
		[252, 252, 253],
		[249, 249, 251],
		[239, 241, 245],
		[220, 223, 234],
		[185, 192, 212],
		[125, 137, 176],
		[93, 107, 152],
		[74, 85, 120],
		[64, 73, 104],
		[48, 55, 79],
		[17, 19, 34],
		[14, 16, 27],
	],
	"gray-modern": [
		[252, 252, 253],
		[248, 250, 252],
		[238, 242, 246],
		[227, 232, 239],
		[205, 213, 223],
		[154, 164, 178],
		[105, 117, 134],
		[75, 85, 101],
		[54, 65, 82],
		[32, 41, 57],
		[18, 25, 38],
		[13, 18, 28],
	],
	"gray-neutral": [
		[252, 252, 253],
		[249, 250, 251],
		[243, 244, 246],
		[229, 231, 235],
		[210, 214, 219],
		[157, 164, 174],
		[108, 115, 127],
		[77, 87, 97],
		[56, 66, 80],
		[31, 42, 55],
		[17, 25, 39],
		[13, 18, 28],
	],
	"gray-iron": [
		[252, 252, 252],
		[250, 250, 250],
		[244, 244, 245],
		[228, 228, 231],
		[209, 209, 214],
		[160, 160, 171],
		[112, 112, 123],
		[81, 82, 92],
		[63, 63, 70],
		[38, 39, 43],
		[26, 26, 30],
		[19, 19, 22],
	],
	"gray-true": [
		[252, 252, 252],
		[247, 247, 247],
		[245, 245, 245],
		[229, 229, 229],
		[214, 214, 214],
		[163, 163, 163],
		[115, 115, 115],
		[82, 82, 82],
		[66, 66, 66],
		[41, 41, 41],
		[20, 20, 20],
		[15, 15, 15],
	],
	"gray-warm": [
		[253, 253, 252],
		[250, 250, 249],
		[245, 245, 244],
		[231, 229, 228],
		[215, 211, 208],
		[169, 162, 157],
		[121, 113, 107],
		[87, 83, 78],
		[68, 64, 60],
		[41, 37, 36],
		[28, 25, 23],
		[23, 20, 18],
	],
	green: [
		[246, 254, 249],
		[237, 252, 242],
		[211, 248, 223],
		[170, 240, 196],
		[115, 226, 163],
		[60, 203, 127],
		[22, 179, 100],
		[9, 146, 80],
		[8, 116, 67],
		[9, 92, 55],
		[8, 76, 46],
		[5, 46, 28],
	],
	blue: [
		[245, 250, 255],
		[239, 248, 255],
		[209, 233, 255],
		[178, 221, 255],
		[132, 202, 255],
		[83, 177, 253],
		[46, 144, 250],
		[21, 112, 239],
		[23, 92, 211],
		[24, 73, 169],
		[25, 65, 133],
		[16, 42, 86],
	],
	indigo: [
		[245, 248, 255],
		[238, 244, 255],
		[224, 234, 255],
		[199, 215, 254],
		[164, 188, 253],
		[128, 152, 249],
		[97, 114, 243],
		[68, 76, 231],
		[53, 56, 205],
		[45, 49, 166],
		[45, 50, 130],
		[31, 35, 91],
	],
	purple: [
		[250, 250, 255],
		[244, 243, 255],
		[235, 233, 254],
		[217, 214, 254],
		[189, 180, 254],
		[155, 138, 251],
		[122, 90, 248],
		[105, 56, 239],
		[89, 37, 220],
		[74, 31, 184],
		[62, 28, 150],
		[39, 17, 95],
	],
	fuchsia: [
		[254, 250, 255],
		[253, 244, 255],
		[251, 232, 255],
		[246, 208, 254],
		[238, 170, 253],
		[228, 120, 250],
		[212, 68, 241],
		[186, 36, 213],
		[159, 26, 177],
		[130, 24, 144],
		[111, 24, 119],
		[71, 16, 76],
	],
	pink: [
		[254, 246, 251],
		[253, 242, 250],
		[252, 231, 246],
		[252, 206, 238],
		[250, 167, 224],
		[246, 112, 199],
		[238, 70, 188],
		[221, 37, 144],
		[193, 21, 116],
		[158, 22, 95],
		[133, 22, 81],
		[78, 13, 48],
	],
	orange: [
		[254, 250, 245],
		[254, 246, 238],
		[253, 234, 215],
		[249, 219, 175],
		[247, 178, 122],
		[243, 135, 68],
		[239, 104, 32],
		[224, 79, 22],
		[185, 56, 21],
		[147, 47, 25],
		[119, 41, 23],
		[81, 28, 16],
	],
} as const satisfies Record<string, Scale>
export type ScaleName = keyof typeof SCALES

/** Quick brand swatches: a pick that matches one draws its scale instead of a generated one. */
export const COLOR_SWATCHES = [
	{ hex: "#535862", name: "gray" },
	{ hex: "#099250", name: "green" },
	{ hex: "#1570EF", name: "blue" },
	{ hex: "#444CE7", name: "indigo" },
	{ hex: "#6938EF", name: "purple" },
	{ hex: "#BA24D5", name: "fuchsia" },
	{ hex: "#DD2590", name: "pink" },
	{ hex: "#E04F16", name: "orange" },
] as const satisfies ReadonlyArray<{ readonly hex: string; readonly name: ScaleName }>

/**
 * Light mode: the roles a gray palette other than the defaults ("gray-neutral", "gray-zinc", which
 * keep zinc) takes from its scale, by shade.
 */
export const LIGHT_MODE_GRAY_TOKENS = {
	fg: "950",
	secondary: "100",
	"secondary-fg": "950",
	overlay: "25",
	"overlay-fg": "950",
	muted: "100",
	"muted-fg": "600",
	border: "200",
	input: "300",
	navbar: "25",
	"navbar-fg": "950",
	sidebar: "25",
	"sidebar-fg": "950",
	"sidebar-accent": "100",
	"sidebar-accent-fg": "950",
	"sidebar-border": "200",
} as const satisfies Record<string, ShadeKey>

/**
 * Dark mode's tint per gray palette: the hue and chroma laid over the whole ink ladder (theme.css
 * `--color-ink-*`), measured from each palette's darkest shades and kept a little under them so a
 * tint reads as an undertone, not a colour. `lift` raises every step, for a lighter dark theme.
 *
 * Dark mode tints the ladder instead of swapping surfaces for the palette's fixed shades, so every
 * palette keeps Ink's layering (sidebar under page under card under popover) and its alpha hairlines.
 */
export const DARK_MODE_TINTS = {
	gray: { h: 262, c: 0.012, lift: 0 },
	"gray-blue": { h: 275, c: 0.024, lift: 0 },
	"gray-cool": { h: 276, c: 0.02, lift: 0 },
	"gray-modern": { h: 263, c: 0.016, lift: 0 },
	"gray-neutral": { h: 0, c: 0, lift: 0 },
	"gray-iron": { h: 286, c: 0.006, lift: 0 },
	"gray-true": { h: 0, c: 0, lift: 0 },
	"gray-warm": { h: 56, c: 0.007, lift: 0 },
	/** Hazel's first dark theme: zinc's undertone with the page back at 0.19. */
	"gray-zinc": { h: 285.9, c: 0.006, lift: 0.005 },
} as const satisfies Record<GrayPalette, { h: number; c: number; lift: number }>

/** The ink ladder's lightness per step (theme.css `--color-ink-<n>`, before `--ink-lift`). */
export const INK_LIGHTNESS = [0.16, 0.185, 0.212, 0.22, 0.235, 0.25, 0.27, 0.3] as const

/** `--radius-lg` per preset, in px; every other radius is a multiple of it (styles.css). */
export const RADIUS_PX = { tight: 4, normal: 8, round: 12, full: 16 } as const satisfies Record<
	RadiusPreset,
	number
>

// Brand shades for a custom colour: the input's hue on the average lightness and saturation of every
// Untitled UI scale, in HSL.

const AVERAGE_LS_PROFILE = {
	"25": { l: 0.9849703526730965, s: 0.9001176556291033 },
	"50": { l: 0.9708185801085115, s: 0.8905531765476371 },
	"100": { l: 0.9418036802151213, s: 0.8685644666585649 },
	"200": { l: 0.8862115083306781, s: 0.8630646066188234 },
	"300": { l: 0.7957033841890612, s: 0.8518327074161965 },
	"400": { l: 0.6802157616091734, s: 0.8463861782888655 },
	"500": { l: 0.5806475842162854, s: 0.8228718907538995 },
	"600": { l: 0.4831984367669616, s: 0.8000447507957499 },
	"700": { l: 0.3997948381935986, s: 0.7982974833950593 },
	"800": { l: 0.3267005177428293, s: 0.7158461417930368 },
	"900": { l: 0.2716519942240829, s: 0.6607901436969497 },
	"950": { l: 0.17373629466082585, s: 0.6208249447015503 },
} as const satisfies Record<ShadeKey, { readonly l: number; readonly s: number }>

export interface RgbColor {
	/** 0-255. */
	readonly r: number
	readonly g: number
	readonly b: number
}

const hexToRgb = (hexColor: string): RgbColor | null => {
	const raw = hexColor.startsWith("#") ? hexColor.slice(1) : hexColor
	const hex = raw.length === 3 ? [...raw].map((char) => char + char).join("") : raw
	if (hex.length !== 6) return null
	const r = Number.parseInt(hex.substring(0, 2), 16)
	const g = Number.parseInt(hex.substring(2, 4), 16)
	const b = Number.parseInt(hex.substring(4, 6), 16)
	if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null
	return { r, g, b }
}

const hueOf = ({ r, g, b }: RgbColor): number => {
	const rn = r / 255
	const gn = g / 255
	const bn = b / 255
	const max = Math.max(rn, gn, bn)
	const min = Math.min(rn, gn, bn)
	if (max === min) return 0
	const d = max - min
	const h =
		max === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4
	return h / 6
}

const hslToRgb = (h: number, l: number, s: number): RgbColor => {
	if (s === 0) {
		const v = Math.round(l * 255)
		return { r: v, g: v, b: v }
	}
	const hue2rgb = (p: number, q: number, t0: number): number => {
		const t = t0 < 0 ? t0 + 1 : t0 > 1 ? t0 - 1 : t0
		if (t < 1 / 6) return p + (q - p) * 6 * t
		if (t < 1 / 2) return q
		if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
		return p
	}
	const q = l < 0.5 ? l * (1 + s) : l + s - l * s
	const p = 2 * l - q
	return {
		r: Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
		g: Math.round(hue2rgb(p, q, h) * 255),
		b: Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
	}
}

/** The 12 shades of a custom brand colour, or `null` for a malformed hex. */
export const generateRgbShades = (hexColor: string): Record<ShadeKey, RgbColor> | null => {
	const input = hexToRgb(hexColor)
	if (input === null) return null
	const hue = hueOf(input)
	const clamp = (v: number) => Math.max(0, Math.min(1, v))
	const channel = (v: number) => Math.max(0, Math.min(255, v))
	const out = {} as Record<ShadeKey, RgbColor>
	for (const key of SHADE_KEYS) {
		const profile = AVERAGE_LS_PROFILE[key]
		const { r, g, b } = hslToRgb(hue, clamp(profile.l), clamp(profile.s))
		out[key] = { r: channel(r), g: channel(g), b: channel(b) }
	}
	return out
}

/** The swatch a brand colour picks, matched as the web matches it (exact hex). */
export const swatchOf = (hexColor: string) => COLOR_SWATCHES.find((swatch) => swatch.hex === hexColor)

const rgbCss = ([r, g, b]: readonly [number, number, number]) => `rgb(${r} ${g} ${b})`

/** The brand scale a colour draws, as CSS colours: its swatch's, else generated from its hue. */
export const brandScale = (hexColor: string): Record<ShadeKey, string> | null => {
	const swatch = swatchOf(hexColor)
	if (swatch !== undefined) {
		const scale: Scale = SCALES[swatch.name]
		return Object.fromEntries(SHADE_KEYS.map((key, i) => [key, rgbCss(scale[i] ?? [0, 0, 0])])) as Record<
			ShadeKey,
			string
		>
	}
	const shades = generateRgbShades(hexColor)
	if (shades === null) return null
	return Object.fromEntries(
		SHADE_KEYS.map((key) => [key, rgbCss([shades[key].r, shades[key].g, shades[key].b])]),
	) as Record<ShadeKey, string>
}

/**
 * Light mode's roles under a gray palette, as CSS colours: none for the defaults ("gray-neutral" and
 * the classic "gray-zinc" keep zinc), else each `LIGHT_MODE_GRAY_TOKENS` role from its scale.
 */
export const lightGrayRoles = (palette: GrayPalette): Record<string, string> => {
	if (palette === "gray-neutral" || palette === "gray-zinc") return {}
	const scale: Scale = SCALES[palette]
	return Object.fromEntries(
		Object.entries(LIGHT_MODE_GRAY_TOKENS).map(([role, shade]) => [
			role,
			rgbCss(scale[SHADE_KEYS.indexOf(shade)] ?? [0, 0, 0]),
		]),
	)
}

/** The ink ladder's step `n` under a gray palette's tint (theme.css `--color-ink-<n>`). */
export const inkStep = (palette: GrayPalette, step: number): string => {
	const tint = DARK_MODE_TINTS[palette]
	return `oklch(${(INK_LIGHTNESS[step] ?? 0) + tint.lift} ${tint.c} ${tint.h})`
}

/** What a customization replaces in the tokens: palette steps (both modes) and light-mode roles. */
export interface ColorOverrides {
	/** `brand-600`, `ink-1`, ...: CSS colours. */
	readonly palette?: Readonly<Record<string, string>>
	/** Colour roles in light mode only (`muted-fg`, ...): CSS colours. */
	readonly light?: Readonly<Record<string, string>>
}

export const themeOverrides = (customization: ThemeCustomization): ColorOverrides => {
	const palette: Record<string, string> = {}
	const brand = brandScale(customization.primary)
	if (brand !== null) for (const key of SHADE_KEYS) palette[`brand-${key}`] = brand[key]
	INK_LIGHTNESS.forEach((_, step) => {
		palette[`ink-${step}`] = inkStep(customization.grayPalette, step)
	})
	return { palette, light: lightGrayRoles(customization.grayPalette) }
}

export type ColorTheme = "light" | "dark"

/** Resolves a token expression to extended sRGB, with a customization's overrides in place. */
export const colorResolver = (tokens: Tokens, overrides: ColorOverrides = {}) => {
	const resolve = (expr: ColorExpr, theme: ColorTheme): Rgba => {
		if ("literal" in expr) return parseColor(expr.literal)
		if ("ref" in expr) {
			if (expr.ref.startsWith("palette.")) {
				const name = expr.ref.slice(8)
				const value = overrides.palette?.[name] ?? tokens.palette[name]
				if (value === undefined) throw new Error(`Unknown palette step ${expr.ref}`)
				return parseColor(value)
			}
			const replaced = theme === "light" ? overrides.light?.[expr.ref] : undefined
			if (replaced !== undefined) return parseColor(replaced)
			const role = tokens.color[expr.ref]
			if (role === undefined) throw new Error(`Unknown colour role ${expr.ref}`)
			return resolve(role[theme], theme)
		}
		if ("mix" in expr)
			return mixOklab(resolve(expr.mix[0], theme), expr.mix[1], resolve(expr.mix[2], theme))
		return mixOklab(resolve(expr.alpha[0], theme), expr.alpha[1] * 100, transparent)
	}
	return resolve
}

export interface ThemedRgba {
	readonly light: Rgba
	readonly dark: Rgba
}

/** Every colour role, resolved in both modes. */
export const resolveColors = (tokens: Tokens, overrides: ColorOverrides = {}): Record<string, ThemedRgba> => {
	const resolve = colorResolver(tokens, overrides)
	return Object.fromEntries(
		Object.keys(tokens.color).map((name) => [
			name,
			{ light: resolve({ ref: name }, "light"), dark: resolve({ ref: name }, "dark") },
		]),
	)
}

/** What a customization does to the tokens: the roles whose colour changes, and the radius scale. */
export interface ResolvedTheme {
	/** Only the roles that differ from the tokens' own. */
	readonly colors: Readonly<Record<string, ThemedRgba>>
	/** Every radius token times this (`--radius-lg` over its default). */
	readonly radiusScale: number
}

const sameRgba = (a: Rgba, b: Rgba) =>
	Math.abs(a.r - b.r) < 1e-6 &&
	Math.abs(a.g - b.g) < 1e-6 &&
	Math.abs(a.b - b.b) < 1e-6 &&
	Math.abs(a.a - b.a) < 1e-6

export const resolveTheme = (
	customization: ThemeCustomization,
	tokens: Tokens = hazelTokens,
): ResolvedTheme => {
	const base = resolveColors(tokens)
	const themed = resolveColors(tokens, themeOverrides(customization))
	const colors: Record<string, ThemedRgba> = {}
	for (const [name, value] of Object.entries(themed)) {
		const own = base[name]
		if (own === undefined || !sameRgba(own.light, value.light) || !sameRgba(own.dark, value.dark))
			colors[name] = value
	}
	return { colors, radiusScale: RADIUS_PX[customization.radius] / RADIUS_PX.normal }
}
