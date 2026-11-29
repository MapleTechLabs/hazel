import type { ComparePage } from "../compare-entry"

/** `?step=themeSelection`: the brand colour swatches and the display modes, over the app's theme. */
export default {
	flag: "hazel:native:Onboarding",
	href: "/onboarding?step=themeSelection",
	island: '[data-hz="screen"][data-surface="centered"]',
	wide: true,
	region: "viewport",
	steps: [{ waitFor: 'text="Choose your theme" >> visible=true' }],
} satisfies ComparePage
