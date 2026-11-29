import type { ComparePage } from "../compare-entry"

/** `?step=role`: the role cards with Designer picked, so Continue is on. */
export default {
	flag: "hazel:native:Onboarding",
	href: "/onboarding?step=role",
	island: '[data-hz="screen"][data-surface="centered"]',
	wide: true,
	region: "viewport",
	steps: [
		{ waitFor: "text=/What's your role/ >> visible=true" },
		{ click: 'text="Designer" >> visible=true' },
	],
} satisfies ComparePage
