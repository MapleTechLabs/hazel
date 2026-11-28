import { adaUserId, generalChannelId, orgId } from "../snapshot"
import type { PageFixture } from "../page-fixture"

/**
 * Channel settings, Integrations, for #general: an RSS feed with errors, OpenStatus connected, and
 * one disabled custom webhook; GitHub is not connected.
 */
const now = "2026-11-26T15:00:00.000Z"

const webhook = (n: number, name: string, isEnabled: boolean) => ({
	id: `00000040-0000-4000-8000-00000000000${n}`,
	channelId: generalChannelId,
	organizationId: orgId,
	botUserId: `00000030-0000-4000-8000-00000000004${n}`,
	name,
	description: null,
	avatarUrl: null,
	tokenSuffix: `k${n}z9`,
	isEnabled,
	integrationProvider: null,
	createdBy: adaUserId,
	lastUsedAt: null,
	createdAt: now,
	updatedAt: null,
	deletedAt: null,
})

const fixture: PageFixture = {
	rpcs: {
		"channelWebhook.list": () => ({
			data: [webhook(1, "OpenStatus", true), webhook(2, "Deploy bot", false)],
		}),
		"rssSubscription.list": () => ({
			data: [
				{
					id: "00000041-0000-4000-8000-000000000001",
					channelId: generalChannelId,
					organizationId: orgId,
					feedUrl: "https://blog.hazel.test/rss",
					feedTitle: "Hazel blog",
					feedIconUrl: null,
					lastFetchedAt: null,
					lastItemPublishedAt: null,
					lastItemGuid: null,
					consecutiveErrors: 2,
					lastErrorMessage: null,
					lastErrorAt: null,
					isEnabled: true,
					pollingIntervalMinutes: 15,
					createdBy: adaUserId,
					createdAt: now,
					updatedAt: null,
					deletedAt: null,
				},
			],
		}),
	},
}

export default fixture
