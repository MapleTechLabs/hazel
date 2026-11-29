import { Theme } from "@hazel/domain/models"
import { Effect, Option, Schema } from "effect"
import { applyBrandColor, applyGrayPalette, applyRadius } from "~/lib/theme/apply"
import { DEFAULT_BRAND_COLOR, getDefaultThemeCustomization } from "~/lib/theme/presets"
import { readStored, writeStored } from "./data/storage"

/**
 * The legacy ThemeProvider (`components/theme-provider.tsx`), owned by the root: the stored mode and
 * customization (same keys and codecs as its atoms), the resolved theme, and the same DOM effects.
 */

export const ResolvedTheme = Schema.Literals(["light", "dark"])
export type ResolvedTheme = typeof ResolvedTheme.Type

/** `themeAtom`: what the user picked. */
export const ThemeMode = Schema.Literals(["system", "light", "dark"])
export type ThemeMode = typeof ThemeMode.Type

/** `themeCustomizationAtom`: brand color, gray palette and radius. */
export const ThemeCustomization = Schema.Struct({
	primary: Theme.HexColor,
	grayPalette: Theme.GrayPalette,
	radius: Theme.RadiusPreset,
})
export type ThemeCustomization = typeof ThemeCustomization.Type

export const ThemePreference = Schema.Struct({ mode: ThemeMode, customization: ThemeCustomization })
export type ThemePreference = typeof ThemePreference.Type

export const defaultCustomization = (): ThemeCustomization => {
	const { primary, grayPalette, radius } = getDefaultThemeCustomization()
	return { primary, grayPalette, radius }
}

export const defaultThemePreference = (): ThemePreference => ({
	mode: "system",
	customization: defaultCustomization(),
})

export const resolveTheme = (mode: ThemeMode, system: ResolvedTheme): ResolvedTheme =>
	mode === "system" ? system : mode

export const resolveSystemTheme = (): ResolvedTheme =>
	window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"

// STORAGE

const MODE_KEY = "hazel-ui-theme"
const CUSTOMIZATION_KEY = "hazel-theme-customization"
const BRAND_COLOR_KEY = "brand-color"
const HexString = Schema.String.pipe(Schema.check(Schema.isPattern(/^#[0-9A-Fa-f]{6}$/)))
const ModeCodec = Schema.toCodecJson(Schema.NullOr(ThemeMode))
const BrandColorCodec = Schema.toCodecJson(Schema.NullOr(HexString))
const CustomizationCodec = Schema.toCodecJson(
	Schema.NullOr(
		Schema.Struct({
			primary: HexString,
			grayPalette: Theme.GrayPalette,
			radius: Theme.RadiusPreset,
		}),
	),
)
const decodeCustomization = Schema.decodeUnknownOption(ThemeCustomization)
const decodeHexColor = Schema.decodeUnknownOption(Theme.HexColor)

/**
 * The stored preference, with the atoms' defaults for a missing or undecodable key. A stored `null`
 * customization falls back to the legacy `brand-color` key (`applyBrandColorAtom`).
 */
export const loadThemePreference: Effect.Effect<ThemePreference> = Effect.gen(function* () {
	const mode = yield* readStored(MODE_KEY, ModeCodec)
	const stored = yield* readStored(CUSTOMIZATION_KEY, CustomizationCodec)
	const brandColor = yield* readStored(BRAND_COLOR_KEY, BrandColorCodec)
	const customization = Option.match(stored, {
		onNone: defaultCustomization,
		onSome: (value) =>
			value === null
				? {
						...defaultCustomization(),
						primary: Option.getOrElse(
							Option.flatMap(
								Option.flatMapNullishOr(brandColor, (hex) => hex),
								decodeHexColor,
							),
							() => DEFAULT_BRAND_COLOR,
						),
					}
				: Option.getOrElse(decodeCustomization(value), defaultCustomization),
	})
	return { mode: Option.getOrNull(mode) ?? "system", customization }
})

/** `setTheme` / `setCustomization`: both atoms persist on every write. */
export const saveThemePreference = (preference: ThemePreference) =>
	Effect.all([
		writeStored(MODE_KEY, ModeCodec, preference.mode),
		writeStored(CUSTOMIZATION_KEY, CustomizationCodec, preference.customization),
	]).pipe(Effect.asVoid)

// DOM

/**
 * `color` as `rgb(r, g, b)`, which every reader of `theme-color` parses. The dark page is an OKLCH
 * colour and a browser reports it as one, so anything but `rgb()` is painted on a canvas (sRGB) and
 * read back; without a canvas the colour stays as it is.
 */
const toSrgb = (color: string): string => {
	if (/^rgba?\(/.test(color)) return color
	const canvas = document.createElement("canvas")
	canvas.width = 1
	canvas.height = 1
	const context = canvas.getContext("2d")
	if (context === null) return color
	context.fillStyle = color
	context.fillRect(0, 0, 1, 1)
	const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data
	return `rgb(${red}, ${green}, ${blue})`
}

const NO_BACKGROUND = new Set(["", "transparent", "rgba(0, 0, 0, 0)"])

/**
 * The browser's own chrome (a phone's status bar, an installed app's title bar) takes the page's
 * colour: `--bg` as the body resolves it for the theme and gray palette just applied. Every
 * `theme-color` meta gets it, since the app's theme may not be the system's. Before the styles
 * have loaded the body has no background, and `index.html`'s defaults stay.
 */
const applyThemeColor = () => {
	const background = getComputedStyle(document.body).backgroundColor
	if (NO_BACKGROUND.has(background)) return
	const color = toSrgb(background)
	for (const meta of document.querySelectorAll('meta[name="theme-color"]'))
		meta.setAttribute("content", color)
}

/**
 * `applyThemeAtom` and `applyThemeCustomizationAtom`: the `light`/`dark` class, then the variables,
 * then the browser chrome's colour, which follows both.
 */
export const applyTheme = (resolved: ResolvedTheme, customization: ThemeCustomization) =>
	Effect.sync(() => {
		const root = document.documentElement
		if (!root.classList.contains(resolved)) {
			root.classList.add("no-transitions")
			root.classList.remove("light", "dark")
			root.classList.add(resolved)
			requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("no-transitions")))
		}
		applyBrandColor(customization.primary)
		applyGrayPalette(customization.grayPalette, resolved === "dark")
		applyRadius(customization.radius)
		applyThemeColor()
	})
