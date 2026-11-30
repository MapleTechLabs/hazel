import { defineRecipe } from "../recipe.ts"

/**
 * `reactionBar` (`chat/message/tooltips.ts` `reactionButton`): wrapping pills. A pill of mine
 * (`data-mine` on the pill), its press scale and its count roll are renderer-owned.
 */
export const reactionBar = defineRecipe<{}, "addable", "reaction" | "addReaction" | "emoji" | "count">({
	primitive: "reactionBar",
	parts: {
		reaction: "part",
		addReaction: "part",
		emoji: { kind: "part", in: "reaction" },
		count: { kind: "part", in: "reaction" },
	},
	base: {
		root: { layout: "row", wrap: true, gap: "1", rowGap: "1" },
		parts: {
			reaction: {
				layout: "inline-row",
				align: "center",
				gap: "1",
				nowrap: true,
				paddingX: "2.5",
				paddingY: "0.5",
				radius: "full",
				text: "label",
				strong: true,
				// A wash under an alpha edge, so a pill reads on a hovered, pinned or highlighted row too.
				background: "wash-strong",
				color: "fg",
				ring: "separator",
			},
			// Tabular figures: a count that rolls 9 to 10 widens by one figure, never by a glyph's width.
			count: { numeric: true },
			addReaction: {
				layout: "inline-row",
				align: "center",
				paddingX: "2",
				paddingY: "0.5",
				radius: "full",
				text: "label",
				background: "wash-strong",
				color: "muted-fg",
				ring: "separator",
			},
		},
	},
	options: {},
	flags: { addable: {} },
	motion: {
		enter: [{ motion: "reactionIn", part: "reaction" }],
		pop: [{ motion: "reactionPop", part: "emoji" }],
		countUp: [{ motion: "countUp", part: "count" }],
		countDown: [{ motion: "countDown", part: "count" }],
	},
})
