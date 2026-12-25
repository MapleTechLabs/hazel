/**
 * The broadcaster: streams a source's `_changes` to hibernatable WebSocket clients, one visible
 * delta per principal (see `infra/durable-object-sync-plan.md` §3).
 *
 * - A socket's state (principal, cursor, ready) lives in its attachment, so it survives
 *   hibernation. The flush cursor lives in `_sync_meta`, so it survives eviction.
 * - `flush` and `Hello` handling share one permit: a snapshot never interleaves with a flush.
 * - A failing `load` or `authorize` closes the affected sockets with 1011 (the client reconnects
 *   and resnapshots) and never fails the caller, whose write has already committed.
 */
import {
	SYNC_SUBPROTOCOL,
	SyncClientFrame,
	SyncCloseCode,
	type SyncLoadByIds,
	type SyncLoadOlder,
	type SyncServerFrame,
	type SyncWindow,
} from "@hazel/domain/sync"
import { Cause, Clock, Effect, Option, Schema, Semaphore } from "effect"
import {
	type Change,
	DEFAULT_RETENTION,
	headSeq,
	installChangeTracking,
	nextChangePruneAt,
	oldestSeq,
	pruneChanges,
	readChanges,
	type RetentionPolicy,
} from "./changes.ts"
import { SyncAttachmentTooLargeError } from "./errors.ts"
import { type SyncPage, type SyncRow, type SyncSource, type SyncTable, trackedTables } from "./source.ts"
import {
	closeSocket,
	echoedProtocol,
	frameDecoder,
	makeSocketPair,
	readAttachment,
	SOCKET_OPEN,
	sendText,
	type SyncSocket,
	upgradeResponse,
	writeAttachment,
} from "./socket.ts"
import { readMetaNumber, type SqlStorageLike, writeMeta } from "./sql-storage.ts"

/** The hibernation API subset of `DurableObjectState`. */
export interface SyncObjectState {
	acceptWebSocket(socket: SyncSocket, tags?: Array<string>): void
	getWebSockets(tag?: string): ReadonlyArray<SyncSocket>
}

/** Persisted on each socket (`serializeAttachment`, 2 KiB max). */
export interface SyncAttachment<P> {
	readonly v: 1
	readonly principal: P
	readonly pid: string
	/** The last `Commit.seq` sent, or `null` before the first. */
	readonly cursor: number | null
	/** The socket said `Hello` and got its initial snapshot or catch-up. */
	readonly ready: boolean
	readonly expiresAt: number | null
	/** `Hello.paging`: snapshots window paged tables. Absent (older clients): they go whole. */
	readonly paging?: boolean
	/**
	 * A random id for this connection, fixed when it is adopted: per-connection state an object
	 * keeps (a presence session) is keyed by it. Absent on sockets adopted before it existed; an
	 * object that needs it closes such a socket (1012) so its client reconnects with one.
	 */
	readonly session?: string
}

/** The connection id `socket` was adopted with (`SyncAttachment.session`), if any. */
export const socketSessionId = (socket: SyncSocket): string | undefined =>
	readAttachment(socket, hasSession)?.session

const hasSession = (value: unknown): value is { readonly session: string } =>
	typeof value === "object" && value !== null && "session" in value && typeof value.session === "string"

export interface SyncRuntimeOptions {
	readonly maxRowsPerFrame?: number
	readonly maxFrameBytes?: number
	/** Keys per `load` call (DO SQLite binds at most 100 parameters per statement). */
	readonly loadBatchSize?: number
	/** Raw changes read per flush round. */
	readonly flushBatchSize?: number
	/** A catch-up spanning more raw changes than this resnapshots instead. */
	readonly catchUpMaxChanges?: number
	readonly retention?: Partial<RetentionPolicy>
	/** `LoadOlder`/`LoadByIds` a socket may send at once (a token bucket, in memory). @default 20 */
	readonly requestBurst?: number
	/** Tokens the bucket regains per second. @default 4 */
	readonly requestsPerSecond?: number
}

export type AdoptResult = "accepted" | "forbidden" | "not_found" | "expired" | "error"

export interface UpgradeResult {
	/** The `101` response; refused sockets are already closed with their code. */
	readonly response: Response
	readonly result: AdoptResult
	/** The server end of the socket (its attachment carries the connection's `session`). */
	readonly socket: SyncSocket
}

export interface SyncRuntime<P, R> {
	readonly headSeq: () => number
	/** The flush cursor: every change at or below it reached every ready socket. */
	readonly flushedSeq: () => number
	/** Upgrade a request (workerd only): a `101` response with `hazel.v1` echoed. */
	readonly acceptSocket: (
		request: Request,
		principal: P,
	) => Effect.Effect<Response, SyncAttachmentTooLargeError, R>
	/** `acceptSocket` plus the adopt decision: run per-connection hooks only when `"accepted"`. */
	readonly upgradeSocket: (
		request: Request,
		principal: P,
	) => Effect.Effect<UpgradeResult, SyncAttachmentTooLargeError, R>
	/** Accept an already-created server socket; refused principals are closed with 4003/4004. */
	readonly adoptSocket: (
		socket: SyncSocket,
		principal: P,
	) => Effect.Effect<AdoptResult, SyncAttachmentTooLargeError, R>
	readonly onMessage: (socket: SyncSocket, message: string | ArrayBuffer) => Effect.Effect<void, never, R>
	readonly onClose: (socket: SyncSocket) => Effect.Effect<void>
	/** Stream every change since the last flush; returns the new flushed seq. Single-flight. */
	readonly flush: Effect.Effect<number, never, R>
	/** Rerun `authorize` for every socket; closes refused ones. Returns the number closed. */
	readonly revalidate: Effect.Effect<number, never, R>
	/** Close sockets whose principal expired with `Reauth`. Returns the number closed. */
	readonly closeExpired: Effect.Effect<number>
	/** Prune `_changes` past retention (never past the flush cursor). */
	readonly pruneChanges: Effect.Effect<void>
	/** The runtime's own alarm deadlines: change pruning and the next socket expiry. */
	readonly deadlines: (head?: number) => ReadonlyArray<number | undefined>
}

const MAX_ATTACHMENT_BYTES = 2048
const FLUSHED_KEY = "flush.cursor"

const isAttachment = <P>(value: unknown): value is SyncAttachment<P> =>
	typeof value === "object" && value !== null && (value as { v?: unknown }).v === 1

const decodeClientFrame = frameDecoder(SyncClientFrame)

const encode = (frame: SyncServerFrame | { readonly _tag: string }) => JSON.stringify(frame)

const utf8 = new TextEncoder()
const utf8Length = (text: string) => utf8.encode(text).length

/** What a `LoadOlder` or `LoadByIds` run carries. */
interface RequestAnswer {
	readonly rows: ReadonlyMap<string, ReadonlyArray<SyncRow>>
	readonly windows: ReadonlyArray<SyncWindow>
}

interface LiveSocket<P> {
	readonly socket: SyncSocket
	readonly attachment: SyncAttachment<P>
}

interface PrincipalGroup<P> {
	readonly pid: string
	readonly principal: P
	readonly sockets: Array<LiveSocket<P>>
}

const groupByPrincipal = <P>(sockets: ReadonlyArray<LiveSocket<P>>): Array<PrincipalGroup<P>> => {
	const groups = new Map<string, PrincipalGroup<P>>()
	for (const live of sockets) {
		const group = groups.get(live.attachment.pid)
		if (group === undefined) {
			groups.set(live.attachment.pid, {
				pid: live.attachment.pid,
				principal: live.attachment.principal,
				sockets: [live],
			})
		} else group.sockets.push(live)
	}
	return [...groups.values()]
}

const chunk = <A>(items: ReadonlyArray<A>, size: number): Array<ReadonlyArray<A>> => {
	const chunks: Array<ReadonlyArray<A>> = []
	for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size))
	return chunks
}

export const makeSyncRuntime = <P, E, R>(options: {
	readonly sql: SqlStorageLike
	readonly state: SyncObjectState
	readonly source: SyncSource<P, E, R>
	readonly options?: SyncRuntimeOptions
}): SyncRuntime<P, R> => {
	const { sql, state, source } = options
	const maxRowsPerFrame = options.options?.maxRowsPerFrame ?? 500
	const maxFrameBytes = options.options?.maxFrameBytes ?? 512 * 1024
	const loadBatchSize = options.options?.loadBatchSize ?? 50
	const flushBatchSize = options.options?.flushBatchSize ?? 5_000
	const catchUpMaxChanges = options.options?.catchUpMaxChanges ?? 10_000
	const retention: RetentionPolicy = { ...DEFAULT_RETENTION, ...options.options?.retention }
	const requestBurst = options.options?.requestBurst ?? 20
	const requestsPerSecond = options.options?.requestsPerSecond ?? 4
	// Per socket and in memory: hibernation refills it, which only forgives.
	const buckets = new WeakMap<SyncSocket, { tokens: number; at: number }>()

	/** Takes a request token; `0` when granted, else the ms until one is free. */
	const takeToken = (socket: SyncSocket, now: number): number => {
		const bucket = buckets.get(socket) ?? { tokens: requestBurst, at: now }
		bucket.tokens = Math.min(requestBurst, bucket.tokens + ((now - bucket.at) / 1000) * requestsPerSecond)
		bucket.at = now
		buckets.set(socket, bucket)
		if (bucket.tokens >= 1) {
			bucket.tokens -= 1
			return 0
		}
		return Math.ceil(((1 - bucket.tokens) / requestsPerSecond) * 1000)
	}

	/** `true` when the request may run; else refuses it with `rate_limited`. */
	const admitRequest = (socket: SyncSocket, frame: SyncLoadOlder | SyncLoadByIds, pid: string) =>
		Effect.gen(function* () {
			const retryInMs = takeToken(socket, yield* Clock.currentTimeMillis)
			if (retryInMs === 0) return true
			yield* Effect.logWarning("Sync request over the socket's rate limit", {
				principal: pid,
				frame: frame._tag,
				table: frame.table,
				retryInMs,
			})
			sendText(
				socket,
				encode({
					_tag: "Error",
					code: "rate_limited",
					message: `${frame._tag} rate limited`,
					request: frame.requestId,
					retryInMs,
				}),
			)
			return false
		})

	installChangeTracking(sql, trackedTables(source))
	const tablesByName = new Map<string, SyncTable<P, E, R>>(
		source.tables.map((table) => [table.name, table]),
	)
	// Their snapshot rows come with the paged table's page.
	const pagedDependents = new Set(source.tables.flatMap((table) => table.paging?.dependents ?? []))
	// Advertised in `Ready`: the source answers `LoadOlder` and `LoadByIds`.
	const pagesAny = source.tables.some((table) => table.paging !== undefined)
	const permit = Semaphore.makeUnsafe(1)

	const liveSockets = (): Array<LiveSocket<P>> =>
		state.getWebSockets().flatMap((socket) => {
			if (socket.readyState !== undefined && socket.readyState !== SOCKET_OPEN) return []
			const attachment = readAttachment(socket, isAttachment<P>)
			return attachment === undefined ? [] : [{ socket, attachment }]
		})

	const isExpired = (attachment: SyncAttachment<P>, now: number) =>
		attachment.expiresAt !== null && attachment.expiresAt <= now

	/**
	 * Send `frames` unless the principal expired (then close with `Reauth`). A send that fails on an
	 * open socket closes it with 1011: it missed part of a batch, so it must reconnect and catch up
	 * from its last real `Commit`.
	 */
	const sendAll = (live: LiveSocket<P>, frames: ReadonlyArray<string>, now: number): boolean => {
		if (isExpired(live.attachment, now)) {
			closeSocket(live.socket, SyncCloseCode.Reauth, "token_expired")
			return false
		}
		for (const frame of frames) {
			if (sendText(live.socket, frame)) continue
			const state = live.socket.readyState
			if (state === undefined || state === SOCKET_OPEN) closeSocket(live.socket, 1011, "send_failed")
			return false
		}
		return true
	}

	const setAttachment = (live: LiveSocket<P>, next: SyncAttachment<P>) => {
		// A closing socket keeps its old attachment; its close event cleans up.
		writeAttachment(live.socket, next)
	}

	/** `Rows` frames for one table, split by row count and approximate UTF-8 encoded size. */
	const rowsFrames = (table: string, upserts: ReadonlyArray<unknown>, deletes: ReadonlyArray<string>) => {
		const frames: Array<string> = []
		let rows: Array<unknown> = []
		let keys: Array<string> = []
		let bytes = 0
		const push = () => {
			if (rows.length === 0 && keys.length === 0) return
			frames.push(encode({ _tag: "Rows", table, upserts: rows, deletes: keys }))
			rows = []
			keys = []
			bytes = 0
		}
		for (const row of upserts) {
			const size = utf8Length(JSON.stringify(row) ?? "null")
			if (rows.length + keys.length >= maxRowsPerFrame || (bytes > 0 && bytes + size > maxFrameBytes))
				push()
			rows.push(row)
			bytes += size + 1
		}
		for (const key of deletes) {
			const size = utf8Length(JSON.stringify(key)) + 1
			if (rows.length + keys.length >= maxRowsPerFrame || (bytes > 0 && bytes + size > maxFrameBytes))
				push()
			keys.push(key)
			bytes += size
		}
		push()
		return frames
	}

	const loadKeys = (table: SyncTable<P, E, R>, principal: P, keys: ReadonlyArray<string>) =>
		Effect.forEach(chunk(keys, loadBatchSize), (batch) => table.load(principal, batch)).pipe(
			Effect.map((batches): ReadonlyArray<SyncRow> => batches.flat()),
		)

	/** Frames for a page's tables. */
	const pageFrames = (pageRows: ReadonlyMap<string, ReadonlyArray<SyncRow>>) => {
		const frames: Array<string> = []
		let rows = 0
		for (const [name, loaded] of pageRows) {
			rows += loaded.length
			frames.push(
				...rowsFrames(
					name,
					loaded.map((row) => row.row),
					[],
				),
			)
		}
		return { frames, rows }
	}

	/**
	 * Every table's visible rows, as `Rows` frames (after a `Begin{reset:true}`). For a socket that
	 * pages, a paged table and its dependents send their newest page instead, and report its
	 * window; one that does not (a client from before paging) gets them whole.
	 */
	const snapshotFrames = (principal: P, paging: boolean) =>
		Effect.gen(function* () {
			const frames: Array<string> = []
			const windows: Array<SyncWindow> = []
			let rows = 0
			for (const table of source.tables) {
				if (paging && pagedDependents.has(table.name)) continue
				if (paging && table.paging !== undefined) {
					const page = yield* table.paging.page(principal, null, table.paging.snapshotLimit)
					const sent = pageFrames(page.rows)
					rows += sent.rows
					frames.push(...sent.frames)
					windows.push({ table: table.name, oldest: page.oldest, hasMore: page.hasMore })
					continue
				}
				const loaded = yield* table.load(principal, "all")
				rows += loaded.length
				frames.push(
					...rowsFrames(
						table.name,
						loaded.map((row) => row.row),
						[],
					),
				)
			}
			return { frames, rows, windows }
		})

	const beginFrame = (reset: boolean, windows: ReadonlyArray<SyncWindow>, request?: number) =>
		encode({
			_tag: "Begin",
			reset,
			...(request === undefined ? {} : { request }),
			...(windows.length === 0 ? {} : { windows }),
		})

	/**
	 * The changed rows `principal` may see; changed keys that come back missing become deletes.
	 * `alsoKeys` (table to keys) are rows that did not change but may have become visible or hidden.
	 */
	const deltaFrames = (
		principal: P,
		changes: ReadonlyArray<Change>,
		alsoKeys: ReadonlyMap<string, ReadonlyArray<string>> = new Map(),
	) =>
		Effect.gen(function* () {
			const keysByTable = new Map<string, Set<string>>()
			const add = (table: string, key: string) => {
				const keys = keysByTable.get(table)
				if (keys === undefined) keysByTable.set(table, new Set([key]))
				else keys.add(key)
			}
			for (const change of changes) if (tablesByName.has(change.tbl)) add(change.tbl, change.pk)
			for (const [table, keys] of alsoKeys) for (const key of keys) add(table, key)
			const frames: Array<string> = []
			let rows = 0
			for (const [name, keySet] of keysByTable) {
				const keys = [...keySet]
				const loaded = yield* loadKeys(tablesByName.get(name)!, principal, keys)
				const found = new Set(loaded.map((row) => row.key))
				rows += loaded.length
				frames.push(
					...rowsFrames(
						name,
						loaded.map((row) => row.row),
						keys.filter((key) => !found.has(key)),
					),
				)
			}
			return { frames, rows, windows: [] as ReadonlyArray<SyncWindow> }
		})

	/** Principals whose visibility a dependency change may have changed. */
	const affectedBy = (changes: ReadonlyArray<Change>): ReadonlySet<string> | "all" => {
		const affected = new Set<string>()
		for (const table of source.tables) {
			const dependsOn = table.dependsOn
			if (dependsOn === undefined || dependsOn.length === 0) continue
			const relevant = changes.filter((change) => dependsOn.includes(change.tbl))
			if (relevant.length === 0) continue
			const principals = table.affectedPrincipals?.(relevant) ?? "all"
			if (principals === "all") return "all"
			for (const pid of principals) affected.add(pid)
		}
		return affected
	}

	/**
	 * For each affected principal, the rows (table to keys) whose visibility `changes` may have
	 * changed, or `"all"` when some table cannot name them (`SyncTable.affectedKeys`).
	 */
	const visibilityKeys = (changes: ReadonlyArray<Change>) => {
		const tables: Array<{
			readonly name: string
			readonly keysOf: ((principalId: string) => ReadonlyArray<string> | "all") | undefined
		}> = []
		for (const table of source.tables) {
			const relevant = changes.filter((change) => table.dependsOn?.includes(change.tbl) === true)
			if (relevant.length === 0) continue
			tables.push({ name: table.name, keysOf: table.affectedKeys?.(relevant) })
		}
		return (pid: string): ReadonlyMap<string, ReadonlyArray<string>> | "all" => {
			const keysByTable = new Map<string, ReadonlyArray<string>>()
			for (const { name, keysOf } of tables) {
				const keys = keysOf?.(pid) ?? "all"
				if (keys === "all") return "all"
				keysByTable.set(name, keys)
			}
			return keysByTable
		}
	}

	const isAffected = (affected: ReadonlySet<string> | "all", pid: string) =>
		affected === "all" || affected.has(pid)

	const closeGroup = (group: PrincipalGroup<P>, code: number, reason: string) => {
		for (const { socket } of group.sockets) closeSocket(socket, code, reason)
	}

	/** Run `effect` for one principal; a failure closes its sockets with 1011 instead of failing. */
	const guarded = <A>(group: PrincipalGroup<P>, effect: Effect.Effect<A, E, R>, label: string) =>
		effect.pipe(
			Effect.asSome,
			Effect.catchCause((cause) =>
				// An interrupt is not the principal's failure: let it through.
				Cause.hasInterruptsOnly(cause)
					? Effect.interrupt
					: Effect.logWarning(`Sync ${label} failed; closing the principal's sockets`, {
							principal: group.pid,
							cause: Cause.pretty(cause),
						}).pipe(
							Effect.andThen(Effect.sync(() => closeGroup(group, 1011, "internal"))),
							Effect.as(Option.none<A>()),
						),
			),
		)

	/** `authorize` again; closes the group when refused. `true` when the group may stay. */
	const reauthorize = (group: PrincipalGroup<P>) =>
		Effect.gen(function* () {
			const decision = yield* source.authorize(group.principal)
			if (decision === true) return true
			if (decision === "not_found") closeGroup(group, SyncCloseCode.NotFound, "not_found")
			else closeGroup(group, SyncCloseCode.Forbidden, "forbidden")
			return false
		})

	const commitTo = (live: LiveSocket<P>, frames: ReadonlyArray<string>, seq: number, now: number) => {
		if (sendAll(live, frames, now)) setAttachment(live, { ...live.attachment, cursor: seq })
	}

	const flushRound = (
		sockets: ReadonlyArray<LiveSocket<P>>,
		through: number,
		changes: ReadonlyArray<Change>,
	) =>
		Effect.gen(function* () {
			const now = yield* Clock.currentTimeMillis
			const affected = affectedBy(changes)
			const visibilityKeysOf = visibilityKeys(changes)
			const commit = encode({ _tag: "Commit", seq: through } as SyncServerFrame)
			let rows = 0
			let resnapshots = 0
			for (const group of groupByPrincipal(sockets)) {
				const accessChanged = isAffected(affected, group.pid)
				const alsoKeys = accessChanged ? visibilityKeysOf(group.pid) : undefined
				const resnapshot = alsoKeys === "all"
				// A resnapshot differs for sockets that page and those that do not.
				const modes = resnapshot
					? [...new Set(group.sockets.map((live) => live.attachment.paging === true))]
					: [false]
				const load = resnapshot
					? Effect.forEach(modes, (paging) => snapshotFrames(group.principal, paging))
					: Effect.map(deltaFrames(group.principal, changes, alsoKeys), (delta) => [delta])
				const result = yield* guarded(
					group,
					accessChanged
						? Effect.flatMap(reauthorize(group), (allowed) =>
								allowed ? Effect.asSome(load) : Effect.succeedNone,
							)
						: Effect.asSome(load),
					resnapshot ? "resnapshot" : "flush",
				)
				const byMode = Option.flatten(result)
				if (Option.isNone(byMode)) continue
				if (resnapshot) resnapshots++
				const runs = byMode.value.map((frames) => {
					rows += frames.rows
					return [beginFrame(resnapshot, frames.windows), ...frames.frames, commit]
				})
				for (const live of group.sockets) {
					const mode = resnapshot ? modes.indexOf(live.attachment.paging === true) : 0
					commitTo(live, runs[mode]!, through, now)
				}
			}
			return { rows, resnapshots }
		})

	const flushedSeq = () => readMetaNumber(sql, FLUSHED_KEY)

	const flushFrom = Effect.fnUntraced(function* (from: number) {
		let flushed = from
		let rows = 0
		let changes = 0
		let resnapshots = 0
		let sockets = 0
		while (true) {
			const batch = readChanges(sql, flushed, flushBatchSize)
			if (batch.read === 0) break
			const ready = liveSockets().filter(
				({ attachment }) => attachment.ready && (attachment.cursor ?? 0) < batch.through,
			)
			sockets = Math.max(sockets, ready.length)
			changes += batch.changes.length
			if (ready.length > 0) {
				const round = yield* flushRound(ready, batch.through, batch.changes)
				rows += round.rows
				resnapshots += round.resnapshots
			}
			flushed = batch.through
			writeMeta(sql, FLUSHED_KEY, String(flushed))
		}
		// Pruning (by age, outside the newest `keepLatest`) runs from the alarm.
		yield* Effect.annotateCurrentSpan({
			"sync.seq": flushed,
			"sync.sockets": sockets,
			"sync.changes": changes,
			"sync.rows": rows,
			"sync.resnapshots": resnapshots,
		})
		return flushed
	}, Effect.withSpan("SyncDO.flush"))

	const flush = Effect.suspend(() => {
		const requested = headSeq(sql)
		// Coalesce: a flush that ran while this one waited may already have covered `requested`.
		return permit.withPermit(
			Effect.suspend(() => {
				const flushed = flushedSeq()
				return flushed >= requested ? Effect.succeed(flushed) : flushFrom(flushed)
			}),
		)
	})

	const hello = (live: LiveSocket<P>, since: number | null, paging: boolean) =>
		permit.withPermit(
			Effect.gen(function* () {
				const group: PrincipalGroup<P> = {
					pid: live.attachment.pid,
					principal: live.attachment.principal,
					sockets: [live],
				}
				const head = headSeq(sql)
				let reset = since === null || since < oldestSeq(sql) || since > head
				let catchUp: ReadonlyArray<Change> = []
				if (!reset && since !== null) {
					const batch = readChanges(sql, since, catchUpMaxChanges)
					if (batch.through < head || isAffected(affectedBy(batch.changes), group.pid)) reset = true
					else catchUp = batch.changes
				}
				const result = yield* guarded(
					group,
					reset
						? snapshotFrames(group.principal, paging).pipe(
								Effect.withSpan("SyncDO.snapshot", {
									attributes: { "sync.seq": head, "sync.paging": paging },
								}),
							)
						: deltaFrames(group.principal, catchUp).pipe(
								Effect.withSpan("SyncDO.catchUp", {
									attributes: {
										"sync.seq": head,
										"sync.since": since ?? -1,
										"sync.changes": catchUp.length,
									},
								}),
							),
					reset ? "snapshot" : "catch-up",
				)
				if (Option.isNone(result)) return
				const now = yield* Clock.currentTimeMillis
				const expiresAt = live.attachment.expiresAt
				const frames = [
					beginFrame(reset, result.value.windows),
					...result.value.frames,
					encode({ _tag: "Commit", seq: head } as SyncServerFrame),
					// The client sends `Reauth` before this runs out.
					encode({
						_tag: "Ready",
						...(expiresAt === null ? {} : { expiresInMs: Math.max(0, expiresAt - now) }),
						...(pagesAny ? { paging: true } : {}),
					}),
				]
				if (sendAll(live, frames, now)) {
					const { paging: _previous, ...attachment } = live.attachment
					setAttachment(live, {
						...attachment,
						cursor: head,
						ready: true,
						...(paging ? { paging: true } : {}),
					})
				}
				yield* Effect.annotateCurrentSpan({ "sync.reset": reset, "sync.rows": result.value.rows })
			}).pipe(Effect.withSpan("SyncDO.hello")),
		)

	/**
	 * Move a socket's expiry with a fresh token for the same principal. Under the permit, so a
	 * flush's attachment write (its cursor) never puts the old expiry back. A refused token closes
	 * with `Reauth`; a failing check leaves the socket on its old expiry.
	 */
	const reauth = (socket: SyncSocket, token: string) =>
		permit
			.withPermit(
				Effect.gen(function* () {
					const reauthenticate = source.reauthenticate
					if (reauthenticate === undefined) {
						sendText(
							socket,
							encode({ _tag: "Error", code: "bad_frame", message: "Reauth is unsupported" }),
						)
						return
					}
					const current = readAttachment(socket, isAttachment<P>)
					if (current === undefined) return
					const next = yield* reauthenticate(current.principal, token).pipe(
						Effect.catchCause((cause) =>
							Cause.hasInterruptsOnly(cause)
								? Effect.interrupt
								: Effect.logWarning("Sync reauth check failed; keeping the old expiry", {
										principal: current.pid,
										cause: Cause.pretty(cause),
									}).pipe(Effect.as("unavailable" as const)),
						),
					)
					if (next === "unavailable") {
						yield* Effect.annotateCurrentSpan({ "sync.reauth": "unavailable" })
						return
					}
					const principal = next
					if (principal === null || source.principalId(principal) !== current.pid) {
						yield* Effect.annotateCurrentSpan({ "sync.reauth": "refused" })
						closeSocket(socket, SyncCloseCode.Reauth, "invalid_token")
						return
					}
					const expiresAt = source.expiresAt?.(principal) ?? null
					setAttachment({ socket, attachment: current }, { ...current, principal, expiresAt })
					const now = yield* Clock.currentTimeMillis
					sendText(
						socket,
						encode({
							_tag: "Reauthed",
							expiresInMs: expiresAt === null ? null : Math.max(0, expiresAt - now),
						}),
					)
					yield* Effect.annotateCurrentSpan({ "sync.reauth": "accepted" })
				}),
			)
			.pipe(Effect.withSpan("SyncDO.reauth"))

	/**
	 * Answers a `LoadOlder` or `LoadByIds` with a `Begin{request}` run of what `load` returns, closed
	 * at the socket's current `seq`. Runs under the permit, so a page never splits a flush's run and
	 * reflects at least what was sent.
	 */
	const answerRequest = (
		socket: SyncSocket,
		frame: SyncLoadOlder | SyncLoadByIds,
		load: (principal: P) => Effect.Effect<RequestAnswer, E, R>,
	) =>
		permit.withPermit(
			Effect.gen(function* () {
				const attachment = readAttachment(socket, isAttachment<P>)
				if (attachment === undefined) return
				if (!attachment.ready || attachment.cursor === null) {
					sendText(
						socket,
						encode({ _tag: "Error", code: "bad_frame", message: `${frame._tag} before Hello` }),
					)
					return
				}
				const live: LiveSocket<P> = { socket, attachment }
				const group: PrincipalGroup<P> = {
					pid: attachment.pid,
					principal: attachment.principal,
					sockets: [live],
				}
				const result = yield* guarded(group, load(attachment.principal), "page")
				if (Option.isNone(result)) return
				const sent = pageFrames(result.value.rows)
				const now = yield* Clock.currentTimeMillis
				sendAll(
					live,
					[
						beginFrame(false, result.value.windows, frame.requestId),
						...sent.frames,
						encode({ _tag: "Commit", seq: attachment.cursor } as SyncServerFrame),
					],
					now,
				)
				yield* Effect.annotateCurrentSpan({ "sync.table": frame.table, "sync.rows": sent.rows })
			}),
		)

	const loadOlder = (socket: SyncSocket, frame: SyncLoadOlder) => {
		const paging = tablesByName.get(frame.table)?.paging
		const limit = Math.max(1, Math.min(frame.limit, paging?.maxLimit ?? 0))
		return answerRequest(socket, frame, (principal) =>
			// Not a paged table: an empty, final page.
			(paging === undefined
				? Effect.succeed<SyncPage>({ rows: new Map(), oldest: frame.before, hasMore: false })
				: paging.page(principal, frame.before, limit)
			).pipe(
				Effect.tap((page) =>
					Effect.annotateCurrentSpan({ "sync.limit": limit, "sync.hasMore": page.hasMore }),
				),
				Effect.map((page) => ({
					rows: page.rows,
					windows: [{ table: frame.table, oldest: page.oldest, hasMore: page.hasMore }],
				})),
			),
		).pipe(Effect.withSpan("SyncDO.loadOlder"))
	}

	/** Answers `LoadByIds`: the table's `paging.byIds`, or its `load` (no dependents). */
	const loadByIds = (socket: SyncSocket, frame: SyncLoadByIds) => {
		const table = tablesByName.get(frame.table)
		const ids = [...new Set(frame.ids)]
		return answerRequest(socket, frame, (principal) =>
			(table === undefined || ids.length === 0
				? Effect.succeed<ReadonlyMap<string, ReadonlyArray<SyncRow>>>(new Map())
				: table.paging?.byIds !== undefined
					? table.paging.byIds(principal, ids)
					: Effect.map(loadKeys(table, principal, ids), (rows) => new Map([[table.name, rows]]))
			).pipe(Effect.map((rows) => ({ rows, windows: [] }))),
		).pipe(Effect.withSpan("SyncDO.loadByIds", { attributes: { "sync.ids": ids.length } }))
	}

	const onMessage = (socket: SyncSocket, message: string | ArrayBuffer) =>
		Effect.gen(function* () {
			const attachment = readAttachment(socket, isAttachment<P>)
			if (attachment === undefined) {
				closeSocket(socket, 1011, "session_state_lost")
				return
			}
			const frame = Option.getOrUndefined(decodeClientFrame(message))
			if (frame === undefined) {
				sendText(
					socket,
					encode({ _tag: "Error", code: "bad_frame", message: "Failed to decode sync frame" }),
				)
				return
			}
			switch (frame._tag) {
				case "Ping":
					sendText(socket, encode({ _tag: "Pong" }))
					return
				case "Hello":
					return yield* hello({ socket, attachment }, frame.since, frame.paging === true)
				case "Reauth":
					return yield* reauth(socket, frame.token)
				case "LoadOlder":
					if (!(yield* admitRequest(socket, frame, attachment.pid))) return
					return yield* loadOlder(socket, frame)
				case "LoadByIds":
					if (!(yield* admitRequest(socket, frame, attachment.pid))) return
					return yield* loadByIds(socket, frame)
				case "Presence":
					// Read by the object that wants it (the `UserObject`), before the runtime sees it.
					return
			}
		})

	const onClose = (socket: SyncSocket) => Effect.sync(() => closeSocket(socket, 1000, "closed"))

	const adoptSocket = Effect.fn("SyncDO.adoptSocket")(function* (socket: SyncSocket, principal: P) {
		const now = yield* Clock.currentTimeMillis
		const pid = source.principalId(principal)
		const attachment: SyncAttachment<P> = {
			v: 1,
			principal,
			pid,
			cursor: null,
			ready: false,
			expiresAt: source.expiresAt?.(principal) ?? null,
			session: crypto.randomUUID(),
		}
		const bytes = new TextEncoder().encode(JSON.stringify(attachment)).length
		if (bytes > MAX_ATTACHMENT_BYTES) return yield* new SyncAttachmentTooLargeError({ bytes })

		state.acceptWebSocket(socket, [pid])
		socket.serializeAttachment(attachment)
		const group: PrincipalGroup<P> = { pid, principal, sockets: [{ socket, attachment }] }
		if (isExpired(attachment, now)) {
			closeSocket(socket, SyncCloseCode.Reauth, "token_expired")
			return "expired" as const
		}
		const decision = yield* guarded(group, source.authorize(principal), "authorize")
		if (Option.isNone(decision)) return "error" as const
		if (decision.value === true) return "accepted" as const
		if (decision.value === "not_found") {
			closeSocket(socket, SyncCloseCode.NotFound, "not_found")
			return "not_found" as const
		}
		closeSocket(socket, SyncCloseCode.Forbidden, "forbidden")
		return "forbidden" as const
	})

	const upgradeSocket = (request: Request, principal: P) =>
		Effect.gen(function* () {
			const { client, server } = makeSocketPair()
			const result = yield* adoptSocket(server, principal)
			const response = upgradeResponse(client, echoedProtocol(request, SYNC_SUBPROTOCOL))
			return { response, result, socket: server } satisfies UpgradeResult
		})

	const acceptSocket = (request: Request, principal: P) =>
		Effect.map(upgradeSocket(request, principal), ({ response }) => response)

	const revalidate = permit
		.withPermit(
			Effect.gen(function* () {
				let closed = 0
				for (const group of groupByPrincipal(liveSockets())) {
					const allowed = yield* guarded(group, reauthorize(group), "revalidate")
					if (Option.isNone(allowed) || !allowed.value) closed += group.sockets.length
				}
				yield* Effect.annotateCurrentSpan({ "sync.closed": closed })
				return closed
			}),
		)
		.pipe(Effect.withSpan("SyncDO.revalidate"))

	const closeExpired = Effect.gen(function* () {
		const now = yield* Clock.currentTimeMillis
		let closed = 0
		for (const { socket, attachment } of liveSockets()) {
			if (!isExpired(attachment, now)) continue
			closeSocket(socket, SyncCloseCode.Reauth, "token_expired")
			closed++
		}
		return closed
	})

	const deadlines = (head?: number) => {
		let expiry: number | undefined
		for (const { attachment } of liveSockets()) {
			if (attachment.expiresAt !== null && (expiry === undefined || attachment.expiresAt < expiry)) {
				expiry = attachment.expiresAt
			}
		}
		return [nextChangePruneAt(sql, retention, head), expiry]
	}

	return {
		headSeq: () => headSeq(sql),
		flushedSeq,
		acceptSocket,
		upgradeSocket,
		adoptSocket,
		onMessage,
		onClose,
		flush,
		revalidate,
		closeExpired,
		pruneChanges: Effect.flatMap(Clock.currentTimeMillis, (now) =>
			Effect.sync(() => {
				pruneChanges(sql, { ...retention, now, notAfter: flushedSeq })
			}),
		),
		deadlines,
	}
}
