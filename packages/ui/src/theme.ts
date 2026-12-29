import { Subscription } from "@effect/ui"
import { toHex, type Rgba } from "@mapletechlabs/tessera/style/color"
import {
	createTheme,
	type BrandedTheme,
	type ThemeOverrides,
	type TokenSystem,
} from "@mapletechlabs/tessera/style"
import { resolveColorExpr, type RuntimeColorOverrides } from "@mapletechlabs/tessera/style/theme"
import { getTokenData } from "@mapletechlabs/tessera/style/tokens"
import { Context, Effect, Layer, Option, Schema, Stream, SubscriptionRef } from "effect"
import { hazelTokens } from "./style/tokens.ts"
import { generateRgbShades } from "./shades"

/**
 * The app's theme customization (brand colour, gray palette, radius) as the tokens it changes: the
 * one place the derivation lives. The web sets it as CSS variables (`web/src/core/lib/theme/
 * apply.ts`); the phone resolves it here to sRGB tables and hands them to TesseraUI (`apps/ios/script/
 * theme.ts`); the generator writes the default theme's table into `TesseraTheme.generated.swift`.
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
export const GrayPaletteSchema = Schema.Literals(GRAY_PALETTES)
export type GrayPalette = typeof GrayPaletteSchema.Type

export const RADIUS_PRESETS = ["tight", "normal", "round", "full"] as const
export const RadiusPresetSchema = Schema.Literals(RADIUS_PRESETS)
export type RadiusPreset = typeof RadiusPresetSchema.Type

export const HexColorSchema = Schema.String.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/))

export const ThemeCustomizationSchema = Schema.Struct({
	/** `#rrggbb`. */
	primary: HexColorSchema,
	grayPalette: GrayPaletteSchema,
	radius: RadiusPresetSchema,
})
export type ThemeCustomization = typeof ThemeCustomizationSchema.Type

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
 * The Untitled UI scales the theme draws (the same values as `web/src/core/styles/theme.css`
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

export { generateRgbShades, type RgbColor } from "./shades"

/** The swatch a brand colour picks, matched as the web matches it (exact hex). */
export const swatchOf = (hexColor: string) => COLOR_SWATCHES.find((swatch) => swatch.hex === hexColor)

/**
 * The `primary` fill a brand colour is applied as: a swatch's own hex (each is step 600 of its
 * hand-tuned scale in theme.css), or the generated step 600 of any other colour. The match is exact.
 */
export const appliedPrimary = (hexColor: string): string => {
	if (swatchOf(hexColor) !== undefined) return hexColor
	const primary = generateRgbShades(hexColor)?.["600"]
	if (!primary) return hexColor
	return `#${[primary.r, primary.g, primary.b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`.toUpperCase()
}

const rgbCss = ([r, g, b]: readonly [number, number, number]) => `rgb(${r} ${g} ${b})`

/** The brand scale a colour draws, as CSS colours: its swatch's, else generated from its hue. */
export const brandScale = (hexColor: string): Option.Option<Record<ShadeKey, string>> => {
	const swatch = swatchOf(hexColor)
	if (swatch !== undefined) {
		const scale: Scale = SCALES[swatch.name]
		return Option.some(
			Object.fromEntries(SHADE_KEYS.map((key, i) => [key, rgbCss(scale[i] ?? [0, 0, 0])])) as Record<
				ShadeKey,
				string
			>,
		)
	}
	const shades = generateRgbShades(hexColor)
	if (shades === null) return Option.none()
	return Option.some(
		Object.fromEntries(
			SHADE_KEYS.map((key) => [key, rgbCss([shades[key].r, shades[key].g, shades[key].b])]),
		) as Record<ShadeKey, string>,
	)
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

export const themeOverrides = (customization: ThemeCustomization): RuntimeColorOverrides => {
	const palette: Record<string, string> = {}
	const brand = brandScale(customization.primary)
	if (Option.isSome(brand)) for (const key of SHADE_KEYS) palette[`brand-${key}`] = brand.value[key]
	INK_LIGHTNESS.forEach((_, step) => {
		palette[`ink-${step}`] = inkStep(customization.grayPalette, step)
	})
	return { palette, light: lightGrayRoles(customization.grayPalette) }
}

const sameRgba = (a: Rgba, b: Rgba) =>
	Math.abs(a.r - b.r) < 1e-6 &&
	Math.abs(a.g - b.g) < 1e-6 &&
	Math.abs(a.b - b.b) < 1e-6 &&
	Math.abs(a.a - b.a) < 1e-6

interface ThemedRgba {
	readonly light: Rgba
	readonly dark: Rgba
}

export interface ResolvedTheme {
	readonly colors: Readonly<Record<string, ThemedRgba>>
	readonly radiusScale: number
}

/** Every semantic colour of the tokens in light and dark, with the overrides applied. */
export const resolveColors = (
	tokens: TokenSystem<any>,
	overrides?: RuntimeColorOverrides,
): Record<string, ThemedRgba> => {
	const data = getTokenData(tokens)
	return Object.fromEntries(
		Object.keys(data.color).map((name) => {
			const ref = { $token: "color" as const, name }
			return [
				name,
				{
					light: resolveColorExpr(ref, "light", data, overrides),
					dark: resolveColorExpr(ref, "dark", data, overrides),
				},
			]
		}),
	)
}

export const resolveTheme = (
	customization: ThemeCustomization,
	tokens: TokenSystem<any> = hazelTokens,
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

const HAZEL_BASE_RADII = {
	none: 0,
	xs: 2,
	sm: 4,
	md: 6,
	lg: 8,
	xl: 12,
	"2xl": 16,
	"3xl": 24,
	full: 9999,
} as const

const BRAND_COLOR_ROLES = [
	"primary",
	"primary-hover",
	"primary-subtle",
	"primary-subtle-fg",
	"accent-fg",
	"ring",
	"focus-ring",
	"sidebar-primary",
	"sidebar-primary-fg",
	"chip-selected",
	"chip-selected-border",
] as const

type HazelTokenSchema = typeof hazelTokens extends TokenSystem<infer S> ? S : never

/**
 * Create a first-class scoped `Theme` from a Hazel `ThemeCustomization` (`primary` brand color,
 * `grayPalette`, `radius` preset) for direct use with `.theme(...)`, `WebHost`, `NativeHost`,
 * `generateCss`, and `generateSwift`.
 */
export const createHazelTheme = (
	customization: Partial<ThemeCustomization> = {},
	options?: { readonly name?: string | undefined; readonly colorScheme?: "light" | "dark" | undefined },
): BrandedTheme<"hazel", HazelTokenSchema> => {
	const full: ThemeCustomization = { ...DEFAULT_THEME_CUSTOMIZATION, ...customization }
	const resolved = resolveTheme(full, hazelTokens)
	const color: Record<string, { readonly light: `#${string}`; readonly dark: `#${string}` }> = {}
	for (const [key, pair] of Object.entries(resolved.colors)) {
		color[key] = { light: toHex(pair.light) as `#${string}`, dark: toHex(pair.dark) as `#${string}` }
	}
	// When `primary` is explicitly requested (even if it matches the default `#6938EF`), emit its
	// brand roles so a nested preset tile inside another active brand theme resets cleanly!
	if (customization.primary !== undefined) {
		const themedAll = resolveColors(hazelTokens, themeOverrides(full))
		for (const role of BRAND_COLOR_ROLES) {
			const pair = themedAll[role]
			if (pair && !color[role]) {
				color[role] = {
					light: toHex(pair.light) as `#${string}`,
					dark: toHex(pair.dark) as `#${string}`,
				}
			}
		}
	}
	const radius: Record<string, number> = {}
	if (resolved.radiusScale !== 1) {
		for (const [key, raw] of Object.entries(HAZEL_BASE_RADII)) {
			radius[key] = raw >= 9999 ? raw : Math.round(raw * resolved.radiusScale * 100) / 100
		}
	}
	const overrides: Record<string, unknown> = {}
	if (options?.name) overrides.name = options.name
	if (options?.colorScheme) overrides.colorScheme = options.colorScheme
	if (Object.keys(color).length > 0) overrides.color = color
	if (Object.keys(radius).length > 0) overrides.radius = radius
	// SAFETY: `overrides` holds only the keys set above, whose names come from `hazelTokens`.
	return createTheme(hazelTokens, overrides as ThemeOverrides<HazelTokenSchema>) as BrandedTheme<
		"hazel",
		HazelTokenSchema
	>
}

export interface ThemeSnapshot {
	readonly customization: ThemeCustomization
	readonly resolved: ResolvedTheme
}

export interface ThemeRuntimeService {
	readonly ref: SubscriptionRef.SubscriptionRef<ThemeCustomization>
	readonly customization: Effect.Effect<ThemeCustomization>
	readonly resolved: Effect.Effect<ResolvedTheme>
	readonly changes: Stream.Stream<ThemeSnapshot>
	readonly set: (customization: ThemeCustomization) => Effect.Effect<void>
	readonly update: (f: (current: ThemeCustomization) => ThemeCustomization) => Effect.Effect<void>
}

/** Reactive theme service backed by Effect `SubscriptionRef`. */
export class ThemeRuntime extends Context.Service<ThemeRuntime, ThemeRuntimeService>()(
	"@hazel/ui/ThemeRuntime",
) {
	static layer = (
		initial: ThemeCustomization = DEFAULT_THEME_CUSTOMIZATION,
		tokens: TokenSystem<any> = hazelTokens,
	): Layer.Layer<ThemeRuntime> =>
		Layer.effect(
			ThemeRuntime,
			Effect.gen(function* () {
				const ref = yield* SubscriptionRef.make<ThemeCustomization>(initial)
				const snapshot = (customization: ThemeCustomization): ThemeSnapshot => ({
					customization,
					resolved: resolveTheme(customization, tokens),
				})
				return {
					ref,
					customization: SubscriptionRef.get(ref),
					resolved: Effect.map(SubscriptionRef.get(ref), (c) => resolveTheme(c, tokens)),
					changes: Stream.map(SubscriptionRef.changes(ref), snapshot),
					set: (customization) => SubscriptionRef.set(ref, customization),
					update: (f) => SubscriptionRef.update(ref, f),
				}
			}),
		)

	static subscription = <Msg>(
		key: string,
		map: (snapshot: ThemeSnapshot) => Msg,
	): Subscription.Subscription<Msg, ThemeRuntime> =>
		Subscription.make(
			key,
			Stream.unwrap(Effect.map(ThemeRuntime, (runtime) => Stream.map(runtime.changes, map))),
		)
}
