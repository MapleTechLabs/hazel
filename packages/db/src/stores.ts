/**
 * The tables each store holds (see `infra/durable-object-sync-plan.md` §1). A projection table
 * (a read-only copy written through its owner's outbox) appears in its owner's store and in each
 * store it is projected into, with the same schema.
 */
import * as schema from "./tables"

export type StoreName = "directory" | "org" | "channel" | "user" | "customers"

/** D1, global: identities, auth, bots, invitations and the routing indexes. */
export const directoryTables = [
	schema.usersTable,
	schema.authCredentialsTable,
	schema.authIdentifiersTable,
	schema.authSessionsTable,
	schema.authPendingTable,
	schema.authPasskeyCredentialsTable,
	schema.authPasskeyFlowsTable,
	schema.authOAuthFlowsTable,
	schema.authOAuthLoginsTable,
	schema.authOAuthIdentitiesTable,
	schema.authOAuthRegistrationsTable,
	schema.yieldedBrowserLoginTable,
	schema.botsTable,
	schema.botCommandsTable,
	schema.organizationInvitationsTable,
	schema.connectInvitesTable,
	schema.orgIndexTable,
	schema.membershipIndexTable,
	schema.channelIndexTable,
	schema.webhookIndexTable,
	schema.integrationIndexTable,
	schema.chatSyncIndexTable,
	schema.chatSyncInstallationsTable,
	schema.emailThreadsTable,
	schema.emailThreadMessagesTable,
	schema.pushDeviceTokensTable,
	schema.agentClientsTable,
	schema.agentGrantsTable,
	schema.agentTokensTable,
	schema.agentAuthCodesTable,
	schema.oauthBrokerRoutesTable,
] as const

/** `OrgObject`, one per organization. */
export const orgTables = [
	schema.organizationsTable,
	schema.organizationMembersTable,
	schema.channelsTable,
	schema.channelMembersTable,
	// Unread state: each channel's newest message, each member's read position
	// (`worker/objects/org/channel-activity.ts`).
	schema.channelActivityTable,
	schema.channelReadStateTable,
	// A member's organization and section notification settings.
	schema.notificationOverridesTable,
	schema.channelSectionsTable,
	// Mentionable groups of members (`@[group:…]`), and who is in each.
	schema.userGroupsTable,
	schema.userGroupMembersTable,
	schema.channelAccessTable,
	schema.customEmojisTable,
	schema.botInstallationsTable,
	schema.botInstallGrantsTable,
	schema.integrationConnectionsTable,
	schema.integrationTokensTable,
	schema.integrationRequestsTable,
	schema.chatSyncConnectionsTable,
	schema.chatSyncChannelLinksTable,
	// Not synced: external authors per channel, evidence for suggested customer links.
	schema.chatSyncChannelAuthorsTable,
	schema.channelWebhooksTable,
	schema.githubSubscriptionsTable,
	schema.rssSubscriptionsTable,
	schema.rssPostedItemsTable,
	schema.connectConversationsTable,
	schema.connectConversationChannelsTable,
	schema.connectParticipantsTable,
	// Projections: members and Connect participants, their presence, the installed bots.
	schema.usersTable,
	schema.userPresenceStatusTable,
	schema.botsTable,
	schema.botCommandsTable,
	// Projection from the `CustomersObject`: each linked channel's customer.
	schema.channelCustomersTable,
	// Who writes in the linked channels: customer, team, bot (`docs/customers/author-side.md`).
	schema.customerChatAuthorsTable,
	// The AI panel's threads and items; its followers are not synced (`docs/assistant.md`).
	schema.assistantThreadsTable,
	schema.assistantItemsTable,
	schema.assistantFollowersTable,
	// Data exports and where each build stands (`worker/objects/org/exports.ts`).
	schema.organizationExportsTable,
	// Projection from each `ChannelObject`: who is in the channel's voice call.
	schema.voiceParticipantsTable,
] as const

/** `ChannelObject`, one per channel (threads too). */
export const channelTables = [
	schema.messagesTable,
	schema.messageReactionsTable,
	schema.pinnedMessagesTable,
	schema.attachmentsTable,
	schema.chatSyncMessageLinksTable,
	schema.chatSyncEventReceiptsTable,
	schema.typingIndicatorsTable,
	schema.messageAgentMarksTable,
	// Synced: the channel's calls, each with its card message.
	schema.voiceCallsTable,
	// Not synced: who is in the channel's voice call (`worker/objects/channel/voice.ts`).
	schema.voiceSessionsTable,
	// Projections from the `OrgObject`.
	schema.channelViewersTable,
	schema.channelBotsTable,
] as const

/** `UserObject`, one per user. */
export const userTables = [
	schema.notificationsTable,
	schema.userPresenceStatusTable,
	schema.userOrganizationsTable,
	schema.userPresenceSettingsTable,
	// Not synced: the push devices, the live presence sessions.
	schema.pushDevicesTable,
	schema.presenceSessionsTable,
] as const

/**
 * `CustomersObject`, one per organization (`docs/customers/tech-design.md`): customer accounts,
 * their billing and usage, signals and data sources.
 */
export const customersTables = [
	schema.customerAccountsTable,
	schema.customerContactsTable,
	schema.customerExternalRefsTable,
	schema.customerSubscriptionsTable,
	schema.customerInvoicesTable,
	schema.customerActivityDailyTable,
	schema.customerMetricDefinitionsTable,
	schema.customerMetricDailyTable,
	schema.customerOrgDailyTable,
	schema.customerEventsTable,
	schema.customerMrrMovementsTable,
	schema.customerSignalRulesTable,
	schema.customerSignalsTable,
	schema.customerSettingsTable,
	schema.customerSlaPoliciesTable,
	schema.customerNotesTable,
	schema.customerSavedViewsTable,
	schema.customerViewLayoutsTable,
	schema.customerConnectionsTable,
	schema.customerConnectionSecretsTable,
	schema.customerSyncRunsTable,
	schema.customerUnmatchedRecordsTable,
	schema.customerIgnoreRulesTable,
	schema.customerChannelLinksTable,
	schema.customerChannelSuggestionsTable,
	schema.customerIssuesTable,
	schema.customerIssueMessagesTable,
	schema.customerIssueSlasTable,
	schema.customerFeatureFlagsTable,
	schema.customerImpersonatorsTable,
	schema.customerImpersonationsTable,
	schema.customerChatParticipantsTable,
	schema.customerEnrichmentsTable,
	// Projection from the `OrgObject`.
	schema.customerMembersTable,
] as const

export const storeTables = {
	directory: directoryTables,
	org: orgTables,
	channel: channelTables,
	user: userTables,
	customers: customersTables,
} as const satisfies Record<StoreName, ReadonlyArray<unknown>>

export const storeNames: ReadonlyArray<StoreName> = ["directory", "org", "channel", "user", "customers"]
