/**
 * Databases on node SQLite (`node:sqlite`, Node 24+ and Bun): tests, scripts and local processes.
 * Not for Workers; import from `@hazel/db/node`.
 */
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient"
import { Effect, Layer } from "effect"
import * as SqlClient from "effect/sql/SqlClient"
import { applyMigrations, type StoreMigration, storeMigrations } from "./schema-ddl"
import { type Database, layerSqlite } from "./services/database"
import { storeNames } from "./stores"

const ADD_COLUMN = /^ALTER TABLE "([^"]+)" ADD COLUMN "([^"]+)"/

/**
 * `migration` without the `ADD COLUMN`s already applied. One database holds every store here, and a
 * table two stores share (a projection) gets each store's copy of the same column.
 */
const withoutAppliedColumns = (sql: SqlClient.SqlClient, migration: StoreMigration) =>
	Effect.gen(function* () {
		const statements: Array<string> = []
		for (const statement of migration.statements) {
			const match = ADD_COLUMN.exec(statement)
			if (match !== null) {
				const columns = yield* sql<{
					readonly name: string
				}>`SELECT "name" FROM pragma_table_info(${match[1]!})`
				if (columns.some((column) => column.name === match[2])) continue
			}
			statements.push(statement)
		}
		return { ...migration, statements }
	})

/** Applies every store's migrations to one database. */
const migrateAll = Layer.effectDiscard(
	Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		for (const store of storeNames) {
			const migrations = yield* Effect.forEach(storeMigrations[store], (migration) =>
				withoutAppliedColumns(sql, migration),
			)
			const { failed } = yield* applyMigrations(sql, store, migrations)
			// Local databases have no reason to tolerate one.
			if (failed.length > 0) return yield* Effect.die(failed[0]!.error)
		}
	}),
)

/** The client of a file (or `:memory:`), migrated on open. */
const migrated = (filename: string) =>
	migrateAll.pipe(Layer.provideMerge(SqliteClient.layer({ filename })), Layer.orDie)

/**
 * A file (or `:memory:`) database holding every store's tables, migrated on open. Provides the
 * `SqlClient` too, for code that writes SQL itself (auth storage).
 */
export const layerFile = (filename: string): Layer.Layer<Database | SqlClient.SqlClient> =>
	layerSqlite.pipe(Layer.provideMerge(migrated(filename)))

const QUOTED = /'(?:[^']|'')*'/g
/** An id or an email address. */
const VALUE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-|[^\s'@]@[^\s'@]/i

/**
 * The client, for tests, refusing a built statement whose text holds an id or an email address: the
 * text of every statement is exported on its span, so values are bound (`SQLite.bound` beside an
 * expression). effect-orm runs its statements on `withoutTransforms()`; SQL a test writes itself is
 * not checked.
 */
const checked = (sql: SqlClient.SqlClient): SqlClient.SqlClient => {
	const built = sql.withoutTransforms()
	const run = built.unsafe
	const unsafe: typeof run = (text, params) => {
		if (text.match(QUOTED)?.some((literal) => VALUE.test(literal))) {
			throw new Error(`A value is not bound: ${text}`)
		}
		return run(text, params)
	}
	const refusing = Object.assign(built, { unsafe })
	return Object.assign(sql, { withoutTransforms: () => refusing })
}

/** Puts the check of the statements' text (`checked`) over a client. */
export const layerChecked = <E, R>(
	client: Layer.Layer<SqlClient.SqlClient, E, R>,
): Layer.Layer<SqlClient.SqlClient, E, R> =>
	Layer.effect(SqlClient.SqlClient, Effect.map(SqlClient.SqlClient, checked)).pipe(Layer.provide(client))

/**
 * A fresh in-memory database with every store's tables, for tests: each build is empty, and values
 * must be bound (`layerChecked`).
 */
export const layerMemory: Layer.Layer<Database | SqlClient.SqlClient> = Layer.suspend(() =>
	layerSqlite.pipe(Layer.provideMerge(layerChecked(migrated(":memory:")))),
)
