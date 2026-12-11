/** The customers data sources (part of `CustomerAdminRpcs`): admins and owners. */
import { Database, SQLite, schema } from "@hazel/db"
import { integrationOf } from "@hazel/customer-integrations"
import { type ConnectionConfig, type CustomerProvider } from "@hazel/domain/customers"
import {
	CustomerAdminRpcs,
	CustomerConnectionCredentialsError,
	CustomerProviderUnavailableError,
} from "@hazel/domain/rpc"
import { Effect, Option, Redacted } from "effect"
import { IntegrationEncryption } from "../../../services/integration-encryption"
import { requireAdmin, requireOwnOrganization } from "../../../worker/objects/customers/access"
import {
	disconnectConnections,
	encryptSecrets,
	loadCredentials,
	otherProviderAccount,
	storeSecrets,
	switchProviderAccount,
} from "../../../worker/objects/customers/credentials"
import { CustomerIngest } from "../../../worker/objects/customers/ingest"
import { CustomerProviders } from "../../../worker/objects/customers/providers"
import { requestCompute } from "../../../worker/objects/customers/schedule"
import { remap, currentTime, notFound, invalid, withTx, txOnly, storeFailed } from "./shared"
import type { RpcGroup } from "effect/rpc"

type AdminHandlers = RpcGroup.HandlersFrom<RpcGroup.Rpcs<typeof CustomerAdminRpcs>>

/** A webhook secret as given: blank means none. */
const secretOf = (secret: string | null) => (secret === null || secret.trim() === "" ? null : secret.trim())

/**
 * A submitted config through its integration: the schema the open payload cannot apply (defaults,
 * dropped keys), then what the schema cannot say. An unknown provider is unavailable.
 */
const submittedConfig = (provider: CustomerProvider, config: ConnectionConfig) => {
	const integration = integrationOf(provider)
	if (integration === undefined) return Effect.fail(new CustomerProviderUnavailableError({ provider }))
	return Option.match(integration.config.decode(config), {
		onNone: () => Effect.fail(invalid(`The ${integration.presentation.name} settings are not valid`)),
		onSome: (decoded) => {
			const problem = integration.config.problem?.(decoded) ?? null
			return problem === null
				? Effect.succeed({ integration, config: decoded })
				: Effect.fail(invalid(problem))
		},
	})
}

const credentialsError =
	(provider: CustomerProvider) => (error: { readonly code: string; readonly message: string }) =>
		new CustomerConnectionCredentialsError({
			provider,
			message: error.message,
			retryable: error.code !== "auth",
		})

/** The data-source handlers of `CustomerAdminRpcs`: connect, update, disconnect, sync now. */
export const connectionHandlers = Effect.gen(function* () {
	const db = yield* Database.Database
	const ingest = yield* CustomerIngest
	const providers = yield* CustomerProviders
	const encryption = yield* IntegrationEncryption

	const adapterOf = (provider: CustomerProvider) =>
		Effect.fromOption(providers.get(provider), () => new CustomerProviderUnavailableError({ provider }))

	const encrypt = (apiKey: string, webhookSecret: string | null) =>
		encryptSecrets(apiKey, webhookSecret).pipe(
			Effect.provideService(IntegrationEncryption, encryption),
			Effect.mapError(storeFailed),
		)

	const requireConnection = (connectionId: schema.CustomerConnection["id"]) =>
		Effect.flatMap(
			db.first(
				SQLite.from(schema.customerConnectionsTable)
					.select()
					.where(($) => [$.id.eq(connectionId)])
					.limit(1),
			),
			Option.match({
				onNone: () => Effect.fail(notFound("connection", connectionId)),
				onSome: Effect.succeed,
			}),
		)

	/** New credentials start a new run: one left running ends, so only one run pulls. */
	const restartRun = Effect.fn("Customers.restartRun")(function* (
		connection: schema.CustomerConnection,
		now: Date,
	) {
		yield* db.run(
			SQLite.update(schema.customerSyncRunsTable)
				.set({
					status: "failed",
					finishedAt: now,
					error: {
						code: "internal",
						message: "Replaced by new credentials",
						httpStatus: null,
					},
				})
				.where(($) => [$.connectionId.eq(connection.id), $.status.eq("running")]),
		)
		yield* ingest.startRun(connection.id, connection.backfilledAt === null ? "backfill" : "manual")
	})

	const switchAccount = (connection: schema.CustomerConnection, now: Date) =>
		switchProviderAccount(connection, now).pipe(Effect.provideService(CustomerIngest, ingest))
	return {
		"customers.connection.connect": Effect.fn("Customers.connectionConnect")(function* ({
			provider,
			apiKey,
			webhookSecret: given,
			config: submitted,
			organizationId: payloadOrg,
		}) {
			const organizationId = yield* requireOwnOrganization(payloadOrg)
			const actor = yield* requireAdmin
			const webhookSecret = secretOf(given)
			if (submitted._tag !== provider)
				return yield* invalid(`The config is for ${submitted._tag}, not ${provider}`)
			const { config } = yield* submittedConfig(provider, submitted)
			const adapter = yield* adapterOf(provider)
			const account = yield* adapter
				.validate({
					apiKey: Redacted.make(apiKey),
					webhookSecret: webhookSecret === null ? null : Redacted.make(webhookSecret),
					config,
					externalAccountId: null,
				})
				.pipe(Effect.mapError(credentialsError(provider)))
			const secrets = yield* encrypt(apiKey, webhookSecret)
			const now = yield* currentTime
			return yield* withTx(
				Effect.gen(function* () {
					const previous = yield* db.first(
						SQLite.from(schema.customerConnectionsTable)
							.select("externalAccountId", "lastSuccessAt", "backfilledAt")
							.where(($) => [$.provider.eq(provider)])
							.limit(1),
					)
					const values = {
						status: "active" as const,
						externalAccountId: account.externalAccountId,
						externalAccountName: account.externalAccountName,
						config,
						connectedBy: actor.userId,
						connectedAt: now,
						hasWebhookSecret: webhookSecret !== null,
						lastError: null,
						consecutiveFailures: 0,
						disconnectedAt: null,
						nextSyncAt: now,
					}
					const [connection] = yield* db.run(
						SQLite.insertInto(schema.customerConnectionsTable)
							.values({ organizationId, provider, ...values })
							.onConflictDoUpdate({
								target: ["provider"],
								set: { ...values, updatedAt: now },
							})
							.returning(),
					)
					yield* storeSecrets(connection.id, secrets)
					const current = otherProviderAccount(
						Option.getOrNull(previous),
						account.externalAccountId,
					)
						? yield* switchAccount(connection, now)
						: connection
					yield* restartRun(current, now)
					return current
				}),
			)
		}, remap),

		"customers.connection.update": Effect.fn("Customers.connectionUpdate")(function* ({
			connectionId,
			config: submitted,
			apiKey,
			webhookSecret: given,
		}) {
			yield* requireAdmin
			const webhookSecret = given === undefined ? undefined : secretOf(given)
			const connection = yield* requireConnection(connectionId)
			// Its secrets were deleted: new ones come with a connect.
			if (connection.status === "disconnected")
				return yield* invalid("The connection is disconnected: connect it again")
			if (submitted !== undefined && submitted._tag !== connection.provider) {
				return yield* invalid(`The config is for ${submitted._tag}, not ${connection.provider}`)
			}
			const decoded =
				submitted === undefined ? undefined : yield* submittedConfig(connection.provider, submitted)
			// Without a new key nothing is validated: the config must still suit the stored key.
			const changeProblem =
				apiKey === undefined && decoded !== undefined
					? (decoded.integration.config.changeProblem?.(decoded.config, connection) ?? null)
					: null
			if (changeProblem !== null) return yield* invalid(changeProblem)
			const nextConfig = decoded?.config ?? connection.config
			// Rotating either credential re-encrypts both under the current key (one key version
			// per row); the one not given is kept as stored, except a webhook secret when the API
			// key opens another provider account (its deliveries are signed with another one).
			const secrets =
				apiKey === undefined && webhookSecret === undefined
					? undefined
					: yield* Effect.gen(function* () {
							const stored = yield* loadCredentials({
								...connection,
								config: nextConfig,
							}).pipe(
								Effect.provideService(IntegrationEncryption, encryption),
								Effect.mapError(storeFailed),
							)
							const nextApiKey =
								apiKey ??
								Option.getOrUndefined(Option.map(stored, (c) => Redacted.value(c.apiKey)))
							if (nextApiKey === undefined) {
								return yield* invalid("The connection has no API key: enter one")
							}
							const storedSecret = Option.match(stored, {
								onNone: () => null,
								onSome: (c) =>
									c.webhookSecret === null ? null : Redacted.value(c.webhookSecret),
							})
							const givenOrStored = webhookSecret !== undefined ? webhookSecret : storedSecret
							const account =
								apiKey === undefined
									? null
									: yield* Effect.flatMap(adapterOf(connection.provider), (adapter) =>
											adapter
												.validate({
													apiKey: Redacted.make(apiKey),
													webhookSecret:
														givenOrStored === null
															? null
															: Redacted.make(givenOrStored),
													config: nextConfig,
													externalAccountId: null,
												})
												.pipe(Effect.mapError(credentialsError(connection.provider))),
										)
							const switched =
								account !== null &&
								otherProviderAccount(connection, account.externalAccountId)
							const nextSecret = switched && webhookSecret === undefined ? null : givenOrStored
							return {
								encrypted: yield* encrypt(nextApiKey, nextSecret),
								hasWebhookSecret: nextSecret !== null,
								account,
								switched,
							}
						})
			const account = secrets?.account ?? null
			const now = yield* currentTime
			return yield* withTx(
				Effect.gen(function* () {
					// The secrets and the switch were chosen for the connection as read above:
					// another update or a disconnect since (while the provider answered) voids them.
					const fresh = yield* requireConnection(connectionId)
					if (
						fresh.status === "disconnected" ||
						fresh.externalAccountId !== connection.externalAccountId
					) {
						return yield* invalid("The connection changed meanwhile: try again")
					}
					if (secrets !== undefined) yield* storeSecrets(connectionId, secrets.encrypted)
					const switched = secrets?.switched === true
					const current = switched ? yield* switchAccount(fresh, now) : fresh
					// A new API key lifts an `auth` error and pulls again; one of another account
					// imports it from scratch.
					const lifted = account !== null && (switched || fresh.status === "error")
					if (switched) yield* restartRun(current, now)
					const [row] = yield* db.run(
						SQLite.update(schema.customerConnectionsTable)
							// `undefined` leaves a column as it is.
							.set({
								config: nextConfig,
								hasWebhookSecret: secrets?.hasWebhookSecret,
								externalAccountId: account?.externalAccountId,
								externalAccountName:
									account === null ? undefined : account.externalAccountName,
								status: lifted ? ("active" as const) : undefined,
								nextSyncAt: lifted ? now : undefined,
								consecutiveFailures: lifted ? 0 : undefined,
								updatedAt: now,
							})
							.where(($) => [$.id.eq(connectionId)])
							.returning(),
					)
					return row
				}),
			)
		}, remap),

		"customers.connection.disconnect": Effect.fn("Customers.connectionDisconnect")(function* ({
			connectionId,
		}) {
			yield* requireAdmin
			const now = yield* currentTime
			yield* requireConnection(connectionId)
			return yield* txOnly(
				Effect.gen(function* () {
					yield* disconnectConnections([connectionId], now)
					yield* requestCompute
				}),
			)
		}, remap),

		"customers.connection.syncNow": Effect.fn("Customers.connectionSyncNow")(function* ({
			connectionId,
		}) {
			yield* requireAdmin
			const connection = yield* requireConnection(connectionId)
			if (connection.status === "disconnected") return yield* notFound("connection", connectionId)
			yield* adapterOf(connection.provider)
			const now = yield* currentTime
			return yield* txOnly(
				Effect.gen(function* () {
					const running = yield* db.first(
						SQLite.from(schema.customerSyncRunsTable)
							.select("id")
							.where(($) => [$.connectionId.eq(connectionId), $.status.eq("running")])
							.limit(1),
					)
					// Until a backfill succeeded, any run is one (a partial import is not history).
					if (Option.isNone(running)) {
						yield* ingest.startRun(
							connectionId,
							connection.backfilledAt === null ? "backfill" : "manual",
						)
					}
					yield* db.run(
						SQLite.update(schema.customerConnectionsTable)
							.set({ nextSyncAt: now, updatedAt: now })
							.where(($) => [$.id.eq(connectionId)]),
					)
				}),
			)
		}, remap),
	} satisfies Partial<AdminHandlers>
})
