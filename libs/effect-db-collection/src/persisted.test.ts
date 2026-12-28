import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { SyncSeq } from "@hazel/domain/sync"
import {
	type BrowserWASQLiteDatabase,
	createBrowserWASQLitePersistence,
	persistedCollectionOptions,
} from "@tanstack/browser-db-sqlite-persistence"
import { createLiveQueryCollection } from "@tanstack/db"
import { Context, Logger, Schema } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createEffectCollection, type DoCollectionConfig, sourceSet } from "./collection"
import { SyncHub, type SyncHubConfig } from "./hub"
import { silentServices } from "./runtime"
import type { SourceSnapshotStore } from "./snapshot"
import { fakeSockets } from "./testing/fake-websocket"
import type { SourceKey } from "./types"

const User = Schema.Struct({ id: Schema.String, name: Schema.String })

const cleanups: Array<() => unknown> = []

afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const tempDatabase = () => {
	const dir = mkdtempSync(join(tmpdir(), "hazel-persisted-"))
	cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
	return join(dir, "cache.sqlite")
}

/** The browser persistence's database handle over `node:sqlite`, in place of wa-sqlite on OPFS. */
const nodeDatabase = (
	path: string,
): BrowserWASQLiteDatabase & { readonly close: () => void; readonly isOpen: () => boolean } => {
	const db = new DatabaseSync(path)
	return {
		execute: async <TRow>(sql: string, params: ReadonlyArray<unknown> = []) => {
			if (params.length === 0 && sql.trim().replace(/;$/, "").includes(";")) {
				db.exec(sql)
				return []
			}
			const statement = db.prepare(sql)
			const args = params as Array<SQLInputValue>
			if (statement.columns().length > 0) return statement.all(...args) as Array<TRow>
			statement.run(...args)
			return []
		},
		close: () => db.close(),
		isOpen: () => db.isOpen,
	}
}

/**
 * One page load: a hub, and a persisted `users` collection over `sources` on the file at `path`;
 * `unpersisted` adds a `channels` collection over the same sources that keeps nothing. `open` wraps
 * the file's handle, `resumeTimeoutMs` is how long a source waits for the restore before it opens,
 * and `config` adds to the `users` collection's. `hubConfig` to the hub's.
 * `errors` are the errors logged.
 */
const session = (
	path: string,
	sources: ReadonlyArray<SourceKey>,
	unpersisted = false,
	open: (database: ReturnType<typeof nodeDatabase>) => ReturnType<typeof nodeDatabase> = (database) =>
		database,
	resumeTimeoutMs = 3000,
	config: Partial<DoCollectionConfig<typeof User.Type>> = {},
	hubConfig: Partial<SyncHubConfig> = {},
) => {
	const sockets = fakeSockets()
	const errors: Array<string> = []
	const logger = Logger.make(({ logLevel, message }) => {
		if (logLevel === "Error") errors.push(String(message))
	})
	const hub = new SyncHub({
		baseUrl: "https://sync.test",
		getToken: async () => "token",
		WebSocket: sockets.WebSocket,
		backoff: { initialDelayMs: 5, maxDelayMs: 20, jitter: false },
		releaseGraceMs: 0,
		services: Context.make(Logger.CurrentLoggers, new Set([logger])),
		resumeTimeoutMs,
		...hubConfig,
	})
	const database = open(nodeDatabase(path))
	const collection = createEffectCollection(
		{
			id: "users",
			table: "users",
			schema: User,
			getKey: (row) => row.id,
			hub,
			sources: sourceSet(sources),
			...config,
		},
		(options) =>
			persistedCollectionOptions({
				...options,
				persistence: createBrowserWASQLitePersistence({ database }),
				schemaVersion: 1,
			}),
	)
	const channels = unpersisted
		? createEffectCollection({
				id: "channels",
				table: "channels",
				schema: User,
				getKey: (row) => row.id,
				hub,
				sources: sourceSet(sources),
			})
		: undefined
	channels?.preload()
	/** A page unload: the collection stops without dropping its rows. */
	const unload = async () => {
		await collection.cleanup()
		database.close()
	}
	cleanups.push(async () => {
		if (database.isOpen()) await unload()
		hub.close()
	})
	const socket = async (source: SourceKey) => {
		const path = `/sync/${source.replace(":", "/")}`
		await vi.waitFor(() => expect(sockets.count(path)).toBeGreaterThanOrEqual(1))
		return sockets.latest(path)!
	}
	return { collection, socket, unload, errors }
}

/** Runs `before` ahead of each statement `matches` picks. */
const statementsAfter =
	(matches: (sql: string) => boolean, before: () => Promise<unknown>) =>
	(database: ReturnType<typeof nodeDatabase>): ReturnType<typeof nodeDatabase> => ({
		...database,
		execute: async <TRow>(sql: string, params?: ReadonlyArray<unknown>) => {
			if (matches(sql)) await before()
			return database.execute<TRow>(sql, params)
		},
	})

/** The restore's read of the stored rows' sources. */
const isScan = (sql: string) => sql.includes("WHERE metadata IS NOT NULL")

/** Waits out the batching of the stored seqs. */
const seqsStored = () => new Promise((resolve) => setTimeout(resolve, 1200))

const helloOf = async (load: ReturnType<typeof session>, source: SourceKey) => {
	const socket = await load.socket(source)
	socket.open()
	return { socket, hello: socket.sent.find((frame) => frame._tag === "Hello") }
}

const names = (collection: { toArray: ReadonlyArray<{ id: string; name: string }> }) =>
	Object.fromEntries(collection.toArray.map((row) => [row.id, row.name]))

describe("persisted collections", () => {
	it("shows last session's rows before any snapshot, then reconciles each source's snapshot", async () => {
		const path = tempDatabase()
		const first = session(path, ["org:a", "org:b"])
		first.collection.preload()
		;(await first.socket("org:a")).snapshot(1, {
			users: [
				{ id: "u1", name: "Ada" },
				{ id: "u2", name: "Bo" },
			],
		})
		;(await first.socket("org:b")).snapshot(1, {
			users: [
				{ id: "u1", name: "Ada" },
				{ id: "u3", name: "Cy" },
			],
		})
		await vi.waitFor(() => expect(names(first.collection)).toEqual({ u1: "Ada", u2: "Bo", u3: "Cy" }))
		await first.unload()

		const second = session(path, ["org:a", "org:b"])
		await second.collection.preload()
		// Ready from storage while no source has answered.
		expect(second.collection.status).toBe("ready")
		expect(names(second.collection)).toEqual({ u1: "Ada", u2: "Bo", u3: "Cy" })

		// org:b no longer has u1 or u3: u1 stays (org:a still holds it), u3 goes.
		;(await second.socket("org:b")).snapshot(5, { users: [{ id: "u4", name: "Di" }] })
		await vi.waitFor(() => expect(names(second.collection)).toEqual({ u1: "Ada", u2: "Bo", u4: "Di" }))
		// org:a renamed u1 and removed u2.
		;(await second.socket("org:a")).snapshot(5, { users: [{ id: "u1", name: "Ada L." }] })
		await vi.waitFor(() => expect(names(second.collection)).toEqual({ u1: "Ada L.", u4: "Di" }))
		// The durable write trails the visible one, and an unload does not wait for it: a load right
		// after a change can restore the row before it (its source's snapshot then repairs it).
		await new Promise((resolve) => setTimeout(resolve, 200))
		await second.unload()

		// The reconciled state is what the next load restores.
		const third = session(path, ["org:a", "org:b"])
		await third.collection.preload()
		expect(names(third.collection)).toEqual({ u1: "Ada L.", u4: "Di" })
	})

	it("drops the stored rows of a source the user no longer has", async () => {
		const path = tempDatabase()
		const first = session(path, ["org:a", "org:b"])
		first.collection.preload()
		;(await first.socket("org:a")).snapshot(1, { users: [{ id: "u1", name: "Ada" }] })
		;(await first.socket("org:b")).snapshot(1, {
			users: [
				{ id: "u1", name: "Ada" },
				{ id: "u2", name: "Bo" },
			],
		})
		await vi.waitFor(() => expect(names(first.collection)).toEqual({ u1: "Ada", u2: "Bo" }))
		await first.unload()

		// Left org:b since.
		const second = session(path, ["org:a"])
		await second.collection.preload()
		await vi.waitFor(() => expect(names(second.collection)).toEqual({ u1: "Ada" }))
	})

	it("shows the rows a source delivered while the restore was still reading", async () => {
		const path = tempDatabase()
		// A slow disk: the source stops waiting for the restore and opens.
		let letGo = () => {}
		const held = new Promise<void>((resolve) => {
			letGo = resolve
		})
		const slow = statementsAfter(isScan, () => held)
		const load = session(path, ["org:a"], false, slow, 20)
		load.collection.preload()
		;(await load.socket("org:a")).snapshot(7, {
			users: [
				{ id: "u1", name: "Ada" },
				{ id: "u2", name: "Bo" },
			],
		})
		await new Promise((resolve) => setTimeout(resolve, 50))
		// The rows are not in the collection yet, so it does not say there are none.
		expect(load.collection.status).not.toBe("ready")

		letGo()
		await load.collection.preload()
		await vi.waitFor(() => expect(names(load.collection)).toEqual({ u1: "Ada", u2: "Bo" }))
		await seqsStored()
		await load.unload()

		// The next load resumes after the seq stored for those rows, so they must be stored too.
		const next = session(path, ["org:a"])
		await next.collection.preload()
		const { hello } = await helloOf(next, "org:a")
		expect({ hello, rows: names(next.collection) }).toMatchObject({
			hello: { since: 7 },
			rows: { u1: "Ada", u2: "Bo" },
		})
	})

	describe("storage that cannot be used", () => {
		/** A load that stored u1 (and `others`) at seq 1, which later loads find. */
		const stored = async (others: ReadonlyArray<typeof User.Type> = []) => {
			const path = tempDatabase()
			const first = session(path, ["org:a"])
			first.collection.preload()
			;(await first.socket("org:a")).snapshot(1, { users: [{ id: "u1", name: "Ada" }, ...others] })
			await vi.waitFor(() => expect(first.collection.size).toBe(1 + others.length))
			await seqsStored()
			await first.unload()
			return path
		}

		/** `load`'s source answers: its rows show and change, and none of it is stored. */
		const goesOnWithoutStorage = async (load: ReturnType<typeof session>, path: string) => {
			const ready = load.collection.preload()
			const { socket, hello } = await helloOf(load, "org:a")
			// Not after the stored seq: the rows stored up to it are not here.
			expect(hello).toMatchObject({ since: null })
			socket.snapshot(9, {
				users: [
					{ id: "u2", name: "Bo" },
					{ id: "u3", name: "Cy" },
				],
			})
			await ready
			expect(load.collection.status).toBe("ready")
			expect(names(load.collection)).toEqual({ u2: "Bo", u3: "Cy" })
			socket.commit(10, { users: { upserts: [{ id: "u2", name: "Bo B." }], deletes: ["u3"] } })
			await vi.waitFor(() => expect(names(load.collection)).toEqual({ u2: "Bo B." }))
			expect(load.collection.status).toBe("ready")
			await seqsStored()
			await load.unload()

			// The next load finds what the last good one stored, with its seq.
			const next = session(path, ["org:a"])
			await next.collection.preload()
			expect(names(next.collection)).toEqual({ u1: "Ada" })
			expect((await helloOf(next, "org:a")).hello).toMatchObject({ since: 1 })
		}

		it("shows the sources' rows when the restore's read fails, and logs it", async () => {
			const path = await stored()
			const failing = statementsAfter(isScan, () => Promise.reject(new Error("disk I/O error")))
			const load = session(path, ["org:a"], false, failing)
			await goesOnWithoutStorage(load, path)
			expect(load.errors).toEqual(["Could not restore a persisted collection's rows"])
		})

		it("shows the sources' rows when the restore fails after its read, and logs it", async () => {
			const path = await stored()
			const load = session(path, ["org:a"], false, undefined, 3000, {
				reviveStored: () => {
					throw new Error("not a row of this version")
				},
			})
			await goesOnWithoutStorage(load, path)
			expect(load.errors).toEqual(["Could not restore a persisted collection's rows"])
		})

		it("shows the sources' rows when the restore's read never ends, and logs it", async () => {
			const path = await stored()
			const stuck = statementsAfter(isScan, () => new Promise(() => {}))
			const load = session(path, ["org:a"], false, stuck, 20, { restoreGraceMs: 50 })
			await goesOnWithoutStorage(load, path)
			expect(load.errors).toEqual(["A persisted collection's storage did not answer"])
		})

		it("shows the sources' rows when the database never answers at all, and logs it", async () => {
			const path = await stored()
			const dead = statementsAfter(
				() => true,
				() => new Promise(() => {}),
			)
			const load = session(path, ["org:a"], false, dead, 20, { restoreGraceMs: 50 })
			await goesOnWithoutStorage(load, path)
			expect(load.errors).toEqual(["A persisted collection's storage did not answer"])
		})

		it("keeps last session's rows for a slow restore while no source has answered", async () => {
			const path = await stored()
			let letGo = () => {}
			const held = new Promise<void>((resolve) => {
				letGo = resolve
			})
			const load = session(
				path,
				["org:a"],
				false,
				statementsAfter(isScan, () => held),
				20,
				{
					restoreGraceMs: 20,
				},
			)
			const ready = load.collection.preload()
			await load.socket("org:a")
			await new Promise((resolve) => setTimeout(resolve, 200))
			letGo()
			await ready
			expect(names(load.collection)).toEqual({ u1: "Ada" })
			expect(load.errors).toEqual([])
		})

		/** Keeps u2 of every source from an earlier load, which shows before the source answers. */
		const keptState: SourceSnapshotStore = {
			keeps: () => true,
			keepsTable: () => true,
			read: async () => ({
				seq: SyncSeq.make(5),
				tables: { users: [{ id: "u2", name: "Bo" }] },
				windows: [],
			}),
			write: async () => {},
			remove: async () => {},
		}

		it("keeps the storage of a slow restore while a source only shows its kept state", async () => {
			const { load, path, letGo } = await slowLoad(sourceSet(["org:a"]), 50, { snapshots: keptState })
			const ready = load.collection.preload()
			const { socket } = await helloOf(load, "org:a")
			await new Promise((resolve) => setTimeout(resolve, 300))
			expect(load.errors).toEqual([])
			letGo()
			await ready
			expect(names(load.collection)).toEqual({ u1: "Ada", u2: "Bo" })
			// The source answers at last, and storage is still there to keep it.
			socket.snapshot(9, { users: [{ id: "u3", name: "Cy" }] })
			await vi.waitFor(() => expect(names(load.collection)).toEqual({ u3: "Cy" }))
			await seqsStored()
			await load.unload()
			const next = session(path, ["org:a"])
			await next.collection.preload()
			expect(names(next.collection)).toEqual({ u3: "Cy" })
			expect((await helloOf(next, "org:a")).hello).toMatchObject({ since: 9 })
		})

		it("shows a source's kept state when the restore failed and the source does not answer", async () => {
			const path = await stored()
			const failing = statementsAfter(isScan, () => Promise.reject(new Error("disk I/O error")))
			const load = session(path, ["org:a"], false, failing, 20, {}, { snapshots: keptState })
			await load.collection.preload()
			expect(load.collection.status).toBe("ready")
			expect(names(load.collection)).toEqual({ u2: "Bo" })
		})

		it("shows a source's kept state when the restore fails on a later row", async () => {
			const path = await stored([{ id: "u4", name: "Di" }])
			let letGo = () => {}
			const held = new Promise<void>((resolve) => {
				letGo = resolve
			})
			let revived = 0
			const load = session(
				path,
				["org:a"],
				false,
				statementsAfter(isScan, () => held),
				20,
				{
					reviveStored: (row) => {
						if (++revived > 1) throw new Error("not a row of this version")
						return row
					},
				},
				{ snapshots: keptState },
			)
			const ready = load.collection.preload()
			await load.socket("org:a")
			await new Promise((resolve) => setTimeout(resolve, 200))
			letGo()
			await ready
			expect(revived).toBe(2)
			expect(names(load.collection)).toEqual({ u2: "Bo" })
		})

		it("gives another set of answered sources the whole grace", async () => {
			const sources = sourceSet(["org:a", "org:b"])
			const { load, letGo } = await slowLoad(sources, 1000)
			const ready = load.collection.preload()
			;(await load.socket("org:a")).snapshot(9, { users: [{ id: "u2", name: "Bo" }] })
			;(await load.socket("org:b")).snapshot(9, { users: [{ id: "u3", name: "Cy" }] })
			await new Promise((resolve) => setTimeout(resolve, 700))
			sources.set(["org:a"])
			// Past the first set's grace, within the second's.
			await new Promise((resolve) => setTimeout(resolve, 600))
			expect(load.errors).toEqual([])
			letGo()
			await ready
			await vi.waitFor(() => expect(names(load.collection)).toEqual({ u2: "Bo" }))
			expect(load.errors).toEqual([])
		})

		/** A load over `sources` whose restore waits for `letGo`, with a grace of `restoreGraceMs`. */
		const slowLoad = async (
			sources: ReturnType<typeof sourceSet>,
			restoreGraceMs = 50,
			hubConfig?: Partial<SyncHubConfig>,
		) => {
			const path = await stored()
			let letGo = () => {}
			const held = new Promise<void>((resolve) => {
				letGo = resolve
			})
			const slow = statementsAfter(isScan, () => held)
			const load = session(path, [], false, slow, 20, { restoreGraceMs, sources }, hubConfig)
			return { load, path, letGo: () => letGo() }
		}

		it("keeps last session's rows when a source that has not answered joins during the grace", async () => {
			// No sources: nothing to wait for, so the grace runs.
			const sources = sourceSet([])
			const { load, letGo } = await slowLoad(sources)
			const ready = load.collection.preload()
			await new Promise((resolve) => setTimeout(resolve, 20))
			sources.set(["org:a"])
			await load.socket("org:a")
			await new Promise((resolve) => setTimeout(resolve, 200))
			letGo()
			await ready
			expect(names(load.collection)).toEqual({ u1: "Ada" })
			expect(load.errors).toEqual([])
		})

		it("gives nothing up, and logs nothing, after a sign-out during the grace", async () => {
			const sources = sourceSet(["org:a"])
			const { load, letGo } = await slowLoad(sources)
			void load.collection.preload().catch(() => {})
			;(await load.socket("org:a")).snapshot(9, { users: [{ id: "u2", name: "Bo" }] })
			sources.set(undefined)
			await new Promise((resolve) => setTimeout(resolve, 200))
			expect(load.errors).toEqual([])
			letGo()
		})

		describe("with a source's kept state from an earlier load", () => {
			/** Storage at seq 10: u1 renamed and u2 deleted since the kept state's seq 5. */
			const storedPast = async () => {
				const path = tempDatabase()
				const first = session(path, ["org:a"])
				first.collection.preload()
				;(await first.socket("org:a")).snapshot(10, { users: [{ id: "u1", name: "Ada L." }] })
				await vi.waitFor(() => expect(names(first.collection)).toEqual({ u1: "Ada L." }))
				await seqsStored()
				await first.unload()
				return path
			}
			const kept = {
				seq: SyncSeq.make(5),
				tables: {
					users: [
						{ id: "u1", name: "Ada" },
						{ id: "u2", name: "Bo" },
					],
				},
				windows: [],
			}
			const gate = () => {
				let open = () => {}
				const opened = new Promise<void>((resolve) => {
					open = resolve
				})
				return { opened, open: () => open() }
			}
			/** The page unloads before the source answers; the next load resumes over what was stored. */
			const resumesOverStored = async (load: ReturnType<typeof session>, path: string) => {
				const shown = names(load.collection)
				// Long enough for the rows to be stored, too short for a seq.
				await new Promise((resolve) => setTimeout(resolve, 200))
				await load.unload()
				const next = session(path, ["org:a"])
				await next.collection.preload()
				const { hello } = await helloOf(next, "org:a")
				expect({ shown, since: hello?.since, rows: names(next.collection) }).toEqual({
					shown: { u1: "Ada L." },
					since: 10,
					rows: { u1: "Ada L." },
				})
			}

			it("does not store it under the seq of a restore that ends after it", async () => {
				const path = await storedPast()
				const restore = gate()
				const slow = statementsAfter(isScan, () => restore.opened)
				const snapshots = { ...keptState, read: async () => kept }
				const load = session(path, ["org:a"], false, slow, 20, {}, { snapshots })
				const ready = load.collection.preload()
				await helloOf(load, "org:a")
				await new Promise((resolve) => setTimeout(resolve, 100))
				restore.open()
				await ready
				await resumesOverStored(load, path)
			})

			it("does not show it over the rows of a restore that ended before it was read", async () => {
				const path = await storedPast()
				const restore = gate()
				const reading = gate()
				const slow = statementsAfter(isScan, () => restore.opened)
				const snapshots = {
					...keptState,
					read: () => reading.opened.then(() => kept),
				}
				const load = session(path, ["org:a"], false, slow, 20, {}, { snapshots })
				const ready = load.collection.preload()
				await helloOf(load, "org:a")
				await new Promise((resolve) => setTimeout(resolve, 100))
				restore.open()
				await ready
				reading.open()
				await new Promise((resolve) => setTimeout(resolve, 50))
				await resumesOverStored(load, path)
			})

			it("does not replace the value of a row another source delivered", async () => {
				const path = tempDatabase()
				const reading = gate()
				const snapshots: SourceSnapshotStore = {
					...keptState,
					keeps: (source) => source === "org:a",
					read: () => reading.opened.then(() => kept),
				}
				const load = session(path, ["org:a", "org:b"], false, undefined, 3000, {}, { snapshots })
				const ready = load.collection.preload()
				;(await load.socket("org:b")).snapshot(10, { users: [{ id: "u1", name: "Ada L." }] })
				await load.socket("org:a")
				reading.open()
				await ready
				await vi.waitFor(() => expect(names(load.collection)).toEqual({ u1: "Ada L.", u2: "Bo" }))
			})
		})
	})

	describe("resume", () => {
		it("resumes after the stored seq and applies the catch-up on the stored rows", async () => {
			const path = tempDatabase()
			const first = session(path, ["org:a"])
			first.collection.preload()
			;(await first.socket("org:a")).snapshot(7, {
				users: [
					{ id: "u1", name: "Ada" },
					{ id: "u2", name: "Bo" },
				],
			})
			await vi.waitFor(() => expect(names(first.collection)).toEqual({ u1: "Ada", u2: "Bo" }))
			await seqsStored()
			await first.unload()

			const second = session(path, ["org:a"])
			second.collection.preload()
			const { socket, hello } = await helloOf(second, "org:a")
			expect(hello).toMatchObject({ since: 7 })
			expect(names(second.collection)).toEqual({ u1: "Ada", u2: "Bo" })
			// A catch-up: changes only, no reset.
			socket.commit(9, { users: { upserts: [{ id: "u1", name: "Ada L." }], deletes: ["u2"] } })
			socket.receive({ _tag: "Ready" })
			await vi.waitFor(() => expect(names(second.collection)).toEqual({ u1: "Ada L." }))
			await seqsStored()
			await second.unload()

			const third = session(path, ["org:a"])
			third.collection.preload()
			expect((await helloOf(third, "org:a")).hello).toMatchObject({ since: 9 })
			expect(names(third.collection)).toEqual({ u1: "Ada L." })
		})

		it("is ready from storage with no rows, once the seq of each source was stored", async () => {
			const path = tempDatabase()
			const first = session(path, ["org:a"])
			first.collection.preload()
			;(await first.socket("org:a")).snapshot(7, { users: [] })
			await vi.waitFor(() => expect(first.collection.status).toBe("ready"))
			await seqsStored()
			await first.unload()

			// No row to show, and no source has answered: storage says there are none.
			const second = session(path, ["org:a"])
			await second.collection.preload()
			expect(second.collection.status).toBe("ready")
			expect(names(second.collection)).toEqual({})
			const { socket, hello } = await helloOf(second, "org:a")
			expect(hello).toMatchObject({ since: 7 })
			socket.commit(8, { users: { upserts: [{ id: "u1", name: "Ada" }] } })
			await vi.waitFor(() => expect(names(second.collection)).toEqual({ u1: "Ada" }))
		})

		it("waits for the source while storage holds no seq for it", async () => {
			const path = tempDatabase()
			const first = session(path, ["org:a"])
			first.collection.preload()
			;(await first.socket("org:a")).snapshot(7, { users: [] })
			await vi.waitFor(() => expect(first.collection.status).toBe("ready"))
			// Unloaded before the seq was stored.
			await first.unload()

			const second = session(path, ["org:a"])
			second.collection.preload()
			const { socket } = await helloOf(second, "org:a")
			expect(second.collection.status).not.toBe("ready")
			socket.snapshot(9, { users: [] })
			await vi.waitFor(() => expect(second.collection.status).toBe("ready"))
		})

		it("asks for a snapshot after a run whose rows did not all reach the collection", async () => {
			const path = tempDatabase()
			const first = session(path, ["org:a"])
			first.collection.preload()
			const socket = await first.socket("org:a")
			socket.snapshot(7, { users: [{ id: "u1", name: "Ada" }] })
			// u2 cannot decode: resuming after seq 8 would never bring it.
			socket.commit(8, { users: { upserts: [{ id: "u2", name: 5 }] } })
			await seqsStored()
			await first.unload()

			const second = session(path, ["org:a"])
			second.collection.preload()
			expect((await helloOf(second, "org:a")).hello).toMatchObject({ since: null })
			expect(names(second.collection)).toEqual({ u1: "Ada" })
		})

		it("asks for a snapshot while a collection that keeps nothing holds the source", async () => {
			const path = tempDatabase()
			const first = session(path, ["org:a"])
			first.collection.preload()
			;(await first.socket("org:a")).snapshot(7, { users: [{ id: "u1", name: "Ada" }] })
			await vi.waitFor(() => expect(names(first.collection)).toEqual({ u1: "Ada" }))
			await seqsStored()
			await first.unload()

			const second = session(path, ["org:a"], true)
			second.collection.preload()
			expect((await helloOf(second, "org:a")).hello).toMatchObject({ since: null })
		})
	})
})

describe("restored rows", () => {
	/** How many rows the file at `path` stores for the collection `id` (writes land after the commit). */
	const storedRowCount = (path: string, id: string): number => {
		const db = new DatabaseSync(path)
		try {
			const registered = db
				.prepare("SELECT table_name FROM collection_registry WHERE collection_id = ?")
				.get(id) as { readonly table_name: string } | undefined
			if (registered === undefined) return 0
			const counted = db.prepare(`SELECT count(*) AS n FROM "${registered.table_name}"`).get() as {
				readonly n: number
			}
			return counted.n
		} finally {
			db.close()
		}
	}

	/** One page load with a persisted `events` collection over `org:a`, decoding with `schema`. */
	const eventsSession = <A extends { readonly id: string }>(
		path: string,
		schema: Schema.Schema<A>,
		reviveStored: (row: A) => A = (row) => row,
	) => {
		const sockets = fakeSockets()
		const hub = new SyncHub({
			baseUrl: "https://sync.test",
			getToken: async () => "token",
			WebSocket: sockets.WebSocket,
			releaseGraceMs: 0,
			services: silentServices,
		})
		const database = nodeDatabase(path)
		const collection = createEffectCollection(
			{
				id: "events",
				table: "events",
				schema,
				reviveStored,
				getKey: (row) => row.id,
				hub,
				sources: sourceSet(["org:a"]),
			},
			(options) =>
				persistedCollectionOptions({
					...options,
					persistence: createBrowserWASQLitePersistence({ database }),
					schemaVersion: 1,
				}),
		)
		const unload = async () => {
			await collection.cleanup()
			database.close()
		}
		cleanups.push(async () => {
			if (database.isOpen()) await unload()
			hub.close()
		})
		const socket = async () => {
			await vi.waitFor(() => expect(sockets.count("/sync/org/a")).toBeGreaterThanOrEqual(1))
			return sockets.latest("/sync/org/a")!
		}
		return { collection, socket, unload }
	}

	it("revives a stored row (`reviveStored`) before it shows, so an order by its date holds", async () => {
		const path = tempDatabase()
		// An older cache kept the timestamps as text.
		const first = eventsSession(path, Schema.Struct({ id: Schema.String, at: Schema.String }))
		first.collection.preload()
		;(await first.socket()).snapshot(1, {
			events: [
				{ id: "late", at: "2026-03-01T00:00:00.000Z" },
				{ id: "early", at: "2026-01-01T00:00:00.000Z" },
				{ id: "middle", at: "2026-02-01T00:00:00.000Z" },
			],
		})
		await vi.waitFor(() => expect(storedRowCount(path, "events")).toBe(3))
		await first.unload()

		const revive = <R extends { readonly at: unknown }>(row: R): R =>
			typeof row.at === "string" ? { ...row, at: new Date(row.at) } : row
		const second = eventsSession(path, Schema.Struct({ id: Schema.String, at: Schema.Date }), revive)
		await second.collection.preload()
		// From storage, before the source answers.
		expect(second.collection.toArray.every((row) => row.at instanceof Date)).toBe(true)
		const ordered = createLiveQueryCollection((q) =>
			q.from({ event: second.collection }).orderBy(({ event }) => event.at, "asc"),
		)
		await ordered.preload()
		expect(ordered.toArray.map((row) => row.id)).toEqual(["early", "middle", "late"])
		await ordered.cleanup()
	})
})
