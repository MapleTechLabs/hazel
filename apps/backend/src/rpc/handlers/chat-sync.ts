/**
 * Chat sync configuration: connections and channel links. Runs in the org's `OrgObject`
 * (`rpc/routing.ts`), which owns both. Each change, inside its transaction, keeps the directory's
 * `chat_sync_index` current (the gateway routes by it) and re-projects the affected channels'
 * links to their `ChannelObject`s (`services/chat-sync/chat-sync-org.ts`).
 */
import {
	ChannelMemberRepo,
	ChannelRepo,
	ChatSyncChannelLinkRepo,
	ChatSyncConnectionRepo,
	IntegrationConnectionRepo,
	OrganizationMemberRepo,
} from "@hazel/backend-core"
import { Database, SQLite, schema } from "@hazel/db"
import {
	type ChannelId,
	ExternalChannelId,
	type OrganizationId,
	type SyncConnectionId,
	type UserId,
} from "@hazel/schema"
import { CurrentUser, InternalServerError, withRemapDbErrors } from "@hazel/domain"
import {
	ChatSyncChannelLinkExistsError,
	ChatSyncChannelLinkListResponse,
	ChatSyncChannelLinkNotFoundError,
	ChatSyncChannelLinkResponse,
	ChatSyncConnectionExistsError,
	ChatSyncIntegrationNotConnectedError,
	ChatSyncProviderUnavailableError,
	ChatSyncWorkspaceNotManagedError,
	ChatSyncConnectionListResponse,
	ChatSyncConnectionNotFoundError,
	ChatSyncConnectionResponse,
	ChatSyncMigrateResponse,
	ChatSyncRpcs,
	ChannelNotFoundError,
	CHAT_SYNC_MIGRATION_MAX_MESSAGES,
	ChatSyncEmailMailboxResponse,
	chatSyncHistorySince,
	EMAIL_CHAT_SYNC_PROVIDER,
	type EmailMailboxSettings,
} from "@hazel/domain/rpc"
import { Discord } from "@hazel/integrations"
import { Effect, Option, Schema } from "effect"
import { generateTransactionId } from "../../lib/create-transactionId"
import { ChannelMemberPolicy } from "../../policies/channel-member-policy"
import { IntegrationConnectionPolicy } from "../../policies/integration-connection-policy"
import { indexedLinkOwner, indexedLinkOwners } from "../../services/chat-sync/chat-sync-index"
import { indexChatSync, publishChatSyncLinks, threadLinksUnder } from "../../services/chat-sync/chat-sync-org"
import {
	type ChatSyncDirection,
	ChatSyncDeliveryEffects,
	ChatSyncHistoryEffects,
} from "../../services/chat-sync/chat-sync-effects"
import {
	normalizeChannelLinkSettings,
	toClientConnection,
	toClientLink,
} from "../../services/chat-sync/chat-sync-settings"
import { isChatSyncProviderId } from "../../services/chat-sync/provider"
import { chatSyncProviders } from "../../services/chat-sync/providers"
import { emailSettingsOf } from "../../services/chat-sync/providers/email/client"
import { isTokenRefused, managedGuilds } from "../../services/chat-sync/providers/discord/guilds"
import { newMailboxId } from "../../services/chat-sync/providers/email/definition"
import { EmailDomainsConfig, inboundAddressOf } from "../../services/email/config"
import { IntegrationTokenService } from "../../services/integration-token-service"
import { BotGatewayEffects } from "../../worker/objects/effects/bot-gateway-effects"
import { enqueueEffect } from "../../worker/objects/effects/registry"
import { syncChannelAccess } from "../../worker/objects/org/channel-access"
import { recordDiscordServers } from "../../worker/objects/org/discord-servers"

/** A provider channel's name as a Hazel channel's: trimmed, at most 80 characters, never empty. */
export const migratedChannelName = (name: string): string => name.trim().slice(0, 80) || "imported"

/**
 * `wanted`, or the first `wanted-2`, `wanted-3`, ... that `isTaken` lets through, kept within a
 * channel name's 80 characters.
 */
export const freeChannelName = (wanted: string, isTaken: (name: string) => boolean): string => {
	if (!isTaken(wanted)) return wanted
	for (let suffix = 2; ; suffix++) {
		const tail = `-${suffix}`
		const candidate = `${wanted.slice(0, 80 - tail.length)}${tail}`
		if (!isTaken(candidate)) return candidate
	}
}

export const ChatSyncRpcLive = ChatSyncRpcs.toLayer(
	Effect.gen(function* () {
		const db = yield* Database.Database
		const connectionRepo = yield* ChatSyncConnectionRepo
		const channelLinkRepo = yield* ChatSyncChannelLinkRepo
		const integrationConnectionRepo = yield* IntegrationConnectionRepo
		const integrationConnectionPolicy = yield* IntegrationConnectionPolicy
		const channelRepo = yield* ChannelRepo
		const channelMemberRepo = yield* ChannelMemberRepo
		const organizationMemberRepo = yield* OrganizationMemberRepo
		const channelMemberPolicy = yield* ChannelMemberPolicy
		const integrationTokens = yield* IntegrationTokenService
		const discordApi = yield* Discord.DiscordApiClient

		const addMember = (channelId: ChannelId, userId: UserId) =>
			channelMemberRepo.insert({
				channelId,
				userId,
				isHidden: false,
				isMuted: false,
				isFavorite: false,
				lastSeenMessageId: null,
				notificationCount: 0,
				joinedAt: new Date(),
				deletedAt: null,
			})

		/**
		 * Saves a link and starts it: the directory index, the channel's projection, the provider's
		 * preparation (Slack joins), and the history import when messages flow into Hazel.
		 */
		const insertLink = Effect.fn("ChatSyncRpc.insertLink")(function* (
			connection: {
				readonly id: SyncConnectionId
				readonly provider: string
				readonly externalWorkspaceId: string
				readonly organizationId: OrganizationId
			},
			input: {
				readonly hazelChannelId: ChannelId
				readonly externalChannelId: ExternalChannelId
				readonly externalChannelName: string | null
				readonly direction: ChatSyncDirection
				readonly settings: Record<string, unknown> | undefined
				readonly history: { readonly remaining: number; readonly since: number | null }
				/** A migration starts its imports itself, as one chain (`importHistory`'s `then`). */
				readonly startsImport?: boolean
			},
		) {
			const [link] = yield* channelLinkRepo.insert({
				syncConnectionId: connection.id,
				hazelChannelId: input.hazelChannelId,
				externalChannelId: input.externalChannelId,
				externalChannelName: input.externalChannelName,
				direction: input.direction,
				isActive: true,
				settings: normalizeChannelLinkSettings(input.settings),
				lastSyncedAt: null,
				deletedAt: null,
			})
			yield* indexChatSync(connection, { link: link!, deleted: false })
			yield* publishChatSyncLinks(link!.hazelChannelId)
			const target = {
				provider: connection.provider,
				externalWorkspaceId: connection.externalWorkspaceId,
				externalChannelId: link!.externalChannelId as ExternalChannelId,
			}
			yield* enqueueEffect(ChatSyncDeliveryEffects.prepareLink, { kind: "chat-sync" }, target)
			if (
				input.startsImport !== false &&
				input.history.remaining > 0 &&
				link!.direction !== "hazel_to_external"
			) {
				yield* enqueueEffect(
					ChatSyncHistoryEffects.importHistory,
					{ kind: "chat-sync" },
					{
						...target,
						remaining: input.history.remaining,
						cursor: null,
						since: input.history.since,
					},
				)
			}
			return link!
		})

		/**
		 * Requires that the org can sync a provider's workspace, asked before a transaction: a Discord
		 * server is one the org's connected Discord account manages, which Discord says. The other
		 * providers' workspaces are checked where they are saved.
		 */
		const requireSyncable = Effect.fn("ChatSyncRpc.requireSyncable")(function* (workspace: {
			readonly organizationId: OrganizationId
			readonly provider: string
			readonly externalWorkspaceId: string
		}) {
			const { organizationId, provider, externalWorkspaceId } = workspace
			yield* integrationConnectionPolicy.canInsert(organizationId)
			if (provider !== "discord") return
			const notConnected = new ChatSyncIntegrationNotConnectedError({ organizationId, provider })
			const integration = yield* integrationConnectionRepo.findOrgConnection(organizationId, "discord")
			if (Option.isNone(integration) || integration.value.status !== "active") {
				return yield* notConnected
			}
			// Logged by its kind and status: a refusal's message is Discord's own text.
			const unavailable = (error: { readonly _tag: string; readonly status?: number | undefined }) =>
				Effect.logWarning("Discord did not list an account's servers", {
					error: error._tag,
					status: error.status,
				}).pipe(Effect.andThen(new ChatSyncProviderUnavailableError({ provider })))
			const guilds = yield* integrationTokens.getValidToken(integration.value.id).pipe(
				Effect.flatMap(({ accessToken }) => managedGuilds(accessToken)),
				Effect.provideService(Discord.DiscordApiClient, discordApi),
				Effect.catchTags({
					// No usable token: the org has to connect Discord again.
					TokenNotFoundError: () => notConnected,
					ConnectionNotFoundError: () => notConnected,
					IntegrationEncryptionError: () => notConnected,
					KeyVersionNotFoundError: () => notConnected,
					TokenRefreshError: (error) =>
						error.transient === true ? unavailable(error) : notConnected,
					DiscordApiError: (error) => (isTokenRefused(error) ? notConnected : unavailable(error)),
					HttpClientError: unavailable,
					TimeoutError: unavailable,
				}),
			)
			if (!guilds.some((guild) => guild.id === externalWorkspaceId)) {
				return yield* new ChatSyncWorkspaceNotManagedError({ provider, externalWorkspaceId })
			}
			yield* recordDiscordServers([externalWorkspaceId])
		})

		/** `requireSyncable` for a saved connection's workspace; one that is gone passes. */
		const requireSyncableConnection = Effect.fn("ChatSyncRpc.requireSyncableConnection")(function* (
			syncConnectionId: SyncConnectionId,
		) {
			const connection = yield* connectionRepo.findById(syncConnectionId)
			if (Option.isSome(connection)) yield* requireSyncable(connection.value)
		})

		return {
			"chatSync.connection.create": (payload) =>
				Effect.gen(function* () {
					yield* requireSyncable(payload)
					return yield* db.transaction(
						Effect.gen(function* () {
							yield* integrationConnectionPolicy.canInsert(payload.organizationId)
							const currentUser = yield* CurrentUser.Context
							// A mailbox's id is its inbound address: only `chatSync.email.create` picks one.
							if (payload.provider === EMAIL_CHAT_SYNC_PROVIDER) {
								return yield* new ChatSyncIntegrationNotConnectedError({
									organizationId: payload.organizationId,
									provider: payload.provider,
								})
							}

							// A chat-sync provider needs the org's own connection to it; one whose
							// installs are per workspace (Slack) only to the workspace it installed in,
							// so no org can link (and read) a workspace it does not belong to.
							const integrationConnectionId = yield* Effect.gen(function* () {
								if (!isChatSyncProviderId(payload.provider)) {
									return payload.integrationConnectionId ?? null
								}
								const provider = payload.provider
								const notConnected = new ChatSyncIntegrationNotConnectedError({
									organizationId: payload.organizationId,
									provider,
								})
								if (provider === "email") return yield* notConnected
								const integration = yield* integrationConnectionRepo.findOrgConnection(
									payload.organizationId,
									provider,
								)
								if (Option.isNone(integration) || integration.value.status !== "active") {
									return yield* notConnected
								}
								if (
									chatSyncProviders[provider].workspaceIsInstall &&
									integration.value.externalAccountId !== payload.externalWorkspaceId
								) {
									return yield* notConnected
								}
								return integration.value.id
							})

							const existing = yield* connectionRepo.findByProviderAndWorkspace(
								payload.organizationId,
								payload.provider,
								payload.externalWorkspaceId,
							)
							if (Option.isSome(existing)) {
								return yield* new ChatSyncConnectionExistsError({
									organizationId: payload.organizationId,
									provider: payload.provider,
									externalWorkspaceId: payload.externalWorkspaceId,
								})
							}

							const [connection] = yield* connectionRepo.insert({
								organizationId: payload.organizationId,
								integrationConnectionId,
								provider: payload.provider,
								externalWorkspaceId: payload.externalWorkspaceId,
								externalWorkspaceName: payload.externalWorkspaceName ?? null,
								status: "active",
								settings: payload.settings ?? null,
								metadata: payload.metadata ?? null,
								errorMessage: null,
								lastSyncedAt: null,
								createdBy: currentUser.id,
								deletedAt: null,
							})
							yield* indexChatSync(connection!, { deleted: false })

							const txid = yield* generateTransactionId()
							return new ChatSyncConnectionResponse({
								data: toClientConnection(connection!),
								transactionId: txid,
							})
						}),
					)
				}).pipe(withRemapDbErrors("ChatSyncConnection", "create")),

			"chatSync.connection.list": ({ organizationId }) =>
				Effect.gen(function* () {
					yield* integrationConnectionPolicy.canSelect(organizationId)
					const data = yield* connectionRepo.findByOrganization(organizationId)
					return new ChatSyncConnectionListResponse({ data: data.map(toClientConnection) })
				}).pipe(withRemapDbErrors("ChatSyncConnection", "select")),

			"chatSync.connection.delete": ({ syncConnectionId }) =>
				db
					.transaction(
						Effect.gen(function* () {
							const connectionOption = yield* connectionRepo.findById(syncConnectionId)
							if (Option.isNone(connectionOption)) {
								return yield* new ChatSyncConnectionNotFoundError({
									syncConnectionId,
								})
							}
							const connection = connectionOption.value
							yield* integrationConnectionPolicy.canDelete(connection.organizationId)

							yield* connectionRepo.softDelete(syncConnectionId)
							const links = yield* channelLinkRepo.findBySyncConnection(syncConnectionId)
							yield* Effect.forEach(links, (link) => channelLinkRepo.softDelete(link.id), {
								discard: true,
							})
							yield* indexChatSync(connection, { deleted: true })
							yield* Effect.forEach(
								links,
								(link) =>
									indexChatSync(connection, { link, deleted: true }).pipe(
										Effect.andThen(publishChatSyncLinks(link.hazelChannelId)),
									),
								{ discard: true },
							)

							const txid = yield* generateTransactionId()
							return { transactionId: txid }
						}),
					)
					.pipe(withRemapDbErrors("ChatSyncConnection", "delete")),

			"chatSync.channelLink.create": (payload) =>
				requireSyncableConnection(payload.syncConnectionId).pipe(
					Effect.andThen(
						db.transaction(
							Effect.gen(function* () {
								const connectionOption = yield* connectionRepo.findById(
									payload.syncConnectionId,
								)
								if (Option.isNone(connectionOption)) {
									return yield* new ChatSyncConnectionNotFoundError({
										syncConnectionId: payload.syncConnectionId,
									})
								}
								const connection = connectionOption.value
								yield* integrationConnectionPolicy.canInsert(connection.organizationId)
								// A mailbox has its one link, made with it (`chatSync.email.create`).
								if (connection.provider === EMAIL_CHAT_SYNC_PROVIDER) {
									return yield* new ChatSyncConnectionNotFoundError({
										syncConnectionId: payload.syncConnectionId,
									})
								}

								// Only a live channel of the connection's own org (this OrgObject's), not a thread:
								// a thread syncs through its channel's link.
								const channel = yield* db.first(
									SQLite.from(schema.channelsTable)
										.select("id", "type")
										.where(($) => [
											$.id.eq(payload.hazelChannelId),
											$.organizationId.eq(connection.organizationId),
											$.deletedAt.isNull(),
										])
										.limit(1),
								)
								if (Option.isNone(channel) || channel.value.type === "thread") {
									return yield* new ChannelNotFoundError({
										channelId: payload.hazelChannelId,
									})
								}

								// Linked by who may add people: for a direct message, someone in it.
								yield* channelMemberPolicy.canCreate(channel.value.id)

								const existingHazel = yield* channelLinkRepo.findByHazelChannel(
									payload.syncConnectionId,
									payload.hazelChannelId,
								)
								if (Option.isSome(existingHazel)) {
									return yield* new ChatSyncChannelLinkExistsError({
										syncConnectionId: payload.syncConnectionId,
										hazelChannelId: payload.hazelChannelId,
										externalChannelId: payload.externalChannelId,
									})
								}

								const existingExternal = yield* channelLinkRepo.findByExternalChannel(
									payload.syncConnectionId,
									payload.externalChannelId,
								)
								// Another org syncs that channel already (first link wins): one install can
								// serve several orgs, and none may take another's channel.
								const owner = yield* indexedLinkOwner(
									connection.provider,
									connection.externalWorkspaceId,
									payload.externalChannelId,
								)
								if (
									Option.isSome(existingExternal) ||
									(Option.isSome(owner) && owner.value !== connection.organizationId)
								) {
									return yield* new ChatSyncChannelLinkExistsError({
										syncConnectionId: payload.syncConnectionId,
										hazelChannelId: payload.hazelChannelId,
										externalChannelId: payload.externalChannelId,
									})
								}

								const link = yield* insertLink(connection, {
									hazelChannelId: payload.hazelChannelId,
									externalChannelId: payload.externalChannelId,
									externalChannelName: payload.externalChannelName ?? null,
									direction: payload.direction ?? "both",
									settings: payload.settings,
									history: {
										remaining: Math.min(
											payload.historyLimit ?? 0,
											isChatSyncProviderId(connection.provider)
												? chatSyncProviders[connection.provider].history.maxMessages
												: 0,
										),
										since: null,
									},
								})

								const brandedLink = {
									...link,
									externalChannelId: link.externalChannelId as ExternalChannelId,
								}
								const txid = yield* generateTransactionId()
								return new ChatSyncChannelLinkResponse({
									data: toClientLink(brandedLink),
									transactionId: txid,
								})
							}),
						),
					),
					withRemapDbErrors("ChatSyncChannelLink", "create"),
				),

			"chatSync.migrate": (payload) =>
				Effect.gen(function* () {
					yield* requireSyncableConnection(payload.syncConnectionId)
					// Who syncs each channel already, read from the directory before the transaction:
					// a D1 round trip per channel would hold the org's transaction open meanwhile.
					const preview = yield* connectionRepo.findById(payload.syncConnectionId)
					const owners = Option.isSome(preview)
						? yield* indexedLinkOwners(
								preview.value.provider,
								preview.value.externalWorkspaceId,
								payload.channels.map((channel) => channel.externalChannelId),
							)
						: new Map<ExternalChannelId, OrganizationId>()
					return yield* db.transaction(
						Effect.gen(function* () {
							const connectionOption = yield* connectionRepo.findById(payload.syncConnectionId)
							if (
								Option.isNone(connectionOption) ||
								connectionOption.value.organizationId !== payload.organizationId ||
								// A mailbox has no channels to migrate.
								connectionOption.value.provider === EMAIL_CHAT_SYNC_PROVIDER
							) {
								return yield* new ChatSyncConnectionNotFoundError({
									syncConnectionId: payload.syncConnectionId,
								})
							}
							const connection = connectionOption.value
							yield* integrationConnectionPolicy.canInsert(connection.organizationId)
							const currentUser = yield* CurrentUser.Context
							yield* Effect.annotateCurrentSpan({
								"chat_sync.provider": connection.provider,
								"chat_sync.migration.channels": payload.channels.length,
								"chat_sync.migration.history": payload.history,
							})

							const budget =
								payload.history === "none" || !isChatSyncProviderId(connection.provider)
									? 0
									: CHAT_SYNC_MIGRATION_MAX_MESSAGES[connection.provider]
							const history = {
								remaining: budget,
								since: chatSyncHistorySince(payload.history, Date.now()),
							}
							const members = yield* organizationMemberRepo.findAllByOrganization(
								connection.organizationId,
							)
							const memberIds = new Set([currentUser.id, ...members.map((m) => m.userId)])

							// The org's live top-level public channels by name: a migrated channel
							// reuses one of its name (e.g. #general) instead of making a twin.
							const existingChannels = yield* db.run(
								SQLite.from(schema.channelsTable)
									.select("id", "name")
									.where(($) => [
										$.organizationId.eq(connection.organizationId),
										$.type.eq("public"),
										$.parentChannelId.isNull(),
										$.deletedAt.isNull(),
									]),
							)
							const channelByName = new Map(
								existingChannels.map((channel) => [channel.name.toLowerCase(), channel]),
							)
							const linkedHazelIds = new Set(
								(yield* channelLinkRepo.findBySyncConnection(connection.id)).map(
									(link) => link.hazelChannelId,
								),
							)

							const linked: Array<ChatSyncMigrateResponse["linked"][number]> = []
							const skipped: Array<ExternalChannelId> = []
							const takenElsewhere: Array<ExternalChannelId> = []
							const seen = new Set<string>()
							for (const channel of payload.channels) {
								if (seen.has(channel.externalChannelId)) continue
								seen.add(channel.externalChannelId)
								const existingExternal = yield* channelLinkRepo.findByExternalChannel(
									connection.id,
									channel.externalChannelId,
								)
								if (Option.isSome(existingExternal)) {
									skipped.push(channel.externalChannelId)
									continue
								}
								const owner = owners.get(channel.externalChannelId)
								if (owner !== undefined && owner !== connection.organizationId) {
									takenElsewhere.push(channel.externalChannelId)
									continue
								}

								const wanted = migratedChannelName(channel.externalChannelName)
								const reusable = channelByName.get(wanted.toLowerCase())
								// A new channel never doubles a name (Discord allows twins, and this
								// migration may have just made one): `general-2`, `general-3`, ...
								const name = freeChannelName(wanted, (candidate) =>
									channelByName.has(candidate.toLowerCase()),
								)
								const hazelChannel =
									reusable !== undefined && !linkedHazelIds.has(reusable.id)
										? { id: reusable.id, name: reusable.name, created: false }
										: yield* Effect.gen(function* () {
												const [created] = yield* channelRepo.insert({
													name,
													icon: null,
													type: "public",
													organizationId: connection.organizationId,
													parentChannelId: null,
													sectionId: null,
													deletedAt: null,
												})
												yield* Effect.forEach(
													memberIds,
													(userId) => addMember(created!.id, userId),
													{ discard: true },
												)
												yield* syncChannelAccess(created!.id, { grant: true })
												yield* enqueueEffect(
													BotGatewayEffects.channelEvent,
													{ kind: "bot-gateway" },
													{ eventType: "channel.create", channel: created! },
												)
												return { id: created!.id, name, created: true }
											})
								linkedHazelIds.add(hazelChannel.id)
								// Later picks see this channel (and its name) as taken.
								channelByName.set(hazelChannel.name.toLowerCase(), {
									id: hazelChannel.id,
									name: hazelChannel.name,
								})

								yield* insertLink(connection, {
									hazelChannelId: hazelChannel.id,
									externalChannelId: channel.externalChannelId,
									externalChannelName: channel.externalChannelName,
									direction: "both",
									settings: undefined,
									history,
									startsImport: false,
								})
								linked.push({
									externalChannelId: channel.externalChannelId,
									hazelChannelId: hazelChannel.id,
									hazelChannelName: hazelChannel.name,
									createdChannel: hazelChannel.created,
								})
							}

							// One import chain for the whole migration: each channel starts when the
							// previous one is done, within the provider's rate limit.
							const [first, ...rest] = linked.map((link) => link.externalChannelId)
							if (budget > 0 && first !== undefined) {
								yield* enqueueEffect(
									ChatSyncHistoryEffects.importHistory,
									{ kind: "chat-sync" },
									{
										provider: connection.provider,
										externalWorkspaceId: connection.externalWorkspaceId,
										externalChannelId: first,
										remaining: budget,
										cursor: null,
										since: history.since,
										then: rest,
										budget,
									},
								)
							}

							yield* Effect.annotateCurrentSpan({
								"chat_sync.migration.linked": linked.length,
								"chat_sync.migration.skipped": skipped.length,
								"chat_sync.migration.taken_elsewhere": takenElsewhere.length,
							})
							const txid = yield* generateTransactionId()
							return new ChatSyncMigrateResponse({
								linked,
								skipped,
								takenElsewhere,
								transactionId: txid,
							})
						}),
					)
				}).pipe(withRemapDbErrors("ChatSyncChannelLink", "create")),

			"chatSync.channelLink.list": ({ syncConnectionId }) =>
				Effect.gen(function* () {
					const connectionOption = yield* connectionRepo.findById(syncConnectionId)
					if (Option.isNone(connectionOption)) {
						return yield* new ChatSyncConnectionNotFoundError({
							syncConnectionId,
						})
					}
					const connection = connectionOption.value
					yield* integrationConnectionPolicy.canSelect(connection.organizationId)

					const links = yield* channelLinkRepo.findBySyncConnection(syncConnectionId)
					// A thread's link follows its channel's (direction, identity): only channels are listed.
					const threadLinks = yield* db.run(
						SQLite.from(schema.chatSyncChannelLinksTable, "link")
							.innerJoin(schema.channelsTable, "channel", (link, channel) =>
								channel.id.eq(link.hazelChannelId),
							)
							.select(($) => ({ id: $.id }))
							.where(($) => [
								$.syncConnectionId.eq(syncConnectionId),
								$.channel.type.eq("thread"),
							]),
					)
					const threadLinkIds = new Set(threadLinks.map((link) => link.id))
					const data = links.filter((link) => !threadLinkIds.has(link.id))
					return new ChatSyncChannelLinkListResponse({ data: data.map(toClientLink) })
				}).pipe(withRemapDbErrors("ChatSyncChannelLink", "select")),

			"chatSync.channelLink.delete": ({ syncChannelLinkId }) =>
				db
					.transaction(
						Effect.gen(function* () {
							const linkOption = yield* channelLinkRepo.findById(syncChannelLinkId)
							if (Option.isNone(linkOption)) {
								return yield* new ChatSyncChannelLinkNotFoundError({
									syncChannelLinkId,
								})
							}
							const link = linkOption.value

							const connectionOption = yield* connectionRepo.findById(link.syncConnectionId)
							if (Option.isNone(connectionOption)) {
								return yield* new InternalServerError({
									message: "Sync connection not found for channel link",
									detail: `syncConnectionId=${link.syncConnectionId}`,
								})
							}
							yield* integrationConnectionPolicy.canDelete(
								connectionOption.value.organizationId,
							)

							// Its threads' links go with it: relinked later, the channel starts their threads anew.
							const threads = yield* threadLinksUnder(link)
							yield* Effect.forEach(
								threads,
								(thread) =>
									channelLinkRepo.softDelete(thread.id).pipe(
										Effect.andThen(
											indexChatSync(connectionOption.value, {
												link: thread,
												deleted: true,
											}),
										),
									),
								{ discard: true },
							)
							yield* channelLinkRepo.softDelete(syncChannelLinkId)
							yield* indexChatSync(connectionOption.value, { link, deleted: true })
							yield* publishChatSyncLinks(link.hazelChannelId)
							yield* Effect.forEach(
								threads,
								(thread) => publishChatSyncLinks(thread.hazelChannelId),
								{
									discard: true,
								},
							)
							const txid = yield* generateTransactionId()
							return { transactionId: txid }
						}),
					)
					.pipe(withRemapDbErrors("ChatSyncChannelLink", "delete")),
			"chatSync.channelLink.update": ({ syncChannelLinkId, direction, isActive }) =>
				db
					.transaction(
						Effect.gen(function* () {
							const linkOption = yield* channelLinkRepo.findById(syncChannelLinkId)
							if (Option.isNone(linkOption)) {
								return yield* new ChatSyncChannelLinkNotFoundError({
									syncChannelLinkId,
								})
							}
							const link = linkOption.value

							const connectionOption = yield* connectionRepo.findById(link.syncConnectionId)
							if (Option.isNone(connectionOption)) {
								return yield* new InternalServerError({
									message: "Sync connection not found for channel link",
									detail: `syncConnectionId=${link.syncConnectionId}`,
								})
							}
							yield* integrationConnectionPolicy.canUpdate(
								connectionOption.value.organizationId,
							)

							if (direction !== undefined) {
								yield* channelLinkRepo.updateDirection(syncChannelLinkId, direction)
							}
							if (isActive !== undefined) {
								yield* channelLinkRepo.setActive(syncChannelLinkId, isActive)
							}

							const updatedOption = yield* channelLinkRepo.findById(syncChannelLinkId)
							if (Option.isNone(updatedOption)) {
								return yield* new ChatSyncChannelLinkNotFoundError({
									syncChannelLinkId,
								})
							}
							yield* publishChatSyncLinks(link.hazelChannelId)

							const txid = yield* generateTransactionId()
							return new ChatSyncChannelLinkResponse({
								data: toClientLink(updatedOption.value),
								transactionId: txid,
							})
						}),
					)
					.pipe(withRemapDbErrors("ChatSyncChannelLink", "update")),

			"chatSync.email.create": (payload) =>
				Effect.gen(function* () {
					// Invariant: a missing or malformed setting is a misconfigured deploy, so a defect.
					const domains = yield* EmailDomainsConfig.pipe(Effect.orDie)
					return yield* db.transaction(
						Effect.gen(function* () {
							yield* integrationConnectionPolicy.canInsert(payload.organizationId)
							const currentUser = yield* CurrentUser.Context
							// A live public or private channel of this org: mail lands at its top level.
							const channel = yield* db.first(
								SQLite.from(schema.channelsTable)
									.select("id", "type")
									.where(($) => [
										$.id.eq(payload.hazelChannelId),
										$.organizationId.eq(payload.organizationId),
										$.deletedAt.isNull(),
									])
									.limit(1),
							)
							if (
								Option.isNone(channel) ||
								(channel.value.type !== "public" && channel.value.type !== "private")
							) {
								return yield* new ChannelNotFoundError({ channelId: payload.hazelChannelId })
							}

							const mailboxId = newMailboxId()
							const inboundAddress = inboundAddressOf(domains, mailboxId)
							const displayName = payload.displayName
							const [connection] = yield* connectionRepo.insert({
								organizationId: payload.organizationId,
								integrationConnectionId: null,
								provider: EMAIL_CHAT_SYNC_PROVIDER,
								externalWorkspaceId: mailboxId,
								externalWorkspaceName: displayName,
								status: "active",
								settings: null,
								metadata: { inboundAddress },
								errorMessage: null,
								lastSyncedAt: null,
								createdBy: currentUser.id,
								deletedAt: null,
							})
							yield* indexChatSync(connection!, { deleted: false })
							const email: EmailMailboxSettings = {
								displayName,
								replyTo: payload.supportAddress?.toLowerCase() ?? null,
							}
							const link = yield* insertLink(connection!, {
								hazelChannelId: payload.hazelChannelId,
								externalChannelId: ExternalChannelId.make(mailboxId),
								externalChannelName: inboundAddress,
								direction: "both",
								settings: { email },
								history: { remaining: 0, since: null },
							})
							yield* Effect.annotateCurrentSpan({
								"chat_sync.provider": EMAIL_CHAT_SYNC_PROVIDER,
							})
							return new ChatSyncEmailMailboxResponse({
								connection: toClientConnection(connection!),
								link: toClientLink({
									...link,
									externalChannelId: link.externalChannelId as ExternalChannelId,
								}),
								inboundAddress,
								transactionId: yield* generateTransactionId(),
							})
						}),
					)
				}).pipe(withRemapDbErrors("ChatSyncConnection", "create")),

			"chatSync.email.update": (payload) =>
				db
					.transaction(
						Effect.gen(function* () {
							const connectionOption = yield* connectionRepo.findById(payload.syncConnectionId)
							if (
								Option.isNone(connectionOption) ||
								connectionOption.value.organizationId !== payload.organizationId ||
								connectionOption.value.provider !== EMAIL_CHAT_SYNC_PROVIDER
							) {
								return yield* new ChatSyncConnectionNotFoundError({
									syncConnectionId: payload.syncConnectionId,
								})
							}
							yield* integrationConnectionPolicy.canUpdate(payload.organizationId)
							const links = yield* channelLinkRepo.findBySyncConnection(
								payload.syncConnectionId,
							)
							// The mailbox's own link (its threads' links carry no settings of their own).
							const link = links.find(
								(entry) =>
									entry.externalChannelId === connectionOption.value.externalWorkspaceId,
							)
							if (link === undefined) {
								return yield* new ChatSyncConnectionNotFoundError({
									syncConnectionId: payload.syncConnectionId,
								})
							}
							const held = emailSettingsOf(link.settings)
							const email: EmailMailboxSettings = {
								displayName: payload.displayName ?? held.displayName,
								replyTo:
									payload.supportAddress === undefined
										? held.replyTo
										: (payload.supportAddress?.toLowerCase() ?? null),
							}
							const now = new Date()
							const [connection] = yield* db.run(
								SQLite.update(schema.chatSyncConnectionsTable)
									.set({ externalWorkspaceName: email.displayName, updatedAt: now })
									.where(($) => [$.id.eq(payload.syncConnectionId)])
									.returning(),
							)
							const [updatedLink] = yield* db.run(
								SQLite.update(schema.chatSyncChannelLinksTable)
									.set({ settings: { ...link.settings, email }, updatedAt: now })
									.where(($) => [$.id.eq(link.id)])
									.returning(),
							)
							// The channel and its conversations' threads read the mailbox's settings.
							yield* publishChatSyncLinks(link.hazelChannelId)
							const metadata = Schema.decodeUnknownOption(
								Schema.Struct({ inboundAddress: Schema.String }),
							)(connection!.metadata)
							return new ChatSyncEmailMailboxResponse({
								connection: toClientConnection(connection!),
								link: toClientLink({
									...updatedLink!,
									externalChannelId: updatedLink!.externalChannelId as ExternalChannelId,
								}),
								inboundAddress: Option.match(metadata, {
									onNone: () => link.externalChannelName ?? "",
									onSome: (value) => value.inboundAddress,
								}),
								transactionId: yield* generateTransactionId(),
							})
						}),
					)
					.pipe(withRemapDbErrors("ChatSyncConnection", "update")),
		}
	}),
)
