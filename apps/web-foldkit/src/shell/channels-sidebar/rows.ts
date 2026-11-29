import {
	ChannelId,
	ChannelMemberId,
	ChannelSectionId,
	ConnectConversationId,
	OrganizationId,
	OrganizationMemberId,
	UserId,
} from "@hazel/schema"
import { ChannelMember, OrganizationMember } from "@hazel/domain/models"
import { Schema } from "effect"
import { getSharedChannelIds } from "~/lib/connect-shared-channels"

/** Schema-typed rows the chat sidebar keeps in its model, projected from the live queries. */

export const SidebarChannel = Schema.Struct({
	id: ChannelId,
	name: Schema.String,
	type: Schema.String,
	icon: Schema.NullOr(Schema.String),
	sectionId: Schema.NullOr(ChannelSectionId),
})
export type SidebarChannel = typeof SidebarChannel.Type

export const SidebarMember = Schema.Struct({
	id: ChannelMemberId,
	/** Muted for good; `mutedUntilMs` mutes until then. */
	isMuted: Schema.Boolean,
	mutedUntilMs: Schema.NullOr(Schema.Finite),
	/** What the member is notified of here; null is the channel type's default. */
	notificationLevel: Schema.NullOr(ChannelMember.NotificationLevel),
	isFavorite: Schema.Boolean,
	notificationCount: Schema.Finite,
})
export type SidebarMember = typeof SidebarMember.Type

export const ChannelEntry = Schema.Struct({ channel: SidebarChannel, member: SidebarMember })
export type ChannelEntry = typeof ChannelEntry.Type

/** A thread the user joined, listed under its parent channel (Discord's sidebar threads). */
export const SidebarThread = Schema.Struct({
	id: ChannelId,
	name: Schema.String,
	parentChannelId: ChannelId,
	createdAtMs: Schema.Finite,
	notificationCount: Schema.Finite,
})
export type SidebarThread = typeof SidebarThread.Type

/** A channel linked to a customer (`channel_customers`): the sidebar lists it under Customers. */
export const ChannelCustomer = Schema.Struct({
	channelId: ChannelId,
	accountName: Schema.String,
	accountLogoUrl: Schema.NullOr(Schema.String),
})
export type ChannelCustomer = typeof ChannelCustomer.Type

/** The customer a row shows in place of its `#`: its logo, else its initial. */
export interface RowCustomer {
	readonly name: string
	readonly logoUrl: string | null
}

export const Section = Schema.Struct({ id: ChannelSectionId, name: Schema.String })
export type Section = typeof Section.Type

export const Membership = Schema.Struct({
	id: OrganizationMemberId,
	role: OrganizationMember.OrganizationRole,
})
export type Membership = typeof Membership.Type

export const DmMember = Schema.Struct({
	userId: UserId,
	firstName: Schema.String,
	lastName: Schema.String,
	avatarUrl: Schema.NullOr(Schema.String),
})
export type DmMember = typeof DmMember.Type

/** `useChannelWithCurrentUser`: the channel, every member with its user, and the signed-in member. */
export const DmChannel = Schema.Struct({
	id: ChannelId,
	type: Schema.String,
	members: Schema.Array(DmMember),
	currentUser: SidebarMember,
})
export type DmChannel = typeof DmChannel.Type

export const Presence = Schema.Struct({
	userId: UserId,
	status: Schema.NullOr(Schema.String),
	lastSeenMs: Schema.NullOr(Schema.Finite),
	statusEmoji: Schema.NullOr(Schema.String),
})
export type Presence = typeof Presence.Type

export const ConnectMount = Schema.Struct({
	channelId: ChannelId,
	conversationId: ConnectConversationId,
	organizationId: OrganizationId,
	isActive: Schema.Boolean,
	isDeleted: Schema.Boolean,
})
export type ConnectMount = typeof ConnectMount.Type

export const PartnerOrg = Schema.Struct({
	id: OrganizationId,
	name: Schema.String,
	logoUrl: Schema.NullOr(Schema.String),
})
export type PartnerOrg = typeof PartnerOrg.Type

/** A Hazel channel bridged to Slack or Discord by an active chat sync link. */
export const SyncedChannel = Schema.Struct({
	channelId: ChannelId,
	provider: Schema.Literals(["discord", "slack"]),
})
export type SyncedChannel = typeof SyncedChannel.Type

export const DiscoverableChannel = Schema.Struct({
	id: ChannelId,
	name: Schema.String,
	icon: Schema.NullOr(Schema.String),
})
export type DiscoverableChannel = typeof DiscoverableChannel.Type

export const UnreadCount = Schema.Struct({ channelId: ChannelId, count: Schema.Finite })
export type UnreadCount = typeof UnreadCount.Type

/** A channel with messages the user has not read; `mutedUntilMs` hides it until then. */
export const UnreadChannel = Schema.Struct({
	channelId: ChannelId,
	mutedUntilMs: Schema.NullOr(Schema.Finite),
})
export type UnreadChannel = typeof UnreadChannel.Type

/** The user's own notification settings for a section (`notification_overrides`). */
export const SectionSetting = Schema.Struct({
	sectionId: ChannelSectionId,
	isMuted: Schema.Boolean,
	mutedUntilMs: Schema.NullOr(Schema.Finite),
	notificationLevel: Schema.NullOr(ChannelMember.NotificationLevel),
})
export type SectionSetting = typeof SectionSetting.Type

/** The user's own notification settings for the organization (`notification_overrides`). */
export const OrganizationSetting = Schema.Struct({
	isMuted: Schema.Boolean,
	mutedUntilMs: Schema.NullOr(Schema.Finite),
	notificationLevel: Schema.NullOr(ChannelMember.NotificationLevel),
})
export type OrganizationSetting = typeof OrganizationSetting.Type
