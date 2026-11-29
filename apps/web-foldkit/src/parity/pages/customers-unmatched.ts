import type { ComparePage } from "../compare-entry"

/** Unmatched records over `fixture/pages/customers-unmatched.ts`, All tab (PK10). */
export default {
	flag: "hazel:native:CustomersUnmatched",
	href: "/hazel/customers/settings/sources/unmatched",
	island: '[data-hz-key="customers-unmatched"]',
	wide: true,
	steps: [{ waitFor: "text=Kestrel GmbH >> visible=true" }],
} satisfies ComparePage
