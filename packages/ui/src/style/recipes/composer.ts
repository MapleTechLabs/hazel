import { hazelBuilder } from "@mapletechlabs/tessera-sheets/hazel"
import { composer } from "@mapletechlabs/tessera-sheets/style/recipes/composer"

export const composerOverride = hazelBuilder.extendRecipe(composer, {
	base: {
		root: {
			transition: "fast",
			transitionEase: "out",
			host: { web: { position: "relative" } },
		},
		parts: {
			input: {
				whitespace: "pre-wrap",
				overflowWrap: "anywhere",
				caretColor: "primary",
				cursor: "text",
				host: {
					web: {
						position: "relative",
						fontVariantLigatures: "none",
						fontFeatureSettings: '"liga" 0',
						outline: "none",
					},
				},
			},
			quote: {
				marginY: "1",
				italic: true,
				host: { web: { position: "relative" } },
			},
			codeBlock: {
				marginY: "2",
				overflow: "scrollX",
				whitespace: "pre-wrap",
			},
			suggestion: { cursor: "pointer" },
			suggestionFace: {
				cornerShape: "continuous",
				host: { web: { position: "relative" } },
			},
		},
		states: {
			// The card is focused most of the time, so focus stays quiet (hover border, no halo).
			focusWithin: { root: { borderColor: "border-hover" } },
		},
	},
	flags: {
		canSend: {
			parts: {
				send: { cursor: "pointer" },
			},
			partStates: {
				send: {
					hover: {
						root: { background: "primary-hover" },
						parts: { sendIcon: { color: "primary-icon-hover" } },
					},
					pressed: {
						root: { scale: 0.96, host: { web: { transitionDuration: "0s" } } },
					},
				},
			},
		},
	},
})
