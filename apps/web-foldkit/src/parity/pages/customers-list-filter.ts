import type { ComparePage } from "../compare-entry"

/** PK4a/PK4b: the list's filter builder, opened from `+ Filter` on its first field (Stage). */
export default {
	flag: "hazel:native:CustomersList",
	href: "/hazel/customers/list",
	island: '[data-hz-key="customers-list"]',
	wide: true,
	region: "viewport",
	steps: [
		{ waitFor: "text=Hooli >> visible=true" },
		{ click: 'button:has-text("Filter") >> visible=true' },
		{ waitFor: "text=Apply filter >> visible=true" },
	],
} satisfies ComparePage
