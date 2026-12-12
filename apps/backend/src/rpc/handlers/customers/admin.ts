/** The customers settings and data sources (`CustomerAdminRpcs`): admins and owners. */
import { type InfraError } from "../../../lib/infra-errors"
import { Database, SQLite, schema } from "@hazel/db"
import { InternalServerError } from "@hazel/domain"
import { isIntegrationId } from "@hazel/customer-integrations"
import { TEMPLATES } from "@hazel/domain/customers"
import { CustomerAdminRpcs, CustomerImpersonationError } from "@hazel/domain/rpc"
import type { CustomerAccountId, UserId } from "@hazel/schema"
import { Effect, Layer, Option } from "effect"
import { NonProductionStage } from "../../../lib/stage"
import { IntegrationEncryption } from "../../../services/integration-encryption"
import {
	requireAdmin,
	requireImpersonator,
	requireOwnOrganization,
} from "../../../worker/objects/customers/access"
import { loadCredentials } from "../../../worker/objects/customers/credentials"
import { seedDemo } from "../../../worker/objects/customers/demo"
import {
	accountsWithFlag,
	sendFeatureFlags,
	writeFeatureFlags,
} from "../../../worker/objects/customers/feature-flags"
import {
	linkAccounts,
	setEnvironment,
	setPrimaryAccount,
	unlinkAccount,
} from "../../../worker/objects/customers/groups"
import { CustomerIngest } from "../../../worker/objects/customers/ingest"
import { ignoreRuleMatches, normalizeDomain } from "../../../worker/objects/customers/ingest-live"
import { CustomerProviders } from "../../../worker/objects/customers/providers"
import { CustomersServicesLive } from "../../../worker/objects/customers/services"
import { liveAccount } from "../../../worker/objects/customers/read"
import { requestCompute } from "../../../worker/objects/customers/schedule"
import { inList } from "../../../worker/objects/customers/sql"
import {
	remap,
	currentTime,
	notFound,
	invalid,
	withTx,
	txOnly,
	requireAccount,
	closeRuleSignals,
	storeFailed,
} from "./shared"
import { connectionHandlers } from "./connections"

export const CustomerAdminRpcLive = CustomerAdminRpcs.toLayer(
	Effect.gen(function* () {
		const db = yield* Database.Database
		const ingest = yield* CustomerIngest
		const providers = yield* CustomerProviders
		const encryption = yield* IntegrationEncryption

		const connections = yield* connectionHandlers

		const requireRecord = (recordId: schema.CustomerUnmatchedRecord["id"]) =>
			Effect.flatMap(
				db.first(
					SQLite.from(schema.customerUnmatchedRecordsTable)
						.select()
						.where(($) => [$.id.eq(recordId)])
						.limit(1),
				),
				Option.match({
					onNone: () => Effect.fail(notFound("unmatched_record", recordId)),
					onSome: Effect.succeed,
				}),
			)

		const linkRecord = (
			recordId: schema.CustomerUnmatchedRecord["id"],
			accountId: CustomerAccountId,
			by: UserId,
		) =>
			ingest
				.link(recordId, accountId, by)
				.pipe(
					Effect.catchTag("CustomerIngestRejectedError", (error) =>
						Effect.fail(invalid(error.message)),
					),
				)

		/**
		 * The source first, then the accounts it accepted (and `also`) in one transaction, committed even
		 * when it refused some: the error comes after.
		 */
		const featureFlags = Effect.fn("Customers.featureFlags")(function* (
			input: Parameters<typeof sendFeatureFlags>[0],
			also: Effect.Effect<unknown, InfraError, Database.Database> = Effect.void,
		) {
			const { writes, error } = yield* sendFeatureFlags(input).pipe(
				Effect.provideService(CustomerProviders, providers),
				Effect.provideService(IntegrationEncryption, encryption),
			)
			const now = yield* currentTime
			const answer = yield* txOnly(
				Effect.andThen(
					writeFeatureFlags(writes, input.changes, now),
					Option.isNone(error) ? also : Effect.void,
				),
			)
			if (Option.isSome(error)) return yield* error.value
			return answer
		})

		return {
			"customers.rule.create": Effect.fn("Customers.ruleCreate")(function* ({
				rule,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireAdmin
				return yield* withTx(
					Effect.gen(function* () {
						const template = rule.config._tag
						const [row] = yield* db.run(
							SQLite.insertInto(schema.customerSignalRulesTable)
								.values({
									organizationId,
									name: rule.name,
									template,
									kind: TEMPLATES[template].kind,
									severity: rule.severity,
									config: rule.config,
									scope: rule.scope,
									enabled: rule.enabled,
									createdBy: actor.userId,
									updatedBy: actor.userId,
								})
								.returning(),
						)
						yield* requestCompute
						return row
					}),
				)
			}, remap),

			"customers.rule.update": Effect.fn("Customers.ruleUpdate")(function* ({ ruleId, rule }) {
				const actor = yield* requireAdmin
				const now = yield* currentTime
				return yield* withTx(
					Effect.gen(function* () {
						const found = yield* db.first(
							SQLite.from(schema.customerSignalRulesTable)
								.select()
								.where(($) => [$.id.eq(ruleId), $.deletedAt.isNull()])
								.limit(1),
						)
						if (Option.isNone(found)) return yield* notFound("rule", ruleId)
						if (found.value.template !== rule.config._tag) {
							return yield* invalid(
								"A rule's template cannot change; create a new rule instead",
							)
						}
						const [row] = yield* db.run(
							SQLite.update(schema.customerSignalRulesTable)
								.set({
									name: rule.name,
									severity: rule.severity,
									config: rule.config,
									scope: rule.scope,
									enabled: rule.enabled,
									updatedBy: actor.userId,
									updatedAt: now,
								})
								.where(($) => [$.id.eq(ruleId)])
								.returning(),
						)
						if (found.value.enabled && !rule.enabled) yield* closeRuleSignals(ruleId, now)
						yield* requestCompute
						return row
					}),
				)
			}, remap),

			"customers.rule.delete": Effect.fn("Customers.ruleDelete")(function* ({ ruleId }) {
				yield* requireAdmin
				const now = yield* currentTime
				return yield* txOnly(
					Effect.gen(function* () {
						const [row] = yield* db.run(
							SQLite.update(schema.customerSignalRulesTable)
								.set({ deletedAt: now, updatedAt: now })
								.where(($) => [$.id.eq(ruleId), $.deletedAt.isNull()])
								.returning("id"),
						)
						if (row === undefined) return yield* notFound("rule", ruleId)
						yield* closeRuleSignals(ruleId, now)
					}),
				)
			}, remap),

			"customers.settings.update": Effect.fn("Customers.settingsUpdate")(function* ({
				attention,
				reportingCurrency,
				addOnPlans,
				supportTriage,
			}) {
				const actor = yield* requireAdmin
				// The open payload schema no longer refuses an unknown source, and this RPC declares no
				// request error: it fails as the schema's refusal did, with nothing written.
				const unknown = attention?.requiredSources.find((source) => !isIntegrationId(source))
				if (unknown !== undefined)
					return yield* new InternalServerError({ message: `Unknown data source: ${unknown}` })
				const now = yield* currentTime
				return yield* txOnly(
					Effect.gen(function* () {
						yield* db.run(
							SQLite.update(schema.customerSettingsTable)
								// `undefined` leaves a column as it is.
								.set({
									attention,
									reportingCurrency: reportingCurrency?.toLowerCase(),
									addOnPlans,
									supportTriage:
										supportTriage === undefined
											? undefined
											: { ...supportTriage, about: supportTriage.about.trim() },
									updatedBy: actor.userId,
									updatedAt: now,
								})
								.allRows(),
						)
						yield* requestCompute
					}),
				)
			}, remap),

			...connections,

			"customers.account.link": Effect.fn("Customers.accountLink")(function* ({
				accountId,
				primaryAccountId,
			}) {
				const actor = yield* requireAdmin
				const now = yield* currentTime
				return yield* txOnly(
					Effect.gen(function* () {
						const source = yield* requireAccount(accountId)
						const primary = yield* requireAccount(primaryAccountId)
						yield* linkAccounts(source, primary, actor.userId, now)
					}),
				)
			}, remap),

			"customers.account.unlink": Effect.fn("Customers.accountUnlink")(function* ({ accountId }) {
				const actor = yield* requireAdmin
				const now = yield* currentTime
				return yield* txOnly(
					Effect.flatMap(requireAccount(accountId), (account) =>
						unlinkAccount(account, actor.userId, now),
					),
				)
			}, remap),

			"customers.account.setPrimary": Effect.fn("Customers.accountSetPrimary")(function* ({
				accountId,
			}) {
				const actor = yield* requireAdmin
				const now = yield* currentTime
				return yield* txOnly(
					Effect.flatMap(requireAccount(accountId), (account) =>
						setPrimaryAccount(account, actor.userId, now),
					),
				)
			}, remap),

			"customers.account.setEnvironment": Effect.fn("Customers.accountSetEnvironment")(function* ({
				accountId,
				environment,
			}) {
				// What everyone sees the environment as, like the customer's name.
				const actor = yield* requireAdmin
				const now = yield* currentTime
				return yield* txOnly(
					Effect.flatMap(requireAccount(accountId), (account) =>
						setEnvironment(account, environment, actor.userId, now),
					),
				)
			}, remap),

			"customers.unmatched.link": Effect.fn("Customers.unmatchedLink")(function* ({
				recordId,
				accountId,
			}) {
				const actor = yield* requireAdmin
				return yield* txOnly(
					Effect.gen(function* () {
						yield* requireRecord(recordId)
						yield* requireAccount(accountId)
						yield* linkRecord(recordId, accountId, actor.userId)
					}),
				)
			}, remap),

			"customers.unmatched.createAccount": Effect.fn("Customers.unmatchedCreateAccount")(function* ({
				recordId,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireAdmin
				const result = yield* withTx(
					Effect.gen(function* () {
						const record = yield* requireRecord(recordId)
						if (record.entityType !== "account" || record.status !== "open") {
							return yield* invalid("Only an open account record can become a customer")
						}
						// Linking replays the record's op, which brings its name and domains.
						const domain = record.domain === null ? null : normalizeDomain(record.domain)
						const [account] = yield* db.run(
							SQLite.insertInto(schema.customerAccountsTable)
								.values({
									organizationId,
									name: record.label,
									domains: domain === null ? [] : [domain],
								})
								.returning("id"),
						)
						yield* linkRecord(recordId, account.id, actor.userId)
						return { accountId: account.id }
					}),
				)
				return result
			}, remap),

			"customers.unmatched.ignore": Effect.fn("Customers.unmatchedIgnore")(function* ({
				recordId,
				rule,
			}) {
				const actor = yield* requireAdmin
				const now = yield* currentTime
				return yield* withTx(
					Effect.gen(function* () {
						const record = yield* requireRecord(recordId)
						if (record.status !== "open")
							return yield* invalid(`The record is already ${record.status}`)
						yield* db.run(
							SQLite.update(schema.customerUnmatchedRecordsTable)
								.set({
									status: "ignored",
									resolvedByUserId: actor.userId,
									resolvedAt: now,
									updatedAt: now,
								})
								.where(($) => [$.id.eq(recordId)]),
						)
						if (rule !== undefined) {
							const [created] = yield* db.run(
								SQLite.insertInto(schema.customerIgnoreRulesTable)
									.values({
										provider: record.provider,
										entityType: record.entityType,
										field: rule.field,
										pattern: rule.pattern,
										createdBy: actor.userId,
									})
									.returning(),
							)
							// The open records it already covers go too.
							const open = yield* db.run(
								SQLite.from(schema.customerUnmatchedRecordsTable)
									.select()
									.where(($) => [
										$.provider.eq(record.provider),
										$.entityType.eq(record.entityType),
										$.status.eq("open"),
									]),
							)
							const covered = open
								.filter((row) =>
									ignoreRuleMatches(created, row.entityType, row.provider, {
										email: row.email,
										domains: row.domain === null ? [] : [row.domain],
										name: row.label,
										externalId: row.externalId,
									}),
								)
								.map((row) => row.id)
							if (covered.length > 0) {
								yield* db.run(
									SQLite.update(schema.customerUnmatchedRecordsTable)
										.set({
											status: "ignored",
											resolvedByUserId: actor.userId,
											resolvedAt: now,
											updatedAt: now,
										})
										.where(($) => [inList($.id, covered)]),
								)
							}
							return { ignoredRecordIds: [recordId, ...covered] }
						}
						return { ignoredRecordIds: [recordId] }
					}),
				)
			}, remap),

			"customers.featureFlag.create": Effect.fn("Customers.featureFlagCreate")(function* ({
				id,
				key,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireAdmin
				return yield* withTx(
					Effect.gen(function* () {
						const [row] = yield* db.run(
							SQLite.insertInto(schema.customerFeatureFlagsTable)
								.values({
									id, // `undefined`: the column's default
									organizationId,
									key,
									createdBy: actor.userId,
								})
								.onConflictDoNothing()
								.returning(),
						)
						if (row === undefined) return yield* invalid(`The feature flag ${key} already exists`)
						return row
					}),
				)
			}, remap),

			"customers.featureFlag.delete": Effect.fn("Customers.featureFlagDelete")(function* ({ key }) {
				yield* requireAdmin
				const deleteFlag = db.run(
					SQLite.deleteFrom(schema.customerFeatureFlagsTable).where(($) => [$.key.eq(key)]),
				)
				const accountIds = yield* accountsWithFlag(key)
				if (accountIds.length === 0) return yield* txOnly(deleteFlag)
				return yield* featureFlags(
					{ accountIds, changes: { [key]: null }, requireRecord: false },
					deleteFlag,
				)
			}, remap),

			"customers.featureFlags.set": Effect.fn("Customers.featureFlagsSet")(function* ({
				accountIds,
				keys,
				enabled,
			}) {
				yield* requireAdmin
				for (const accountId of new Set(accountIds)) yield* requireAccount(accountId)
				return yield* featureFlags({
					accountIds,
					changes: Object.fromEntries(keys.map((key) => [key, enabled ? true : null])),
					requireRecord: true,
				})
			}, remap),

			"customers.ignoreRule.delete": Effect.fn("Customers.ignoreRuleDelete")(function* ({ ruleId }) {
				yield* requireAdmin
				return yield* txOnly(
					Effect.gen(function* () {
						const [row] = yield* db.run(
							SQLite.deleteFrom(schema.customerIgnoreRulesTable)
								.where(($) => [$.id.eq(ruleId)])
								.returning("id"),
						)
						if (row === undefined) return yield* notFound("ignore_rule", ruleId)
					}),
				)
			}, remap),

			"customers.impersonator.grant": Effect.fn("Customers.impersonatorGrant")(function* ({
				id,
				userId,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireAdmin
				const member = yield* db.first(
					SQLite.from(schema.customerMembersTable)
						.select("userId")
						.where(($) => [$.userId.eq(userId)])
						.limit(1),
				)
				if (Option.isNone(member)) return yield* invalid("Not a member of the organization")
				return yield* txOnly(
					db.run(
						SQLite.insertInto(schema.customerImpersonatorsTable)
							.values({ id, organizationId, userId, grantedBy: actor.userId })
							.onConflictDoNothing({ target: ["userId"] }),
					),
				)
			}, remap),

			"customers.impersonator.revoke": Effect.fn("Customers.impersonatorRevoke")(function* ({
				userId,
			}) {
				yield* requireAdmin
				return yield* txOnly(
					db.run(
						SQLite.deleteFrom(schema.customerImpersonatorsTable).where(($) => [
							$.userId.eq(userId),
						]),
					),
				)
			}, remap),

			"customers.impersonation.start": Effect.fn("Customers.impersonationStart")(function* ({
				contactId,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireImpersonator
				const contact = yield* db.first(
					SQLite.from(schema.customerContactsTable)
						.select("id", "accountId", "name", "email")
						.where(($) => [$.id.eq(contactId), $.deletedAt.isNull()])
						.limit(1),
				)
				if (Option.isNone(contact)) return yield* notFound("contact", contactId)
				const account = yield* liveAccount(contact.value.accountId)
				if (Option.isNone(account)) return yield* notFound("contact", contactId)
				// The live connections whose provider can impersonate.
				const connections = (yield* db.run(
					SQLite.from(schema.customerConnectionsTable)
						.select()
						.where(($) => [$.status.neq("disconnected")]),
				)).flatMap((connection) => {
					const impersonate = Option.getOrUndefined(providers.get(connection.provider))?.impersonate
					return impersonate === undefined ? [] : [{ connection, impersonate }]
				})
				if (connections.length === 0) {
					return yield* new CustomerImpersonationError({
						reason: "unavailable",
						message: "No connected data source can sign in as a customer's user",
					})
				}
				const refs = yield* db.run(
					SQLite.from(schema.customerExternalRefsTable)
						.select("connectionId", "externalId")
						.where(($) => [
							$.entityType.eq("contact"),
							$.entityId.eq(contactId),
							$.staleAt.isNull(),
						]),
				)
				const target = connections.flatMap(({ connection, impersonate }) => {
					const ref = refs.find((r) => r.connectionId === connection.id)
					return ref === undefined
						? []
						: [{ connection, impersonate, externalUserId: ref.externalId }]
				})[0]
				if (target === undefined) {
					return yield* new CustomerImpersonationError({
						reason: "no_user",
						message: "This contact has no user in the connected sign-in provider",
					})
				}
				const credentials = yield* loadCredentials(target.connection).pipe(
					Effect.provideService(IntegrationEncryption, encryption),
					Effect.mapError(storeFailed),
				)
				if (Option.isNone(credentials)) {
					return yield* new CustomerImpersonationError({
						reason: "unavailable",
						message: "The data source is disconnected",
					})
				}
				const token = yield* target.impersonate(credentials.value, {
					externalUserId: target.externalUserId,
					actorUserId: actor.userId,
				})
				yield* Effect.annotateCurrentSpan({
					"customers.provider": target.connection.provider,
					"customers.contact_id": contactId,
				})
				// The grant or the contact may have gone while the source answered: then no link (the token
				// expires unused).
				yield* requireImpersonator
				const still = yield* db.first(
					SQLite.from(schema.customerContactsTable)
						.select("id")
						.where(($) => [$.id.eq(contactId), $.deletedAt.isNull()])
						.limit(1),
				)
				if (Option.isNone(still) || Option.isNone(yield* liveAccount(contact.value.accountId))) {
					return yield* notFound("contact", contactId)
				}
				return yield* withTx(
					Effect.as(
						db.run(
							SQLite.insertInto(schema.customerImpersonationsTable).values({
								organizationId,
								userId: actor.userId,
								provider: target.connection.provider,
								accountId: contact.value.accountId,
								contactId,
								contactLabel: contact.value.name ?? contact.value.email,
								externalUserId: target.externalUserId,
								externalTokenId: token.tokenId,
							}),
						),
						{ url: token.url },
					),
				)
			}, remap),

			"customers.metric.setUnit": Effect.fn("Customers.metricSetUnit")(function* ({ metricKey, unit }) {
				yield* requireAdmin
				const now = yield* currentTime
				return yield* txOnly(
					Effect.gen(function* () {
						const [row] = yield* db.run(
							SQLite.update(schema.customerMetricDefinitionsTable)
								.set({ customUnit: unit?.trim() || null, updatedAt: now })
								.where(($) => [$.key.eq(metricKey), $.builtIn.eq(false)])
								.returning("id"),
						)
						if (row === undefined) return yield* notFound("metric", metricKey)
					}),
				)
			}, remap),

			"customers.demo.seed": Effect.fn("Customers.demoSeed")(function* ({
				accounts,
				seed,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireAdmin
				const enabled = yield* NonProductionStage.pipe(Effect.orElseSucceed(() => false))
				if (!enabled) return yield* invalid("Demo data is disabled on this stage")
				yield* seedDemo({
					organizationId,
					by: actor.userId,
					now: yield* currentTime,
					accounts: accounts === undefined ? undefined : Math.min(1000, Math.max(1, accounts)),
					seed,
				}).pipe(Effect.provideService(CustomerIngest, ingest))
				return yield* txOnly(Effect.void)
			}, remap),
		}
	}),
).pipe(Layer.provide(CustomersServicesLive))
