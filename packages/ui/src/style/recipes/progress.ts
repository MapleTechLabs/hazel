import { defineRecipe } from "../recipe.ts"
import type { ProgressStyle } from "../schema.ts"

/**
 * `hz:progress` (`progress-bar.styles.ts`): an optional label over a `h-1.5` rounded track in
 * `bg-secondary` with a `bg-primary` fill. The fill's width (from `value`) and the indeterminate
 * slide are the web renderer's; `flex-1` in a row like a spacer. `spinner` is a wait for what fills
 * the space it stands in: a 3×3 dot grid a wave crosses (`size-6`) centred over a caption a highlight
 * sweeps through, fading in after a beat so a quick load shows nothing; the grid, the wave and the
 * sweep are the renderer's (`overlays/wave.ts`). `inline` is the kit's turning ring.
 */
export const progress = defineRecipe<
	{ readonly style: ProgressStyle },
	never,
	"label" | "track" | "fill" | "spinner"
>({
	primitive: "progress",
	parts: { label: "part", track: "part", fill: { kind: "part", in: "track" }, spinner: "part" },
	base: {
		root: { layout: "column", rowGap: "2" },
		parts: {
			label: { text: "label", strong: true, color: "fg", truncate: true },
			track: { fill: true, minHeight: "1.5", radius: "full", background: "secondary" },
			fill: { minHeight: "1.5", radius: "full", background: "primary" },
			spinner: { size: "4", shrink: false },
		},
	},
	options: {
		style: {
			default: "bar",
			values: {
				bar: { root: { grow: true, shrink: true, fill: true } },
				spinner: {
					root: {
						layout: "column",
						align: "center",
						justify: "center",
						fill: true,
						rowGap: "3",
						paddingY: "10",
						shrink: false,
						color: "muted-fg",
					},
					parts: {
						label: { text: "caption", strong: false, color: "muted-fg", textAlign: "center" },
						spinner: { size: "6" },
					},
				},
				// `meter` (`charts/sparkline.ts`): `h-1 w-20 rounded-full bg-secondary`; its fill's tone by level
				// is the renderer's (`chart-expansion`, `-contraction` at the limit, `-churn` past 120%).
				meter: {
					root: { rowGap: "0", minWidth: "20" },
					parts: {
						track: { minHeight: "1" },
						fill: { minHeight: "1", background: "chart-expansion" },
					},
				},
				// `connectCard`'s syncing line: `loader size-3.5 text-primary-subtle-fg`.
				inline: {
					root: { layout: "inline-row", align: "center", shrink: false, color: "accent-fg" },
					parts: { spinner: { size: "3.5" } },
				},
			},
		},
	},
	motion: {
		// The renderer marks `enter` only on the `spinner` style.
		enter: [{ motion: "skeletonIn" }],
		loop: [{ motion: "progressSweep", part: "fill" }],
	},
})
