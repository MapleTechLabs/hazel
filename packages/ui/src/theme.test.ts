import { describe, expect, it } from "vitest"
import { toHex } from "@mapletechlabs/tessera/style/color"
import { tokens as hazelTokens } from "./style/tokens.ts"
import {
	DEFAULT_THEME_CUSTOMIZATION,
	generateRgbShades,
	lightGrayRoles,
	resolveColors,
	resolveTheme,
	themeOverrides,
} from "./theme.ts"

describe("theme", () => {
	it("keeps zinc for the default gray palettes, and takes the scale's shades for the others", () => {
		expect(lightGrayRoles("gray-neutral")).toEqual({})
		expect(lightGrayRoles("gray-zinc")).toEqual({})
		expect(lightGrayRoles("gray-cool").sidebar).toBe("rgb(252 252 253)")
		expect(lightGrayRoles("gray-cool")["muted-fg"]).toBe("rgb(74 85 120)")
	})

	it("draws a swatch's own scale, and a custom colour's generated one", () => {
		const swatch = themeOverrides({ ...DEFAULT_THEME_CUSTOMIZATION, primary: "#1570EF" })
		expect(swatch.palette?.["brand-600"]).toBe("rgb(21 112 239)")
		const custom = themeOverrides({ ...DEFAULT_THEME_CUSTOMIZATION, primary: "#ff0000" })
		const shades = generateRgbShades("#ff0000")
		expect(custom.palette?.["brand-600"]).toBe(
			`rgb(${shades?.["600"].r} ${shades?.["600"].g} ${shades?.["600"].b})`,
		)
	})

	it("resolves the default theme: the tokens' own colours (the purple swatch), the normal radius", () => {
		const theme = resolveTheme(DEFAULT_THEME_CUSTOMIZATION)
		expect(theme.radiusScale).toBe(1)
		// The tokens' brand is the default purple swatch (#6938EF at 600), so the default overrides nothing.
		expect(theme.colors).toEqual({})
		const primary = resolveColors(hazelTokens).primary
		expect(primary && toHex(primary.light)).toBe("#6938efff")
	})

	it("tints light roles and the dark ink ladder by the gray palette, and scales radii", () => {
		const theme = resolveTheme({ primary: "#6938EF", grayPalette: "gray-blue", radius: "round" })
		expect(theme.radiusScale).toBe(1.5)
		// Light: `muted-fg` takes gray-blue-600; dark: the page (`bg`, ink-1) takes its tint.
		expect(theme.colors["muted-fg"] && toHex(theme.colors["muted-fg"].light)).toBe("#3e4784ff")
		const bg = theme.colors.bg
		expect(bg && toHex(bg.light)).toBe("#ffffffff")
		expect(bg && toHex(bg.dark)).not.toBe("#131313ff")
		// The text ladder follows its inputs.
		expect(theme.colors["fg-3"]).toBeDefined()
	})
})
