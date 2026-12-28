/**
 * The registry of source connections: refcounted leases with a grace period on release, and the
 * router from each connection's runs to the collections registered for the run's tables.
 */
import type { SyncSeq, SyncSourceKind, SyncWindow, SyncWritePosition } from "@hazel/domain/sync"
import { type Context, Effect, type Fiber, Option, PubSub, type Scope } from "effect"
import { SyncConnection, type SyncConnectionStatus, type SyncRunTable } from "./connection"
import type { SyncSourceTerminalError } from "./errors"
import type { SyncEvent } from "./events"
import { SyncMux } from "./mux"
import { after, callListener, cancel, forkThen, log, makeSyncRuntime, type SyncRuntime } from "./runtime"
import {
	SNAPSHOT_WRITE_DELAY_MS,
	SourceRecorder,
	type SourceSnapshot,
	type SourceSnapshotStore,
} from "./snapshot"
import {
	type BackoffConfig,
	parseSourceKey,
	type SourceKey,
	sourceKey,
	type SyncTokenResult,
	type WebSocketConstructor,
} from "./types"

export interface SyncHubConfig {
	/** The sync Worker's origin (`http(s)://` or `ws(s)://`); sockets open `<baseUrl>/sync/<kind>/<id>`. */
	readonly baseUrl: string
	/** In the app: `readAccessToken`. */
	readonly getToken: () => Promise<SyncTokenResult>
	/** In the app: `invalidateAccessToken`. Called with a token a source closed with 4001. */
	readonly invalidateToken?: (token: string) => void
	/** Injected in tests; defaults to `globalThis.WebSocket`. */
	readonly WebSocket?: WebSocketConstructor
	/**
	 * Carry every source over one socket (`<baseUrl>/sync/mux`, `./mux.ts`) instead of a socket per
	 * source: a browser opens one WebSocket handshake at a time per host. @default false
	 */
	readonly multiplex?: boolean
	readonly backoff?: BackoffConfig
	/** @default 25000 */
	readonly heartbeatIntervalMs?: number
	/** How long a `LoadOlder`/`LoadByIds` waits for its answer. @default 30000 */
	readonly pageTimeoutMs?: number
	/** How long a connection waits for a token before it backs off and asks again. @default 15000 */
	readonly tokenTimeoutMs?: number
	/** How long a released connection stays open, to absorb route flips. @default 30000 */
	readonly releaseGraceMs?: number
	/** How long a new connection waits for its sinks' resume points before it asks for a snapshot. @default 3000 */
	readonly resumeTimeoutMs?: number
	/** Keeps the last state of the sources it names, shown on their next open (`./snapshot.ts`). */
	readonly snapshots?: SourceSnapshotStore
	/**
	 * The services the hub's connections run on: the `Clock` their timers sleep on (a `TestClock` in
	 * tests), the `Logger`, the `Tracer`. Defaults to Effect's defaults.
	 */
	readonly services?: Context.Context<never>
	/** Calls back when the network comes back; returns the unsubscribe. Defaults to `window`'s `online`. */
	readonly subscribeOnline?: (listener: () => void) => () => void
	/**
	 * Calls back when the app returns to the foreground (a phone's `didBecomeActive`); returns the
	 * unsubscribe. Each open source then checks its socket at once (`SyncConnection.verify`) instead
	 * of waiting out the heartbeat: a socket the system closed while suspended can look connected.
	 */
	readonly subscribeActive?: (listener: () => void) => () => void
	/** How long `verify` waits for any frame before it calls the socket dead. @default 5000 */
	readonly verifyTimeoutMs?: number
}

const windowOnline = (listener: () => void): (() => void) => {
	if (typeof window === "undefined" || typeof window.addEventListener !== "function") return () => {}
	window.addEventListener("online", listener)
	return () => window.removeEventListener?.("online", listener)
}

/**
 * A collection's view of one table: the hub feeds it every run that touches the table, from any
 * open source, and tells it when a source's rows are gone.
 */
/** What a run says about a paged table besides its rows. */
export interface SyncRunInfo {
	/** The table's history window after this run (snapshots and pages of a paged table). */
	readonly window?: SyncWindow | undefined
	/** The run answers a `LoadOlder`. */
	readonly page?: boolean
	/**
	 * The rows are a source's kept state from an earlier load (`./snapshot.ts`), not its stream: the
	 * seq they were kept at.
	 */
	readonly kept?: SyncSeq
}

export interface SyncTableSink {
	readonly table: string
	/** `reset`: drop every row `source` delivered before applying `rows`. */
	applyRun(source: SourceKey, reset: boolean, rows: SyncRunTable | undefined, info?: SyncRunInfo): void
	/** The source's connection closed for good: drop every row it delivered. */
	dropSource(source: SourceKey): void
	/**
	 * Where the sink's rows of `source` can resume from (rows kept from an earlier load): a seq,
	 * `null` when it needs a snapshot, `undefined` when it holds nothing of `source`. A new
	 * connection resumes after the lowest seq only when every sink that holds the source has one.
	 */
	resumePoint?(source: SourceKey): Promise<SyncSeq | null> | SyncSeq | null | undefined
	/** Every run committed on `source`'s stream, whatever its tables. */
	onCommit?(source: SourceKey, seq: SyncSeq): void
}

/** A hold on one source connection. `release` is idempotent. */
export interface SyncLease {
	readonly source: SourceKey
	readonly connection: SyncConnection
	release(): void
}

/** A hold on several sources. */
export interface SyncRetention {
	/** Resolves once every source is settled, with the first refusal if any source was refused. */
	readonly settled: Promise<SyncSourceTerminalError | undefined>
	/** Like `settled`, but only once every source's own snapshot is in (not a kept state shown for it). */
	readonly delivered: Promise<SyncSourceTerminalError | undefined>
	readonly isSettled: () => boolean
	release(): void
}

interface Entry {
	readonly connection: SyncConnection
	refs: number
	graceTimer: Fiber.Fiber<void> | undefined
	readonly unsubscribe: () => void
}

export class SyncHub {
	/** What the hub and its connections run their timers and logs on. */
	readonly runtime: SyncRuntime
	/** Error-state changes and undecodable rows (`./events.ts`). */
	readonly events: PubSub.PubSub<SyncEvent>
	private readonly config: SyncHubConfig
	/** The sources' shared socket, when multiplexing. */
	private readonly mux: SyncMux | undefined
	private readonly entries = new Map<SourceKey, Entry>()
	private readonly sinks = new Map<string, Set<SyncTableSink>>()
	private readonly statusListeners = new Set<(source: SourceKey, status: SyncConnectionStatus) => void>()
	private readonly onOnline = () => {
		for (const entry of this.entries.values()) entry.connection.retryNow()
	}
	private readonly onActive = () => {
		for (const entry of this.entries.values()) entry.connection.verify(this.config.verifyTimeoutMs)
	}
	private closed = false
	private readonly unsubscribeOnline: () => void
	private readonly unsubscribeActive: () => void

	/** `SyncHubConfig.resumeTimeoutMs`. */
	get resumeTimeoutMs(): number {
		return this.config.resumeTimeoutMs ?? 3000
	}

	constructor(config: SyncHubConfig) {
		this.config = config
		this.runtime = makeSyncRuntime(config.services)
		this.events = this.runtime.run(PubSub.unbounded<SyncEvent>())
		this.mux = config.multiplex
			? new SyncMux({
					baseUrl: config.baseUrl,
					...(config.WebSocket ? { WebSocket: config.WebSocket } : {}),
					runtime: this.runtime,
				})
			: undefined
		this.unsubscribeOnline = (config.subscribeOnline ?? windowOnline)(this.onOnline)
		this.unsubscribeActive = config.subscribeActive?.(this.onActive) ?? (() => {})
	}

	/** Takes a lease on `<kind>:<id>`, opening its connection if none is open. */
	acquire(kind: SyncSourceKind, id: string): SyncLease {
		return this.acquireKey(sourceKey(kind, id))
	}

	acquireKey(source: SourceKey): SyncLease {
		// A closed hub opens nothing: the lease holds a connection that is closed already, so a wait on
		// it settles at once and an `awaitSeq` fails with `SyncConnectionClosedError`.
		if (this.closed) return { source, connection: this.closedConnection(source), release: () => {} }
		let entry = this.entries.get(source)
		// A refusal answered the leases that were open. A new lease on a released source asks
		// again: the channel may exist by now (a thread), or the user may have been let in.
		if (entry !== undefined && entry.refs === 0 && entry.connection.error !== undefined) {
			this.evict(source, entry)
			entry = undefined
		}
		// Still held (a thread's preview opened it before the thread's object had its viewers):
		// ask again in place, or every later lease (the open thread, a write's `awaitSeq`) would
		// get the old refusal for as long as anything holds it.
		if (entry?.connection.error?._tag === "SyncSourceNotFoundError") entry.connection.reask()
		if (entry === undefined) entry = this.open(source)
		cancel(entry.graceTimer)
		entry.graceTimer = undefined
		entry.refs++
		const held = entry
		let released = false
		return {
			source,
			connection: held.connection,
			release: () => {
				if (released) return
				released = true
				this.release(source, held)
			},
		}
	}

	/** Takes leases on all `sources`; see {@link SyncRetention}. */
	retain(sources: Iterable<SourceKey>): SyncRetention {
		const leases = [...new Set(sources)].map((source) => this.acquireKey(source))
		const firstError = (errors: ReadonlyArray<SyncSourceTerminalError | undefined>) =>
			errors.find((error) => error !== undefined)
		const settled = Promise.all(leases.map((lease) => lease.connection.whenSettled())).then(firstError)
		return {
			settled,
			get delivered() {
				return Promise.all(leases.map((lease) => lease.connection.whenDelivered())).then(firstError)
			},
			isSettled: () => leases.every((lease) => lease.connection.isSettled),
			release: () => {
				for (const lease of leases) lease.release()
			},
		}
	}

	/**
	 * Resolves once `position.seq` has been committed on that source's stream. Takes a lease for
	 * the wait, so a source no collection holds is opened (and its snapshot loaded) transiently.
	 */
	awaitSeq(position: SyncWritePosition, timeoutMs: number): Promise<void> {
		const lease = this.acquire(position.kind, position.id)
		return lease.connection.awaitSeq(position.seq, timeoutMs).finally(() => lease.release())
	}

	/**
	 * Every one of `sources` is open and settled ({@link SyncConnection.isSettled}: its snapshot is
	 * in, rows kept from an earlier load show for it, or it stopped; every source of a closed hub
	 * counts as stopped). The one readiness test the
	 * collections and the app's org hold share.
	 */
	isSettled(sources: Iterable<SourceKey>): boolean {
		// A closed hub's sources are closed, so stopped: settled, like a stopped connection.
		if (this.closed) return true
		for (const source of sources) {
			if (this.entries.get(source)?.connection.isSettled !== true) return false
		}
		return true
	}

	/**
	 * Like {@link isSettled}, but every one of `sources` answered itself
	 * ({@link SyncConnection.isDelivered}): rows kept from an earlier load do not count.
	 */
	isDelivered(sources: Iterable<SourceKey>): boolean {
		if (this.closed) return true
		for (const source of sources) {
			if (this.entries.get(source)?.connection.isDelivered !== true) return false
		}
		return true
	}

	connectionOf(source: SourceKey): SyncConnection | undefined {
		return this.entries.get(source)?.connection
	}

	statusOf(source: SourceKey): SyncConnectionStatus | undefined {
		return this.entries.get(source)?.connection.status
	}

	/** Every open source and its status. */
	statuses(): ReadonlyMap<SourceKey, SyncConnectionStatus> {
		return new Map([...this.entries].map(([source, entry]) => [source, entry.connection.status]))
	}

	subscribeStatus(listener: (source: SourceKey, status: SyncConnectionStatus) => void): () => void {
		this.statusListeners.add(listener)
		return () => this.statusListeners.delete(listener)
	}

	/**
	 * Registers a table sink. A connection that already delivered rows of this table resyncs, so
	 * the new sink gets a full snapshot.
	 */
	registerSink(sink: SyncTableSink): () => void {
		let set = this.sinks.get(sink.table)
		if (set === undefined) {
			set = new Set()
			this.sinks.set(sink.table, set)
		}
		set.add(sink)
		for (const entry of this.entries.values()) {
			if (entry.connection.tablesSeen.has(sink.table)) entry.connection.resync()
		}
		return () => {
			this.sinks.get(sink.table)?.delete(sink)
		}
	}

	/** Closes every connection. Collections drop the rows their sources delivered. */
	close(): void {
		if (this.closed) return
		this.closed = true
		this.unsubscribeOnline()
		this.unsubscribeActive()
		for (const [source, entry] of this.entries) this.evict(source, entry)
		this.mux?.close()
		this.statusListeners.clear()
		this.runtime.run(PubSub.shutdown(this.events))
	}

	// -------------------------------------------------------------------------

	private closedConnection(source: SourceKey): SyncConnection {
		const connection = this.connect(source)
		connection.close()
		return connection
	}

	private connect(source: SourceKey): SyncConnection {
		const { kind, id } = parseSourceKey(source)
		return new SyncConnection({
			kind,
			id,
			baseUrl: this.config.baseUrl,
			getToken: this.config.getToken,
			...(this.config.invalidateToken ? { invalidateToken: this.config.invalidateToken } : {}),
			...(this.mux ? { WebSocket: this.mux.WebSocket } : {}),
			...(!this.mux && this.config.WebSocket ? { WebSocket: this.config.WebSocket } : {}),
			...(this.config.backoff ? { backoff: this.config.backoff } : {}),
			...(this.config.heartbeatIntervalMs
				? { heartbeatIntervalMs: this.config.heartbeatIntervalMs }
				: {}),
			...(this.config.pageTimeoutMs === undefined ? {} : { pageTimeoutMs: this.config.pageTimeoutMs }),
			...(this.config.tokenTimeoutMs === undefined
				? {}
				: { tokenTimeoutMs: this.config.tokenTimeoutMs }),
			runtime: this.runtime,
		})
	}

	private open(source: SourceKey): Entry {
		const connection = this.connect(source)
		let wasError = false
		/** The source's own stream has delivered: a kept state must not be shown over it. */
		let hasDelivered = false
		const kept = this.keep(source, connection)
		const unsubscribeRuns = connection.subscribeRuns((run) => {
			hasDelivered = true
			const info = (table: string): SyncRunInfo => ({ window: run.windows.get(table), page: run.page })
			if (run.reset) {
				for (const set of this.sinks.values()) {
					for (const sink of set) {
						this.applyToSink(sink, source, true, run.tables.get(sink.table), info(sink.table))
					}
				}
				return
			}
			// A page's window moves even when the page brought no rows.
			for (const table of new Set([...run.tables.keys(), ...run.windows.keys()])) {
				const set = this.sinks.get(table)
				if (set === undefined) continue
				for (const sink of set)
					this.applyToSink(sink, source, false, run.tables.get(table), info(table))
			}
		})
		const unsubscribeCommits = connection.subscribeRuns((run) => {
			for (const set of this.sinks.values()) {
				for (const sink of set) {
					callListener(
						this.runtime,
						"Sync sink failed to note a commit",
						{ source, table: sink.table },
						() => sink.onCommit?.(source, run.seq),
					)
				}
			}
		})
		const unsubscribeStatus = connection.subscribeStatus((status) => {
			const isError = status.state === "error"
			if (isError !== wasError && status.state !== "connecting") {
				wasError = isError
				PubSub.publishUnsafe(this.events, {
					_tag: "ErrorStateChanged",
					source,
					isError,
					error: status.state === "error" ? status.error : undefined,
				})
			}
			// A refused source's rows are no longer visible to this principal.
			if (status.state === "error" && status.terminal) {
				this.dropSource(source)
				kept?.forget()
			} else if (status.state === "connecting") {
				// Asked again in place (`reask`, a thread that may exist by now): keep it once more.
				kept?.follow()
			}
			for (const listener of this.statusListeners) {
				callListener(this.runtime, "Sync hub status listener failed", { source }, () =>
					listener(source, status),
				)
			}
		})
		const entry: Entry = {
			connection,
			refs: 0,
			graceTimer: undefined,
			unsubscribe: () => {
				unsubscribeRuns()
				unsubscribeCommits()
				unsubscribeStatus()
				kept?.close()
			},
		}
		this.entries.set(source, entry)
		const showKept = (snapshot: SourceSnapshot | undefined) => {
			// Nor over a source that refused the user while the state was read.
			if (
				snapshot === undefined ||
				hasDelivered ||
				connection.error !== undefined ||
				this.entries.get(source) !== entry
			)
				return
			const windows = new Map(snapshot.windows.map((window) => [window.table, window]))
			for (const set of this.sinks.values()) {
				for (const sink of set) {
					const upserts = snapshot.tables[sink.table]
					this.applyToSink(
						sink,
						source,
						true,
						upserts === undefined ? undefined : { upserts, deletes: [] },
						{ window: windows.get(sink.table), page: false, kept: snapshot.seq },
					)
				}
			}
			connection.prime()
		}
		forkThen(this.runtime, this.resumePoint(source), (since) => {
			connection.resumeFrom(since)
			connection.start()
			// A source that resumes builds on the rows its sinks kept themselves.
			if (since === null && kept !== undefined) forkThen(this.runtime, kept.read, showKept)
		})
		return entry
	}

	/**
	 * Follows `source`'s stream into the snapshot store, when the store keeps it: its state is
	 * written a moment after each change, and when the source is let go.
	 */
	private keep(source: SourceKey, connection: SyncConnection) {
		const store = this.config.snapshots
		if (store === undefined || !store.keeps(source)) return undefined
		const failed = (action: string, cause: unknown) =>
			log(this.runtime, "warning", `Could not ${action} a source's kept state`, { source, cause })
		const recorder = new SourceRecorder(store.keepsTable)
		let timer: Fiber.Fiber<void> | undefined
		/**
		 * `following`: the source's state is written as it changes. `forgotten`: the source refused this
		 * principal, nothing of it is written until it is asked again and lets them in.
		 */
		let state: "following" | "forgotten" = "following"
		const settle = (action: string, promise: () => Promise<void>) =>
			this.runtime.fork(
				Effect.tryPromise(promise).pipe(
					Effect.catchTag("UnknownError", (error) =>
						Effect.sync(() => failed(action, error.cause)),
					),
				),
			)
		const write = () => {
			cancel(timer)
			timer = undefined
			const snapshot = recorder.snapshot()
			if (snapshot !== undefined && state === "following")
				settle("write", () => store.write(source, snapshot))
		}
		const unsubscribe = connection.subscribeRuns((run) => {
			if (recorder.apply(run)) timer ??= after(this.runtime, SNAPSHOT_WRITE_DELAY_MS, write)
		})
		return {
			read: Effect.tryPromise(() => store.read(source)).pipe(
				Effect.catchTag("UnknownError", (error) =>
					Effect.sync(() => {
						failed("read", error.cause)
						return undefined
					}),
				),
			),
			/** The source refused this principal: nothing of it may show again. */
			forget: () => {
				if (state === "forgotten") return
				state = "forgotten"
				cancel(timer)
				timer = undefined
				settle("remove", () => store.remove(source))
			},
			/** The source is asked again: what it delivers from now on is kept. */
			follow: () => {
				state = "following"
			},
			close: () => {
				unsubscribe()
				if (timer !== undefined) write()
			},
		}
	}

	/** The seq every sink holding `source` can resume after, or `null` for a snapshot. */
	private resumePoint(source: SourceKey): Effect.Effect<SyncSeq | null> {
		const points: Array<Promise<SyncSeq | null> | SyncSeq | null> = []
		for (const set of this.sinks.values()) {
			for (const sink of set) {
				const point = sink.resumePoint?.(source)
				if (point !== undefined) points.push(point)
			}
		}
		if (points.length === 0) return Effect.succeed(null)
		const lowest = (seqs: ReadonlyArray<SyncSeq | null>): SyncSeq | null => {
			let min: SyncSeq | null = null
			for (const seq of seqs) {
				if (seq === null) return null
				if (min === null || seq < min) min = seq
			}
			return min
		}
		return Effect.tryPromise(() => Promise.all(points)).pipe(
			Effect.map(lowest),
			Effect.timeoutOrElse({
				duration: this.resumeTimeoutMs,
				orElse: () => Effect.succeed(null),
			}),
			Effect.catchTag("UnknownError", (error) =>
				Effect.logWarning("Could not read a source's resume point").pipe(
					Effect.annotateLogs({ source, cause: error.cause }),
					Effect.as(null),
				),
			),
		)
	}

	private release(source: SourceKey, entry: Entry): void {
		entry.refs--
		if (entry.refs > 0 || this.entries.get(source) !== entry) return
		const grace = this.config.releaseGraceMs ?? 30_000
		if (grace <= 0) return this.evict(source, entry)
		entry.graceTimer = after(this.runtime, grace, () => {
			entry.graceTimer = undefined
			if (entry.refs === 0) this.evict(source, entry)
		})
	}

	private evict(source: SourceKey, entry: Entry): void {
		cancel(entry.graceTimer)
		if (this.entries.get(source) === entry) this.entries.delete(source)
		entry.unsubscribe()
		entry.connection.close()
		this.dropSource(source)
		for (const listener of this.statusListeners) listener(source, { state: "closed" })
	}

	private dropSource(source: SourceKey): void {
		for (const set of this.sinks.values()) {
			for (const sink of set) {
				callListener(
					this.runtime,
					"Sync sink failed to drop a source",
					{ source, table: sink.table },
					() => sink.dropSource(source),
				)
			}
		}
	}

	private applyToSink(
		sink: SyncTableSink,
		source: SourceKey,
		reset: boolean,
		rows: SyncRunTable | undefined,
		info: SyncRunInfo,
	): void {
		callListener(this.runtime, "Sync sink failed to apply a run", { source, table: sink.table }, () =>
			sink.applyRun(source, reset, rows, info),
		)
	}
}

/**
 * Holds `sources` open for the enclosing scope and waits until each has delivered its own
 * snapshot (a kept state shown meanwhile is not enough: the caller wants what arrived since);
 * fails with the first refusal (4003, 4004).
 */
export const ensureSources = (
	hub: SyncHub,
	sources: Iterable<SourceKey>,
): Effect.Effect<void, SyncSourceTerminalError, Scope.Scope> =>
	Effect.acquireRelease(
		Effect.sync(() => [...new Set(sources)].map((source) => hub.acquireKey(source))),
		(leases) =>
			Effect.sync(() => {
				for (const lease of leases) lease.release()
			}),
	).pipe(
		Effect.flatMap((leases) =>
			Effect.forEach(leases, (lease) => lease.connection.whenDeliveredEffect(), {
				concurrency: "unbounded",
			}),
		),
		Effect.flatMap((errors) =>
			Option.match(Option.fromNullishOr(errors.find((error) => error !== undefined)), {
				onNone: () => Effect.void,
				onSome: Effect.fail,
			}),
		),
	)
