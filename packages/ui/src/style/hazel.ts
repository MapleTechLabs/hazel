/**
 * Hazel application-specific tokens, themes, layouts, and styles built on the strict,
 * token-closed Tessera Design System API (`createDesignSystem`, `bindDesignSystem`,
 * and `@mapletechlabs/tessera/ui/hazel`).
 */
import { bindDesignSystem } from "@mapletechlabs/tessera"
import { alpha, createDesignSystem, mix, type ShadowLayer } from "@mapletechlabs/tessera/style"
import {
	createHazelTheme,
	hazel,
	hazelLayouts,
	hazelStyles,
	hazelThemes,
	hazelTokens,
} from "@mapletechlabs/tessera/ui/hazel"

const sh = (
	x: number,
	y: number,
	blur: number,
	spread: number,
	color: `oklch(${string})` | `rgba(${string})` | `#${string}`,
	inset = false,
): ShadowLayer<`oklch(${string})` | `rgba(${string})` | `#${string}`> => {
	if (spread !== 0 && inset) return { x, y, blur, spread, color, inset: true }
	if (spread !== 0) return { x, y, blur, spread, color }
	if (inset) return { x, y, blur, color, inset: true }
	return { x, y, blur, color }
}

const base = hazelTokens

/**
 * Extended Hazel application tokens built via `hazelTokens.extend(...)`, adding product semantic
 * colors (charts, icon tints, presence, severity, syntax highlighting, lightbox chrome, control surfaces, and brand marks).
 */
export const hazelAppTokens = base.extend((t, p) => ({
	space: {
		"4.5": 18,
		"5.5": 22,
		"36": 144,
		"64": 256,
		"105": 420,
	},
	radius: {
		"4xl": 32,
	},
	duration: {
		reactionEnter: 220,
		reactionPop: 260,
		progressSweep: 1600,
		bounce: 1000,
		pulse: 2000,
		morph: 320,
		spinnerPulse: 1400,
	},
	easing: {
		outQuad: [0.25, 0.46, 0.45, 0.94],
		outCubic: [0.215, 0.61, 0.355, 1],
		outQuart: [0.165, 0.84, 0.44, 1],
		inOutCubic: [0.645, 0.045, 0.355, 1],
		enter: [0.2, 0, 0, 1],
		cssOut: [0, 0, 0.58, 1],
		cssIn: [0.42, 0, 1, 1],
		cssInOut: [0.42, 0, 0.58, 1],
		css: [0.25, 0.1, 0.25, 1],
		pulse: [0.4, 0, 0.6, 1],
		fall: [0.8, 0, 1, 1],
		rise: [0, 0, 0.2, 1],
		linear: [0, 0, 1, 1],
		morph: [0.44, 0.58, 0, 1],
		morphRoot: [0.16, 1, 0.3, 1],
	},
	shadow: {
		overlay: {
			light: [sh(0, 1, 2, 0, "oklch(0 0 0 / 0.04)")],
			dark: [sh(0, 1, 2, 0, "oklch(0 0 0 / 0.3)")],
		},
		xl: {
			light: [sh(0, 8, 16, -8, "oklch(0 0 0 / 0.08)"), sh(0, 28, 64, -12, "oklch(0 0 0 / 0.22)")],
			dark: [
				sh(0, 1, 0, 0, "oklch(1 0 0 / 0.06)", true),
				sh(0, 8, 16, -8, "oklch(0 0 0 / 0.45)"),
				sh(0, 28, 64, -12, "oklch(0 0 0 / 0.7)"),
			],
		},
		palette: {
			light: [
				sh(0, 0, 0, 1, "oklch(44.2% 0.017 285.786 / 0.15)"),
				sh(0, 8, 16, -8, "oklch(0 0 0 / 0.08)"),
				sh(0, 28, 64, -12, "oklch(0 0 0 / 0.22)"),
			],
			dark: [
				sh(0, 0, 0, 1, "oklch(1 0 0 / 0.085)"),
				sh(0, 1, 0, 0, "oklch(1 0 0 / 0.06)", true),
				sh(0, 8, 16, -8, "oklch(0 0 0 / 0.45)"),
				sh(0, 28, 64, -12, "oklch(0 0 0 / 0.7)"),
			],
		},
		"sheet-card": {
			light: [
				sh(0, 0, 0, 1, "oklch(14.1% 0.005 285.823 / 0.05)"),
				sh(0, 4, 8, -4, "oklch(0 0 0 / 0.06)"),
				sh(0, 16, 36, -8, "oklch(0 0 0 / 0.14)"),
			],
			dark: [
				sh(0, 0, 0, 1, "oklch(1 0 0 / 0.085)"),
				sh(0, 1, 0, 0, "oklch(1 0 0 / 0.05)", true),
				sh(0, 4, 8, -4, "oklch(0 0 0 / 0.4)"),
				sh(0, 16, 36, -8, "oklch(0 0 0 / 0.6)"),
			],
		},
		dialog: {
			light: [
				sh(0, 0, 0, 1, "oklch(14.1% 0.005 285.823 / 0.08)"),
				sh(0, 8, 16, -8, "oklch(0 0 0 / 0.08)"),
				sh(0, 28, 64, -12, "oklch(0 0 0 / 0.22)"),
			],
			dark: [
				sh(0, 0, 0, 1, "oklch(98.5% 0 none / 0.1)"),
				sh(0, 1, 0, 0, "oklch(1 0 0 / 0.06)", true),
				sh(0, 8, 16, -8, "oklch(0 0 0 / 0.45)"),
				sh(0, 28, 64, -12, "oklch(0 0 0 / 0.7)"),
			],
		},
	},
	text: {
		snug: {
			compact: { size: 14, lineHeight: 19.25, tracking: -0.084 },
			regular: { size: 14, lineHeight: 19.25, tracking: -0.084 },
		},
		reading: {
			compact: { size: 16, lineHeight: 24, tracking: -0.176 },
			regular: { size: 16, lineHeight: 24, tracking: -0.176 },
		},
		tagline: {
			size: 18,
			lineHeight: 28,
		},
		hero: {
			compact: { size: 20, lineHeight: 28, tracking: -0.34 },
			regular: { size: 20, lineHeight: 28, tracking: -0.34 },
		},
		modalTitle: {
			compact: { size: 18, lineHeight: 24, tracking: -0.252 },
			regular: { size: 16, lineHeight: 24, tracking: -0.176 },
		},
		modalText: {
			compact: { size: 16, lineHeight: 24, tracking: -0.176 },
			regular: { size: 14, lineHeight: 24, tracking: -0.084 },
		},
	},
	color: {
		// Surface, border, and interactive control tokens shared across web and native SwiftUI
		"fg-4": t.color.fg,
		"wash-stacked": { light: alpha(p.black, 0.0929), dark: alpha(p.white, 0.1214) },
		"input-card": t.color.surface,
		"bar-divider": { light: t.color.separator, dark: alpha(p.black, 0) },
		"border-soft": alpha(t.color.border, 0.6),
		"muted-soft": alpha(t.color.muted, 0.6),
		"focus-ring-hover": alpha(t.color["focus-ring"], 0.8),
		"focus-ring-soft": alpha(t.color.ring, 0.4),
		"invalid-border-hover": alpha(t.color["danger-subtle-fg"], 0.8),
		"dialog-ring": { light: alpha(t.color.fg, 0.08), dark: alpha(t.color.fg, 0.1) },
		"sheet-border": { light: alpha(t.color["muted-fg"], 0.2), dark: t.color.border },
		"brand-panel-card": alpha(p.black, 0.6),
		"brand-panel-fg": p.white,
		"brand-panel-ring": alpha(p.white, 0.1),
		"lightbox-chrome-hover": alpha(p.black, 0.7),
		"overlay-backdrop": t.color.scrim,
		inverse: t.color.fg,
		"inverse-fg": t.color.bg,
		"inverse-muted": alpha(t.color.bg, 0.6),
		"selection-bg": { light: p["brand-100"], dark: p["brand-900"] },
		"selection-fg": { light: p["brand-700"], dark: p["brand-200"] },
		"primary-ring": alpha(t.color.primary, 0.15),
		"primary-tint-hover": alpha(t.color.primary, 0.2),
		"primary-focus": alpha(t.color.primary, 0.4),
		"secondary-band": alpha(t.color.secondary, 0.4),
		"secondary-soft": alpha(t.color.secondary, 0.8),
		"secondary-half": alpha(t.color.secondary, 0.5),
		"secondary-track": alpha(t.color.secondary, 0.7),
		"secondary-faint": alpha(t.color.secondary, 0.2),
		"warning-tint-hover": alpha(t.color.warning, 0.15),
		"primary-wash": alpha(t.color.primary, 0.05),
		"danger-wash": alpha(t.color.danger, 0.05),
		"success-edge": alpha(t.color.success, 0.2),
		"warning-edge": alpha(t.color.warning, 0.2),
		"danger-edge": alpha(t.color.danger, 0.15),
		"info-edge": alpha(t.color["info-subtle-fg"], 0.15),
		"fg-tint": alpha(t.color.fg, 0.1),
		"fg-tint-hover": alpha(t.color.fg, 0.2),
		"warning-mark": { light: p["amber-600"], dark: t.color.warning },
		"placeholder-edge": alpha(t.color["muted-fg"], 0.6),
		"presence-cutout": t.color.bg,
		"toggle-track": alpha(t.color.fg, 0.15),
		"toggle-track-hover": alpha(t.color.fg, 0.2),
		"toggle-edge": alpha(t.color.fg, 0.05),
		"control-hover-edge": alpha(t.color["muted-fg"], 0.3),
		"thumb-edge": alpha(t.color.fg, 0.1),
		"swatch-edge": alpha(p.black, 0.1),
		"toggle-thumb": p.white,
		"segment-selected": { light: p.white, dark: p["zinc-800"] },
		"sidebar-ring": p["brand-500"],
		"sidebar-title": alpha(t.color.fg, 0.7),
		"account-card": { light: alpha(p["zinc-200"], 0.2), dark: alpha(p["zinc-800"], 0.2) },
		"account-card-hover": { light: alpha(p["zinc-200"], 0.5), dark: alpha(p["zinc-800"], 0.5) },
		"switcher-fg": alpha(t.color.fg, 0.8),
		"row-selected": alpha(p["brand-500"], 0.06),
		"primary-icon": alpha(p.white, 0.7),
		"warning-icon": alpha(t.color["warning-fg"], 0.6),
		"warning-hover": mix(t.color.warning, p.white, 0.15),
		"danger-icon": mix(t.color.danger, p.white, 0.8),
		"primary-icon-hover": alpha(p.white, 0.9),
		"secondary-icon-hover": alpha(t.color.fg, 0.9),
		"warning-icon-hover": alpha(t.color["warning-fg"], 0.9),
		"danger-icon-hover": alpha(p.white, 0.9),
		// Product semantic colors
		"chart-churn": "rgb(217 45 32)",
		"chart-contraction": "rgb(201 133 0)",
		"chart-grid": t.color.border,
		"chart-net": t.color.fg,
		"chart-series-1": { light: "rgb(89 37 220)", dark: "rgb(105 56 239)" },
		"chart-series-2": { light: "rgb(122 90 248)", dark: "rgb(155 138 251)" },
		"chart-series-3": { light: "rgb(189 180 254)", dark: "rgb(217 214 254)" },
		"chart-new": "rgb(7 148 85)",
		"chart-expansion": "rgb(46 144 250)",
		"chart-neutral": "oklch(0.552 0.016 285.938)",
		discord: "#5865f2",
		slack: "#4a154b",
		"invalid-border": alpha(t.color["danger-subtle-fg"], 0.7),
		"invalid-halo": alpha(t.color["danger-subtle-fg"], 0.2),
		"focus-halo": alpha(t.color.ring, 0.2),
		"lightbox-chrome": alpha(p.black, 0.5),
		"lightbox-control": alpha(p.white, 0.16),
		"lightbox-thumb": alpha(p.white, 0.12),
		"lightbox-fg": p.white,
		"media-badge": alpha(p.black, 0.6),
		"media-scrim": alpha(p.black, 0.4),
		"media-fg": p.white,
		"media-fg-muted": alpha(p.white, 0.8),
		"lightbox-scrim": alpha(p.black, 0.9),
		"lightbox-muted": alpha(p.white, 0.6),
		"lightbox-edge": alpha(p.white, 0.1),
		"lightbox-press": alpha(p.white, 0.1),
		"lightbox-ring": p["brand-400"],
		"primary-tint": alpha(t.color.primary, 0.1),
		"primary-tint-ring": alpha(t.color.primary, 0.3),
		"warning-tint": alpha(t.color.warning, 0.1),
		"warning-chip": alpha(t.color.warning, 0.2),
		"danger-tint": alpha(t.color.danger, 0.1),
		"tint-muted": alpha(t.color["muted-fg"], 0.6),
		"tint-gray": { light: "oklch(0.552 0.016 285.938)", dark: "oklch(0.6 0.016 285.9)" },
		"tint-red": { light: "rgb(240 68 56)", dark: "rgb(249 112 102)" },
		"tint-orange": { light: "rgb(239 104 32)", dark: "rgb(243 135 68)" },
		"tint-yellow": { light: "rgb(247 144 9)", dark: "rgb(253 176 34)" },
		"tint-green": { light: "rgb(23 178 106)", dark: "rgb(71 205 137)" },
		"tint-teal": { light: "rgb(21 183 158)", dark: "rgb(46 211 183)" },
		"tint-blue": { light: "rgb(46 144 250)", dark: "rgb(83 177 253)" },
		"tint-purple": { light: "rgb(122 90 248)", dark: "rgb(155 138 251)" },
		"tint-pink": { light: "rgb(238 70 188)", dark: "rgb(246 112 199)" },
		"presence-online": t.color.success,
		"presence-away": { light: p["amber-600"], dark: t.color.warning },
		"presence-busy": { light: p["amber-600"], dark: t.color.warning },
		"presence-offline": t.color["muted-fg"],
		"severity-high": t.color["danger-subtle-fg"],
		"severity-medium": { light: p["amber-600"], dark: t.color["warning-subtle-fg"] },
		"severity-low": t.color["muted-fg"],
		"severity-off": t.color.secondary,
		"syntax-comment": { light: "oklch(0.54 0.02 240)", dark: "oklch(0.61 0.02 240)" },
		"syntax-punctuation": { light: "oklch(0.5 0.02 240)", dark: "oklch(0.65 0.02 240)" },
		"syntax-constant": { light: "oklch(0.57 0.2 20)", dark: "oklch(0.75 0.2 20)" },
		"syntax-string": { light: "oklch(0.515 0.18 150)", dark: "oklch(0.7 0.18 150)" },
		"syntax-operator": { light: "oklch(0.505 0.15 200)", dark: "oklch(0.7 0.15 200)" },
		"syntax-keyword": { light: "oklch(0.55 0.2 260)", dark: "oklch(0.7 0.2 280)" },
		"syntax-function": { light: "oklch(0.56 0.18 40)", dark: "oklch(0.75 0.18 50)" },
		"syntax-variable": { light: "oklch(0.565 0.2 30)", dark: "oklch(0.75 0.2 40)" },
		favorite: p["amber-400"],
		"favorite-fg": { light: p["amber-600"], dark: p["amber-300"] },
		verified: { light: p["brand-500"], dark: p["brand-400"] },
		highlight: { light: p["amber-200"], dark: alpha(p["amber-400"], 0.2) },
		"highlight-fg": { light: p["amber-900"], dark: p["amber-200"] },
	},
}))

const hazelAppDesignSystem = createDesignSystem(hazelAppTokens, {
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
export const mediaTheme = hazelApp.createTheme((_tokens, p) => ({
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
	dense: hazelApp.createTheme({
		name: "dense",
		space: { 1: 3, 2: 5, 3: 8, 4: 12 },
		duration: { fast: 75, normal: 120 },
	}),
	dark: hazelApp.createTheme({
		name: "dark",
		colorScheme: "dark",
	}),
	light: hazelApp.createTheme({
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
	brandPanel: {
		grow: true,
		shrink: true,
		layout: "column",
		color: t.color.fg,
	},
	brandPanelPicture: {
		hidden: true,
		pin: "fill",
		width: "full",
		height: "full",
		objectFit: "cover",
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
		background: t.color.surface,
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
					borderStart: { color: t.color.warning, width: "thick" },
					hover: { background: t.color["warning-subtle"] },
					focusVisible: { background: t.color["warning-subtle"] },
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

export { createHazelTheme, hazel, hazelLayouts, hazelStyles, hazelThemes, hazelTokens }
