import type { ComparePage } from "../compare-entry"

/** The Support inbox over the lab's issues (`fixture/pages/customers-inbox.ts`), Open tab (PK3). */
export default {
	flag: "hazel:native:CustomersInbox",
	href: "/hazel/customers/inbox",
	island: '[data-hz-key="customers-inbox"]',
	wide: true,
	steps: [{ waitFor: "text=SSO login loops back to the sign-in page >> visible=true" }],
} satisfies ComparePage
