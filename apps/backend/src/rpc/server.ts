import {
	AssistantRpcs,
	AttachmentRpcs,
	BotRpcs,
	ChannelMemberRpcs,
	ChannelRpcs,
	ChannelSectionRpcs,
	UserGroupRpcs,
	ChatSyncRpcs,
	ChannelWebhookRpcs,
	ConnectShareRpcs,
	CustomEmojiRpcs,
	CustomerAdminRpcs,
	CustomerChatRpcs,
	CustomerSlaRpcs,
	CustomerDirectoryRpcs,
	CustomerQueueRpcs,
	CustomerReadRpcs,
	InvitationRpcs,
	GitHubSubscriptionRpcs,
	IntegrationRequestRpcs,
	RssSubscriptionRpcs,
	MessageReactionRpcs,
	MessageRpcs,
	NotificationRpcs,
	OrganizationExportRpcs,
	OrganizationMemberRpcs,
	OrganizationRpcs,
	PinnedMessageRpcs,
	PushDeviceRpcs,
	TypingIndicatorRpcs,
	UserPresenceStatusRpcs,
	UserRpcs,
	VoiceRpcs,
} from "@hazel/domain/rpc"
import { validateRpcGroupScopes } from "@hazel/domain/scopes"
import { Layer } from "effect"
import { AssistantRpcLive } from "./handlers/assistant"
import { AttachmentRpcLive } from "./handlers/attachments"
import { BotRpcLive } from "./handlers/bots"
import { ChannelMemberRpcLive } from "./handlers/channel-members"
import { ChannelSectionRpcLive } from "./handlers/channel-sections"
import { UserGroupRpcLive } from "./handlers/user-groups"
import { ChatSyncRpcLive } from "./handlers/chat-sync"
import { ChannelWebhookRpcLive } from "./handlers/channel-webhooks"
import { ChannelRpcLive } from "./handlers/channels"
import { ConnectShareRpcLive } from "./handlers/connect-shares"
import { CustomEmojiRpcLive } from "./handlers/custom-emojis"
import { CustomerChatRpcLive } from "./handlers/customer-chat"
import { CustomerDirectoryRpcLive } from "./handlers/customer-organizations"
import { CustomerSlaRpcLive } from "./handlers/customer-sla"
import { CustomerAdminRpcLive, CustomerQueueRpcLive, CustomerReadRpcLive } from "./handlers/customers"
import { InvitationRpcLive } from "./handlers/invitations"
import { GitHubSubscriptionRpcLive } from "./handlers/github-subscriptions"
import { IntegrationRequestRpcLive } from "./handlers/integration-requests"
import { RssSubscriptionRpcLive } from "./handlers/rss-subscriptions"
import { MessageReactionRpcLive } from "./handlers/message-reactions"
import { MessageRpcLive } from "./handlers/messages"
import { NotificationRpcLive } from "./handlers/notifications"
import { OrganizationExportRpcLive } from "./handlers/organization-exports"
import { OrganizationMemberRpcLive } from "./handlers/organization-members"
import { OrganizationRpcLive } from "./handlers/organizations"
import { PinnedMessageRpcLive } from "./handlers/pinned-messages"
import { PushDeviceRpcLive } from "./handlers/push-devices"
import { TypingIndicatorRpcLive } from "./handlers/typing-indicators"
import { UserPresenceStatusRpcLive } from "./handlers/user-presence-status"
import { UserRpcLive } from "./handlers/users"
import { VoiceRpcLive } from "./handlers/voice"
import { ScopeInjectionMiddleware } from "@hazel/domain/rpc"

/**
 * RPC Server Configuration
 *
 * This file sets up the Effect RPC server with all RPC groups and their handlers.
 *
 * Architecture:
 * 1. Define RPC groups (in ./groups/*.ts) - API schema definitions
 * 2. Implement handlers (in ./handlers/*.ts) - Business logic
 * 3. Combine into server layer (here) - Server setup
 * 4. Add HTTP protocol (in worker/http.ts) - Transport layer
 *
 */

const BaseRpcs = MessageRpcs.merge(
	MessageReactionRpcs,
	NotificationRpcs,
	IntegrationRequestRpcs,
	TypingIndicatorRpcs,
	PinnedMessageRpcs,
	OrganizationRpcs,
	OrganizationMemberRpcs,
	UserRpcs,
	UserPresenceStatusRpcs,
	PushDeviceRpcs,
).merge(
	ChannelRpcs,
	ChannelMemberRpcs,
	ChannelSectionRpcs,
	UserGroupRpcs,
	ChannelWebhookRpcs,
	ConnectShareRpcs,
	GitHubSubscriptionRpcs,
	RssSubscriptionRpcs,
	AttachmentRpcs,
	BotRpcs,
	CustomEmojiRpcs,
	InvitationRpcs,
	OrganizationExportRpcs,
	VoiceRpcs,
)

export const AllRpcs = BaseRpcs.merge(
	ChatSyncRpcs,
	CustomerReadRpcs,
	CustomerQueueRpcs,
	CustomerAdminRpcs,
	CustomerSlaRpcs,
	CustomerDirectoryRpcs,
	CustomerChatRpcs,
	AssistantRpcs,
).middleware(ScopeInjectionMiddleware)

// Startup validation: ensure all RPCs have RequiredScopes annotations
const rpcGroups = [
	["MessageRpcs", MessageRpcs],
	["MessageReactionRpcs", MessageReactionRpcs],
	["NotificationRpcs", NotificationRpcs],
	["IntegrationRequestRpcs", IntegrationRequestRpcs],
	["TypingIndicatorRpcs", TypingIndicatorRpcs],
	["PinnedMessageRpcs", PinnedMessageRpcs],
	["OrganizationRpcs", OrganizationRpcs],
	["OrganizationMemberRpcs", OrganizationMemberRpcs],
	["UserRpcs", UserRpcs],
	["UserPresenceStatusRpcs", UserPresenceStatusRpcs],
	["PushDeviceRpcs", PushDeviceRpcs],
	["ChannelRpcs", ChannelRpcs],
	["ChannelMemberRpcs", ChannelMemberRpcs],
	["ChannelSectionRpcs", ChannelSectionRpcs],
	["UserGroupRpcs", UserGroupRpcs],
	["ChannelWebhookRpcs", ChannelWebhookRpcs],
	["ConnectShareRpcs", ConnectShareRpcs],
	["GitHubSubscriptionRpcs", GitHubSubscriptionRpcs],
	["RssSubscriptionRpcs", RssSubscriptionRpcs],
	["AttachmentRpcs", AttachmentRpcs],
	["BotRpcs", BotRpcs],
	["CustomEmojiRpcs", CustomEmojiRpcs],
	["InvitationRpcs", InvitationRpcs],
	["OrganizationExportRpcs", OrganizationExportRpcs],
	["ChatSyncRpcs", ChatSyncRpcs],
	["CustomerReadRpcs", CustomerReadRpcs],
	["CustomerQueueRpcs", CustomerQueueRpcs],
	["CustomerAdminRpcs", CustomerAdminRpcs],
	["CustomerSlaRpcs", CustomerSlaRpcs],
	["CustomerDirectoryRpcs", CustomerDirectoryRpcs],
	["CustomerChatRpcs", CustomerChatRpcs],
	["AssistantRpcs", AssistantRpcs],
	["VoiceRpcs", VoiceRpcs],
] as const

for (const [name, group] of rpcGroups) {
	const result = validateRpcGroupScopes(group.requests, name)
	if (!result.valid) {
		throw new Error(
			`[RPC Scope Validation] Missing RequiredScopes annotation on: ${result.missing.join(", ")}`,
		)
	}
}

/**
 * Every group's handlers, without the api middleware: what the objects and the api Worker's
 * directory path run in process (`./dispatch.ts`). Still requires the app services. The
 * handlers behind the middleware (`RpcServerLive`) are in `app.ts`, which only the api Worker's
 * HTTP side reaches: the auth middleware brings Hazel's sign-in.
 */
export const RpcHandlersLive = Layer.empty
	.pipe(
		Layer.provideMerge(MessageRpcLive),
		Layer.provideMerge(MessageReactionRpcLive),
		Layer.provideMerge(NotificationRpcLive),
		Layer.provideMerge(IntegrationRequestRpcLive),
		Layer.provideMerge(TypingIndicatorRpcLive),
		Layer.provideMerge(PinnedMessageRpcLive),
		Layer.provideMerge(OrganizationRpcLive),
		Layer.provideMerge(OrganizationMemberRpcLive),
		Layer.provideMerge(UserRpcLive),
		Layer.provideMerge(UserPresenceStatusRpcLive),
		Layer.provideMerge(PushDeviceRpcLive),
		Layer.provideMerge(VoiceRpcLive),
	)
	.pipe(
		Layer.provideMerge(ChannelRpcLive),
		Layer.provideMerge(ChannelMemberRpcLive),
		Layer.provideMerge(ChannelSectionRpcLive),
		Layer.provideMerge(ChatSyncRpcLive),
		Layer.provideMerge(ChannelWebhookRpcLive),
		Layer.provideMerge(ConnectShareRpcLive),
		Layer.provideMerge(GitHubSubscriptionRpcLive),
		Layer.provideMerge(RssSubscriptionRpcLive),
		Layer.provideMerge(AttachmentRpcLive),
		Layer.provideMerge(BotRpcLive),
		Layer.provideMerge(CustomEmojiRpcLive),
		Layer.provideMerge(InvitationRpcLive),
		Layer.provideMerge(OrganizationExportRpcLive),
		Layer.provideMerge(CustomerReadRpcLive),
		Layer.provideMerge(CustomerQueueRpcLive),
		Layer.provideMerge(CustomerAdminRpcLive),
		Layer.provideMerge(CustomerSlaRpcLive),
		Layer.provideMerge(CustomerDirectoryRpcLive),
		Layer.provideMerge(CustomerChatRpcLive),
		Layer.provideMerge(AssistantRpcLive),
	)
	.pipe(Layer.provideMerge(UserGroupRpcLive))
