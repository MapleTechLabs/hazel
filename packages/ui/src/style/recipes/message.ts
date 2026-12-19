import { hazelBuilder } from "@mapletechlabs/tessera-sheets/hazel"
import { px } from "@mapletechlabs/tessera-sheets/style"
import { message } from "@mapletechlabs/tessera-sheets/style/recipes/message"

export const messageOverride = hazelBuilder.extendRecipe(message, {
	base: {
		root: {
			layout: "column",
			marginTop: "2",
			textAlign: "start",
			cursor: "default",
			host: { web: { position: "relative", outline: "none" } },
		},
		parts: {
			main: { host: { web: { position: "relative" } } },
			avatar: { shrink: false, alignSelf: "start", cursor: "pointer", radius: "xl" },
			avatarImage: { overflow: "clip", cornerShape: "continuous" },
			gutterTime: {
				layout: "row",
				alignSelf: "start",
				align: "center",
				justify: "end",
				width: "10",
				paddingEnd: "1",
				opacity: 0,
				host: { web: { height: "var(--ts-text-reading-leading)" } },
			},
			body: { minWidth: "0" },
			header: { layout: "row", align: "baseline" },
			author: { cursor: "pointer", overflowWrap: "anywhere" },
			text: { whitespace: "pre-wrap", host: { web: { overflowWrap: "break-word" } } },
		},
		states: {
			focusVisible: {
				root: {
					background: "secondary",
					focusRing: { color: "ring", width: 2, offset: -2 },
				},
			},
		},
	},
	flags: {
		grouped: { root: { marginTop: "0" } },
		pinned: {
			root: {
				paddingStart: "2",
				radiusCorners: [px(0), "lg", "lg", px(0)],
				host: { web: { borderLeft: "var(--ts-space-1) solid var(--ts-color-warning)" } },
			},
			states: {
				hover: { root: { background: "warning-tint-hover" } },
				focusVisible: { root: { background: "warning-tint-hover" } },
			},
		},
	},
})
