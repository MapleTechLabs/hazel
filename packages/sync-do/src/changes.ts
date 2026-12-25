/**
 * The `_changes` log: `AFTER INSERT/UPDATE/DELETE` triggers on every tracked table record
 * `(tbl, pk, op)`, so repository code needs no changes to be tracked. `seq` is AUTOINCREMENT, so it
 * is never reused, even after pruning.
 */
import {
	installMeta,
	quoteIdent,
	readMeta,
	readMetaNumber,
	type SqlStorageLike,
	writeMeta,
} from "./sql-storage.ts"
import { Option, Schema } from "effect"
import * as SQLite from "@maple-dev/effect-orm/sqlite"
import { changesTable, sqliteMasterTable } from "./store.ts"

export type ChangeOp = "insert" | "update" | "delete"

export interface Change {
	readonly tbl: string
	/** The row's key columns joined with `:`. */
	readonly pk: string
	readonly op: ChangeOp
}

export interface TrackedTable {
	readonly name: string
	readonly key: ReadonlyArray<string>
}

export interface RetentionPolicy {
	/** Never prune the newest this-many changes, however old. */
	readonly keepLatest: number
	/** Drop changes older than this (outside the newest `keepLatest`). */
	readonly maxAgeMs: number
}

export const DEFAULT_RETENTION: RetentionPolicy = { keepLatest: 50_000, maxAgeMs: 7 * 24 * 60 * 60 * 1000 }

/** Bump when the trigger SQL changes, so existing objects recreate their triggers. */
const TRIGGER_VERSION = 1
const SIGNATURE_KEY = "changes.signature"
/** Every change at or below this seq was pruned; a `since` below it cannot catch up. */
const FLOOR_KEY = "changes.floor"

const NOW_MS = `CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)`

const CHANGES_TABLE = `CREATE TABLE IF NOT EXISTS _changes (
	seq INTEGER PRIMARY KEY AUTOINCREMENT,
	tbl TEXT NOT NULL,
	pk TEXT NOT NULL,
	op TEXT NOT NULL,
	at INTEGER NOT NULL
)`

const triggerNames = (table: string) =>
	(["ins", "upd", "del"] as const).map((suffix) => `_sync_${table}_${suffix}`)

const pkExpr = (row: "NEW" | "OLD", key: ReadonlyArray<string>) =>
	key.map((column) => `CAST(${row}.${quoteIdent(column)} AS TEXT)`).join(` || ':' || `)

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`

const triggerStatements = ({ name, key }: TrackedTable): ReadonlyArray<string> => {
	const [ins, upd, del] = triggerNames(name).map(quoteIdent)
	const table = quoteIdent(name)
	const tbl = literal(name)
	const oldPk = pkExpr("OLD", key)
	const newPk = pkExpr("NEW", key)
	return [
		`CREATE TRIGGER ${ins} AFTER INSERT ON ${table} BEGIN
			INSERT INTO _changes (tbl, pk, op, at) VALUES (${tbl}, ${newPk}, 'insert', ${NOW_MS});
		END`,
		// A key change is a delete of the old key and an insert of the new one.
		`CREATE TRIGGER ${upd} AFTER UPDATE ON ${table} BEGIN
			INSERT INTO _changes (tbl, pk, op, at)
				SELECT ${tbl}, ${oldPk}, 'delete', ${NOW_MS} WHERE (${oldPk}) IS NOT (${newPk});
			INSERT INTO _changes (tbl, pk, op, at) VALUES (
				${tbl}, ${newPk}, CASE WHEN (${oldPk}) IS (${newPk}) THEN 'update' ELSE 'insert' END, ${NOW_MS}
			);
		END`,
		`CREATE TRIGGER ${del} AFTER DELETE ON ${table} BEGIN
			INSERT INTO _changes (tbl, pk, op, at) VALUES (${tbl}, ${oldPk}, 'delete', ${NOW_MS});
		END`,
	]
}

const signatureOf = (tables: ReadonlyArray<TrackedTable>) =>
	JSON.stringify({
		v: TRIGGER_VERSION,
		tables: [...tables]
			.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
			.map(({ name, key }) => ({ name, key })),
	})

/** The tables an installed signature names (`signatureOf`). */
const decodeSignature = Schema.decodeUnknownOption(
	Schema.fromJsonString(Schema.Struct({ tables: Schema.Array(Schema.Struct({ name: Schema.String })) })),
)

/** Every expected trigger is in `sqlite_master` (a table rebuild drops its triggers). */
const triggersPresent = (sql: SqlStorageLike, tables: ReadonlyArray<TrackedTable>): boolean => {
	const present = new Set(
		SQLite.runSync(
			sql,
			SQLite.from(sqliteMasterTable)
				.select("name")
				.where(($) => [$.type.eq("trigger")]),
		).map((row) => row.name),
	)
	return tables.every((table) => triggerNames(table.name).every((name) => present.has(name)))
}

/**
 * Create `_changes` and the triggers. Idempotent and cheap when nothing changed; when the table or
 * key set differs from the installed one, or a trigger is missing, every previous trigger is
 * dropped and recreated. The tracked tables must already exist.
 */
export const installChangeTracking = (sql: SqlStorageLike, tables: ReadonlyArray<TrackedTable>): void => {
	installMeta(sql)
	sql.exec(CHANGES_TABLE)
	sql.exec(`CREATE INDEX IF NOT EXISTS _changes_at ON _changes (at)`)
	const signature = signatureOf(tables)
	const installed = readMeta(sql, SIGNATURE_KEY)
	if (installed === signature && triggersPresent(sql, tables)) return

	if (installed !== undefined) {
		// An unreadable signature names no tables: the current tables' triggers are recreated below.
		const previous = Option.getOrElse(decodeSignature(installed), () => ({ tables: [] }))
		for (const table of previous.tables) {
			for (const trigger of triggerNames(table.name))
				sql.exec(`DROP TRIGGER IF EXISTS ${quoteIdent(trigger)}`)
		}
	}
	for (const table of tables) {
		if (table.key.length === 0) throw new Error(`Tracked table ${table.name} has no key columns`)
		for (const trigger of triggerNames(table.name))
			sql.exec(`DROP TRIGGER IF EXISTS ${quoteIdent(trigger)}`)
		for (const statement of triggerStatements(table)) sql.exec(statement)
	}
	writeMeta(sql, SIGNATURE_KEY, signature)
}

/** The lowest `since` that can still catch up: every change after it is retained. */
export const oldestSeq = (sql: SqlStorageLike): number => readMetaNumber(sql, FLOOR_KEY)

/** The newest change's seq (0 before the first change). */
export const headSeq = (sql: SqlStorageLike): number => {
	const head = SQLite.runSync(
		sql,
		SQLite.from(changesTable).select(($) => ({ head: SQLite.max($.seq) })),
	)[0]?.head
	// Pruning deletes every row up to the floor, so any row left is above it: only an empty log needs it.
	return head ?? oldestSeq(sql)
}

export interface ChangeBatch {
	/** The last seq read (equal to `after` when nothing was). */
	readonly through: number
	/** Number of raw log rows read; equal to `limit` when more may follow. */
	readonly read: number
	/** Coalesced per `(tbl, pk)`, latest op wins, in order of each key's latest change. */
	readonly changes: ReadonlyArray<Change>
}

/** Up to `limit` raw changes after `after`, coalesced. */
export const readChanges = (sql: SqlStorageLike, after: number, limit: number): ChangeBatch => {
	const rows = SQLite.runSync(
		sql,
		SQLite.from(changesTable)
			.select("seq", "tbl", "pk", "op")
			.where(($) => [$.seq.gt(after)])
			.orderBy(["seq", "asc"])
			.limit(limit),
	)
	const latest = new Map<string, Change>()
	for (const row of rows) {
		const id = `${row.tbl}\u0000${row.pk}`
		latest.delete(id)
		latest.set(id, { tbl: row.tbl, pk: row.pk, op: row.op as ChangeOp })
	}
	const last = rows[rows.length - 1]
	return {
		through: last === undefined ? after : last.seq,
		read: rows.length,
		changes: [...latest.values()],
	}
}

export interface PruneOptions extends Partial<RetentionPolicy> {
	readonly now: number
	/** Never prune past this seq (the runtime passes its flush cursor); read only if anything may go. */
	readonly notAfter?: () => number
}

/** Drop changes beyond the retention policy; returns the new floor (see `oldestSeq`). */
export const pruneChanges = (sql: SqlStorageLike, options: PruneOptions): number => {
	const keepLatest = options.keepLatest ?? DEFAULT_RETENTION.keepLatest
	const maxAgeMs = options.maxAgeMs ?? DEFAULT_RETENTION.maxAgeMs
	const floor = oldestSeq(sql)
	const head = headSeq(sql)
	// All within the newest `keepLatest`: nothing to prune, whatever its age.
	if (head - keepLatest <= floor) return floor
	const aged = SQLite.runSync(
		sql,
		SQLite.from(changesTable)
			.select(($) => ({ seq: SQLite.max($.seq) }))
			.where(($) => [$.at.lte(options.now - maxAgeMs)]),
	)[0]?.seq
	// `keepLatest` is a floor: only aged changes outside the newest `keepLatest` go.
	const cut = Math.min(
		aged === null || aged === undefined ? 0 : Number(aged),
		head - keepLatest,
		options.notAfter?.() ?? head,
	)
	if (cut <= floor) return floor
	SQLite.runSync(
		sql,
		SQLite.deleteFrom(changesTable).where(($) => [$.seq.lte(cut)]),
	)
	writeMeta(sql, FLOOR_KEY, String(cut))
	return cut
}

/**
 * When the oldest prunable change (outside the newest `keepLatest`) ages out, or `undefined` when
 * there is none. Changes inside the floor are skipped, so they never arm an alarm that prunes nothing.
 * `head` is `headSeq`, for a caller that has just read it.
 */
export const nextChangePruneAt = (
	sql: SqlStorageLike,
	retention: Partial<RetentionPolicy> = {},
	head = headSeq(sql),
): number | undefined => {
	const keepLatest = retention.keepLatest ?? DEFAULT_RETENTION.keepLatest
	const maxAgeMs = retention.maxAgeMs ?? DEFAULT_RETENTION.maxAgeMs
	const newestPrunable = head - keepLatest
	if (newestPrunable <= 0) return undefined
	const at = SQLite.runSync(
		sql,
		SQLite.from(changesTable)
			.select(($) => ({ at: SQLite.min($.at) }))
			.where(($) => [$.seq.lte(newestPrunable)]),
	)[0]?.at
	return at === null || at === undefined ? undefined : at + maxAgeMs
}
