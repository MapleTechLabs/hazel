/**
 * A data source's detail as data (the deleted Foldkit `page/customers/settings/sources/model.ts`,
 * `docs/customers/spec.md` §5): its settings fields read and edited, what a save sends, the rows
 * it shows (metrics for their units, recent impersonations) and their live queries.
 */
import {
	type IntegrationConfig,
	type KeyValueListField,
	type SettingsField,
} from "@hazel/customer-integrations"
import type { ClientData } from "@hazel/client-data"
import * as Customers from "@hazel/domain/customers"
import {
	CustomerImpersonationId,
	CustomerMetricDefinitionId,
	type OrganizationId,
	UserId,
} from "@hazel/schema"
import { and, eq } from "@tanstack/db"
import { Schema, type Stream } from "effect"
import { withData } from "../../../app/live"
import { providerOf } from "../../data/providers"
import { msOf, withCustomersSourceIn } from "../../data/queries"
import { readField } from "./config"

// ROWS

/** A source's metric, for its unit: the one the source gives, and the one set by hand. */
export const UnitMetricRow = Schema.Struct({
	id: CustomerMetricDefinitionId,
	key: Schema.String,
	name: Schema.String,
	provider: Customers.CustomerProvider,
	unit: Schema.NullOr(Schema.String),
	customUnit: Schema.NullOr(Schema.String),
})
export type UnitMetricRow = typeof UnitMetricRow.Type

/** One impersonation a member started (synced to admins, the last 30 days). */
export const ImpersonationRow = Schema.Struct({
	id: CustomerImpersonationId,
	userId: UserId,
	/** The contact's name, else email, when it started. */
	contactLabel: Schema.NullOr(Schema.String),
	/** Null: the customer is gone (merged or deleted). */
	accountName: Schema.NullOr(Schema.String),
	createdAtMs: Schema.Finite,
})
export type ImpersonationRow = typeof ImpersonationRow.Type

/** The sources' own metrics (not Hazel's built-ins), by name. */
export const unitMetricsStream = <Message>(
	organizationId: OrganizationId,
	toMessage: (metrics: ReadonlyArray<UnitMetricRow>) => Message,
): Stream.Stream<Message, never, ClientData> =>
	withData((data) =>
		withCustomersSourceIn(data)(
			organizationId,
			data.liveQueryStream<Customers.MetricDefinition, Message>(
				(q) =>
					q
						.from({ metric: data.collections.customerMetricDefinitionCollection })
						.where(({ metric }) =>
							and(eq(metric.organizationId, organizationId), eq(metric.builtIn, false)),
						)
						.orderBy(({ metric }) => metric.name, "asc"),
				(rows) =>
					toMessage(
						rows.flatMap((row) =>
							row.provider === null
								? []
								: [
										{
											id: row.id,
											key: row.key,
											name: row.name,
											provider: row.provider,
											unit: row.unit,
											customUnit: row.customUnit,
										},
									],
						),
					),
			),
		),
	)

/** The recent impersonations shown, newest first. */
const IMPERSONATION_LIMIT = 20

/** The last impersonations, newest first, with their customer's name. */
export const impersonationsStream = <Message>(
	organizationId: OrganizationId,
	toMessage: (impersonations: ReadonlyArray<ImpersonationRow>) => Message,
): Stream.Stream<Message, never, ClientData> =>
	withData((data) =>
		withCustomersSourceIn(data)(
			organizationId,
			data.liveQueryStream<
				{ readonly impersonation: Customers.Impersonation; readonly account?: Customers.Account },
				Message
			>(
				(q) =>
					q
						.from({ impersonation: data.collections.customerImpersonationCollection })
						.leftJoin(
							{ account: data.collections.customerAccountCollection },
							({ impersonation, account }) => eq(impersonation.accountId, account.id),
						)
						.where(({ impersonation }) => eq(impersonation.organizationId, organizationId))
						.orderBy(({ impersonation }) => impersonation.createdAt, "desc")
						.limit(IMPERSONATION_LIMIT),
				(rows) =>
					toMessage(
						rows.map(({ impersonation, account }) => ({
							id: impersonation.id,
							userId: impersonation.userId,
							contactLabel: impersonation.contactLabel,
							accountName:
								account === undefined || account.deletedAt !== null ? null : account.name,
							createdAtMs: msOf(impersonation.createdAt),
						})),
					),
			),
		),
	)

// SETTINGS FIELDS

/** The `settings` fields the config's integration declares, in order. */
export const settingsFieldsOf = (config: Customers.ConnectionConfig): ReadonlyArray<SettingsField> =>
	Object.values(providerOf(config._tag).settings ?? {})

const StringList = Schema.Array(Schema.String)
const Rows = Schema.Array(Schema.Record(Schema.String, Schema.String))

export type ConfigRows = ReadonlyArray<Readonly<Record<string, string>>>

/** A settings string list in `config`. */
export const configList = (config: Customers.ConnectionConfig, key: string): ReadonlyArray<string> =>
	readField(config, key, StringList, [])

/** A settings key-value list in `config`. */
export const configRows = (config: Customers.ConnectionConfig, key: string): ConfigRows =>
	readField(config, key, Rows, [])

export const cellOf = (row: Readonly<Record<string, string>>, key: string): string => row[key] ?? ""

/** A settings number in `config`. */
export const configNumber = (config: Customers.ConnectionConfig, key: string): number =>
	readField(config, key, Schema.Number, 0)

/** `config` with a settings field replaced: a draft may hold what the schema refuses until saved. */
export const withConfigValue = (
	config: IntegrationConfig,
	key: string,
	value: ConfigRows | ReadonlyArray<string> | number,
): IntegrationConfig => ({ ...config, [key]: value })

/** Why the settings can't be saved yet: a row of a key-value list has a blank cell. */
export const settingsProblemOf = (config: IntegrationConfig): string | null =>
	settingsFieldsOf(config).flatMap((field) =>
		"columns" in field &&
		configRows(config, field.key).some((row) =>
			field.columns.some((column) => cellOf(row, column.key).trim() === ""),
		)
			? [field.incompleteProblem]
			: [],
	)[0] ?? null

export const isSettingsValid = (config: IntegrationConfig): boolean => settingsProblemOf(config) === null

/** Edits a declared settings field; a key its integration does not declare changes nothing. */
export const editSettingsField = (
	config: IntegrationConfig,
	key: string,
	edit: (config: IntegrationConfig, field: SettingsField) => IntegrationConfig,
): IntegrationConfig => {
	const field = settingsFieldsOf(config).find((candidate) => candidate.key === key)
	return field === undefined ? config : edit(config, field)
}

export const editStringList = (
	config: IntegrationConfig,
	key: string,
	edit: (values: ReadonlyArray<string>) => ReadonlyArray<string>,
): IntegrationConfig =>
	editSettingsField(config, key, (current, field) =>
		"columns" in field || "options" in field
			? current
			: withConfigValue(current, key, edit(configList(current, key))),
	)

export const editRows = (
	config: IntegrationConfig,
	key: string,
	edit: (rows: ConfigRows, field: KeyValueListField) => ConfigRows,
): IntegrationConfig =>
	editSettingsField(config, key, (current, field) =>
		"columns" in field ? withConfigValue(current, key, edit(configRows(current, key), field)) : current,
	)

/** What a save sends: the settings lists trimmed, blank strings dropped. */
export const cleaned = (config: IntegrationConfig): IntegrationConfig =>
	settingsFieldsOf(config).reduce((current, field) => {
		if ("options" in field) return current
		if ("columns" in field)
			return withConfigValue(
				current,
				field.key,
				configRows(current, field.key).map((row) =>
					Object.fromEntries(field.columns.map(({ key }) => [key, cellOf(row, key).trim()])),
				),
			)
		return withConfigValue(
			current,
			field.key,
			configList(current, field.key)
				.map((value) => value.trim())
				.filter((value) => value !== ""),
		)
	}, config)
