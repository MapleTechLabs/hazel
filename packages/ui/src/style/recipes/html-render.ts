import { hazelBuilder } from "@mapletechlabs/tessera-sheets/hazel"
import { alpha } from "@mapletechlabs/tessera-sheets/style"

/** `HtmlRender`: sandboxed bot HTML render embed (inline + fullscreen). */
export const htmlRender = hazelBuilder.defineRecipe({
	extension: "HtmlRender",
	parts: {
		surface: "part",
		root: { kind: "part", in: "surface" },
		viewport: { kind: "part", in: "root" },
		frame: { kind: "part", in: "viewport" },
		status: { kind: "part", in: "viewport", layer: "overlay" },
		controls: { kind: "part", in: "root" },
		control: { kind: "part", in: "controls" },
	},
	base: {
		root: { margin: "0" },
		parts: {
			root: { bleedX: "2" },
			viewport: { overflow: "clip" },
			frame: {
				width: "full",
				borderWidth: "none",
				background: "transparent",
				host: { web: { display: "block" } },
			},
			status: {
				pin: { at: "fill", inset: "2" },
				layout: "row",
				align: "center",
				justify: "center",
				radius: "lg",
				background: "muted",
				color: "muted-fg",
				text: "caption",
			},
			controls: { layout: "row", align: "center", gap: "3", paddingX: "2" },
			control: {
				layout: "inline-row",
				align: "center",
				gap: "1",
				paddingY: "1",
				radius: "sm",
				borderWidth: "none",
				background: "transparent",
				color: "muted-fg",
				text: "caption",
				cursor: "pointer",
				transition: "fast",
				host: { web: { outline: "none" } },
			},
		},
		partStates: {
			root: {
				open: {
					root: {
						margin: "0",
						minHeight: "0",
						grow: true,
						host: { web: { height: "75dvh" } },
					},
					parts: {
						viewport: { width: "full", height: "full" },
						frame: { width: "full", height: "full" },
						status: {
							pin: { at: "fill", inset: "0" },
							background: "transparent",
							text: "label",
						},
					},
				},
			},
			status: {
				invalid: {
					root: {
						background: "transparent",
						borderWidth: "hairline",
						borderColor: alpha("border", 0.6),
					},
				},
			},
			control: {
				hover: { root: { color: "fg" } },
				focusVisible: {
					root: {
						color: "fg",
						ring: { color: "primary", width: 1 },
					},
				},
			},
		},
	},
})
