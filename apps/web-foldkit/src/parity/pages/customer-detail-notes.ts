import type { ComparePage } from "../compare-entry"

/** `/hazel/customers/<Northwind>?tab=notes`: the Notes tab: the composer, pinned and other notes (`customer-detail-notes` fixture). */
export default {
	flag: "hazel:native:CustomerDetail",
	href: "/hazel/customers/000000c1-0000-4000-8000-000000000002?tab=notes",
	island: "[data-hz-key=customer]",
	wide: true,
	steps: [{ waitFor: "text=Asked about >> visible=true" }],
} satisfies ComparePage
