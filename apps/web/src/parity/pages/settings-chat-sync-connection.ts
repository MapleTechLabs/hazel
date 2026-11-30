import type { ComparePage } from "../compare-entry"

/** A chat sync connection (PS4): the synced Slack workspace and its two channel links. */
export default {
	flag: "hazel:native:SettingsChatSyncConnection",
	href: "/hazel/settings/chat-sync/0000000d-0000-4000-8000-000000000001",
	island: "[data-hz-key=chat-sync-connection]",
	wide: true,
	steps: [{ waitFor: "text=Workspace ID: W0FIXTURE1 >> visible=true" }],
} satisfies ComparePage
