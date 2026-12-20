/**
 * Compile-time strict DesignSystem contract checks, run by `bun run typecheck`:
 * every `@ts-expect-error` must remain a TypeScript error.
 */
import { screen } from "@mapletechlabs/tessera"
import { Schema } from "effect"
import { UiSchema } from "@effect/ui"
import {
	createTheme,
	hazel,
	hazelApp,
	hazelAppLayouts,
	hazelAppStyles,
	hazelAppTokens,
	hazelLayouts,
	hazelStyles,
	hazelThemes,
	style,
} from "./index.ts"
import { applyWebStyle, applyWebTheme } from "../web/style.ts"

const StrictCard = hazel.component({
	props: { title: Schema.String },
	children: "elements",
	view: (h, props) =>
		h.box
			.style(hazelStyles.card)
			.children(
				h.text.style(hazelStyles.text({ role: "title" })).children(props.title),
				props.children,
			),
})

const StrictScreen = hazel
	.screen({
		name: "StrictScreen",
		props: Schema.Struct({}),
		model: Schema.Struct({}),
		message: UiSchema.TaggedEnum({}),
	})
	.make({
		init: () => ({}),
		update: {},
		view: (h) =>
			h.box
				.theme(hazelThemes.dark)
				.style(hazelStyles.surface)
				.children(StrictCard({ title: "Ready", style: hazelLayouts.fullWidth })),
	})

const RawScreen = screen({
	name: "RawScreen",
	props: Schema.Struct({}),
	model: Schema.Struct({}),
	message: UiSchema.TaggedEnum({}),
}).make({
	init: () => ({}),
	update: {},
	view: (h) => h.box.children(h.text("raw")),
})

declare const container: unknown
declare const node: HTMLElement

export const strictChecks = () => [
	hazel.mount(StrictScreen, {}, container),
	// @ts-expect-error hazel.mount rejects screens created with raw screen()
	hazel.mount(RawScreen, {}, container),

	// Valid strict styles and layout overrides
	hazel.style({
		padding: hazel.tokens.space[3],
		background: hazel.tokens.color.surface,
		radius: hazel.tokens.radius.lg,
	}),
	hazelApp.style({
		padding: hazelApp.tokens.space[3],
		background: hazelApp.tokens.color["brand-panel-card"],
		text: hazelApp.tokens.text.tagline,
	}),
	StrictCard({ title: "OK", style: hazelLayouts.growFill }),
	hazelApp.composeLayout(hazelAppLayouts.fullWidth, hazelAppLayouts.minW0),
	applyWebStyle(node, hazelStyles.card),
	applyWebStyle(node, hazelAppStyles.gifPanel),
	applyWebTheme(node, hazelThemes.dark),

	// @ts-expect-error raw hex color forbidden in hazel.style
	hazel.style({ background: "#6938ef" }),
	// @ts-expect-error raw hex color forbidden in hazelApp.style
	hazelApp.style({ color: "#ffffff" }),
	// @ts-expect-error raw px padding forbidden
	hazel.style({ padding: 12 }),
	// @ts-expect-error raw px radius forbidden
	hazel.style({ radius: 8 }),
	// @ts-expect-error raw fontSize forbidden
	hazel.style({ fontSize: 16 }),
	// @ts-expect-error raw opacity forbidden
	hazel.style({ opacity: 0.5 }),
	// @ts-expect-error inline dark block forbidden
	hazel.style({ dark: { background: hazel.tokens.color.bg } }),
	// @ts-expect-error host escape hatch forbidden
	hazel.style({ host: { web: { color: "red" } } }),
	// @ts-expect-error paint property forbidden in hazel.layout
	hazel.layout({ background: hazel.tokens.color.surface }),
	// @ts-expect-error paint property forbidden in hazelApp.layout
	hazelApp.layout({ color: hazelApp.tokens.color.fg }),
	// @ts-expect-error paint property forbidden in hazel.dynamic
	hazel.dynamic(() => ({ background: hazel.tokens.color.primary })),
	// @ts-expect-error non-layout style forbidden on hazel.component (default styleSlot: "layout")
	StrictCard({ title: "Nope", style: hazelStyles.card }),
	// @ts-expect-error unbranded style forbidden in hazel.composeStyles
	hazel.composeStyles(style({ background: "#000000" })),
	// @ts-expect-error cross-system style forbidden in hazel.composeStyles
	hazel.composeStyles(hazelAppStyles.gifPanel),
	// @ts-expect-error unbranded style forbidden in applyWebStyle
	applyWebStyle(node, style({ background: "#000000" })),
	// @ts-expect-error unbranded theme forbidden in applyWebTheme
	applyWebTheme(node, createTheme(hazelAppTokens, { name: "raw-unbranded" })),

	// Strict builders reject raw numeric primitive props and unbranded styles
	hazel.compose((h) => {
		// @ts-expect-error strict box omits raw numeric .padding()
		h.box.padding(12)
		// @ts-expect-error strict text omits raw numeric .size()
		h.text.size(16)
		// @ts-expect-error strict builder .style() rejects unbranded styles
		h.box.style(style({ background: "#111111" }))
		return h.box.theme(hazelThemes.dense).style(hazelStyles.card, hazelLayouts.fullWidth)
	}),
]
