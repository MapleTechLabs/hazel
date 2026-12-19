import { hazelBuilder } from "@mapletechlabs/tessera-sheets/hazel"
import { alpha, px } from "@mapletechlabs/tessera-sheets/style"

/** `ShortcutRecorder`: keybind button & live shortcut recorder extension. */
export const shortcutRecorder = hazelBuilder.defineRecipe({
	extension: "ShortcutRecorder",
	parts: {
		surface: "part",
		button: { kind: "part", in: "surface" },
		keys: { kind: "part", in: "button" },
		hint: { kind: "part", in: "button" },
		dot: { kind: "part", in: "hint" },
		dotPing: { kind: "part", in: "dot", layer: "overlay" },
		dotCore: { kind: "part", in: "dot" },
		empty: { kind: "part", in: "button" },
	},
	base: {
		root: { margin: "0" },
		parts: {
			button: {
				layout: "row",
				align: "center",
				justify: "end",
				gap: "1",
				height: "9",
				minWidth: px(144),
				paddingX: "2",
				radius: "lg",
				borderWidth: "hairline",
				borderColor: "transparent",
				background: "transparent",
				cursor: "pointer",
				transition: "fast",
				host: { web: { outline: "none" } },
			},
			keys: { layout: "row", align: "center", gap: "1" },
			hint: { layout: "row", align: "center", gap: "1.5", color: "primary", text: "caption" },
			dot: { layout: "row", size: "2" },
			dotPing: {
				pin: { at: "fill" },
				size: "full",
				radius: "full",
				background: "primary",
				opacity: 0.6,
				host: { web: { animation: "ping 1s cubic-bezier(0, 0, 0.2, 1) infinite" } },
			},
			dotCore: {
				size: "2",
				radius: "full",
				background: "primary",
				host: { web: { position: "relative" } },
			},
			empty: { color: "muted-fg", text: "caption" },
		},
		partStates: {
			button: {
				selected: {
					root: {
						borderColor: "primary",
						background: alpha("primary", 0.05),
						ring: { color: alpha("primary", 0.15), width: 4 },
					},
				},
				hover: {
					root: {
						borderColor: "border",
						background: alpha("secondary", 0.5),
					},
				},
				focusVisible: {
					root: { ring: { color: alpha("ring", 0.4), width: 2 } },
				},
			},
		},
	},
})

export const shortcutCapRole = hazelBuilder.skin(
	"shortcutCap",
	{
		layout: "inline-row",
		align: "center",
		justify: "center",
		height: "5",
		minWidth: "5",
		paddingX: "1",
		radius: "sm",
		borderWidth: "hairline",
		borderColor: "border",
		background: "secondary",
		color: "fg",
		font: "mono",
		text: "caption",
	},
	{
		emphasized: {
			borderColor: alpha("primary", 0.4),
			background: alpha("primary", 0.1),
			color: "primary",
		},
	},
)
