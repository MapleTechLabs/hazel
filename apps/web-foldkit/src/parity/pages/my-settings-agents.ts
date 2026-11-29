import type { ComparePage } from "../compare-entry"

/** `/hazel/my-settings/agents`: Agents, the MCP URL and two connected agents (the page's fixture). */
export default {
	flag: "hazel:native:MySettingsAgents",
	href: "/hazel/my-settings/agents",
	island: '[data-hz-key="my-settings-agents"]',
	wide: true,
	region: "viewport",
	steps: [],
} satisfies ComparePage
