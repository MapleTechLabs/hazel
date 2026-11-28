import type { ComparePage } from "../compare-entry"

/** Channel settings, Integrations (PS9), for #general: a feed, OpenStatus and a custom webhook. */
export default {
	flag: "hazel:native:ChannelSettingsIntegrations",
	href: "/hazel/channels/00000005-0000-4000-8000-000000000001/settings/integrations",
	island: "[data-hz-key=channel-settings-integrations]",
	wide: true,
	region: "viewport",
	steps: [{ waitFor: "text=Hazel blog >> visible=true" }],
} satisfies ComparePage
