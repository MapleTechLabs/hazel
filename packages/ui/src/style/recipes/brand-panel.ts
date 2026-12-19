import { hazelBuilder } from "@mapletechlabs/tessera-sheets/hazel"
import { alpha, lit, px } from "@mapletechlabs/tessera-sheets/style"

/** `BrandPanel`: auth/onboarding aside panel over seasonal artwork. */
export const brandPanel = hazelBuilder.defineRecipe({
	extension: "BrandPanel",
	parts: {
		surface: "part",
		panel: { kind: "part", in: "surface" },
		picture: { kind: "part", in: "panel", layer: "underlay" },
		home: { kind: "part", in: "panel" },
		card: { kind: "part", in: "panel" },
		tagline: { kind: "part", in: "card" },
	},
	base: {
		root: { margin: "0", grow: true, shrink: true, layout: "column" },
		parts: {
			surface: { grow: true, shrink: true, layout: "column" },
			panel: { grow: true, shrink: true, layout: "column", color: "fg" },
			picture: {
				hidden: true,
				pin: { at: "fill" },
				width: "full",
				height: "full",
				objectFit: "cover",
				objectPosition: "top",
				host: { web: { objectPosition: "left top", imageRendering: "pixelated" } },
			},
			home: {
				zIndex: 20,
				layout: "row",
				align: "center",
				gap: "2",
				alignSelf: "start",
				radius: "sm",
				host: { web: { position: "relative", color: "inherit", textDecoration: "none" } },
			},
			card: {
				hidden: true,
				zIndex: 20,
				radius: "xl",
				background: alpha(lit("#000"), 0.6),
				padding: "6",
				ring: alpha(lit("#fff"), 0.1),
				host: {
					web: {
						position: "relative",
						marginTop: "auto",
						backdropFilter: "blur(8px)",
						WebkitBackdropFilter: "blur(8px)",
					},
				},
			},
			tagline: {
				margin: "0",
				fontSize: 18,
				leading: px(28),
				color: lit("#fff"),
			},
		},
		partStates: {
			home: {
				focusVisible: { root: { focusRing: { color: "ring", width: 2, offset: 2 } } },
			},
		},
	},
})
