import type { ComparePage } from "../compare-entry"

/** `?step=finalization` when finishing fails (`user.finalizeOnboarding`): why, and "Try again". */
export default {
	flag: "hazel:native:Onboarding",
	href: "/onboarding?step=finalization",
	island: '[data-hz="screen"][data-surface="centered"]',
	wide: true,
	region: "viewport",
	steps: [{ waitFor: 'text="Try again" >> visible=true' }],
} satisfies ComparePage
