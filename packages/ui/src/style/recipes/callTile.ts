import { defineRecipe } from "../recipe.ts"
import type { CallTileKind } from "../schema.ts"

/**
 * `hz:callTile`: one tile of a call, a quiet raised block (`secondary`) that a picture covers. The
 * name chip, the marks and the actions sit on the overlay surface, so they read over any picture in
 * both themes. Where each sits, the picture's fit (`kind`), the speaking ring and when the actions
 * show are the web renderer's.
 */
export const callTile = defineRecipe<
	{ readonly kind: CallTileKind },
	"speaking" | "video",
	"label" | "name" | "detail" | "media" | "marks" | "actions"
>({
	primitive: "callTile",
	parts: {
		label: "part",
		name: { kind: "part", in: "label" },
		detail: { kind: "part", in: "label" },
		media: "slot",
		marks: "slot",
		actions: "slot",
	},
	base: {
		root: { background: "secondary", color: "fg", radius: "xl" },
		parts: {
			label: {
				layout: "row",
				align: "center",
				gap: "1.5",
				background: "overlay",
				color: "overlay-fg",
				radius: "md",
				paddingX: "2",
				paddingY: "1",
				text: "caption",
				shadow: "xs",
			},
			name: { strong: true, truncate: true },
			detail: { color: "muted-fg", truncate: true },
			marks: {
				layout: "row",
				align: "center",
				gap: "1",
				background: "overlay",
				color: "muted-fg",
				radius: "md",
				paddingX: "1.5",
				paddingY: "1",
				shadow: "xs",
			},
			actions: {
				layout: "row",
				align: "center",
				gap: "0.5",
				background: "overlay",
				radius: "lg",
				paddingX: "0.5",
				paddingY: "0.5",
				shadow: "xs",
			},
		},
	},
	options: {
		kind: { default: "person", values: { person: {}, screen: {} } },
	},
	flags: { speaking: {}, video: {} },
})
