import { defineRecipe } from "../recipe.ts"

/**
 * `message` (`apps/web/src/chat/message/row.ts`): the row's box, its states as flags, and the
 * token-level look of its parts. Rich text runs, the thread spine, the reply curve, the pinned edge,
 * the hover reveals and the enter motion are renderer-owned (`web/primitives/chat/styles.ts`).
 */
export const message = defineRecipe<
	{},
	"grouped" | "pinned" | "highlighted" | "entering" | "pending" | "failed",
	| "reply"
	| "main"
	| "avatar"
	| "avatarImage"
	| "gutterTime"
	| "body"
	| "header"
	| "author"
	| "time"
	| "text"
	| "reactions"
	| "thread"
	| "call"
	| "failure"
	| "reaction"
	| "emoji"
	| "count"
	| "toolbar"
>({
	primitive: "message",
	parts: {
		reply: "part",
		main: "part",
		avatar: { kind: "part", in: "main" },
		avatarImage: { kind: "part", in: "avatar" },
		gutterTime: { kind: "part", in: "main" },
		body: { kind: "part", in: "main" },
		header: { kind: "part", in: "body" },
		author: { kind: "part", in: "header" },
		time: { kind: "part", in: "header" },
		text: { kind: "part", in: "body" },
		reactions: { kind: "part", in: "body" },
		thread: { kind: "part", in: "body" },
		call: { kind: "part", in: "body" },
		failure: { kind: "part", in: "body" },
		reaction: { kind: "part", in: "reactions" },
		emoji: { kind: "part", in: "reaction" },
		count: { kind: "part", in: "reaction" },
		toolbar: "part",
	},
	base: {
		root: { paddingX: "0.5", paddingY: "1", radius: "lg", color: "fg", text: "reading" },
		parts: {
			main: { layout: "row", gap: "4" },
			avatarImage: {
				layout: "row",
				align: "center",
				justify: "center",
				size: "10",
				radius: "xl",
				background: "muted",
				color: "muted-fg",
				text: "caption",
				strong: true,
				shrink: false,
			},
			// A grouped row's time in the gutter: tabular, as the header's.
			gutterTime: { color: "muted-fg", text: "micro", shrink: false, numeric: true },
			body: { grow: true },
			header: { gap: "2" },
			// Today's author is semibold (`chat-weights`).
			author: { color: "fg", weight: "semibold" },
			// Tabular figures, so a column of times lines up and an edit does not shift its row.
			time: { color: "muted-fg", text: "caption", numeric: true },
			// A reaction's count, as `reactionBar`'s: tabular, so a roll from 9 to 10 widens by one figure.
			count: { numeric: true },
			reactions: { layout: "row", wrap: true, gap: "1", rowGap: "1" },
			thread: {
				paddingX: "3",
				radius: "lg",
				borderWidth: "hairline",
				// A wash, as every fill inside a row: it stacks on the row's hover, pinned and highlighted
				// fills. Its edge is an alpha one too: the opaque `border` is no darker than a tinted row.
				borderColor: "separator",
				background: "wash",
				text: "label",
			},
			// A voice call's card: the thread card's quiet surface; its inside is the renderer's.
			call: {
				paddingX: "3",
				paddingY: "2.5",
				radius: "lg",
				borderWidth: "hairline",
				borderColor: "separator",
				background: "wash",
				text: "label",
			},
			failure: { gap: "1.5", color: "danger-subtle-fg", text: "caption" },
			toolbar: {
				layout: "row",
				align: "center",
				gap: "0.5",
				paddingX: "0.5",
				paddingY: "0.5",
				radius: "lg",
				borderWidth: "hairline",
				borderColor: "overlay-border",
				background: "overlay",
				shadow: "sm",
			},
		},
		states: { hover: { root: { background: "secondary" } } },
	},
	options: {},
	flags: {
		grouped: {},
		// Today's pinned tint, `warning/10` (`chat-tints`); its hover and edge are the renderer's.
		pinned: { root: { background: "warning-tint", shadow: "xs" } },
		highlighted: { root: { background: "primary-subtle" } },
		entering: {},
		pending: { parts: { main: { opacity: 0.6 } } },
		failed: {},
	},
	// A live message rises in; its reaction pills enter, pop and roll as `reactionBar` (`MOTION.md`).
	motion: {
		enter: [{ motion: "messageIn" }, { motion: "reactionIn", part: "reaction" }],
		pop: [{ motion: "reactionPop", part: "emoji" }],
		countUp: [{ motion: "countUp", part: "count" }],
		countDown: [{ motion: "countDown", part: "count" }],
	},
})
