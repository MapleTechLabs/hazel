import type { ComparePage } from "../compare-entry"

/** `/hazel/my-settings/profile`: Profile, the offline user's picture, name and time zone. */
export default {
	flag: "hazel:native:MySettingsProfile",
	href: "/hazel/my-settings/profile",
	island: '[data-hz-key="my-settings-profile"]',
	wide: true,
	region: "viewport",
	steps: [],
} satisfies ComparePage
