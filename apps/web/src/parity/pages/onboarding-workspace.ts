import type { ComparePage } from "../compare-entry"

/** `?step=workspace` in the creator flow, for a user with no workspace: the name and URL to make one, prefilled from her company. */
export default {
	flag: "hazel:native:Onboarding",
	href: "/onboarding?step=workspace",
	island: '[data-hz="screen"][data-surface="centered"]',
	wide: true,
	region: "viewport",
	// The name and URL come from the company at her email's domain, with its logo.
	steps: [
		{ waitFor: 'text="Create your workspace" >> visible=true' },
		{ waitFor: 'text="Remove logo" >> visible=true' },
	],
} satisfies ComparePage
