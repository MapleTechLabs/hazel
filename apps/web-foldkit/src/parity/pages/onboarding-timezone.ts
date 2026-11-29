import type { ComparePage } from "../compare-entry"

/** `?step=timezoneSelection`: the globe, the UTC ribbon and the cities, the browser's zone picked. */
export default {
	flag: "hazel:native:Onboarding",
	href: "/onboarding?step=timezoneSelection",
	island: '[data-hz="screen"][data-surface="centered"]',
	wide: true,
	region: "viewport",
	steps: [{ waitFor: 'text="Where are you located?" >> visible=true' }],
} satisfies ComparePage
