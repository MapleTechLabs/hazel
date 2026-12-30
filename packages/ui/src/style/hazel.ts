/**
 * Hazel application-specific tokens, themes, layouts, and styles built on the strict,
 * token-closed Tessera Design System API (`DesignSystem.make`, `bindDesignSystem`,
 * and Hazel's base design system in `./base.ts`).
 */
import { bindDesignSystem } from "@mapletechlabs/tessera"
import { alpha, DesignSystem } from "@mapletechlabs/tessera/style"
import { hazelAppTokens } from "./app-tokens.ts"
import { createHazelTheme, hazel, hazelLayouts, hazelStyles, hazelThemes, hazelTokens } from "./base.ts"

const hazelAppDesignSystem = DesignSystem.make(hazelAppTokens, {
	name: "hazel-app",
	scales: {
		size: {
			shortcutMin: 144,
			emptyStateMax: 384,
			callStageMin: 384,
			gifPanelWidth: 400,
			gifPanelHeight: 420,
		},
		opacity: {
			hidden: 0,
			disabled: 0.5,
			ping: 0.6,
			muted: 0.8,
			hover: 0.9,
			full: 1,
		},
		scale: {
			pressStrong: 0.96,
			press: 0.98,
			normal: 1,
		},
		zIndex: {
			base: 0,
			raised: 2,
			sticky: 10,
			overlay: 20,
			modal: 30,
			toast: 40,
		},
		focusRing: {
			default: { color: hazelAppTokens.color.ring, width: 2, offset: 2 },
			tight: { color: hazelAppTokens.color.ring, width: 2, offset: 1 },
			inset: { color: hazelAppTokens.color.ring, width: 2, offset: -2 },
		},
	},
})

/**
 * Strict Hazel application design system handle bound to `hazelAppTokens`.
 * Guarantees 100% token-closed styling across product extensions, chat, calls, and composer surfaces.
 */
export const hazelApp = Object.freeze({
	...hazelAppDesignSystem,
	...bindDesignSystem(hazelAppDesignSystem),
})

const t = hazelApp.tokens
const sz = hazelApp.size
const op = hazelApp.opacity
const sc = hazelApp.scale
const z = hazelApp.zIndex
const fr = hazelApp.focusRing

/**
 * Dark-over-photo/video chrome (lightbox, full-bleed media overlays, brand panel).
 * Remaps foreground, muted ink, borders, and washes so any primitive inside stays crisp
 * over dark photographic or video surfaces in both light and dark modes.
 */
export const mediaTheme = hazelApp.makeTheme((_tokens, p) => ({
	name: "media",
	colorScheme: "dark",
	color: {
		bg: p.black,
		surface: alpha(p.black, 0.5),
		fg: p.white,
		"muted-fg": alpha(p.white, 0.6),
		border: alpha(p.white, 0.1),
		"border-hover": alpha(p.white, 0.2),
		wash: alpha(p.white, 0.1),
		"wash-strong": alpha(p.white, 0.16),
	},
}))

export const hazelAppThemes = {
	dense: hazelApp.makeTheme({
		name: "dense",
		space: { 1: 3, 2: 5, 3: 8, 4: 12 },
		duration: { fast: 75, normal: 120 },
	}),
	dark: hazelApp.makeTheme({
		name: "dark",
		colorScheme: "dark",
	}),
	light: hazelApp.makeTheme({
		name: "light",
		colorScheme: "light",
	}),
	media: mediaTheme,
} as const

/** Strict, token-closed Hazel product styles for extensions, chat, calls, and composer surfaces. */
export const hazelAppStyles = hazelApp.createStyles({
	// BrandPanel extension (auth/onboarding aside over seasonal artwork)
	brandPanelRoot: {
		margin: t.space[0],
		grow: true,
		shrink: true,
		layout: "column",
	},
	brandPanelSurface: {
		grow: true,
		shrink: true,
		layout: "column",
	},
	brandPanel: {
		grow: true,
		shrink: true,
		layout: "column",
		// The logo at the top, the card at the bottom.
		justify: "between",
		color: t.color.fg,
	},
	brandPanelPicture: {
		hidden: true,
		pin: "fill",
		width: "full",
		height: "full",
		objectFit: "cover",
		objectPosition: "left top",
	},
	brandPanelHome: {
		zIndex: z.overlay,
		layout: "row",
		align: "center",
		gap: t.space[2],
		alignSelf: "start",
		radius: t.radius.sm,
		focusVisible: { focusRing: fr.default },
	},
	brandPanelCard: {
		hidden: true,
		zIndex: z.overlay,
		radius: t.radius.xl,
		background: t.color["brand-panel-card"],
		padding: t.space[6],
		ring: { color: t.color["brand-panel-ring"], width: 1 },
	},
	brandPanelTagline: {
		margin: t.space[0],
		text: t.text.tagline,
		color: t.color["brand-panel-fg"],
	},

	// CallVideo extension & CallTile / CallStage styles
	callVideo: {
		width: "full",
		height: "full",
		objectFit: "cover",
	},
	callTile: {
		width: "full",
		aspectRatio: 16 / 9,
		minWidth: t.space[0],
		minHeight: t.space[0],
		overflow: "clip",
		radius: t.radius.xl,
	},
	callTileActions: {
		pin: { anchor: "topEnd", offsetX: t.space[2], offsetY: t.space[2] },
		zIndex: z.raised,
		opacity: op.hidden,
		transition: { property: "opacity", duration: t.duration.fast, easing: t.easing.out },
		groupHover: { opacity: op.full },
		groupFocusWithin: { opacity: op.full },
	},
	callStage: {
		width: "full",
		height: "full",
		overflow: "clip",
		minHeight: sz.callStageMin,
	},

	// Message & Composer styles
	message: hazelApp.variants({
		base: {
			layout: "column",
			marginTop: t.space[2],
			textAlign: "start",
			cursor: "default",
			focusVisible: {
				background: t.color.secondary,
				focusRing: fr.inset,
			},
		},
		variants: {
			grouped: {
				true: { marginTop: t.space[0] },
			},
			pinned: {
				true: {
					paddingStart: t.space[2],
					radiusTopStart: t.radius.none,
					radiusTopEnd: t.radius.lg,
					radiusBottomEnd: t.radius.lg,
					radiusBottomStart: t.radius.none,
					// The edge itself is the stylesheet's (`vocabulary.css`): 4px, as on iOS.
					hover: { background: t.color["warning-tint-hover"] },
					focusVisible: { background: t.color["warning-tint-hover"] },
				},
			},
		},
	}),
	composer: {
		transition: { property: ["colors", "shadow"], duration: t.duration.fast, easing: t.easing.out },
		focusWithin: { borderColor: t.color["border-hover"] },
	},
	composerSend: {
		cursor: "pointer",
		hover: { background: t.color["primary-hover"] },
		press: { scale: sc.pressStrong },
	},
	composerSuggestion: {
		cursor: "pointer",
		hover: { background: t.color["wash-strong"] },
	},

	// GifPicker extension styles
	gifPanel: {
		overflow: "clip",
		borderWidth: "hairline",
		borderColor: t.color["overlay-border"],
		radius: t.radius.xl,
		background: t.color.overlay,
		color: t.color["overlay-fg"],
		shadow: t.shadow.lg,
		font: t.font.sans,
		regular: { width: sz.gifPanelWidth, height: sz.gifPanelHeight },
	},
	gifHeader: {
		shrink: 0,
		paddingTop: t.space[2],
		paddingX: t.space[2],
		paddingBottom: t.space[1],
	},
	gifSearchBox: {
		layout: "row",
		align: "center",
		gap: t.space[2],
		minHeight: t.space[9],
		paddingX: t.space["2.5"],
		radius: t.radius.lg,
		background: t.color.field,
		color: t.color["muted-fg"],
		hover: { background: t.color["field-hover"] },
		focusWithin: { background: t.color["field-hover"] },
	},
	gifSearchIcon: {
		shrink: 0,
		size: t.space[4],
	},
	gifSearchInput: {
		grow: 1,
		minWidth: t.space[0],
		borderWidth: "none",
		background: "transparent",
		color: t.color.fg,
		text: t.text.body,
		placeholderColor: t.color["muted-fg"],
	},
	gifChips: {
		layout: "row",
		shrink: 0,
		gap: t.space["1.5"],
		overflow: "scrollX",
		paddingY: t.space[1],
		paddingX: t.space[3],
		scrollbar: "hidden",
	},
	gifChip: {
		shrink: 0,
		height: t.space[7],
		paddingX: t.space["2.5"],
		borderWidth: "hairline",
		borderColor: t.color.border,
		radius: t.radius.md,
		background: "transparent",
		color: t.color["muted-fg"],
		cursor: "pointer",
		fontWeight: t.weight.strong,
		text: t.text.caption,
		whiteSpace: "nowrap",
		hover: { background: t.color.secondary, color: t.color.fg },
		selected: {
			background: t.color["chip-selected"],
			borderColor: t.color["chip-selected-border"],
			color: t.color.fg,
		},
		focusVisible: { focusRing: fr.tight },
	},
	gifNote: {
		layout: "row",
		shrink: 0,
		align: "center",
		gap: t.space[2],
		paddingY: t.space[1],
		paddingX: t.space[3],
		color: t.color["muted-fg"],
		text: t.text.caption,
	},
	gifLink: {
		padding: t.space[0],
		borderWidth: "none",
		background: "transparent",
		color: t.color.fg,
		cursor: "pointer",
		fontWeight: t.weight.strong,
		focusVisible: { focusRing: fr.tight },
	},
	gifResults: {
		grow: 1,
		overflow: "scrollY",
		paddingTop: t.space[1],
		paddingX: t.space[3],
		paddingBottom: t.space[0],
	},
	gifTile: {
		width: "full",
		marginBottom: t.space[2],
		padding: t.space[0],
		borderWidth: "none",
		overflow: "clip",
		radius: t.radius.md,
		background: t.color["muted-soft"],
		cursor: "pointer",
		hover: { opacity: op.hover },
		focusVisible: { ring: { color: t.color.ring, width: 2 } },
	},
	gifImg: {
		width: "full",
		height: "full",
		objectFit: "cover",
	},
	gifState: {
		pin: "fill",
		layout: "column",
		align: "center",
		justify: "center",
		gap: t.space[3],
		paddingX: t.space[6],
		textAlign: "center",
		color: t.color["muted-fg"],
		text: t.text.label,
	},
	gifStateTitle: {
		color: t.color.fg,
		fontWeight: t.weight.strong,
	},
	gifPager: {
		layout: "column",
		align: "center",
		gap: t.space[2],
		paddingY: t.space[4],
		color: t.color["muted-fg"],
		text: t.text.caption,
	},
	gifFooter: {
		layout: "row",
		shrink: 0,
		justify: "end",
		paddingY: t.space["1.5"],
		paddingX: t.space[3],
		borderTop: { color: t.color["overlay-border"], width: "hairline" },
	},
	gifAttribution: {
		color: t.color["muted-fg"],
		text: t.text.micro,
		fontWeight: t.weight.strong,
		hover: { color: t.color.fg },
	},
	gifRetry: {
		height: t.space[8],
		paddingX: t.space[3],
		borderWidth: "hairline",
		borderColor: t.color.border,
		radius: t.radius.lg,
		background: "transparent",
		color: t.color.fg,
		cursor: "pointer",
		fontWeight: t.weight.strong,
		shadow: t.shadow.xs,
		hover: { background: t.color.secondary },
		focusVisible: { focusRing: fr.tight },
	},

	// ShortcutRecorder extension styles
	shortcutRecorderButton: {
		layout: "row",
		align: "center",
		justify: "end",
		gap: t.space[1],
		height: t.space[9],
		minWidth: sz.shortcutMin,
		paddingX: t.space[2],
		radius: t.radius.lg,
		borderWidth: "hairline",
		borderColor: "transparent",
		background: "transparent",
		cursor: "pointer",
		transition: { property: ["colors", "shadow"], duration: t.duration.fast, easing: t.easing.out },
		hover: {
			borderColor: t.color.border,
			background: t.color["secondary-half"],
		},
		selected: {
			borderColor: t.color.primary,
			background: t.color["primary-wash"],
			ring: { color: t.color["primary-ring"], width: 2 },
		},
		focusVisible: {
			ring: { color: t.color["focus-ring-soft"], width: 2 },
		},
	},
	shortcutRecorderKeys: {
		layout: "row",
		align: "center",
		gap: t.space[1],
	},
	shortcutRecorderHint: {
		layout: "row",
		align: "center",
		gap: t.space["1.5"],
		color: t.color.primary,
		text: t.text.caption,
	},
	shortcutRecorderDot: {
		layout: "row",
		size: t.space[2],
	},
	shortcutRecorderDotPing: {
		pin: "fill",
		size: "full",
		radius: t.radius.full,
		background: t.color.primary,
		opacity: op.ping,
	},
	shortcutRecorderDotCore: {
		size: t.space[2],
		radius: t.radius.full,
		background: t.color.primary,
	},
	shortcutRecorderEmpty: {
		color: t.color["muted-fg"],
		text: t.text.caption,
	},
	shortcutCap: hazelApp.variants({
		base: {
			layout: "inline-row",
			align: "center",
			justify: "center",
			height: t.space[5],
			minWidth: t.space[5],
			paddingX: t.space[1],
			radius: t.radius.sm,
			borderWidth: "hairline",
			borderColor: t.color.border,
			background: t.color.secondary,
			color: t.color.fg,
			font: t.font.mono,
			text: t.text.caption,
		},
		variants: {
			emphasized: {
				true: {
					borderColor: t.color["primary-focus"],
					background: t.color["primary-tint"],
					color: t.color.primary,
				},
			},
		},
	}),

	// HtmlRender extension styles
	htmlRenderViewport: {
		overflow: "clip",
	},
	htmlRenderFrame: {
		width: "full",
		borderWidth: "none",
		background: "transparent",
	},
	htmlRenderStatus: hazelApp.variants({
		base: {
			pin: { top: t.space[2], bottom: t.space[2], start: t.space[2], end: t.space[2] },
			layout: "row",
			align: "center",
			justify: "center",
			radius: t.radius.lg,
			background: t.color.muted,
			color: t.color["muted-fg"],
			text: t.text.caption,
		},
		variants: {
			fullscreen: {
				true: {
					pin: "fill",
					background: "transparent",
					text: t.text.label,
				},
			},
			invalid: {
				true: {
					background: "transparent",
					borderWidth: "hairline",
					borderColor: t.color["border-soft"],
				},
			},
		},
	}),
	htmlRenderControls: {
		layout: "row",
		align: "center",
		gap: t.space[3],
		paddingX: t.space[2],
	},
	htmlRenderControl: {
		layout: "inline-row",
		align: "center",
		gap: t.space[1],
		paddingY: t.space[1],
		radius: t.radius.sm,
		borderWidth: "none",
		background: "transparent",
		color: t.color["muted-fg"],
		text: t.text.caption,
		cursor: "pointer",
		transition: { property: "colors", duration: t.duration.fast, easing: t.easing.out },
		hover: { color: t.color.fg },
		focusVisible: {
			color: t.color.fg,
			ring: { color: t.color.primary, width: 1 },
		},
	},

	// EmptyState primitive part styles
	emptyStateIllustration: {
		width: "full",
		maxWidth: sz.emptyStateMax,
		height: "auto",
		aspectRatio: 1,
		objectFit: "cover",
	},
	emptyStateDescription: {
		maxWidth: sz.emptyStateMax,
	},
})

/** Reusable, module-interned `LayoutStyle<"hazel-app">` presets safe for `hazelApp.component` `style` props. */
export const hazelAppLayouts = Object.freeze({
	fullWidth: hazelApp.layout({ width: "full" }),
	grow: hazelApp.layout({ grow: 1 }),
	growFill: hazelApp.layout({ grow: 1, width: "full", minWidth: t.space[0] }),
	shrink0: hazelApp.layout({ shrink: 0 }),
	minW0: hazelApp.layout({ minWidth: t.space[0] }),
	alignStart: hazelApp.layout({ alignSelf: "start" }),
	alignCenter: hazelApp.layout({ alignSelf: "center" }),
	alignEnd: hazelApp.layout({ alignSelf: "end" }),
})

export { createHazelTheme, hazel, hazelAppTokens, hazelLayouts, hazelStyles, hazelThemes, hazelTokens }
