import { defineRecipe } from "../recipe.ts"
import type { CallStageLayout } from "../schema.ts"

/**
 * `hz:callStage`: a call's full view on the page's ground. Four boxes in a column: the `header` (who
 * and where, the view's own buttons), the `tiles` (all the room the bars leave), the `strip` (the
 * small tiles under a spotlight) and the `controls`. The rows' heights, how the tiles are sized to
 * fit and the strip's scroll are the web renderer's; the gutters and gaps are here.
 */
export const callStage = defineRecipe<
	{ readonly layout: CallStageLayout },
	never,
	"header" | "tiles" | "strip" | "controls"
>({
	primitive: "callStage",
	parts: { header: "slot", tiles: "slot", strip: "slot", controls: "slot" },
	base: {
		root: { background: "bg", color: "fg" },
		parts: {
			header: { layout: "column", paddingX: "3", paddingY: "2" },
			tiles: { paddingX: "3", paddingY: "1", gap: "2", rowGap: "2" },
			strip: { layout: "row", gap: "2", paddingX: "3", paddingTop: "1", overflow: "scrollX" },
			controls: { layout: "column", paddingX: "3", paddingY: "3" },
		},
		regular: {
			parts: {
				// A bar of the app's height (56) with its hairline, as a page's header and a panel's
				// beside it (the call's chat): one line runs across them.
				// The padding leaves its 40px buttons room inside that height, hairline included.
				header: {
					justify: "center",
					minHeight: "14",
					paddingX: "4",
					paddingY: "1.5",
					divider: "border",
				},
				tiles: { paddingX: "4", paddingTop: "3", gap: "3", rowGap: "3" },
				strip: { gap: "3", paddingX: "4", paddingTop: "2" },
				controls: { paddingX: "4", paddingY: "4" },
			},
		},
	},
	options: {
		layout: { default: "gallery", values: { gallery: {}, spotlight: {} } },
	},
})
