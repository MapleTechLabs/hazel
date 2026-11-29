import { defineRecipe } from "../recipe.ts"

/** `hz:tooltip` (the kit's `tooltip.ts`): a small inverted label; placement and timing are the renderer's. */
export const tooltip = defineRecipe<{}, never, "content" | "bubble">({
	primitive: "tooltip",
	parts: { content: "part", bubble: "part" },
	base: {
		root: { layout: "contents" },
		parts: {
			content: { layout: "contents" },
			// A long label wraps at the renderer's `max-width`.
			bubble: {
				paddingX: "2.5",
				paddingY: "1",
				radius: "lg",
				background: "inverse",
				color: "inverse-fg",
				text: "caption",
				leading: "5",
				shadow: "md",
			},
		},
	},
	options: {},
	motion: {
		enter: [{ motion: "tooltipIn", part: "bubble" }],
	},
})
