/**
 * Hazel base Design System built on `@mapletechlabs/tessera`.
 *
 * Exports:
 * - `hazel`       — strict `DesignSystem<"hazel">` + bound `screen`, `component`, `compose` builders
 *                   (rejects raw hex colors, raw px spacing/radii/font sizes, foreign tokens, and repaint overrides)
 * - `hazelTokens` — raw `TokenSystem` (for compilers like `generateCss`, `generateSwift`, `generateJson`)
 * - `hazelThemes` — scoped theme presets (`dense`, `dark`, `light`)
 * - `hazelStyles` — strict token-only styles & `hazel.variants(...)` for Hazel screens & controls
 * - `HazelToggle`, `HazelSheet`, `HazelMenu`, `HazelDatePicker` — idiomatic `@effect/ui` `HostComponent.Service` controls
 * - `HazelPortableLayer` (styled 5-primitive default) & `HazelAppleLayer` / `HazelAppleElements` (native SwiftUI mapping)
 */
import { bindDesignSystem } from "@mapletechlabs/tessera"
import { createDesignSystem } from "@mapletechlabs/tessera/style"
import { hazelTokens } from "./tokens.ts"

const hazelDesignSystem = createDesignSystem(hazelTokens, {
	name: "hazel",
	scales: {
		size: {
			hairline: 1,
			progressTrack: 6,
			dot: 8,
			iconSm: 16,
			iconMd: 20,
			trackHeight: 22,
			controlXs: 24,
			controlToolbar: 28,
			controlSm: 32,
			controlMd: 36,
			trackWidth: 40,
			controlLg: 44,
			avatarLg: 48,
			avatarXl: 64,
			fieldSm: 220,
			fieldMd: 280,
			sidebarCompact: 220,
			sidebar: 260,
			dialogMin: 320,
			dialogMax: 520,
			shellMinHeight: 560,
			contentMax: 720,
			shellMax: 1080,
		},
		opacity: {
			disabled: 0.5,
			muted: 0.8,
			hover: 0.92,
			full: 1,
		},
		scale: {
			press: 0.98,
			normal: 1,
		},
		zIndex: {
			base: 0,
			sticky: 10,
			overlay: 20,
			modal: 30,
			toast: 40,
		},
		focusRing: {
			default: { color: hazelTokens.color["focus-ring"], width: 2, offset: 2 },
			tight: { color: hazelTokens.color["focus-ring"], width: 2, offset: 1 },
		},
	},
})

/**
 * Strict Hazel design system handle. Use `hazel.tokens`, `hazel.size`, `hazel.opacity`,
 * `hazel.scale`, `hazel.zIndex`, `hazel.focusRing`, `hazel.createStyles`, `hazel.layout`,
 * `hazel.variants`, `hazel.screen`, and `hazel.component` to guarantee 100% token-closed UI.
 */
export const hazel = Object.freeze({
	...hazelDesignSystem,
	...bindDesignSystem(hazelDesignSystem),
})

const t = hazel.tokens
const sz = hazel.size
const op = hazel.opacity
const sc = hazel.scale
const fr = hazel.focusRing

export { hazelTokens }

export const hazelThemes = {
	dense: hazel.createTheme({
		name: "dense",
		space: { 1: 3, 2: 5, 3: 8, 4: 12 },
		duration: { fast: 75, normal: 120 },
	}),
	dark: hazel.createTheme({
		name: "dark",
		colorScheme: "dark",
	}),
	light: hazel.createTheme({
		name: "light",
		colorScheme: "light",
	}),
} as const

export const hazelStyles = hazel.createStyles({
	surface: {
		background: t.color.surface,
		color: t.color.fg,
		radius: t.radius.lg,
		borderWidth: "hairline",
		borderColor: t.color.border,
	},
	frame: hazel.variants({
		base: {
			layout: "column",
			gap: t.space[3],
			color: t.color.fg,
		},
		variants: {
			surface: {
				none: {},
				flush: {},
				card: {
					padding: t.space[4],
					background: t.color.surface,
					radius: t.radius.xl,
					borderWidth: "hairline",
					borderColor: t.color.border,
					shadow: t.shadow.xs,
				},
				inset: {
					padding: t.space[3],
					background: t.color.muted,
					radius: t.radius.lg,
				},
				muted: {
					padding: t.space[3],
					background: t.color.muted,
					radius: t.radius.lg,
					borderWidth: "hairline",
					borderColor: t.color.border,
				},
				overlay: {
					padding: t.space[4],
					background: t.color.overlay,
					color: t.color["overlay-fg"],
					radius: t.radius.xl,
					borderWidth: "hairline",
					borderColor: t.color["overlay-border"],
					shadow: t.shadow.md,
				},
				danger: {
					padding: t.space[4],
					background: t.color["danger-subtle"],
					color: t.color["danger-subtle-fg"],
					radius: t.radius.xl,
					borderWidth: "hairline",
					borderColor: t.color.danger,
				},
				hint: {
					padding: t.space[3],
					background: t.color.wash,
					radius: t.radius.lg,
				},
				tile: {
					padding: t.space[3],
					background: t.color.surface,
					radius: t.radius.lg,
					borderWidth: "hairline",
					borderColor: t.color.border,
				},
				row: {
					layout: "row",
					align: "center",
					justify: "between",
					paddingX: t.space[3],
					paddingY: t.space[2],
					background: t.color.surface,
					radius: t.radius.lg,
					borderWidth: "hairline",
					borderColor: t.color.border,
				},
			},
		},
		defaultVariants: { surface: "none" },
	}),
	card: {
		layout: "column",
		gap: t.space[3],
		padding: t.space[4],
		background: t.color.surface,
		color: t.color.fg,
		radius: t.radius.xl,
		borderWidth: "hairline",
		borderColor: t.color.border,
		shadow: t.shadow.xs,
	},
	section: {
		layout: "column",
		gap: t.space[2],
		width: "full",
	},
	divider: {
		width: "full",
		height: sz.hairline,
		borderTop: { color: t.color.separator, width: "hairline" },
	},
	dividerRow: {
		layout: "row",
		align: "center",
		gap: t.space[3],
		width: "full",
	},
	dividerLine: {
		grow: 1,
		height: sz.hairline,
		borderTop: { color: t.color.separator, width: "hairline" },
	},
	link: hazel.variants({
		base: {
			layout: "inline-row",
			align: "center",
			gap: t.space[1],
			text: t.text.body,
			fontWeight: t.weight.strong,
			transition: { property: ["colors", "opacity"], duration: t.duration.fast, easing: t.easing.out },
			hover: { opacity: op.muted },
			focusVisible: { focusRing: fr.default },
		},
		variants: {
			tone: {
				accent: { color: t.color["accent-fg"] },
				muted: { color: t.color["muted-fg"], hover: { color: t.color.fg, opacity: op.full } },
				inline: { color: t.color["accent-fg"] },
			},
		},
		defaultVariants: { tone: "accent" },
	}),
	codeBlock: {
		layout: "column",
		gap: t.space[2],
		padding: t.space[3],
		background: t.color.muted,
		color: t.color.fg,
		radius: t.radius.lg,
		borderWidth: "hairline",
		borderColor: t.color.border,
	},
	emptyState: {
		layout: "column",
		align: "center",
		justify: "center",
		gap: t.space[2],
		padding: t.space[6],
		radius: t.radius.xl,
		background: t.color.wash,
	},
	menuPanel: {
		layout: "column",
		gap: t.space["0.5"],
		padding: t.space["1.5"],
		material: t.material.floating,
		radius: t.radius.xl,
		borderWidth: "hairline",
		borderColor: t.color["overlay-border"],
		shadow: t.shadow.md,
	},
	dialog: {
		layout: "column",
		gap: t.space[4],
		padding: t.space[5],
		background: t.color.overlay,
		color: t.color["overlay-fg"],
		radius: t.radius["2xl"],
		borderWidth: "hairline",
		borderColor: t.color["overlay-border"],
		shadow: t.shadow.lg,
		minWidth: sz.dialogMin,
		maxWidth: sz.dialogMax,
	},
	scrim: {
		background: t.color.scrim,
	},
	toast: {
		layout: "row",
		align: "center",
		gap: t.space[2],
		paddingX: t.space[3],
		paddingY: t.space[2],
		material: t.material.floating,
		color: t.color["overlay-fg"],
		radius: t.radius.xl,
		borderWidth: "hairline",
		borderColor: t.color["overlay-border"],
		shadow: t.shadow.md,
	},
	input: {
		layout: "row",
		align: "center",
		height: sz.controlMd,
		paddingX: t.space[3],
		background: t.color.field,
		color: t.color.fg,
		placeholderColor: t.color["muted-fg"],
		caretColor: t.color.primary,
		radius: t.radius.lg,
		borderWidth: "hairline",
		borderColor: t.color.input,
		text: t.text.body,
		transition: { property: ["colors", "shadow"], duration: t.duration.fast, easing: t.easing.out },
		hover: { background: t.color["field-hover"], borderColor: t.color["border-hover"] },
		focusVisible: { focusRing: fr.tight },
		focusWithin: { borderColor: t.color.ring },
		disabled: { opacity: op.disabled },
	},
	listItem: hazel.variants({
		base: {
			layout: "row",
			align: "center",
			justify: "between",
			gap: t.space[2],
			paddingX: t.space[3],
			paddingY: t.space[2],
			radius: t.radius.md,
			color: t.color.fg,
			text: t.text.body,
			transition: { property: "colors", duration: t.duration.micro, easing: t.easing.out },
			hover: { background: t.color.wash },
			press: { background: t.color["wash-strong"] },
			selected: { background: t.color["primary-subtle"], color: t.color["primary-subtle-fg"] },
			disabled: { opacity: op.disabled },
		},
		variants: {
			destructive: {
				true: { color: t.color["danger-subtle-fg"], hover: { background: t.color["danger-subtle"] } },
			},
			dense: {
				true: { paddingX: t.space[2], paddingY: t.space["1.5"] },
			},
		},
	}),
	toggleRow: {
		layout: "row",
		align: "center",
		justify: "between",
		gap: t.space[3],
		paddingY: t.space[1],
		color: t.color.fg,
		text: t.text.label,
		focusVisible: { focusRing: fr.default },
		disabled: { opacity: op.disabled },
	},
	toggleTrack: hazel.variants({
		base: {
			layout: "row",
			align: "center",
			shrink: 0,
			width: sz.trackWidth,
			height: sz.trackHeight,
			padding: t.space["0.5"],
			radius: t.radius.full,
			background: t.color["wash-strong"],
			borderWidth: "hairline",
			borderColor: t.color.border,
			transition: { property: "colors", duration: t.duration.fast, easing: t.easing.out },
		},
		variants: {
			checked: {
				true: {
					justify: "end",
					background: t.color.primary,
					borderColor: t.color.primary,
				},
				false: {
					justify: "start",
				},
			},
		},
		defaultVariants: { checked: false },
	}),
	toggleThumb: {
		shrink: 0,
		size: sz.iconSm,
		radius: t.radius.full,
		background: t.color.thumb,
		shadow: t.shadow.xs,
	},
	banner: hazel.variants({
		base: {
			layout: "row",
			align: "center",
			gap: t.space[3],
			paddingX: t.space[4],
			paddingY: t.space[3],
			radius: t.radius.xl,
			borderWidth: "hairline",
			text: t.text.body,
		},
		variants: {
			tone: {
				neutral: { background: t.color.muted, color: t.color.fg, borderColor: t.color.border },
				accent: {
					background: t.color["primary-subtle"],
					color: t.color["primary-subtle-fg"],
					borderColor: t.color.ring,
				},
				success: {
					background: t.color["success-subtle"],
					color: t.color["success-subtle-fg"],
					borderColor: t.color.success,
				},
				warning: {
					background: t.color["warning-subtle"],
					color: t.color["warning-subtle-fg"],
					borderColor: t.color.warning,
				},
				danger: {
					background: t.color["danger-subtle"],
					color: t.color["danger-subtle-fg"],
					borderColor: t.color.danger,
				},
				info: {
					background: t.color["info-subtle"],
					color: t.color["info-subtle-fg"],
					borderColor: t.color.border,
				},
			},
		},
		defaultVariants: { tone: "neutral" },
	}),
	avatar: hazel.variants({
		base: {
			layout: "inline-row",
			align: "center",
			justify: "center",
			shrink: 0,
			radius: t.radius.full,
			background: t.color["primary-subtle"],
			color: t.color["primary-subtle-fg"],
			fontWeight: t.weight.semibold,
			overflow: "clip",
		},
		variants: {
			size: {
				xxsmall: { size: sz.iconSm, text: t.text.micro },
				xsmall: { size: sz.iconMd, text: t.text.micro },
				small: { size: sz.controlXs, text: t.text.micro },
				inline: { size: sz.iconSm, text: t.text.micro },
				regular: { size: sz.controlSm, text: t.text.caption },
				row: { size: sz.controlSm, text: t.text.caption },
				medium: { size: sz.trackWidth, text: t.text.label },
				large: { size: sz.avatarLg, text: t.text.title },
				xlarge: { size: sz.avatarXl, text: t.text.headline },
			},
			corners: {
				auto: { radius: t.radius.full },
				round: { radius: t.radius.full },
				square: { radius: t.radius.md },
			},
		},
		defaultVariants: { size: "regular", corners: "auto" },
	}),
	tab: {
		layout: "inline-row",
		align: "center",
		gap: t.space["1.5"],
		paddingX: t.space[3],
		paddingY: t.space["1.5"],
		radius: t.radius.md,
		color: t.color["muted-fg"],
		text: t.text.label,
		fontWeight: t.weight.strong,
		transition: { property: "colors", duration: t.duration.fast, easing: t.easing.out },
		hover: { background: t.color.wash, color: t.color.fg },
		selected: { background: t.color.surface, color: t.color.fg, shadow: t.shadow.xs },
		disabled: { opacity: op.disabled },
	},
	button: hazel.variants({
		base: {
			layout: "inline-row",
			align: "center",
			justify: "center",
			gap: t.space[2],
			whiteSpace: "nowrap",
			borderWidth: "hairline",
			borderColor: "transparent",
			radius: t.radius.lg,
			fontWeight: t.weight.strong,
			transition: {
				property: ["colors", "transform", "opacity"],
				duration: t.duration.fast,
				easing: t.easing.out,
			},
			press: { scale: sc.press },
			focusVisible: { focusRing: fr.default },
			disabled: { opacity: op.disabled },
		},
		variants: {
			variant: {
				primary: {
					background: t.color.primary,
					color: t.color["primary-fg"],
					shadow: t.shadow.control,
					hover: { background: t.color["primary-hover"] },
					press: { background: t.color["primary-hover"] },
				},
				secondary: {
					background: t.color.secondary,
					color: t.color["secondary-fg"],
					hover: { background: t.color["secondary-hover"] },
					press: { background: t.color["secondary-hover"] },
				},
				outline: {
					background: "transparent",
					color: t.color.fg,
					borderColor: t.color.border,
					shadow: t.shadow.xs,
					hover: { background: t.color.secondary, borderColor: t.color["border-hover"] },
					press: { background: t.color.secondary },
				},
				ghost: {
					background: "transparent",
					color: t.color.fg,
					hover: { background: t.color.secondary },
					press: { background: t.color.secondary },
				},
				quiet: {
					background: "transparent",
					color: t.color["muted-fg"],
					hover: { background: t.color.wash, color: t.color.fg },
					press: { background: t.color["wash-strong"] },
				},
				dashed: {
					background: "transparent",
					color: t.color["muted-fg"],
					borderColor: t.color.border,
					borderStyle: "dashed",
					hover: {
						background: t.color.wash,
						color: t.color.fg,
						borderColor: t.color["border-hover"],
					},
				},
				warning: {
					background: t.color.warning,
					color: t.color["warning-fg"],
					hover: { opacity: op.hover },
				},
				danger: {
					background: t.color.danger,
					color: t.color["danger-fg"],
					hover: { background: t.color["danger-hover"] },
					press: { background: t.color["danger-hover"] },
				},
				chip: {
					background: "transparent",
					color: t.color["muted-fg"],
					borderColor: t.color.border,
					radius: t.radius.full,
					hover: { background: t.color.secondary, color: t.color.fg },
					selected: {
						background: t.color["chip-selected"],
						borderColor: t.color["chip-selected-border"],
						color: t.color.fg,
					},
				},
				filter: {
					background: t.color.wash,
					color: t.color["muted-fg"],
					radius: t.radius.md,
					hover: { background: t.color["wash-strong"], color: t.color.fg },
					selected: { background: t.color["primary-subtle"], color: t.color["primary-subtle-fg"] },
				},
				tag: {
					background: t.color.muted,
					color: t.color.fg,
					radius: t.radius.full,
					hover: { background: t.color.secondary },
				},
			},
			size: {
				xsmall: { height: sz.controlXs, paddingX: t.space[2], text: t.text.caption },
				small: { height: sz.controlSm, paddingX: t.space["2.5"], text: t.text.label },
				toolbar: { height: sz.controlToolbar, paddingX: t.space[2], text: t.text.caption },
				regular: { height: sz.controlMd, paddingX: t.space[3], text: t.text.label },
				large: { height: sz.controlLg, paddingX: t.space[4], text: t.text.body },
			},
			iconOnly: {
				true: { paddingX: t.space[0] },
			},
			circle: {
				true: { radius: t.radius.full },
			},
		},
		defaultVariants: {
			variant: "primary",
			size: "regular",
		},
		compoundVariants: [
			{ when: { size: "xsmall", iconOnly: true }, style: { width: sz.controlXs } },
			{ when: { size: "toolbar", iconOnly: true }, style: { width: sz.controlToolbar } },
			{ when: { size: "small", iconOnly: true }, style: { width: sz.controlSm } },
			{ when: { size: "regular", iconOnly: true }, style: { width: sz.controlMd } },
			{ when: { size: "large", iconOnly: true }, style: { width: sz.controlLg } },
		],
	}),
	badge: hazel.variants({
		base: {
			layout: "inline-row",
			align: "center",
			gap: t.space[1],
			paddingX: t.space[2],
			paddingY: t.space["0.5"],
			radius: t.radius.sm,
			text: t.text.caption,
			fontWeight: t.weight.strong,
			borderWidth: "hairline",
			borderColor: "transparent",
		},
		variants: {
			tone: {
				neutral: { background: t.color.secondary, color: t.color["secondary-fg"] },
				accent: { background: t.color["primary-subtle"], color: t.color["primary-subtle-fg"] },
				success: { background: t.color["success-subtle"], color: t.color["success-subtle-fg"] },
				warning: { background: t.color["warning-subtle"], color: t.color["warning-subtle-fg"] },
				danger: { background: t.color["danger-subtle"], color: t.color["danger-subtle-fg"] },
				info: { background: t.color["info-subtle"], color: t.color["info-subtle-fg"] },
			},
			appearance: {
				solid: {},
				outline: { background: "transparent", borderColor: t.color.border },
				quiet: { background: t.color.wash },
				quietOutline: { background: t.color.wash, borderColor: t.color.border },
				plain: { background: "transparent", paddingX: t.space[0] },
			},
			size: {
				small: { paddingX: t.space["1.5"], text: t.text.micro },
				regular: { paddingX: t.space[2], text: t.text.caption },
				large: { paddingX: t.space["2.5"], paddingY: t.space[1], text: t.text.label },
			},
			pill: {
				true: { radius: t.radius.full },
			},
		},
		defaultVariants: {
			tone: "neutral",
			appearance: "solid",
			size: "regular",
		},
		compoundVariants: [{ when: { appearance: "plain" }, style: { paddingX: t.space[0] } }],
	}),
	stack: hazel.variants({
		base: { layout: "column" },
		variants: {
			axis: {
				vertical: { layout: "column" },
				horizontal: { layout: "row", align: "center" },
				reflow: { layout: "column", regular: { layout: "row", align: "center" } },
			},
			density: {
				none: { gap: t.space[0] },
				tight: { gap: t.space["0.5"] },
				snug: { gap: t.space["1.5"] },
				compact: { gap: t.space[2] },
				cozy: { gap: t.space[3] },
				regular: { gap: t.space[4] },
				loose: { gap: t.space[5] },
				relaxed: { gap: t.space[6] },
			},
			align: {
				start: { align: "start" },
				center: { align: "center" },
				end: { align: "end" },
				stretch: { align: "stretch" },
			},
			justify: {
				start: { justify: "start" },
				center: { justify: "center" },
				end: { justify: "end" },
				between: { justify: "between" },
			},
			wrap: {
				true: { wrap: true },
			},
			inset: {
				none: {},
				page: { padding: t.space[4] },
				bar: { padding: t.space[3] },
			},
			regularOnly: {
				true: { hidden: true, regular: { hidden: false } },
			},
		},
		defaultVariants: {
			axis: "vertical",
			density: "regular",
		},
	}),
	text: hazel.variants({
		base: {},
		variants: {
			role: {
				body: { text: t.text.body },
				label: { text: t.text.label },
				caption: { text: t.text.caption },
				tiny: { text: t.text.tiny },
				micro: { text: t.text.micro },
				title: { text: t.text.title, fontWeight: t.weight.semibold },
				headline: { text: t.text.headline, fontWeight: t.weight.semibold },
				display: { text: t.text.display, fontWeight: t.weight.semibold },
				stat: { text: t.text.stat, fontWeight: t.weight.bold },
				code: { text: t.text.code },
				kbd: { text: t.text.kbd, fontWeight: t.weight.strong },
				overline: { text: t.text.overline, fontWeight: t.weight.semibold },
			},
			tone: {
				default: { color: t.color.fg },
				inherit: {},
				onPrimary: { color: t.color["primary-fg"] },
				onDanger: { color: t.color["danger-fg"] },
				onSuccess: { color: t.color["success-fg"] },
				onWarning: { color: t.color["warning-fg"] },
				muted: { color: t.color["muted-fg"] },
				subtle: { color: t.color["fg-2"] },
				accent: { color: t.color["accent-fg"] },
				warning: { color: t.color["warning-subtle-fg"] },
				info: { color: t.color["info-subtle-fg"] },
				danger: { color: t.color["danger-subtle-fg"] },
				success: { color: t.color["success-subtle-fg"] },
			},
			strong: { true: { fontWeight: t.weight.semibold } },
			numeric: { true: { numeric: true } },
			truncate: { true: { truncate: true } },
		},
		defaultVariants: {
			role: "body",
			tone: "default",
		},
	}),
	choiceOption: {
		layout: "row",
		align: "center",
		gap: t.space[2],
		paddingX: t.space[3],
		paddingY: t.space[2],
		radius: t.radius.md,
		hover: { background: t.color.wash },
		selected: { background: t.color["primary-subtle"] },
	},
	choiceMark: {
		shrink: 0,
		size: sz.iconSm,
		radius: t.radius.full,
		borderWidth: "hairline",
		borderColor: t.color.border,
		groups: {
			option: {
				hover: { background: t.color["control-hover-fill"] },
				selected: { background: t.color.primary, borderColor: t.color.primary },
			},
		},
	},
	progressTrack: {
		width: "full",
		height: sz.progressTrack,
		radius: t.radius.full,
		background: t.color.muted,
		overflow: "clip",
	},
	progressFill: hazel.dynamic(
		{
			height: "full",
			radius: t.radius.full,
			background: t.color.primary,
		},
		(percent: number) => ({
			width: `${Math.max(0, Math.min(100, percent))}%`,
		}),
	),
})

/** Reusable, module-interned `LayoutStyle<"hazel">` presets safe for `hazel.component` `style` props. */
export const hazelLayouts = Object.freeze({
	fullWidth: hazel.layout({ width: "full" }),
	grow: hazel.layout({ grow: 1 }),
	growFill: hazel.layout({ grow: 1, width: "full", minWidth: t.space[0] }),
	shrink0: hazel.layout({ shrink: 0 }),
	minW0: hazel.layout({ minWidth: t.space[0] }),
	alignStart: hazel.layout({ alignSelf: "start" }),
	alignCenter: hazel.layout({ alignSelf: "center" }),
	alignEnd: hazel.layout({ alignSelf: "end" }),
})

export {
	HazelAppleElements,
	HazelAppleLayer,
	HazelDatePicker,
	HazelMenu,
	HazelMenuEntry,
	HazelPortableLayer,
	HazelSheet,
	HazelToggle,
} from "./controls.ts"
export { createHazelTheme } from "../theme.ts"
