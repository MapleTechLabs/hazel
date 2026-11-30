import type { ComparePage } from "../compare-entry"

/** `?step=role`: the role cards with Design picked, so Continue is on. */
export default {
	flag: "hazel:native:Onboarding",
	href: "/onboarding?step=role",
	island: '[data-hz="screen"][data-surface="centered"]',
	wide: true,
	region: "viewport",
	steps: [{ waitFor: "text=/What do you do/ >> visible=true" }, { click: 'text="Design" >> visible=true' }],
} satisfies ComparePage
