import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import {
	type BrowserWASQLiteDatabase,
	createBrowserWASQLitePersistence,
	persistedCollectionOptions,
} from "@tanstack/browser-db-sqlite-persistence"
import { Schema } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createEffectCollection, sourceSet } from "./collection"
import { SyncHub } from "./hub"
import { silentServices } from "./runtime"
import { fakeSockets } from "./testing/fake-websocket"
import type { SourceKey } from "./types"

const User = Schema.Struct({ id: Schema.String, name: Schema.String })

const cleanups: Array<() => void | Promise<void>> = []

afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Waits out the batching of the stored seqs. */
const seqsStored = () => wait(1200)

/** The restore's read of the stored rows' sources. */
const isScan = (sql: string) => sql.includes("WHERE metadata IS NOT NULL")

/**
 * One page load: a persisted `users` collection over the file at `path`, whose source set changes
 * while it runs. The restore's read waits for `scan`.
 */
const load = (
	path: string,
	{
		releaseGraceMs = 60_000,
		resumeTimeoutMs = 3000,
		scan = Promise.resolve(),
	}: { releaseGraceMs?: number; resumeTimeoutMs?: number; scan?: Promise<void> } = {},
) => {
	const sockets = fakeSockets()
	const hub = new SyncHub({
		baseUrl: "https://sync.test",
		getToken: async () => "token",
		WebSocket: sockets.WebSocket,
		backoff: { initialDelayMs: 5, maxDelayMs: 20, jitter: false },
		releaseGraceMs,
		resumeTimeoutMs,
		services: silentServices,
	})
	const db = new DatabaseSync(path)
	const database: BrowserWASQLiteDatabase = {
		execute: async <TRow>(sql: string, params: ReadonlyArray<unknown> = []) => {
			if (isScan(sql)) await scan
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
	}
	const sources = sourceSet(["org:a", "org:h"])
	const collection = createEffectCollection(
		{ id: "users", table: "users", schema: User, getKey: (row) => row.id, hub, sources },
		(options) =>
			persistedCollectionOptions({
				...options,
				persistence: createBrowserWASQLitePersistence({ database }),
				schemaVersion: 1,
			}),
	)
	collection.preload().catch(() => {})
	/** A page unload: the collection stops without dropping its rows. */
	const unload = async () => {
		if (!db.isOpen) return
		await collection.cleanup()
		db.close()
		hub.close()
	}
	cleanups.push(unload)
	const pathOf = (source: SourceKey) => `/sync/${source.replace(":", "/")}`
	const socket = async (source: SourceKey) => {
		await vi.waitFor(() => expect(sockets.count(pathOf(source))).toBeGreaterThanOrEqual(1))
		return sockets.latest(pathOf(source))!
	}
	return {
		sources,
		unload,
		socket,
		/** Opens `source`'s socket; the `since` its `Hello` asks for (`null`: a snapshot). */
		since: async (source: SourceKey) => {
			const opened = await socket(source)
			opened.open()
			return opened.sent.find((frame) => frame._tag === "Hello")?.since
		},
		socketCount: (source: SourceKey) => sockets.count(pathOf(source)),
		ready: () => collection.preload(),
		names: () => Object.fromEntries(collection.toArray.map((row) => [row.id, row.name])),
	}
}

/** A cache that holds Ada of `org:a` and Hal of `org:h`, each source at seq 1. */
const storedCache = async () => {
	const dir = mkdtempSync(join(tmpdir(), "hazel-persisted-"))
	cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
	const path = join(dir, "cache.sqlite")
	const first = load(path)
	;(await first.socket("org:a")).snapshot(1, { users: [{ id: "u1", name: "Ada" }] })
	;(await first.socket("org:h")).snapshot(1, { users: [{ id: "u2", name: "Hal" }] })
	await vi.waitFor(() => expect(first.names()).toEqual({ u1: "Ada", u2: "Hal" }))
	await seqsStored()
	await first.unload()
	return path
}

describe("a persisted collection whose sources change", () => {
	it("keeps the restored rows of a source that leaves the set and comes back while open", async () => {
		const path = await storedCache()
		const second = load(path)
		await second.ready()
		expect(await second.since("org:h")).toBe(1)

		second.sources.set(["org:a"])
		second.sources.set(["org:a", "org:h"])
		// Still the same stream, which sends only what changed after seq 1.
		const host = await second.socket("org:h")
		host.commit(2, { users: { upserts: [{ id: "u3", name: "Ivy" }] } })
		host.receive({ _tag: "Ready" })
		await vi.waitFor(() => expect(second.names()).toMatchObject({ u3: "Ivy" }))
		// Soft: a gap here must not hide whether the next load has it too.
		expect.soft(second.names()).toEqual({ u1: "Ada", u2: "Hal", u3: "Ivy" })
		expect(second.socketCount("org:h")).toBe(1)
		await seqsStored()
		await second.unload()

		// Resuming after seq 2 is right only if every row up to it was stored.
		const third = load(path)
		await third.ready()
		expect({ since: await third.since("org:h"), rows: third.names() }).toEqual({
			since: 2,
			rows: { u1: "Ada", u2: "Hal", u3: "Ivy" },
		})
	})

	it("asks for no snapshot when a source that delivered one leaves and comes back while open", async () => {
		const second = load(await storedCache())
		await second.ready()
		const host = await second.socket("org:h")
		host.snapshot(5, { users: [{ id: "u2", name: "Hal B." }] })
		await vi.waitFor(() => expect(second.names()).toEqual({ u1: "Ada", u2: "Hal B." }))

		second.sources.set(["org:a"])
		second.sources.set(["org:a", "org:h"])
		await wait(50)
		expect(second.names()).toEqual({ u1: "Ada", u2: "Hal B." })
		expect(second.socketCount("org:h")).toBe(1)
		expect(host.isClosed).toBe(false)
	})

	it("drops a source's restored rows once it closes, and asks for a snapshot after that", async () => {
		const second = load(await storedCache(), { releaseGraceMs: 20 })
		await second.ready()
		expect(await second.since("org:h")).toBe(1)

		second.sources.set(["org:a"])
		await vi.waitFor(() => expect(second.names()).toEqual({ u1: "Ada" }))
		second.sources.set(["org:a", "org:h"])
		await vi.waitFor(() => expect(second.socketCount("org:h")).toBe(2))
		expect(await second.since("org:h")).toBe(null)
	})

	it("does not bring back the stored rows of a source that refused the user during the restore", async () => {
		const path = await storedCache()
		let letGo = () => {}
		const scan = new Promise<void>((resolve) => {
			letGo = resolve
		})
		const second = load(path, { scan, resumeTimeoutMs: 20 })
		;(await second.socket("org:h")).serverClose(4003)
		letGo()
		await second.ready()
		await wait(50)
		expect(second.names()).toEqual({ u1: "Ada" })
	})
})
