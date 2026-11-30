import type { ComparePage } from "../compare-entry"

/** Edit application: Deploy Bot's menu, Edit. */
export default {
	flag: "hazel:native:modal:EditBot",
	href: "/hazel/settings/integrations/your-apps",
	island: '[data-hz="dialog"]',
	wide: true,
	region: "viewport",
	steps: [{ click: 'button[aria-label="Bot actions"]' }, { click: "text=Edit" }],
} satisfies ComparePage
