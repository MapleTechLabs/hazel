import { hazelBuilder } from "@mapletechlabs/tessera/ui/hazel"
import { callStage } from "@mapletechlabs/tessera/ui/style/recipes/callStage"
import { callTile } from "@mapletechlabs/tessera/ui/style/recipes/callTile"

export const callTileOverride = hazelBuilder.extendRecipe(callTile, {
	parts: {
		label: { kind: "part", layer: "overlay" },
		marks: { kind: "slot", layer: "overlay" },
		actions: { kind: "slot", layer: "overlay" },
		media: { kind: "slot", layer: "underlay" },
	},
	base: {
		root: {
			width: "full",
			aspectRatio: 16 / 9,
			minWidth: "0",
			minHeight: "0",
			overflow: "clip",
			host: {
				web: {
					isolation: "isolate",
					display: "grid",
					placeItems: "center",
					container: "ts-call-tile / inline-size",
				},
			},
		},
		parts: {
			media: {
				pin: { at: "fill" },
				zIndex: 0,
				hidden: true,
			},
			label: {
				pin: { at: "bottomStart", offsetX: "2", offsetY: "2" },
				zIndex: 1,
				minWidth: "0",
				host: { web: { maxWidth: "calc(100% - var(--ts-space-4))" } },
			},
			name: { shrink: true, minWidth: "0" },
			detail: { minWidth: "0", host: { web: { flexShrink: 2 } } },
			marks: {
				pin: { at: "bottomEnd", offsetX: "2", offsetY: "2" },
				zIndex: 1,
			},
			actions: {
				pin: { at: "topEnd", offsetX: "2", offsetY: "2" },
				zIndex: 2,
				opacity: 0,
				transition: "fast",
				transitionEase: "out",
			},
		},
		states: {
			hover: { parts: { actions: { opacity: 1 } } },
			focusWithin: { parts: { actions: { opacity: 1 } } },
		},
	},
	flags: {
		video: { parts: { media: { host: { web: { display: "block" } } } } },
	},
})

export const callStageOverride = hazelBuilder.extendRecipe<
	{ readonly layout: "gallery" | "spotlight" },
	never,
	"header" | "tiles" | "strip" | "controls"
>(callStage, {
	base: {
		root: {
			width: "full",
			height: "full",
			overflow: "clip",
			host: {
				web: {
					display: "grid",
					gridTemplateColumns: "minmax(0, 1fr)",
					gridTemplateRows: "auto minmax(0, 1fr) auto auto",
					outline: "none",
					minHeight: "calc(var(--ts-space-16) * 6)",
				},
			},
		},
		parts: {
			header: { minWidth: "0", host: { web: { gridRow: 1 } } },
			tiles: {
				minWidth: "0",
				minHeight: "0",
				overflow: "clip",
				layout: "row",
				wrap: true,
				justify: "center",
				host: { web: { gridRow: 2, alignContent: "center" } },
			},
			strip: {
				minWidth: "0",
				scrollbar: "hidden",
				host: { web: { gridRow: 3, justifyContent: "safe center" } },
			},
			controls: { minWidth: "0", host: { web: { gridRow: 4 } } },
		},
	},
	options: {
		layout: {
			values: {
				spotlight: {
					parts: {
						tiles: { wrap: false, align: "stretch" },
					},
				},
			},
		},
	},
})

/** `CallVideo`: live WebRTC video element inside `ts:callTile`'s `media` slot. */
export const callVideo = hazelBuilder.defineRecipe({
	extension: "CallVideo",
	parts: {
		surface: "part",
		video: { kind: "part", in: "surface" },
	},
	base: {
		root: { margin: "0", width: "full", height: "full" },
		parts: {
			surface: { width: "full", height: "full" },
			video: {
				width: "full",
				height: "full",
				host: { web: { display: "block", borderRadius: "inherit" } },
			},
		},
	},
})
