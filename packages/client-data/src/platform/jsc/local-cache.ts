/**
 * The local cache on iOS: TanStack DB's SQLite persistence and the channels' kept states over the
 * app's own SQLite (`__native.sqlite`, files in Application Support), behind the same
 * `LocalCacheHost` the web's cache takes from a native app (`../web/local-cache-host.ts`).
 *
 * One process holds the files, so there is no lock or scratch file as in a browser tab. One user per
 * runtime: binding another user, or binding after `forget`, refuses every query until the shell
 * starts a new runtime, so no row of one user reaches another's file.
 */
import {
	type BrowserWASQLiteDatabase,
	createBrowserWASQLitePersistence,
	persistedCollectionOptions,
} from "@tanstack/browser-db-sqlite-persistence"
import type { SourceSnapshot, SourceSnapshotStore } from "@hazel/effect-db-collection"
import type { UserId } from "@hazel/schema"
import { Deferred, Effect, Layer, Schema, SynchronizedRef } from "effect"
import { LocalCache, type PersistOptions } from "../services"
import { hostFileOf, makeChannelSnapshots, openHostBackend } from "../web/channel-snapshots"
import type { LocalCacheHost } from "../web/local-cache-host"
import { type NativeBridge, type NativeSqlValue, nativeBridge } from "./bridge"

type Sqlite = NonNullable<NativeBridge["sqlite"]>

const sqlValue = (value: unknown): NativeSqlValue => {
	if (value === undefined || value === null) return null
	if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value
	if (typeof value === "bigint") return Number(value)
	if (value instanceof Uint8Array) return value
	if (value instanceof ArrayBuffer) return new Uint8Array(value)
	throw new TypeError(`SQLite takes no ${Object.prototype.toString.call(value)} parameter`)
}

const databaseOf = (sqlite: Sqlite, handle: number): BrowserWASQLiteDatabase => ({
	execute: <TRow>(sql: string, params: ReadonlyArray<unknown> = []) =>
		new Promise<ReadonlyArray<TRow>>((resolve, reject) => {
			sqlite.execute(handle, sql, params.map(sqlValue), (rows, error) => {
				if (rows === null) {
					reject(new Error(error ?? "SQLite failed"))
					return
				}
				// SAFETY: Swift answers an array of row objects; TanStack's driver names the row type it reads.
				const parsed = JSON.parse(rows) as ReadonlyArray<TRow>
				resolve(parsed)
			})
		}),
	close: () => new Promise<void>((resolve) => sqlite.close(handle, resolve)),
})

/** A `LocalCacheHost` over the app's SQLite. */
export const makeSqliteHost = (sqlite: Sqlite): LocalCacheHost => ({
	open: (name) =>
		new Promise((resolve, reject) =>
			sqlite.open(name, (handle, error) =>
				handle === null
					? reject(new Error(error ?? `Could not open ${name}`))
					: resolve(databaseOf(sqlite, handle)),
			),
		),
	remove: (name) =>
		new Promise((resolve, reject) =>
			sqlite.remove(name, (error) => (error === null ? resolve() : reject(new Error(error)))),
		),
})

const FILE_PREFIX = "hazel-cache-"
const fileOf = (userId: UserId) => `${FILE_PREFIX}${userId}.sqlite`

/** Opening, closing or deleting the cache file failed. */
class NativeCacheError extends Schema.TaggedError<NativeCacheError, { readonly brand: unique symbol }>()(
	"NativeCacheError",
	{ cause: Schema.Defect() },
) {}

const attempt = <A>(run: () => Promise<A>) =>
	Effect.tryPromise({ try: run, catch: (cause) => new NativeCacheError({ cause }) })

interface State {
	readonly bound:
		| {
				readonly userId: UserId
				readonly file: Deferred.Deferred<BrowserWASQLiteDatabase, NativeCacheError>
		  }
		| undefined
	/** Another user, or a bind after `forget`: nothing more is read or written in this runtime. */
	readonly refused: boolean
}

/** The cache over `host`: persistence for the collections, the channels' states, `bind` and `forget`. */
export const makeNativeLocalCache = (host: LocalCacheHost): Effect.Effect<LocalCache["Service"]> =>
	Effect.gen(function* () {
		const state = yield* SynchronizedRef.make<State>({ bound: undefined, refused: false })
		const database = yield* Deferred.make<BrowserWASQLiteDatabase, NativeCacheError>()

		/** The bound file, once open; a closed runtime refuses every statement. */
		const ready = Effect.gen(function* () {
			if ((yield* SynchronizedRef.get(state)).refused)
				return yield* Effect.die(
					new Error("[local-cache] this runtime's cache is closed; start a new one"),
				)
			return yield* Deferred.await(database).pipe(
				Effect.catchTag("NativeCacheError", ({ cause }) => Effect.die(cause)),
			)
		})

		const persistence = createBrowserWASQLitePersistence({
			database: {
				// EDGE: TanStack's persistence runs statements as Promises.
				execute: (sql, params) => Effect.runPromise(ready).then((db) => db.execute(sql, params)),
			},
		})
		const persist: PersistOptions = (schemaVersion) => (options) =>
			persistedCollectionOptions({
				...(options as typeof options & Parameters<typeof persistedCollectionOptions>[0]),
				persistence,
				schemaVersion,
			})

		const channels = makeChannelSnapshots(
			(userId) => openHostBackend(host, userId),
			async (userId) => {
				if (userId !== undefined) await host.remove(hostFileOf(userId))
			},
		)

		const bind = (userId: UserId): Effect.Effect<void> =>
			SynchronizedRef.updateEffect(state, (current) =>
				Effect.gen(function* () {
					if (current.bound !== undefined) {
						if (current.bound.userId === userId) return current
						yield* Effect.sync(() =>
							console.error(
								"[local-cache] another user in the same runtime: the cache is closed until it restarts",
							),
						)
						return { ...current, refused: true }
					}
					if (current.refused) return current
					channels.bind(userId)
					const file = yield* Deferred.make<BrowserWASQLiteDatabase, NativeCacheError>()
					yield* attempt(() => host.open(fileOf(userId))).pipe(
						Effect.exit,
						Effect.flatMap((exit) =>
							Deferred.done(file, exit).pipe(Effect.andThen(Deferred.done(database, exit))),
						),
						Effect.forkDetach,
					)
					return { bound: { userId, file }, refused: false }
				}),
			)

		const forget = (userId?: UserId): Effect.Effect<boolean> =>
			Effect.gen(function* () {
				const { bound } = yield* SynchronizedRef.getAndUpdate(state, (current) => ({
					...current,
					refused: true,
				}))
				const user = bound?.userId ?? userId
				const removeFile = Effect.gen(function* () {
					if (bound !== undefined) {
						const db = yield* Deferred.await(bound.file).pipe(Effect.option)
						if (db._tag === "Some") yield* attempt(async () => db.value.close?.())
					}
					if (user !== undefined) yield* attempt(() => host.remove(fileOf(user)))
				})
				yield* Effect.all(
					[attempt(() => channels.forget(userId)), removeFile].map((effect) =>
						effect.pipe(
							Effect.catchTag("NativeCacheError", ({ cause }) =>
								Effect.sync(() =>
									console.error("[local-cache] Could not delete the cache", cause),
								),
							),
						),
					),
					{ concurrency: "unbounded", discard: true },
				)
				return bound !== undefined
			})

		return LocalCache.of({ persist, snapshots: channels.store, bind, forget })
	})

/** The stand-in on a host with no SQLite: channel states in memory, persistence off. */
const memorySnapshots = (): SourceSnapshotStore => {
	const kept = new Map<string, SourceSnapshot>()
	return {
		keeps: () => true,
		keepsTable: (table) => table !== "typing_indicators",
		read: async (source) => kept.get(source),
		write: async (source, snapshot) => void kept.set(source, snapshot),
		remove: async (source) => void kept.delete(source),
	}
}

export const LocalCacheJsc = Layer.effect(
	LocalCache,
	Effect.suspend(() => {
		const { sqlite } = nativeBridge()
		if (sqlite !== undefined) return makeNativeLocalCache(makeSqliteHost(sqlite))
		return Effect.succeed(
			LocalCache.of({
				persist: undefined,
				snapshots: memorySnapshots(),
				bind: () => Effect.void,
				forget: () => Effect.succeed(false),
			}),
		)
	}),
)
