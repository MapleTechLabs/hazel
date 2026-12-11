/**
 * The synced rows kept on disk between loads (TanStack DB's SQLite persistence), so a persisted
 * collection shows last session's rows before its sources answer. In a browser the database is
 * wa-sqlite on OPFS; the native apps keep SQLite themselves (`./local-cache-host.ts`).
 *
 * One database file per user. It opens once the user is known (`bind`), which with a
 * remembered user (`app/remembered-user.ts`) is before any request, and the persisted collections
 * start syncing only then. It is deleted when the session ends (`forget`). The channels'
 * last states are kept beside it (`./channel-snapshots.ts`), under the same two calls.
 *
 * One tab per user holds the file (a Web Lock, for as long as the tab lives). Each tab runs its own
 * sync, and two writers could leave a row older than the seq stored for its source, so any other
 * tab of that user works on a scratch file of its own: it starts empty and is deleted later.
 *
 * `localStorage["hazel:local-cache"] = "off"` turns the cache off. When the file cannot be opened
 * the app turns it off itself, for a day.
 */
import {
	type BrowserWASQLiteDatabase,
	createBrowserWASQLitePersistence,
	openBrowserWASQLiteOPFSDatabase,
	type PersistedCollectionPersistence,
	persistedCollectionOptions,
} from "@tanstack/browser-db-sqlite-persistence"
import type { UserId } from "@hazel/schema"
import { Deferred, Effect, Schema, SynchronizedRef } from "effect"
import { LocalCache, type PersistOptions } from "../services"
import { makeAppChannelSnapshots } from "./channel-snapshots"
import { localCacheHost } from "./local-cache-host"

const FLAG_KEY = "hazel:local-cache"

/**
 * wa-sqlite cannot open a database whose file name is longer than 56 characters (64 with its
 * `-journal` suffix); a user's file is 55.
 */
const FILE_PREFIX = "hazel-cache-"
const fileOf = (userId: UserId) => `${FILE_PREFIX}${userId}.sqlite`
const scratchFile = () => `${FILE_PREFIX}tab-${crypto.randomUUID().slice(0, 13)}.sqlite`

const hasOpfs = () => typeof Worker !== "undefined" && typeof navigator.storage?.getDirectory === "function"

/** How long the cache stays off after it could not be opened, before a load tries it again. */
const RETRY_AFTER_MS = 24 * 60 * 60 * 1000
const FAILED = /^failed:(\d+)$/

/** `localStorage`, and `sessionStorage` for a failure `localStorage` had no room to record. */
const flagStores = (): ReadonlyArray<Storage> =>
	[globalThis.localStorage, globalThis.sessionStorage].filter((store) => store !== undefined)

/** Off while a store says `off` (the user's, for good) or `failed:<ms>` (the app's, since a failed open). */
const isOn = (): boolean => {
	try {
		return flagStores().every((store) => {
			const flag = store.getItem(FLAG_KEY)
			const failedAt = FAILED.exec(flag ?? "")?.[1]
			return (
				flag !== "off" && (failedAt === undefined || Date.now() - Number(failedAt) >= RETRY_AFTER_MS)
			)
		})
	} catch {
		return false
	}
}

/** Records a failed open; whether any store took it (without it, a reload would only fail again). */
const turnOffAfterFailure = (): boolean =>
	flagStores().some((store) => {
		try {
			store.setItem(FLAG_KEY, `failed:${Date.now()}`)
			return true
		} catch {
			return false
		}
	})

const openDatabase = (databaseName: string): Promise<BrowserWASQLiteDatabase> =>
	localCacheHost()?.open(databaseName) ?? openBrowserWASQLiteOPFSDatabase({ databaseName })

/** SQLite's own side files beside a database. */
const filesOf = (databaseName: string) => [databaseName, `${databaseName}-journal`, `${databaseName}-wal`]

const removeDatabase = async (databaseName: string): Promise<void> => {
	const host = localCacheHost()
	if (host !== undefined) return host.remove(databaseName)
	const root = await navigator.storage.getDirectory()
	await Promise.all(
		// A file that is not there is the outcome asked for.
		filesOf(databaseName).map((name) => root.removeEntry(name).catch(() => {})),
	)
}

/**
 * Deletes every cache file but `keep` that no tab holds: the scratch files of tabs that are gone,
 * and the file of a user whose session ended while the tab holding it could not delete it. With
 * no `keep` (the session ended) none may stay.
 */
const removeStaleFiles = async (keep?: string): Promise<void> => {
	const root = await navigator.storage.getDirectory()
	const held = new Set((await navigator.locks.query()).held?.map((lock) => lock.name))
	const stale: Array<string> = []
	for await (const name of root.keys()) {
		const database = name.replace(/-(journal|wal)$/, "")
		if (database.startsWith(FILE_PREFIX) && database !== keep && !held.has(database)) stale.push(name)
	}
	await Promise.all(stale.map((name) => root.removeEntry(name).catch(() => {})))
}

/** Holds the Web Lock `name` until the page goes; whether this tab got it. */
const holdLock = (name: string): Promise<boolean> =>
	new Promise((resolve) => {
		void navigator.locks.request(name, { ifAvailable: true }, (lock) => {
			resolve(lock !== null)
			return lock === null ? undefined : new Promise<never>(() => {})
		})
	})

interface OpenCache {
	readonly file: string
	readonly database: BrowserWASQLiteDatabase
}

const open = async (file: string): Promise<OpenCache> => ({ file, database: await openDatabase(file) })

/**
 * The database this tab works on: the user's file when no other tab holds it, else a scratch
 * file. A host's database has one process, and a browser without Web Locks cannot tell: both get
 * the user's file.
 */
const openFor = async (userId: UserId): Promise<OpenCache> => {
	const file = fileOf(userId)
	if (localCacheHost() !== undefined || typeof navigator.locks?.request !== "function") return open(file)
	if (await holdLock(file)) {
		void removeStaleFiles(file).catch(() => {})
		return open(file)
	}
	const scratch = scratchFile()
	await holdLock(scratch)
	return open(scratch)
}

/** Opening, closing or deleting a cache file failed. */
export class LocalCacheError extends Schema.TaggedError<LocalCacheError, { readonly brand: unique symbol }>()(
	"LocalCacheError",
	{ cause: Schema.Defect() },
) {}

const attempt = <A>(run: () => Promise<A>) =>
	Effect.tryPromise({ try: run, catch: (cause) => new LocalCacheError({ cause }) })

/** A failure that only gets logged: what is kept is best effort. */
const logged = (effect: Effect.Effect<unknown, LocalCacheError>) =>
	effect.pipe(
		Effect.catchTag("LocalCacheError", ({ cause }) =>
			Effect.sync(() => console.error("[local-cache] Could not delete the cache", cause)),
		),
	)

interface State {
	readonly bound: UserId | undefined
	/** The file this page opened (or is opening); `undefined` until a user is bound. */
	readonly opened: Deferred.Deferred<OpenCache, LocalCacheError> | undefined
	/** The open file went (`forget`): the collections holding it need a new page. */
	readonly isForgotten: boolean
}

/**
 * The page's local cache. `persist` is `undefined` while the cache is off; the collections'
 * statements wait for the file `bind` opens.
 */
export const makeWebLocalCache: Effect.Effect<LocalCache["Service"]> = Effect.gen(function* () {
	const on = isOn()
	const database = yield* Deferred.make<BrowserWASQLiteDatabase, LocalCacheError>()
	const state = yield* SynchronizedRef.make<State>({
		bound: undefined,
		opened: undefined,
		isForgotten: false,
	})

	/** The persistence of the collections kept on disk; `undefined` while the cache is off. */
	const persistence: PersistedCollectionPersistence | undefined =
		on && (localCacheHost() !== undefined || hasOpfs())
			? createBrowserWASQLitePersistence({
					database: {
						// EDGE: TanStack's persistence runs statements as Promises.
						execute: (sql, params) =>
							Effect.runPromise(
								Deferred.await(database).pipe(
									Effect.catchTag("LocalCacheError", ({ cause }) => Effect.die(cause)),
								),
							).then((db) => db.execute(sql, params)),
					},
				})
			: undefined

	/** The channels' kept states (`./channel-snapshots.ts`); `undefined` while the cache is off. */
	const channelSnapshots = on ? makeAppChannelSnapshots() : undefined

	const reload = Effect.sync(() => window.location.reload())

	/** Opens `userId`'s file into `opened`, and the collections' `database` with it. */
	const openInto = (userId: UserId, opened: Deferred.Deferred<OpenCache, LocalCacheError>) =>
		attempt(() => openFor(userId)).pipe(
			Effect.matchEffect({
				onSuccess: (cache) =>
					Deferred.succeed(opened, cache).pipe(
						Effect.andThen(Deferred.succeed(database, cache.database)),
					),
				onFailure: (error) =>
					Effect.gen(function* () {
						// The persisted collections cannot run without their file: turn the cache off and start over.
						yield* Effect.sync(() =>
							console.error(
								"[local-cache] Could not open the cache; turning it off",
								error.cause,
							),
						)
						if (turnOffAfterFailure()) return yield* reload
						// Not recorded, so a reload would only fail again: the collections fail, and sign-out
						// still gets past this file.
						yield* Deferred.fail(opened, error)
						yield* Deferred.fail(database, error)
					}),
			}),
		)

	/**
	 * Opens `userId`'s cache. A different user later in the same page reloads it: the open
	 * collections hold the first user's file, and no row may reach another user.
	 */
	const bind = (userId: UserId): Effect.Effect<void> =>
		Effect.suspend(() => {
			channelSnapshots?.bind(userId)
			if (persistence === undefined) return Effect.void
			return SynchronizedRef.updateEffect(state, (current) =>
				Effect.gen(function* () {
					if (current.bound !== undefined) {
						if (current.bound !== userId || current.isForgotten) yield* reload
						return current
					}
					// The database's worker ends when the page is hidden for the back/forward cache: a page
					// restored from it holds collections over a connection that is gone.
					if (localCacheHost() === undefined) {
						yield* Effect.sync(() =>
							window.addEventListener?.("pageshow", (event) => {
								if (event.persisted) window.location.reload()
							}),
						)
					}
					const opened = yield* Deferred.make<OpenCache, LocalCacheError>()
					yield* Effect.forkDetach(openInto(userId, opened))
					return { ...current, bound: userId, opened }
				}),
			)
		})

	/**
	 * The session ended: deletes what is kept of the bound user, or of `userId` (the remembered user)
	 * when the cache was never opened in this page, and every cache file no tab holds. A file another
	 * tab holds is deleted by that tab when it learns the same (`app/subscription.ts` hears the
	 * remembered user go), or by the next tab to hold one. Whether a file was open here, in which case
	 * the collections still hold its rows in memory and the page must load again.
	 */
	const forget = (userId?: UserId): Effect.Effect<boolean> =>
		Effect.gen(function* () {
			const current = yield* SynchronizedRef.getAndUpdate(state, (before) =>
				before.opened === undefined ? before : { ...before, isForgotten: true },
			)
			if (current.isForgotten) return false
			const user = current.bound ?? userId
			const removeFiles = Effect.gen(function* () {
				if (current.opened !== undefined) {
					const { file, database: db } = yield* Deferred.await(current.opened)
					yield* attempt(async () => {
						await db.close?.()
						await removeDatabase(file)
					})
				}
				if (localCacheHost() !== undefined || typeof navigator.locks?.query !== "function") {
					if (user !== undefined) yield* attempt(() => removeDatabase(fileOf(user)))
				} else if (hasOpfs()) yield* attempt(() => removeStaleFiles())
			})
			// Neither waits on the other: a store one cannot delete must not keep the other on disk.
			yield* Effect.all(
				[
					logged(
						channelSnapshots === undefined
							? Effect.void
							: attempt(() => channelSnapshots.forget(userId)),
					),
					logged(removeFiles),
				],
				{ concurrency: "unbounded", discard: true },
			)
			return current.opened !== undefined
		})

	return LocalCache.of({
		persist: persistence === undefined ? undefined : persistWith(persistence),
		snapshots: channelSnapshots?.store,
		bind,
		forget,
	})
})

/** The collections' options over `persistence`, at a collection's schema version. */
const persistWith =
	(persistence: PersistedCollectionPersistence): PersistOptions =>
	(schemaVersion) =>
	(options) =>
		persistedCollectionOptions({
			...(options as typeof options & Parameters<typeof persistedCollectionOptions>[0]),
			persistence,
			schemaVersion,
		})
