import type { ComparePage } from "../compare-entry"

/** `?step=workspace` in the creator flow, for a user with no workspace: the name and URL to make one. */
export default {
	flag: "hazel:native:Onboarding",
	href: "/onboarding?step=workspace",
	island: '[data-hz="screen"][data-surface="centered"]',
	wide: true,
	region: "viewport",
	steps: [
		{ waitFor: 'text="Create your workspace" >> visible=true' },
		{ fill: 'input[placeholder="Acme"]', text: "Analytical Engines" },
	],
} satisfies ComparePage
