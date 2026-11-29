import type { ComparePage } from "../compare-entry"

/** `/hazel/my-settings/keybinds`: Keybinds, every action at its default key. */
export default {
	flag: "hazel:native:MySettingsKeybinds",
	href: "/hazel/my-settings/keybinds",
	island: '[data-hz-key="my-settings-keybinds"]',
	wide: true,
	region: "viewport",
	steps: [],
} satisfies ComparePage
