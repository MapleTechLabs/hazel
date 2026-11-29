import type { ComparePage } from "../compare-entry"

/** The channel page's message list (PC8) in the offline fixture's #general; compare it in baseline mode. */
export default {
	flag: "hazel:native:ChatChannel",
	// `generalChannelId` in `apps/ios/fixture/snapshot.ts`.
	href: "/hazel/chat/00000005-0000-4000-8000-000000000001",
	island: '[data-hz-key="channel-list"] > *',
	wide: true,
	steps: [],
} satisfies ComparePage
