import type { ComparePage } from "../compare-entry"

/** `/hazel/customers/<Northwind>?tab=users`: the Users tab: summary, filters and the users table (`customer-detail-users` fixture). */
export default {
	flag: "hazel:native:CustomerDetail",
	href: "/hazel/customers/000000c1-0000-4000-8000-000000000002?tab=users",
	island: "[data-hz-key=customer]",
	wide: true,
	steps: [{ waitFor: "text=Lena Fischer >> visible=true" }],
} satisfies ComparePage
