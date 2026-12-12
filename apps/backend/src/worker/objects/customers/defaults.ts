/**
 * What a new `CustomersObject` starts with: the settings row, one rule per signal template (its
 * defaults), the default SLA policy, the built-in list views and the built-in metric definitions. Installed once, on the
 * object's first activation (`./bootstrap.ts`).
 */
import { Database, SQLite, schema } from "@hazel/db"
import {
	type BuiltInViewKey,
	DEFAULT_LIST_COLUMNS,
	DEFAULT_SLA_POLICY,
	SignalTemplate,
	TEMPLATES,
	type ViewFilters,
} from "@hazel/domain/customers"
import type { OrganizationId } from "@hazel/schema"
import { Effect, Option } from "effect"

/** Metric keys Hazel computes; sources may not write them. */
export const BUILT_IN_METRICS = [
	{ key: "active_users", name: "Daily active users", unit: "users", aggregation: "max" },
	{ key: "active_users_30d", name: "Active users (30 days)", unit: "users", aggregation: "last" },
	{ key: "mrr", name: "MRR", unit: "minor", aggregation: "last" },
] as const

export const isBuiltInMetric = (key: string) => BUILT_IN_METRICS.some((metric) => metric.key === key)

export const BUILT_IN_VIEWS: ReadonlyArray<{
	readonly key: BuiltInViewKey
	readonly name: string
	readonly filters: ViewFilters
}> = [
	{ key: "my_customers", name: "My customers", filters: { ownedByMe: true } },
	{ key: "paying", name: "Paying", filters: { payingOnly: true } },
	{ key: "trialing", name: "Trialing", filters: { lifecycleStages: ["trialing"] } },
	{ key: "churned", name: "Churned", filters: { lifecycleStages: ["churned"] } },
]

const RULES_PER_INSERT = 10

export const installDefaults = Effect.fn("Customers.installDefaults")(function* (
	organizationId: OrganizationId,
) {
	const db = yield* Database.Database
	yield* db.run(
		SQLite.insertInto(schema.customerSettingsTable).values({
			organizationId,
			reportingCurrency: "usd",
		}),
	)
	const rules = SignalTemplate.literals.map((template) => {
		const meta = TEMPLATES[template]
		return {
			organizationId,
			name: meta.name,
			template,
			kind: meta.kind,
			severity: meta.defaultSeverity,
			config: meta.defaultConfig,
			scope: {},
			enabled: true,
		}
	})
	// Durable Object SQLite binds at most 100 variables a statement (8 per rule).
	for (let start = 0; start < rules.length; start += RULES_PER_INSERT) {
		yield* db.run(
			SQLite.insertInto(schema.customerSignalRulesTable).values(
				rules.slice(start, start + RULES_PER_INSERT),
			),
		)
	}
	yield* db.run(
		SQLite.insertInto(schema.customerSlaPoliciesTable).values({
			organizationId,
			...DEFAULT_SLA_POLICY,
			position: 0,
		}),
	)
	yield* db.run(
		SQLite.insertInto(schema.customerSavedViewsTable).values(
			BUILT_IN_VIEWS.map((view, position) => ({
				organizationId,
				name: view.name,
				builtInKey: view.key,
				filters: view.filters,
				sort: { column: "mrr" as const, direction: "desc" as const },
				columns: DEFAULT_LIST_COLUMNS,
				position,
			})),
		),
	)
	yield* db.run(
		SQLite.insertInto(schema.customerMetricDefinitionsTable).values(
			BUILT_IN_METRICS.map((metric) => ({
				organizationId,
				key: metric.key,
				name: metric.name,
				unit: metric.unit,
				aggregation: metric.aggregation,
				builtIn: true,
			})),
		),
	)
})

/**
 * The org's customer settings. Invariant: the object's bootstrap (`jobs.ts`) installs them, with
 * `defaultsInstalled`, as soon as the org has members, before the runtime serves the object; an
 * object without members refuses every request and runs no compute. So a reader never runs without
 * them, and missing settings are a bug: a defect.
 */
export const installedSettings = Effect.flatMap(Database.Database, (db) =>
	db.first(SQLite.from(schema.customerSettingsTable).select().limit(1)),
).pipe(
	Effect.flatMap(
		Option.match({
			onNone: () => Effect.die(new Error("Customers defaults are not installed")),
			onSome: Effect.succeed,
		}),
	),
)
