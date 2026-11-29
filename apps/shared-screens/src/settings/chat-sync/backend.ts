// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * What the chat sync pages ask of their host, every failure already in the page's words.
 * `backend-live.ts` builds it from `HazelRpc` (connections, links, inboxes) and the HTTP API client
 * (provider resources).
 */
import type {
	ChannelId,
	ExternalChannelId,
	OrganizationId,
	SyncChannelLinkId,
	SyncConnectionId,
} from "@hazel/schema"
import { Context, type Effect } from "effect"
import type {
	ChannelLink,
	ChatSyncList,
	CreateLinkFailure,
	ExternalChannel,
	LinkFailure,
	ListLinksFailure,
	SyncDirection,
	ChatSyncProvider,
	CommonReason,
	CreateConnectionFailure,
	DeleteConnectionFailure,
	EmailInbox,
	EmailInboxFailure,
	ResourceFailure,
	Workspace,
} from "./model"

export class ChatSyncBackend extends Context.Service<
	ChatSyncBackend,
	{
		/** The Slack and Discord connections, and each email inbox with its link. */
		readonly list: (organizationId: OrganizationId) => Effect.Effect<ChatSyncList, CommonReason>
		/** Discord: every server the bot is in; Slack: the one installed workspace. */
		readonly listWorkspaces: (
			organizationId: OrganizationId,
			provider: ChatSyncProvider,
		) => Effect.Effect<ReadonlyArray<Workspace>, ResourceFailure>
		readonly createConnection: (payload: {
			readonly organizationId: OrganizationId
			readonly provider: ChatSyncProvider
			readonly externalWorkspaceId: string
			readonly externalWorkspaceName: string
		}) => Effect.Effect<void, CreateConnectionFailure>
		/** A connection or an inbox (an inbox is its connection). */
		readonly deleteConnection: (
			organizationId: OrganizationId,
			syncConnectionId: SyncConnectionId,
		) => Effect.Effect<void, DeleteConnectionFailure>
		readonly createEmailInbox: (payload: {
			readonly organizationId: OrganizationId
			readonly displayName: string
			readonly supportAddress: string | null
			readonly hazelChannelId: ChannelId
		}) => Effect.Effect<EmailInbox, EmailInboxFailure>
		readonly updateEmailInbox: (payload: {
			readonly organizationId: OrganizationId
			readonly syncConnectionId: SyncConnectionId
			readonly displayName: string
			readonly supportAddress: string | null
		}) => Effect.Effect<void, EmailInboxFailure>
		/** The channels of a connection's workspace, A to Z (Slack: only while it is still installed there). */
		readonly listExternalChannels: (
			organizationId: OrganizationId,
			provider: ChatSyncProvider,
			workspaceId: string,
		) => Effect.Effect<ReadonlyArray<ExternalChannel>, ResourceFailure>
		readonly listChannelLinks: (
			organizationId: OrganizationId,
			syncConnectionId: SyncConnectionId,
		) => Effect.Effect<ReadonlyArray<ChannelLink>, ListLinksFailure>
		readonly createChannelLink: (payload: {
			readonly organizationId: OrganizationId
			readonly syncConnectionId: SyncConnectionId
			readonly hazelChannelId: ChannelId
			readonly externalChannelId: ExternalChannelId
			readonly externalChannelName: string
			readonly direction: SyncDirection
			/** The latest messages to import (0: none). */
			readonly historyLimit: number
		}) => Effect.Effect<void, CreateLinkFailure>
		/** Pauses or resumes a link (`isActive`), or changes its direction. */
		readonly updateChannelLink: (payload: {
			readonly organizationId: OrganizationId
			readonly syncChannelLinkId: SyncChannelLinkId
			readonly change:
				| { readonly _tag: "Active"; readonly isActive: boolean }
				| { readonly _tag: "Direction"; readonly direction: SyncDirection }
		}) => Effect.Effect<void, LinkFailure>
		readonly deleteChannelLink: (
			organizationId: OrganizationId,
			syncChannelLinkId: SyncChannelLinkId,
		) => Effect.Effect<void, LinkFailure>
		/** Whether the URL carries a provider's OAuth return the migration wizard should resume. */
		readonly hasMigrationReturn: Effect.Effect<boolean>
		readonly copy: (text: string) => Effect.Effect<void, "CopyFailed">
	}
>()("hazel/chat-sync/Backend") {}
