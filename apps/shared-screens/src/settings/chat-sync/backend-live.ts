/**
 * Chat sync's hosts on the app's clients: `ChatSyncBackend` for the settings pages and
 * `ChatMigrationBackend` for the migration wizard, over `HazelRpc`, the HTTP API client
 * (`HazelApiClient`, the providers' resources), `Clipboard` and `AppRequests` (an OAuth redirect leaves the app).
 * Every host that has those runs them: the web, the phone.
 */
import { HazelApiClient, HazelRpc } from "@hazel/client-data"
import { Clipboard } from "@hazel/client-data/platform"
import { IntegrationResourceError } from "@hazel/domain/http"
import type { ChatSyncChannelLink, ChatSyncConnection } from "@hazel/domain/models"
import { EMAIL_CHAT_SYNC_PROVIDER, EmailMailboxMetadata, EmailMailboxSettings } from "@hazel/domain/rpc"
import type { OrganizationId } from "@hazel/schema"
import { Effect, Layer, Match, Option, Predicate, Schema } from "effect"
import { AppRequest, AppRequests } from "../../app/requests"
import { ChatMigrationBackend, type ListFailure, type OAuthReturn } from "../../chat/migration/backend"
import type { Problem } from "../../chat/migration/model"
import { type CommonReason, failCommon, toFailureMessage } from "../../lib/failure-message"
import { ChatSyncBackend } from "./backend"
import {
	type ChannelLink,
	type ChatSyncProvider,
	type Connection,
	type ConnectionStatus,
	type EmailInbox,
	type ExternalChannel,
	isChatSyncProvider,
	NOT_PERMITTED,
	providerFailureCopy,
	PROVIDERS,
	resourceFailureCopy,
	SyncDirection,
	WebhookPermission,
	type Workspace,
} from "./model"
import { epochMsOf } from "../../lib/instant"

/** A failure in transit is worth a "Try again" in the wizard. */
const canRetry = (reason: CommonReason) =>
	reason === "Offline" || reason === "Timeout" || reason === "Unavailable"

const isStatus = Schema.is(Schema.Literals(["active", "paused", "error", "disabled"]))
const statusOf = (status: string): ConnectionStatus => (isStatus(status) ? status : "active")
const decodeMetadata = Schema.decodeUnknownOption(EmailMailboxMetadata)
const decodeEmailSettings = Schema.decodeUnknownOption(EmailMailboxSettings)

/** An email inbox from its connection and its one channel link (`settings.email`). */
export const emailInboxOf = (
	connection: ChatSyncConnection.Type,
	link: ChatSyncChannelLink.Type | undefined,
	inboundAddress: string | null = Option.getOrNull(
		Option.map(decodeMetadata(connection.metadata), (decoded) => decoded.inboundAddress),
	),
): EmailInbox => {
	const settings = Option.flatMap(Option.fromNullishOr(link?.settings), (raw) =>
		decodeEmailSettings(raw.email),
	)
	return {
		id: connection.id,
		displayName:
			connection.externalWorkspaceName ||
			Option.getOrElse(
				Option.map(settings, (email) => email.displayName),
				() => "Email inbox",
			),
		status: statusOf(connection.status),
		errorMessage: connection.errorMessage ?? null,
		inboundAddress,
		supportAddress: Option.getOrNull(
			Option.flatMap(settings, (email) => Option.fromNullishOr(email.replyTo)),
		),
		hazelChannelId: link?.hazelChannelId ?? null,
	}
}

/** A Slack or Discord connection; a provider this client does not know is not listed. */
const connectionOf = (connection: ChatSyncConnection.Type): ReadonlyArray<Connection> => {
	const provider = connection.provider
	if (!isChatSyncProvider(provider)) return []
	return [
		{
			id: connection.id,
			provider,
			displayName: connection.externalWorkspaceName || PROVIDERS[provider].workspaceTitle,
			status: statusOf(connection.status),
			externalWorkspaceId: connection.externalWorkspaceId,
			errorMessage: connection.errorMessage ?? null,
			lastSyncedAtMs: connection.lastSyncedAt ? epochMsOf(connection.lastSyncedAt) : null,
		},
	]
}

const isDirection = Schema.is(SyncDirection)
const isPermission = Schema.is(WebhookPermission)

/** The permission Discord reported for the link's webhook (`settings.webhookPermission.status`). */
const webhookPermissionOf = (settings: unknown): WebhookPermission => {
	if (!Predicate.hasProperty(settings, "webhookPermission")) return "unknown"
	const raw = settings.webhookPermission
	if (!Predicate.hasProperty(raw, "status")) return "unknown"
	return isPermission(raw.status) ? raw.status : "unknown"
}

const linkOf = (link: ChatSyncChannelLink.Type): ChannelLink => ({
	id: link.id,
	hazelChannelId: link.hazelChannelId,
	externalName: link.externalChannelName || link.externalChannelId,
	direction: isDirection(link.direction) ? link.direction : "both",
	isActive: link.isActive,
	webhookPermission: webhookPermissionOf(link.settings),
})

type Api = HazelApiClient["Service"]

/** What a provider resource request fails with: the HTTP API's errors for these endpoints. */
type ResourceError =
	| Effect.Error<ReturnType<Api["integration-resources"]["getSlackChannels"]>>
	| Effect.Error<ReturnType<Api["integration-resources"]["getDiscordGuilds"]>>
	| Effect.Error<ReturnType<Api["integration-resources"]["getDiscordGuildChannels"]>>

/** The org's Slack install: its workspace and the channels the bot can see. */
const slackInstall = (client: Api, orgId: OrganizationId) =>
	client["integration-resources"].getSlackChannels({ params: { orgId } })

const fetchWorkspaces = (
	client: Api,
	orgId: OrganizationId,
	provider: ChatSyncProvider,
): Effect.Effect<ReadonlyArray<Workspace>, ResourceError> =>
	provider === "discord"
		? client["integration-resources"]
				.getDiscordGuilds({ params: { orgId } })
				.pipe(
					Effect.map((response) =>
						response.guilds.map(({ id, name, owner }) => ({ id, name, owner })),
					),
				)
		: slackInstall(client, orgId).pipe(
				Effect.map(({ workspace }) => [
					{ id: workspace.id, name: workspace.name ?? "Slack Workspace", owner: false },
				]),
			)

/** Slack's channels only while the install is still this workspace's (else they never sync here). */
const fetchChannels = (
	client: Api,
	orgId: OrganizationId,
	provider: ChatSyncProvider,
	workspaceId: string,
): Effect.Effect<ReadonlyArray<ExternalChannel>, ResourceError> =>
	provider === "discord"
		? client["integration-resources"]
				.getDiscordGuildChannels({ params: { orgId, guildId: workspaceId } })
				.pipe(
					Effect.map((response) =>
						response.channels.map(({ id, name }) => ({ id, name, isPrivate: false })),
					),
				)
		: slackInstall(client, orgId).pipe(
				Effect.flatMap((response) =>
					response.workspace.id === workspaceId
						? Effect.succeed(
								response.channels.map(({ id, name, isPrivate }) => ({ id, name, isPrivate })),
							)
						: Effect.fail(
								new IntegrationResourceError({
									url: "slack://conversations",
									message: "Slack is installed in another workspace",
									provider: "slack",
								}),
							),
				),
			)

type ProviderFailure = "NotConnected" | "NotManaged" | "ProviderUnavailable"

const resourceFailureOf = (error: IntegrationResourceError) =>
	Match.value(error.reason).pipe(
		Match.when("Unavailable", () => "ProviderUnavailable" as const),
		Match.when("NotManaged", () => "NotManaged" as const),
		Match.when(undefined, () => "ProviderError" as const),
		Match.exhaustive,
	)

/** Why the server did not save a connection or link to a provider's workspace. */
const providerFailures = {
	ChatSyncIntegrationNotConnectedError: () => Effect.fail("NotConnected" as const),
	ChatSyncWorkspaceNotManagedError: () => Effect.fail("NotManaged" as const),
	ChatSyncProviderUnavailableError: () => Effect.fail("ProviderUnavailable" as const),
}

const byName = (channels: ReadonlyArray<ExternalChannel>) =>
	[...channels].sort((a, b) => a.name.localeCompare(b.name))

const OAUTH_KEYS = ["connection_status", "provider", "error_code"] as const

/** The page's URL, where a provider's OAuth sends the browser back (none on the phone). */
const readReturn = () => {
	const url = new URL(globalThis.location?.href ?? "http://localhost/")
	const status = url.searchParams.get("connection_status")
	const provider = url.searchParams.get("provider")
	return { url, status, provider: provider !== null && isChatSyncProvider(provider) ? provider : null }
}

export const chatSyncBackendLayer = Layer.effect(
	ChatSyncBackend,
	Effect.gen(function* () {
		const rpc = yield* HazelRpc
		const api = yield* HazelApiClient
		const clipboard = yield* Clipboard
		const resourceFailures = <A, R>(effect: Effect.Effect<A, ResourceError, R>) =>
			Effect.catchTags(effect, {
				IntegrationNotConnectedForPreviewError: () => Effect.fail("NotConnected" as const),
				IntegrationResourceError: (error) => Effect.fail(resourceFailureOf(error)),
			})
		return {
			list: (organizationId) =>
				Effect.gen(function* () {
					const response = yield* rpc("chatSync.connection.list", { organizationId })
					const mailboxes = response.data.filter(
						(each) => each.provider === EMAIL_CHAT_SYNC_PROVIDER,
					)
					// Each inbox's one link holds its channel and reply-to; one deleted meanwhile has none.
					const emailInboxes = yield* Effect.forEach(
						mailboxes,
						(connection) =>
							rpc("chatSync.channelLink.list", {
								organizationId,
								syncConnectionId: connection.id,
							}).pipe(
								Effect.map((links) => emailInboxOf(connection, links.data[0])),
								Effect.catchTags({
									ChatSyncConnectionNotFoundError: () =>
										Effect.succeed(emailInboxOf(connection, undefined)),
								}),
							),
						{ concurrency: "unbounded" },
					)
					return { connections: response.data.flatMap(connectionOf), emailInboxes }
				}).pipe(failCommon<never>()),
			listWorkspaces: (organizationId, provider) =>
				fetchWorkspaces(api, organizationId, provider).pipe(
					resourceFailures,
					failCommon<ProviderFailure | "ProviderError">(),
				),
			createConnection: (payload) =>
				rpc("chatSync.connection.create", payload).pipe(
					Effect.asVoid,
					Effect.catchTags({
						UnauthorizedError: () => Effect.fail("NotPermitted" as const),
						...providerFailures,
						ChatSyncConnectionExistsError: () => Effect.fail("AlreadyExists" as const),
					}),
					failCommon<"NotPermitted" | "AlreadyExists" | ProviderFailure>(),
				),
			deleteConnection: (organizationId, syncConnectionId) =>
				rpc("chatSync.connection.delete", { organizationId, syncConnectionId }).pipe(
					Effect.asVoid,
					Effect.catchTags({
						UnauthorizedError: () => Effect.fail("NotPermitted" as const),
						ChatSyncConnectionNotFoundError: () => Effect.fail("NotFound" as const),
					}),
					failCommon<"NotPermitted" | "NotFound">(),
				),
			createEmailInbox: ({ organizationId, displayName, supportAddress, hazelChannelId }) => {
				const payload = { organizationId, displayName, hazelChannelId }
				return rpc(
					"chatSync.email.create",
					supportAddress === null ? payload : { ...payload, supportAddress },
				).pipe(
					Effect.map((response) =>
						emailInboxOf(response.connection, response.link, response.inboundAddress),
					),
					Effect.catchTags({
						UnauthorizedError: () => Effect.fail("NotPermitted" as const),
						ChannelNotFoundError: () => Effect.fail("ChannelNotFound" as const),
						ChatSyncChannelLinkExistsError: () => Effect.fail("ChannelLinked" as const),
					}),
					failCommon<"NotPermitted" | "ChannelNotFound" | "ChannelLinked">(),
				)
			},
			updateEmailInbox: (payload) =>
				rpc("chatSync.email.update", payload).pipe(
					Effect.asVoid,
					Effect.catchTags({
						UnauthorizedError: () => Effect.fail("NotPermitted" as const),
						ChatSyncConnectionNotFoundError: () => Effect.fail("NotFound" as const),
					}),
					failCommon<"NotPermitted" | "NotFound">(),
				),
			listExternalChannels: (organizationId, provider, workspaceId) =>
				fetchChannels(api, organizationId, provider, workspaceId).pipe(
					Effect.map(byName),
					resourceFailures,
					failCommon<ProviderFailure | "ProviderError">(),
				),
			listChannelLinks: (organizationId, syncConnectionId) =>
				rpc("chatSync.channelLink.list", { organizationId, syncConnectionId }).pipe(
					Effect.map((response) => response.data.map(linkOf)),
					Effect.catchTags({
						ChatSyncConnectionNotFoundError: () => Effect.fail("ConnectionNotFound" as const),
					}),
					failCommon<"ConnectionNotFound">(),
				),
			createChannelLink: (payload) =>
				rpc("chatSync.channelLink.create", payload).pipe(
					Effect.asVoid,
					Effect.catchTags({
						UnauthorizedError: () => Effect.fail("NotPermitted" as const),
						...providerFailures,
						ChatSyncConnectionNotFoundError: () => Effect.fail("ConnectionNotFound" as const),
						ChatSyncChannelLinkExistsError: () => Effect.fail("AlreadyLinked" as const),
						// The picker lists only this org's channels; another org's id is refused.
						ChannelNotFoundError: () => Effect.fail("Unexpected" as const),
					}),
					failCommon<
						| "NotPermitted"
						| "ConnectionNotFound"
						| "AlreadyLinked"
						| "Unexpected"
						| ProviderFailure
					>(),
				),
			updateChannelLink: ({ organizationId, syncChannelLinkId, change }) =>
				rpc(
					"chatSync.channelLink.update",
					change._tag === "Active"
						? { organizationId, syncChannelLinkId, isActive: change.isActive }
						: { organizationId, syncChannelLinkId, direction: change.direction },
				).pipe(
					Effect.asVoid,
					Effect.catchTags({
						UnauthorizedError: () => Effect.fail("NotPermitted" as const),
						ChatSyncChannelLinkNotFoundError: () => Effect.fail("LinkNotFound" as const),
					}),
					failCommon<"NotPermitted" | "LinkNotFound">(),
				),
			deleteChannelLink: (organizationId, syncChannelLinkId) =>
				rpc("chatSync.channelLink.delete", { organizationId, syncChannelLinkId }).pipe(
					Effect.asVoid,
					Effect.catchTags({
						UnauthorizedError: () => Effect.fail("NotPermitted" as const),
						ChatSyncChannelLinkNotFoundError: () => Effect.fail("LinkNotFound" as const),
					}),
					failCommon<"NotPermitted" | "LinkNotFound">(),
				),
			hasMigrationReturn: Effect.sync(() => {
				const { status, provider } = readReturn()
				return status !== null && provider !== null
			}),
			copy: (text) => clipboard.write(text).pipe(Effect.mapError(() => "CopyFailed" as const)),
		}
	}),
)

const providerProblem = (provider: ChatSyncProvider, failure: ProviderFailure): Problem => ({
	...providerFailureCopy(provider)[failure],
	canRetry: failure === "ProviderUnavailable",
})

const notPermitted: Problem = { ...NOT_PERMITTED, canRetry: false }

/** `providerProblem` for the provider a failed migration names. */
const migrateProblem = (provider: string, failure: ProviderFailure): Problem =>
	isChatSyncProvider(provider) ? providerProblem(provider, failure) : commonProblem("Unexpected")

/** A provider list that failed, as the wizard says it. */
const resourceProblem = (
	provider: ChatSyncProvider,
	error: IntegrationResourceError,
	resource: string,
): Problem => {
	const failure = resourceFailureOf(error)
	const { title, description } = resourceFailureCopy(provider, failure, resource)
	return { title, description: description ?? "", canRetry: failure !== "NotManaged" }
}

const commonProblem = (reason: CommonReason): Problem => {
	const copy = toFailureMessage(reason)
	return { title: copy.title, description: copy.description ?? "", canRetry: canRetry(reason) }
}

/** A failure the wizard names itself, or the common reason's copy. */
const problemOf = (failure: Problem | CommonReason): Problem =>
	typeof failure === "string" ? commonProblem(failure) : failure

export const chatMigrationBackendLayer = Layer.effect(
	ChatMigrationBackend,
	Effect.gen(function* () {
		const rpc = yield* HazelRpc
		const api = yield* HazelApiClient
		const requests = yield* AppRequests
		return {
			// Read once: a reload must not resume (or toast) the same return again.
			readOAuthReturn: Effect.sync((): OAuthReturn => {
				const { url, status, provider } = readReturn()
				if (status === null || provider === null) return { _tag: "None" }
				const errorCode = url.searchParams.get("error_code")
				for (const key of OAUTH_KEYS) url.searchParams.delete(key)
				globalThis.history?.replaceState(
					globalThis.history.state,
					"",
					url.pathname + url.search + url.hash,
				)
				return status === "success"
					? { _tag: "Returned", provider }
					: { _tag: "Refused", provider, errorCode }
			}),
			listWorkspaces: (organizationId, provider) =>
				fetchWorkspaces(api, organizationId, provider).pipe(
					Effect.catchTags({
						IntegrationNotConnectedForPreviewError: () => Effect.fail("NotConnected" as const),
						IntegrationResourceError: (error) =>
							Effect.fail(
								resourceProblem(provider, error, PROVIDERS[provider].workspacesResource),
							),
					}),
					failCommon<"NotConnected" | Problem>(),
					Effect.mapError((failure): ListFailure =>
						failure === "NotConnected"
							? { _tag: "NotConnected" }
							: { _tag: "Problem", problem: problemOf(failure) },
					),
				),
			prepare: (organizationId, provider, workspace) => {
				const { name, copy } = PROVIDERS[provider]
				return Effect.gen(function* () {
					const existing = (yield* rpc("chatSync.connection.list", { organizationId })).data.find(
						(connection) =>
							connection.provider === provider &&
							connection.externalWorkspaceId === workspace.id,
					)
					const syncConnectionId =
						existing?.id ??
						(yield* rpc("chatSync.connection.create", {
							organizationId,
							provider,
							externalWorkspaceId: workspace.id,
							externalWorkspaceName: workspace.name,
						})).data.id
					const channels = yield* fetchChannels(api, organizationId, provider, workspace.id)
					return { syncConnectionId, channels: byName(channels) }
				}).pipe(
					Effect.catchTags({
						UnauthorizedError: () => Effect.fail(notPermitted),
						ChatSyncConnectionExistsError: () =>
							Effect.fail<Problem>({
								title: "Already connected",
								description: copy.alreadyConnected,
								canRetry: true,
							}),
						ChatSyncIntegrationNotConnectedError: () =>
							Effect.fail(providerProblem(provider, "NotConnected")),
						ChatSyncWorkspaceNotManagedError: () =>
							Effect.fail(providerProblem(provider, "NotManaged")),
						ChatSyncProviderUnavailableError: () =>
							Effect.fail(providerProblem(provider, "ProviderUnavailable")),
						IntegrationNotConnectedForPreviewError: () =>
							Effect.fail<Problem>({
								title: `Connect ${name} first`,
								description: copy.notConnected("channels"),
								canRetry: false,
							}),
						IntegrationResourceError: (error) =>
							Effect.fail(resourceProblem(provider, error, "channels")),
					}),
					failCommon<Problem>(),
					Effect.mapError(problemOf),
				)
			},
			authorizationUrl: (organizationId, provider, returnTo) =>
				api.integrations
					.getOAuthUrl({
						params: { orgId: organizationId, provider },
						query: { level: "organization", returnTo },
					})
					.pipe(
						Effect.map((response) => response.authorizationUrl),
						Effect.catchTags({
							UnauthorizedError: () => Effect.fail(notPermitted),
							UnsupportedProviderError: () =>
								Effect.fail<Problem>({
									title: `${PROVIDERS[provider].name} is not available`,
									description: "This Hazel deployment has no app set up for it.",
									canRetry: false,
								}),
						}),
						failCommon<Problem>(),
						Effect.mapError(problemOf),
					),
			redirect: (url) => requests.send(AppRequest.Leave({ href: url })),
			migrate: (payload) =>
				rpc("chatSync.migrate", payload).pipe(
					Effect.map((response) => ({
						linked: response.linked.length,
						created: response.linked.filter((link) => link.createdChannel).length,
						skipped: response.skipped.length,
						takenElsewhere: response.takenElsewhere.length,
					})),
					Effect.catchTags({
						UnauthorizedError: () => Effect.fail(notPermitted),
						ChatSyncConnectionNotFoundError: () =>
							Effect.fail<Problem>({
								title: "Connection not found",
								description: "The connection was removed meanwhile. Start again.",
								canRetry: false,
							}),
						ChatSyncIntegrationNotConnectedError: ({ provider }) =>
							Effect.fail(migrateProblem(provider, "NotConnected")),
						ChatSyncWorkspaceNotManagedError: ({ provider }) =>
							Effect.fail(migrateProblem(provider, "NotManaged")),
						ChatSyncProviderUnavailableError: ({ provider }) =>
							Effect.fail(migrateProblem(provider, "ProviderUnavailable")),
					}),
					failCommon<Problem>(),
					Effect.mapError(problemOf),
				),
		}
	}),
)

/** Both hosts, on the host's `HazelRpc`, `HazelApiClient`, `Clipboard` and `AppRequests`. */
export const chatSyncLayer = Layer.mergeAll(chatSyncBackendLayer, chatMigrationBackendLayer)
