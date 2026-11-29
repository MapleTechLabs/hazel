import type { ComparePage } from "../compare-entry"

/** `?step=teamInvitation`: an address that is not one, pressed on, marks its row. */
export default {
	flag: "hazel:native:Onboarding",
	href: "/onboarding?step=teamInvitation",
	island: '[data-hz="screen"][data-surface="centered"]',
	wide: true,
	region: "viewport",
	steps: [
		{ waitFor: 'text="Invite your team" >> visible=true' },
		{ fill: 'input[placeholder="colleague@example.com"]', text: "not-an-address" },
		// Not an address, so Continue still reads "Skip for now"; pressing it checks the row.
		{ click: "text=/Skip for now/ >> visible=true" },
		{ waitFor: 'text="Please enter a valid email address" >> visible=true' },
	],
} satisfies ComparePage
