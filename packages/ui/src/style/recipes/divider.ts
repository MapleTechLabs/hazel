import { defineRecipe } from "../recipe.ts"

/**
 * `hz:divider` (`separator.styles.ts`, horizontal): a hairline across its container, `bg-border`.
 * It may give way in a row, as SwiftUI's flexible width does: beside other children it takes the
 * room they leave, never its container's whole width on top of theirs.
 * With a `label` (`p4-divider-label`, sign-in's `or`): the label between two hairlines that share
 * the row, `gap-3 text-muted-fg text-xs`.
 */
export const divider = defineRecipe<{}, "labelled", "lineStart" | "label" | "lineEnd">({
	primitive: "divider",
	parts: { lineStart: "part", label: "part", lineEnd: "part" },
	base: {
		root: { fill: true, minHeight: "px", background: "border" },
		parts: {
			lineStart: { grow: true, divider: "border" },
			lineEnd: { grow: true, divider: "border" },
			label: { text: "caption", color: "muted-fg", nowrap: true, shrink: false },
		},
	},
	options: {},
	flags: {
		labelled: { root: { layout: "row", align: "center", gap: "3", background: "transparent" } },
	},
})
