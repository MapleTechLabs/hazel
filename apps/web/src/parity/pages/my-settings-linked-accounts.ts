import type { ComparePage } from "../compare-entry"

/** `/hazel/my-settings/linked-accounts`: Linked accounts, Discord and Slack not linked. */
export default {
	flag: "hazel:native:MySettingsLinkedAccounts",
	href: "/hazel/my-settings/linked-accounts",
	island: '[data-hz-key="my-settings-linked-accounts"]',
	wide: true,
	region: "viewport",
	steps: [],
} satisfies ComparePage
