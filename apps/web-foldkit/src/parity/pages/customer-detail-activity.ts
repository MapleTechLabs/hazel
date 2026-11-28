import type { ComparePage } from "../compare-entry"

/** `/hazel/customers/<Northwind>?tab=activity`: the Activity tab: the year calendar and the timeline (`customer-detail-activity` fixture). */
export default {
	flag: "hazel:native:CustomerDetail",
	href: "/hazel/customers/000000c1-0000-4000-8000-000000000002?tab=activity",
	island: "[data-hz-key=customer]",
	wide: true,
	steps: [{ waitFor: "text=Invoice NW-1046 paid >> visible=true" }],
} satisfies ComparePage
