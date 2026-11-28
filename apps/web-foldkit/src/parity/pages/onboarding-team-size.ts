import type { ComparePage } from "../compare-entry"

/** `?step=useCases` in the creator flow: the team size cards with "2-10 people" picked. */
export default {
	flag: "hazel:native:Onboarding",
	href: "/onboarding?step=useCases",
	island: '[data-hz="screen"][data-surface="centered"]',
	wide: true,
	region: "viewport",
	steps: [
		{ waitFor: 'text="How big is your team?" >> visible=true' },
		{ click: 'text="2-10 people" >> visible=true' },
	],
} satisfies ComparePage
