import type { ComparePage } from "../compare-entry"

/** `/hazel/customers/<Northwind>?tab=billing`: the Billing tab: subscription, MRR history and invoices (`customer-detail-billing` fixture). */
export default {
	flag: "hazel:native:CustomerDetail",
	href: "/hazel/customers/000000c1-0000-4000-8000-000000000002?tab=billing",
	island: "[data-hz-key=customer]",
	wide: true,
	steps: [{ waitFor: "text=NW-1046 >> visible=true" }],
} satisfies ComparePage
