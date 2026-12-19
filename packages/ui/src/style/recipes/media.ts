import { hazelBuilder } from "@mapletechlabs/tessera-sheets/hazel"
import { alpha, lit, themed } from "@mapletechlabs/tessera-sheets/style"

/**
 * `media`: dark-over-photo/video chrome (lightbox, full-bleed media overlays, brand panel).
 * Remaps foreground, muted ink, borders, and focus ring so any primitive inside stays crisp
 * over dark photographic or video surfaces in both light and dark modes.
 */
export const mediaSurface = hazelBuilder.defineSurface({
	name: "media",
	colorScheme: "dark",
	tokens: {
		color: {
			bg: themed(lit("#000000"), lit("#000000")),
			surface: themed(alpha(lit("#000000"), 0.5), alpha(lit("#000000"), 0.5)),
			fg: themed(lit("#ffffff"), lit("#ffffff")),
			"muted-fg": themed(alpha(lit("#ffffff"), 0.6), alpha(lit("#ffffff"), 0.6)),
			border: themed(alpha(lit("#ffffff"), 0.1), alpha(lit("#ffffff"), 0.1)),
			"border-hover": themed(alpha(lit("#ffffff"), 0.2), alpha(lit("#ffffff"), 0.2)),
			wash: themed(alpha(lit("#ffffff"), 0.1), alpha(lit("#ffffff"), 0.1)),
			"wash-strong": themed(alpha(lit("#ffffff"), 0.16), alpha(lit("#ffffff"), 0.16)),
		},
	},
})
