import type { ComparePage } from "../compare-entry"

/**
 * #general ending in rich content (lane PC6, `apps/ios/fixture/pages/chat-rich.ts`): a bot
 * card, a picture embed, an unfurled link, an HTML render and a pinned streaming reply. The list is
 * the channel page's (PC8), compared against the stored strips once the Foldkit page is gone.
 */
export default {
	flag: "hazel:native:ChatChannel",
	// `generalChannelId` in `apps/ios/fixture/snapshot.ts`.
	href: "/hazel/chat/00000005-0000-4000-8000-000000000001",
	island: '[data-hz-key="channel-list"] > *',
	wide: true,
	steps: [{ waitFor: "iframe[title='Weekly report']" }],
} satisfies ComparePage
