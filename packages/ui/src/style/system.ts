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
