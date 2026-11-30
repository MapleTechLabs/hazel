import type { ComparePage } from "../compare-entry"

/**
 * PK4a/PK4b: `/hazel/customers/list`, the list's controls and table over the page fixture's
 * accounts.
 */
export default {
	flag: "hazel:native:CustomersList",
	href: "/hazel/customers/list",
	island: '[data-hz-key="customers-list"]',
	wide: true,
	region: "viewport",
	// The table draws once the accounts sync and the drawn rows' sparklines answer.
	steps: [{ waitFor: "text=Hooli >> visible=true" }],
} satisfies ComparePage
