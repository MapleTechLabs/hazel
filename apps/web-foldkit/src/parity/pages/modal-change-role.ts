import type { ComparePage } from "../compare-entry"

/** Change role: the team page's first member's Change role. The first manageable member's button. */
export default {
	flag: "hazel:native:modal:ChangeRole",
	href: "/hazel/settings/team",
	island: '[data-hz="dialog"]',
	wide: true,
	region: "viewport",
	steps: [{ click: 'button:visible:has-text("Change role")' }],
} satisfies ComparePage
