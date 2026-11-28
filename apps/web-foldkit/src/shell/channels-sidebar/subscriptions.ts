// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Subscription } from "@effect/ui"
import { ChannelId, ChannelSectionId, OrganizationId, OrganizationMemberId, UserId } from "@hazel/schema"
import { Schema, Stream } from "effect"
import * as Data from "./data"
import { Message, type Model } from "./model"
import * as People from "./people-data"

/** Runs `stream` once both the organization and the signed-in user are known. */
const scoped = <A>(
	organizationId: string | null,
	userId: string | null,
	stream: (organizationId: OrganizationId, userId: UserId) => Stream.Stream<A>,
): Stream.Stream<A> =>
	organizationId === null || userId === null
		? Stream.empty
		: stream(OrganizationId.make(organizationId), UserId.make(userId))

/** Ids a Subscription's deps carry as JSON (a dep is a primitive). */
const IdList = Schema.fromJsonString(Schema.Array(Schema.String))
const parseIds = (json: string): ReadonlyArray<string> => Schema.decodeUnknownSync(IdList)(json)

/** DM rows render favorites' DMs too, so both lists need `useChannelWithCurrentUser`. */
const dmDetailIds = (model: Model): Array<ChannelId> => [
	...model.dmChannelIds,
	...model.favorites
		.filter((entry) => entry.channel.type === "direct" || entry.channel.type === "single")
		.map((entry) => entry.channel.id),
]

/**
 * The organization's channel data. `isChat`: the lists only the chat section reads (the channel
 * order, the DMs); the unread channels run on every page, for the tab title's dot.
 */
export const subscriptions = (
	model: Model,
	isChat: boolean,
): ReadonlyArray<Subscription.Subscription<Message>> => {
	const { organizationId, currentUserId } = model
	const badge: Array<Subscription.Subscription<Message>> = [
		Subscription.make("sidebarUnreadChannels", [organizationId, currentUserId], ([orgId, userId]) =>
			scoped(orgId, userId, (org, user) =>
				Data.unreadChannelsStream(org, user, (channels) =>
					Message.UpdatedUnreadChannels({ channels }),
				),
			),
		),
	]
	if (!isChat) return badge
	return [
		...badge,
		Subscription.make("sidebarMembership", [organizationId, currentUserId], ([orgId, userId]) =>
			scoped(orgId, userId, (org, user) =>
				People.membershipStream(org, user, (membership) => Message.UpdatedMembership({ membership })),
			),
		),
		Subscription.make("sidebarUnreadCounts", [model.membership?.id ?? null], ([memberId]) =>
			memberId === null
				? Stream.empty
				: People.unreadCountsStream(OrganizationMemberId.make(memberId), (counts) =>
						Message.UpdatedUnreadCounts({ counts }),
					),
		),
		Subscription.make("sidebarSections", [organizationId], ([orgId]) =>
			orgId === null
				? Stream.empty
				: Data.sectionsStream(OrganizationId.make(orgId), (sections) =>
						Message.UpdatedSections({ sections }),
					),
		),
		Subscription.make(
			"sidebarSectionChannels",
			[organizationId, currentUserId, JSON.stringify(model.sections.map((section) => section.id))],
			([orgId, userId, sectionIds]) =>
				scoped(orgId, userId, (org, user) =>
					Stream.mergeAll(
						[null, ...parseIds(sectionIds).map((id) => ChannelSectionId.make(id))].map(
							(sectionId) =>
								Data.sectionChannelsStream(org, user, sectionId, (channels) =>
									Message.UpdatedSectionChannels({
										sectionKey: sectionId ?? "default",
										channels,
									}),
								),
						),
						{ concurrency: "unbounded" },
					),
				),
		),
		Subscription.make("sidebarFavorites", [organizationId, currentUserId], ([orgId, userId]) =>
			scoped(orgId, userId, (org, user) =>
				Data.favoritesStream(org, user, (channels) => Message.UpdatedFavorites({ channels })),
			),
		),
		Subscription.make("sidebarChannelCustomers", [organizationId], ([orgId]) =>
			orgId === null
				? Stream.empty
				: Data.channelCustomersStream(OrganizationId.make(orgId), (customers) =>
						Message.UpdatedChannelCustomers({ customers }),
					),
		),
		Subscription.make("sidebarDmChannelIds", [organizationId, currentUserId], ([orgId, userId]) =>
			scoped(orgId, userId, (org, user) =>
				Data.dmChannelIdsStream(org, user, (channelIds) =>
					Message.UpdatedDmChannelIds({ channelIds }),
				),
			),
		),
		Subscription.make(
			"sidebarDmChannels",
			[currentUserId, JSON.stringify(dmDetailIds(model))],
			([userId, channelIds]) =>
				userId === null
					? Stream.empty
					: People.dmChannelsStream(
							parseIds(channelIds).map((id) => ChannelId.make(id)),
							UserId.make(userId),
							(channelId, channel) => Message.UpdatedDmChannel({ channelId, channel }),
						),
		),
		Subscription.make("sidebarConnectMounts", [organizationId], ([orgId]) =>
			orgId === null
				? Stream.empty
				: Stream.mergeAll(
						[
							People.connectMountsStream<Message>((mounts) =>
								Message.UpdatedConnectMounts({ mounts }),
							),
							People.organizationsStream<Message>((organizations) =>
								Message.UpdatedOrganizations({ organizations }),
							),
							People.syncedChannelsStream<Message>((synced) =>
								Message.UpdatedSyncedChannels({ synced }),
							),
						],
						{ concurrency: "unbounded" },
					),
		),
	]
}
