import type { ComparePage } from "../compare-entry"

/** An integration's page (PS5b): Craft, not connected, so its API key form. */
export default {
	flag: "hazel:native:SettingsIntegration",
	href: "/hazel/settings/integrations/craft",
	island: "[data-hz-key='integration:craft']",
	wide: true,
	steps: [{ waitFor: "text=Bearer token >> visible=true" }],
} satisfies ComparePage
