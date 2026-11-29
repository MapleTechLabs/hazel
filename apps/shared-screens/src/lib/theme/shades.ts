/**
 * A brand colour's scale: the one ladder every host draws (`@hazel/ui/shades`, used by the web's CSS
 * and the phone's tokens through `@hazel/ui/theme`), re-exported for the screens and their tests.
 */
export {
	BRAND_SHADE_KEYS,
	type BrandShade,
	type GeneratedRgbShades,
	generateRgbShades,
	MIN_WHITE_ON_PRIMARY,
	type RgbColor,
} from "@hazel/ui/shades"
export { appliedPrimary } from "@hazel/ui/theme"
