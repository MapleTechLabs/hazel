import type { Theme } from "@hazel/domain/models"
import { COLOR_SWATCHES as SWATCHES, DEFAULT_THEME_CUSTOMIZATION, RADIUS_PX } from "@hazel/ui/theme"

/**
 * Default brand color for the application
 */
export const DEFAULT_BRAND_COLOR = DEFAULT_THEME_CUSTOMIZATION.primary as Theme.HexColor

/**
 * The default preset, first of the built-in ones
 */
const DEFAULT_PRESET: Theme.ThemePreset = {
	id: "default",
	name: "Default",
	description: "The default Hazel theme, on a ladder of neutral blacks in dark mode",
	isBuiltIn: true,
	customization: { ...DEFAULT_THEME_CUSTOMIZATION, primary: DEFAULT_BRAND_COLOR },
}

/**
 * Built-in theme presets
 */
export const BUILT_IN_PRESETS: Theme.ThemePreset[] = [
	DEFAULT_PRESET,
	{
		id: "classic",
		name: "Classic",
		description: "Hazel's original zinc-tinted dark theme",
		isBuiltIn: true,
		customization: {
			primary: "#6938EF" as Theme.HexColor,
			grayPalette: "gray-zinc",
			radius: "normal",
		},
	},
	{
		id: "ocean",
		name: "Ocean",
		description: "A calm, professional blue theme",
		isBuiltIn: true,
		customization: {
			primary: "#0EA5E9" as Theme.HexColor,
			grayPalette: "gray-cool",
			radius: "round",
		},
	},
	{
		id: "forest",
		name: "Forest",
		description: "An earthy, natural green theme",
		isBuiltIn: true,
		customization: {
			primary: "#059669" as Theme.HexColor,
			grayPalette: "gray-warm",
			radius: "normal",
		},
	},
	{
		id: "sunset",
		name: "Sunset",
		description: "A warm, energetic orange theme",
		isBuiltIn: true,
		customization: {
			primary: "#EA580C" as Theme.HexColor,
			grayPalette: "gray-warm",
			radius: "round",
		},
	},
	{
		id: "rose",
		name: "Rose",
		description: "A vibrant, modern pink theme",
		isBuiltIn: true,
		customization: {
			primary: "#E11D48" as Theme.HexColor,
			grayPalette: "gray-neutral",
			radius: "full",
		},
	},
]

/**
 * CSS values for each radius preset
 */
export const RADIUS_VALUES = {
	tight: `${RADIUS_PX.tight / 16}rem`,
	normal: `${RADIUS_PX.normal / 16}rem`,
	round: `${RADIUS_PX.round / 16}rem`,
	full: `${RADIUS_PX.full / 16}rem`,
} satisfies Record<Theme.RadiusPreset, string>

/**
 * Human-readable labels for radius presets
 */
export const RADIUS_LABELS = {
	tight: "Tight",
	normal: "Normal",
	round: "Round",
	full: "Full",
} satisfies Record<Theme.RadiusPreset, string>

/**
 * Human-readable labels for gray palettes
 */
export const GRAY_PALETTE_LABELS = {
	gray: "Gray",
	"gray-blue": "Blue Gray",
	"gray-cool": "Cool Gray",
	"gray-modern": "Modern Gray",
	"gray-neutral": "Neutral Gray",
	"gray-iron": "Iron Gray",
	"gray-true": "True Gray",
	"gray-warm": "Warm Gray",
	"gray-zinc": "Zinc (Classic)",
} satisfies Record<Theme.GrayPalette, string>

type BrandedSwatches<T extends ReadonlyArray<{ readonly hex: string; readonly name: string }>> = {
	readonly [K in keyof T]: { readonly hex: Theme.HexColor; readonly name: T[K]["name"] }
}

/**
 * Quick color swatches for easy brand color selection (`@hazel/ui/theme`'s, with branded hexes)
 */
// SAFETY: every swatch hex in `@hazel/ui/theme` is a `#RRGGBB` literal, which is what `HexColor` checks.
export const COLOR_SWATCHES = SWATCHES as BrandedSwatches<typeof SWATCHES>

/**
 * Get a built-in preset by ID
 */
export function getBuiltInPreset(id: string): Theme.ThemePreset | undefined {
	return BUILT_IN_PRESETS.find((preset) => preset.id === id)
}

/**
 * Get the default theme customization
 */
export function getDefaultThemeCustomization(): Theme.ThemeCustomization {
	return DEFAULT_PRESET.customization
}
