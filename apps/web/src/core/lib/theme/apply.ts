import { Option } from "effect"
import type { Theme } from "@hazel/domain/models"
import {
	brandScale,
	DARK_MODE_TINTS,
	LIGHT_MODE_GRAY_TOKENS,
	lightGrayRoles,
	SHADE_KEYS,
} from "@hazel/ui/theme"
import { RADIUS_VALUES } from "./presets"

/*
 * The customization as CSS variables. What each choice changes (the brand scale, the light-mode roles
 * a gray palette takes, dark mode's ink tint) is derived in `@hazel/ui/theme`, which the phone
 * resolves to the same values.
 */

const TINT_PROPERTIES = ["--ink-h", "--ink-c", "--ink-lift"] as const

/** The brand scale (`--color-brand-*`): a swatch's own, else generated from the colour's hue. */
export function applyBrandColor(hexColor: Theme.HexColor): void {
	if (typeof document === "undefined") return
	const scale = brandScale(hexColor)
	if (Option.isNone(scale)) return
	const root = document.documentElement
	for (const shade of SHADE_KEYS) root.style.setProperty(`--color-brand-${shade}`, scale.value[shade])
}

/**
 * Apply a gray palette.
 *
 * Dark mode tints the ink ladder (`DARK_MODE_TINTS`). Light mode overrides the semantic tokens
 * (--secondary, --muted, etc.) with the palette's shades; "gray-neutral" and "gray-zinc" are the
 * CSS defaults (zinc), so they clear the overrides.
 */
export function applyGrayPalette(palette: Theme.GrayPalette, isDarkMode: boolean): void {
	if (typeof document === "undefined") return

	const root = document.documentElement
	resetGrayPalette()

	if (isDarkMode) {
		const tint = DARK_MODE_TINTS[palette]
		root.style.setProperty("--ink-h", String(tint.h))
		root.style.setProperty("--ink-c", String(tint.c))
		root.style.setProperty("--ink-lift", String(tint.lift))
		return
	}

	for (const [role, color] of Object.entries(lightGrayRoles(palette)))
		root.style.setProperty(`--${role}`, color)
}

/**
 * Reset gray palette overrides (restores original CSS defaults)
 */
export function resetGrayPalette(): void {
	if (typeof document === "undefined") return

	const root = document.documentElement
	const roles = Object.keys(LIGHT_MODE_GRAY_TOKENS).map((role) => `--${role}`)
	for (const token of [...roles, ...TINT_PROPERTIES]) {
		root.style.removeProperty(token)
	}
}

/**
 * Apply border radius preset to CSS variables
 *
 * The --radius-lg variable is the base radius, and all other radius
 * variables (xs, sm, md, xl, 2xl, etc.) are calculated relative to it.
 */
export function applyRadius(preset: Theme.RadiusPreset): void {
	if (typeof document === "undefined") return

	const root = document.documentElement
	root.style.setProperty("--radius-lg", RADIUS_VALUES[preset])
}
