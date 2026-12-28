/**
 * Integration connections in the `OrgObject`: `integration_connections` and their encrypted
 * `integration_tokens` are the org's rows. The api Worker's routes (OAuth callback, API key
 * connect, status, disconnect, bot and resource token reads) reach them through these calls;
 * a GitHub App connection's installation id is indexed in the directory (`integration_index`),
 * which routes GitHub webhooks here (`./github-webhooks.ts`).
 */
import { IntegrationConnectionRepo } from "@hazel/backend-core"
import { Database } from "@hazel/db"
import { IntegrationNotConnectedError } from "@hazel/domain/http"
import { IntegrationConnection } from "@hazel/domain/models"
import { IntegrationConnectionId, OrganizationId, UserId } from "@hazel/schema"
import { Effect, Option, Schema } from "effect"
import { ChatSyncAttributionReconciler } from "../../../services/chat-sync/chat-sync-attribution-reconciler"
import { publishChatSyncAccounts } from "../../../services/chat-sync/chat-sync-org"
import { isChatSyncProviderId } from "../../../services/chat-sync/provider"
import { Directory, type IntegrationIndexRow } from "../../../services/directory"
import { IntegrationTokenService } from "../../../services/integration-token-service"
import { IntegrationBotService } from "../../../services/integrations/integration-bot-service"
import { CurrentObject } from "../../../lib/current-object"
import { defineCall } from "../calls"
import { DirectoryEffects } from "../effects/directory-effects"
import { enqueueEffect } from "../effects/registry"
import { isOrgAdmin } from "./api-v1"
import { changingInstallations, installationIdOf } from "./installation-index"

/** The organization of the `OrgObject` a call runs in. */
export const requireOrganizationId = Effect.gen(function* () {
	const object = yield* CurrentObject
	return OrganizationId.make(object.id)
})

const Provider = IntegrationConnection.IntegrationProvider
type Provider = IntegrationConnection.IntegrationProvider
type Connection = IntegrationConnection.Type

/** The token exists but could not be produced (refresh, decryption or storage failed). */
export class IntegrationTokenUnavailableError extends Schema.TaggedError<
	IntegrationTokenUnavailableError,
	{ readonly brand: unique symbol }
>()("IntegrationTokenUnavailableError", {
	provider: Provider,
	message: Schema.String,
	/** The provider did not answer the refresh: a later call can succeed without a reconnect. */
	transient: Schema.optional(Schema.Boolean),
}) {}

/** Saving a connection failed; `stage` names the step (the OAuth callback's error code). */
export class IntegrationConnectFailedError extends Schema.TaggedError<
	IntegrationConnectFailedError,
	{ readonly brand: unique symbol }
>()("IntegrationConnectFailedError", {
	stage: Schema.Literals(["db_error", "encryption_error", "installation_in_use", "not_allowed"]),
	message: Schema.String,
}) {}

/**
 * Whether a connection is a member's own; any other is the organization's, its admins' and owners' to
 * make and remove. A GitHub App installation is the organization's at either level.
 */
export const isPersonalConnection = (provider: Provider, level: IntegrationConnection.ConnectionLevel) =>
	level === "user" && provider !== "github"

const Level = Schema.Struct({
	provider: Provider,
	/** The linked user for a user-level connection; null for the org's own. */
	userId: Schema.NullOr(UserId),
})

export const IntegrationConnectionCall = defineCall("org.integrationConnection", "org", {
	payload: Level,
	success: Schema.NullOr(IntegrationConnection.Schema),
	error: Schema.Never,
})

export const IntegrationAccessTokenCall = defineCall("org.integrationAccessToken", "org", {
	payload: Schema.Struct({ provider: Provider }),
	/** Null when the org has no active connection (or no token) for the provider. */
	success: Schema.NullOr(
		Schema.Struct({
			accessToken: Schema.String,
			/** Optional: during a deploy an object still on the code before this field answers without it. */
			expiresAt: Schema.optional(Schema.NullOr(Schema.Date)),
			connection: IntegrationConnection.Schema,
		}),
	),
	error: IntegrationTokenUnavailableError,
})

export const ActiveIntegrationsCall = defineCall("org.activeIntegrations", "org", {
	payload: Schema.Struct({}),
	success: Schema.Array(Provider),
	error: Schema.Never,
})

export const ConnectIntegrationCall = defineCall("org.connectIntegration", "org", {
	payload: Schema.Struct({
		...Level.fields,
		connectedBy: UserId,
		externalAccountId: Schema.NullOr(Schema.String),
		externalAccountName: Schema.NullOr(Schema.String),
		settings: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)),
		metadata: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)),
		tokens: Schema.Struct({
			accessToken: Schema.String,
			refreshToken: Schema.NullOr(Schema.String),
			expiresAt: Schema.NullOr(Schema.Date),
			scope: Schema.NullOr(Schema.String),
		}),
	}),
	success: Schema.Struct({ connectionId: IntegrationConnectionId, botInstalled: Schema.Boolean }),
	error: IntegrationConnectFailedError,
})

export const DisconnectIntegrationCall = defineCall("org.disconnectIntegration", "org", {
	payload: Level,
	success: IntegrationConnection.Schema,
	error: IntegrationNotConnectedError,
})

const findConnection = (organizationId: OrganizationId, level: typeof Level.Type) =>
	Effect.flatMap(IntegrationConnectionRepo, (repo) =>
		level.userId === null
			? repo.findOrgConnection(organizationId, level.provider)
			: repo.findUserConnection(organizationId, level.userId, level.provider),
	)

/** After the commit, releases the installation unless a connection names it then (`./installation-index.ts`). */
export const queueInstallationRelease = Effect.fn("OrgObject.queueInstallationRelease")(function* (
	organizationId: OrganizationId,
	externalId: IntegrationIndexRow["externalId"],
) {
	yield* enqueueEffect(
		DirectoryEffects.upsertIntegrationIndex,
		{ kind: "directory" },
		{ provider: "github", externalId, organizationId, remove: true },
	)
})

/** As `queueInstallationRelease`, for the installation a connection named, if it did. */
const releaseInstallationOf = Effect.fn("OrgObject.releaseInstallationOf")(function* (
	connection: Pick<Connection, "provider" | "metadata" | "organizationId">,
) {
	const externalId = installationIdOf(connection)
	if (externalId !== undefined) yield* queueInstallationRelease(connection.organizationId, externalId)
})

/**
 * Reserves the installation for the org in the directory; the org that has it now. A new
 * reservation's release is queued first: it is delivered once the save has ended, and leaves the
 * reservation to a connection that was saved.
 */
const reserveInstallation = Effect.fn("OrgObject.reserveInstallation")(function* (
	organizationId: OrganizationId,
	externalId: IntegrationIndexRow["externalId"],
) {
	const directory = yield* Directory
	const held = yield* directory.integration("github", externalId)
	if (Option.isSome(held)) return held.value.organizationId
	yield* queueInstallationRelease(organizationId, externalId)
	return yield* directory.claimIntegration({ provider: "github", externalId, organizationId })
}, Effect.uninterruptible)

export const integrationConnection = Effect.fn("OrgObject.integrationConnection")(function* (
	payload: typeof Level.Type,
) {
	const organizationId = yield* requireOrganizationId
	return Option.getOrNull(yield* findConnection(organizationId, payload))
})

export const integrationAccessToken = Effect.fn("OrgObject.integrationAccessToken")(function* (payload: {
	readonly provider: Provider
}) {
	const organizationId = yield* requireOrganizationId
	const tokens = yield* IntegrationTokenService
	const connection = yield* findConnection(organizationId, {
		provider: payload.provider,
		userId: null,
	})
	if (Option.isNone(connection) || connection.value.status !== "active") return null
	const unavailable = (message: string, transient = false) =>
		Effect.fail(new IntegrationTokenUnavailableError({ provider: payload.provider, message, transient }))
	return yield* tokens.getValidToken(connection.value.id).pipe(
		Effect.map((token) => ({ ...token, connection: connection.value })),
		Effect.catchTags({
			TokenNotFoundError: () => Effect.succeed(null),
			ConnectionNotFoundError: () => Effect.succeed(null),
			TokenRefreshError: (error) =>
				unavailable(`Failed to refresh ${payload.provider} token`, error.transient),
			IntegrationEncryptionError: () => unavailable(`Failed to decrypt ${payload.provider} token`),
			KeyVersionNotFoundError: () => unavailable(`Encryption key version not found`),
			DatabaseError: () => unavailable("Database error while reading the token"),
		}),
	)
})

export const activeIntegrations = Effect.fn("OrgObject.activeIntegrations")(function* () {
	const organizationId = yield* requireOrganizationId
	const repo = yield* IntegrationConnectionRepo
	const rows = yield* repo.findActiveOrgConnections(organizationId)
	return [...new Set(rows.map((row) => row.provider))]
})

export const connectIntegration = Effect.fn("OrgObject.connectIntegration")(function* (
	payload: typeof ConnectIntegrationCall.payload.Type,
) {
	const organizationId = yield* requireOrganizationId
	const db = yield* Database.Database
	const repo = yield* IntegrationConnectionRepo
	const tokens = yield* IntegrationTokenService
	const insert = {
		provider: payload.provider,
		organizationId,
		userId: payload.userId,
		level: payload.userId === null ? "organization" : "user",
		status: "active",
		externalAccountId: payload.externalAccountId,
		externalAccountName: payload.externalAccountName,
		connectedBy: payload.connectedBy,
		settings: payload.settings,
		metadata: payload.metadata,
		errorMessage: null,
		lastUsedAt: null,
		deletedAt: null,
	} as const
	const failed =
		(stage: IntegrationConnectFailedError["stage"]) => (error: { readonly message?: string }) =>
			Effect.fail(new IntegrationConnectFailedError({ stage, message: error.message ?? stage }))

	const save = db.transaction(
		Effect.gen(function* () {
			if (!isPersonalConnection(payload.provider, insert.level)) {
				const isAdmin = yield* isOrgAdmin({ userId: payload.connectedBy }).pipe(
					Effect.catchTag("DatabaseError", failed("db_error")),
				)
				if (!isAdmin) {
					return yield* failed("not_allowed")({
						message: "Only admins and owners can connect this for the organization",
					})
				}
			}
			const previous = yield* findConnection(organizationId, payload).pipe(
				Effect.catchTag("DatabaseError", failed("db_error")),
			)
			const saved = yield* (
				payload.userId === null
					? repo.upsertByOrgAndProvider(insert)
					: repo.upsertByUserAndProvider(insert)
			).pipe(Effect.catchTags({ DatabaseError: failed("db_error"), SchemaError: failed("db_error") }))
			yield* tokens
				.storeTokens(saved.id, {
					accessToken: payload.tokens.accessToken,
					...(payload.tokens.refreshToken === null
						? {}
						: { refreshToken: payload.tokens.refreshToken }),
					...(payload.tokens.expiresAt === null ? {} : { expiresAt: payload.tokens.expiresAt }),
					...(payload.tokens.scope === null ? {} : { scope: payload.tokens.scope }),
				})
				.pipe(
					Effect.catchTags({
						IntegrationEncryptionError: failed("encryption_error"),
						DatabaseError: failed("db_error"),
						SchemaError: failed("db_error"),
					}),
				)
			if (Option.isSome(previous)) {
				yield* releaseInstallationOf(previous.value).pipe(
					Effect.catchTags({ DatabaseError: failed("db_error"), SchemaError: failed("db_error") }),
				)
			}
			// A user's provider account: re-project the linked channels (mentions resolve to it).
			if (payload.userId !== null && isChatSyncProviderId(payload.provider)) {
				yield* publishChatSyncAccounts(payload.provider).pipe(
					Effect.catchTags({
						DatabaseError: failed("db_error"),
						SchemaError: failed("db_error"),
					}),
				)
			}
			return saved
		}),
	)
	const installationId = installationIdOf(insert)
	const connection = yield* installationId === undefined
		? save
		: reserveInstallation(organizationId, installationId).pipe(
				Effect.catchTags({ DatabaseError: failed("db_error"), SchemaError: failed("db_error") }),
				Effect.filterOrElse(
					(holder) => holder === organizationId,
					() =>
						failed("installation_in_use")({
							message: "Another organization has the installation",
						}),
				),
				Effect.andThen(save),
				changingInstallations,
			)

	// Best effort after the connection is saved: neither may fail the connect.
	if (
		payload.userId !== null &&
		isChatSyncProviderId(payload.provider) &&
		payload.externalAccountId !== null &&
		payload.externalAccountId.length > 0
	) {
		const reconciler = yield* ChatSyncAttributionReconciler
		const userId = payload.userId
		const externalAccountId = payload.externalAccountId
		yield* db
			.transaction(
				reconciler.relinkHistoricalProviderMessages({
					organizationId,
					provider: payload.provider,
					userId,
					externalAccountId,
					externalAccountName: payload.externalAccountName,
				}),
			)
			.pipe(
				Effect.catchCause((cause) =>
					Effect.logWarning(
						"Failed to re-attribute historical external messages after account link",
						{
							event: "chat_sync_attribution_relink_failed",
							provider: payload.provider,
							cause,
						},
					),
				),
			)
	}

	let botInstalled = false
	// A T3 Code link is a member's own, but the T3 Code bot must be in the org to answer `/t3`.
	if (payload.userId === null || payload.provider === "t3code") {
		const bots = yield* IntegrationBotService
		botInstalled = yield* db.transaction(bots.addBotToOrg(payload.provider, organizationId)).pipe(
			Effect.map(Option.isSome),
			Effect.catchCause((cause) =>
				Effect.logWarning("Failed to add integration bot to org (non-critical)", {
					event: "integration_bot_add_failed",
					provider: payload.provider,
					cause,
				}).pipe(Effect.as(false)),
			),
		)
	}
	yield* Effect.annotateCurrentSpan({
		"integration.provider": payload.provider,
		"bot.installed": botInstalled,
	})
	return { connectionId: connection.id, botInstalled }
})

export const disconnectIntegration = Effect.fn("OrgObject.disconnectIntegration")(function* (
	payload: typeof Level.Type,
) {
	const organizationId = yield* requireOrganizationId
	const db = yield* Database.Database
	const repo = yield* IntegrationConnectionRepo
	const tokens = yield* IntegrationTokenService
	const found = yield* findConnection(organizationId, payload)
	if (Option.isNone(found)) {
		return yield* new IntegrationNotConnectedError({ provider: payload.provider })
	}
	const connection = found.value
	const externalAccountId = connection.externalAccountId

	if (
		payload.userId !== null &&
		isChatSyncProviderId(payload.provider) &&
		typeof externalAccountId === "string" &&
		externalAccountId.length > 0
	) {
		const reconciler = yield* ChatSyncAttributionReconciler
		const userId = payload.userId
		yield* db
			.transaction(
				reconciler.unlinkHistoricalProviderMessages({
					organizationId,
					provider: payload.provider,
					userId,
					externalAccountId,
					externalAccountName: connection.externalAccountName,
				}),
			)
			.pipe(
				Effect.catchCause((cause) =>
					Effect.logWarning(
						"Failed to re-attribute historical external messages after account unlink",
						{
							event: "chat_sync_attribution_unlink_failed",
							provider: payload.provider,
							cause,
						},
					),
				),
			)
	}

	yield* db.transaction(
		Effect.gen(function* () {
			yield* tokens.deleteTokens(connection.id)
			yield* repo.softDelete(connection.id)
			yield* releaseInstallationOf(connection)
			if (payload.userId !== null && isChatSyncProviderId(payload.provider)) {
				yield* publishChatSyncAccounts(payload.provider)
			}
		}),
	)

	yield* Effect.logInfo("AUDIT: Integration disconnected", {
		event: "integration_disconnected",
		provider: payload.provider,
		organizationId,
		userId: payload.userId,
		connectionId: connection.id,
	})
	return connection
})
