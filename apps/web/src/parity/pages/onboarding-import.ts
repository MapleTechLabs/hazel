import type { ComparePage } from "../compare-entry"

/** `?step=import` in the creator flow: the Slack or Discord choice, and "Skip for now". */
export default {
	flag: "hazel:native:Onboarding",
	href: "/onboarding?step=import",
	island: '[data-hz="screen"][data-surface="centered"]',
	wide: true,
	region: "viewport",
	steps: [{ waitFor: 'text="Coming from Slack or Discord?" >> visible=true' }],
} satisfies ComparePage
