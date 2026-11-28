import type { ComparePage } from "../compare-entry"

/** An integration's page (PS5b): Linear, connected, with its configuration and features. */
export default {
	flag: "hazel:native:SettingsIntegration",
	href: "/hazel/settings/integrations/linear",
	island: "[data-hz-key='integration:linear']",
	wide: true,
	steps: [{ waitFor: "text=Connected to Linear >> visible=true" }],
} satisfies ComparePage
