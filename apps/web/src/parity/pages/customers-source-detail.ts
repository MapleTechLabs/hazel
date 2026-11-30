import type { ComparePage } from "../compare-entry"

/** One data source's detail: Clerk, connected, with a week of runs (PK9b). */
export default {
	flag: "hazel:native:CustomersSourceDetail",
	href: "/hazel/customers/settings/sources/clerk",
	island: '[data-hz-key="customers-source-detail"]',
	wide: true,
	region: "viewport",
	steps: [{ waitFor: "text=Sync history >> visible=true" }],
} satisfies ComparePage
