/**
 * One WebSocket to one source object (`/sync/<kind>/<id>`). Reconnects with jittered backoff,
 * resumes after the last committed `seq`, and buffers each `Begin … Rows … Commit` run so
 * subscribers see it whole.
 */
import {
	formatWritePosition,
	SYNC_SUBPROTOCOL,
	SyncCloseCode,
	type SyncClientFrame,
	SYNC_LOAD_BY_IDS_MAX,
	type SyncPageCursor,
	type SyncSeq,
	SyncServerFrame,
	type SyncSourceKind,
	type SyncWindow,
} from "@hazel/domain/sync"
import { Result, Schema } from "effect"
import {
	SyncConnectionClosedError,
	SyncConnectionError,
	SyncSourceForbiddenError,
	SyncSourceNotFoundError,
	type SyncSourceTerminalError,
	TxIdTimeoutError,
} from "./errors"
import {
	type BackoffConfig,
	backoffDelay,
	consoleLogger,
	DEFAULT_BACKOFF,
	type SourceKey,
	type SyncLogger,
	type SyncTokenResult,
	type WebSocketConstructor,
	type WebSocketLike,
} from "./types"

export type SyncConnectionStatus =
	| { readonly state: "connecting"; readonly attempt: number }
	| { readonly state: "ready" }
	| {
			readonly state: "error"
			readonly error: SyncConnectionError | SyncSourceTerminalError
			/** `true` when the connection stopped for good (4003, 4004). */
			readonly terminal: boolean
			/** When retrying: the delay before the next attempt. */
			readonly retryInMs?: number
	  }
	| { readonly state: "closed" }

/** The rows of one table inside a run. */
export interface SyncRunTable {
	readonly upserts: ReadonlyArray<unknown>
	readonly deletes: ReadonlyArray<string>
}

/** One committed `Begin … Rows … Commit` run. */
export interface SyncRun {
	readonly source: SourceKey
	readonly reset: boolean
	readonly seq: SyncSeq
	readonly tables: ReadonlyMap<string, SyncRunTable>
	/** Where each paged table's history now starts (a snapshot's, or a page's lowered start). */
	readonly windows: ReadonlyMap<string, SyncWindow>
	/** The run answers a `LoadOlder`: its rows are history, not changes. */
	readonly page: boolean
}

export interface SyncConnectionOptions {
	readonly kind: SyncSourceKind
	readonly id: string
	/** The sync Worker's origin, `http(s)://` or `ws(s)://`. */
	readonly baseUrl: string
	readonly getToken: () => Promise<SyncTokenResult>
	/** Called with a token the source rejected (close 4001), so the next read exchanges again. */
	readonly invalidateToken?: (token: string) => void
	readonly WebSocket?: WebSocketConstructor
	readonly backoff?: BackoffConfig
	/** @default 25000 */
	readonly heartbeatIntervalMs?: number
	/**
	 * How long before the socket's expiry (`Ready.expiresInMs`) to send `Reauth` with a fresh token, so
	 * the socket stays open instead of closing with 4001. @default 30000
	 */
	readonly reauthLeadMs?: number
	/** How long a `LoadOlder`/`LoadByIds` waits for its answer before it counts as failed. @default 30000 */
	readonly pageTimeoutMs?: number
	/**
	 * How long a token read may take before the attempt counts as failed and backs off. A read
	 * that never settles (a token request the network dropped) would otherwise leave the source
	 * connecting forever, and every query on it loading. @default 15000
	 */
	readonly tokenTimeoutMs?: number
	readonly log?: SyncLogger
}

interface SeqWaiter {
	readonly seq: number
	readonly resolve: () => void
	readonly reject: (error: unknown) => void
	timer: ReturnType<typeof setTimeout> | undefined
}

interface OpenRun {
	readonly reset: boolean
	readonly tables: Map<string, { upserts: Array<unknown>; deletes: Array<string> }>
	readonly windows: Map<string, SyncWindow>
	/** The `LoadOlder` this run answers, if any. */
	readonly request: number | undefined
	/** Answers a request made before a reset: its rows would leave a gap, so they are dropped. */
	readonly stale: boolean
}

interface PageRequest {
	/** `undefined`: not applied (overtaken, socket gone); else the run's window, if it had one. */
	readonly resolve: (answer: { readonly window: SyncWindow | undefined } | undefined) => void
	/** A reset arrived after it was sent: settle it with `undefined` once the reset commits. */
	stale: boolean
	/** Gives up on an answer that never comes (an `Error` that names no request, a lost frame). */
	readonly timer: ReturnType<typeof setTimeout>
}

/** How a socket the connection leaves is closed; `undefined` when it closed itself. */
interface CloseWith {
	readonly code: number
	readonly reason: string
}

/**
 * Where a connection is. Every move goes through `enter`, which tears down what the phase it
 * leaves owned (the socket and its timers, the backoff timer).
 *
 * - `Idle`: made, not started.
 * - `AwaitingToken`: reading a token for the socket `generation` opens; a token read for an older
 *   generation is dropped.
 * - `Open`: a socket was made (it may not have opened yet). `synced`: a `Commit` arrived on it.
 * - `Backoff`: waiting `retryInMs` before the next attempt.
 * - `Refused`: the source refused the principal (4003, 4004): stopped, until `reask`.
 * - `Released`: closed for good; `error` is the refusal it was closed in, if any.
 */
type Phase =
	| { readonly _tag: "Idle" }
	| { readonly _tag: "AwaitingToken"; readonly generation: number }
	| {
			readonly _tag: "Open"
			readonly generation: number
			readonly socket: WebSocketLike
			/** The token the socket authenticated with (a `Reauth` replaces it). */
			token: string
			synced: boolean
			run: OpenRun | null
			pingOutstanding: boolean
			/** A request was refused for good (`bad_frame`, ...): no paging on this socket. */
			pagingRefused: boolean
			heartbeat: ReturnType<typeof setInterval> | undefined
			/** A `verify` waiting for any frame back (its own deadline, apart from the heartbeat). */
			verifyTimer: ReturnType<typeof setTimeout> | undefined
			reauthTimer: ReturnType<typeof setTimeout> | undefined
	  }
	| { readonly _tag: "Backoff"; readonly timer: ReturnType<typeof setTimeout> }
	| { readonly _tag: "Refused"; readonly error: SyncSourceTerminalError }
	| { readonly _tag: "Released"; readonly error: SyncSourceTerminalError | undefined }

type OpenPhase = Extract<Phase, { readonly _tag: "Open" }>

/**
 * What the source's rows are: `none` yet, rows kept from an earlier load showing (`primed`), or its
 * own snapshot `delivered` (a `Ready` arrived). Survives reconnects.
 */
type Delivery = "none" | "primed" | "delivered"

/** Codes a refused request may be sent again after (with backoff); any other refusal is final. */
const isRetryableRequestError = (code: string): boolean => code === "rate_limited" || code === "internal"

const decodeFrame = Schema.decodeUnknownResult(SyncServerFrame)

const socketUrl = (baseUrl: string, kind: SyncSourceKind, id: string): string =>
	`${baseUrl.replace(/\/+$/, "").replace(/^http/, "ws")}/sync/${kind}/${encodeURIComponent(id)}`

export class SyncConnection {
	readonly source: SourceKey
	readonly url: string

	/** The last `Commit.seq` this connection saw; sent as `Hello.since` on reconnect. */
	lastSeq: SyncSeq | null = null
	/** Tables that have delivered rows on this connection. */
	readonly tablesSeen = new Set<string>()

	private readonly options: SyncConnectionOptions
	private readonly backoff: Required<BackoffConfig>
	private readonly log: SyncLogger
	private phase: Phase = { _tag: "Idle" }
	private delivery: Delivery = "none"
	private currentStatus: SyncConnectionStatus = { state: "connecting", attempt: 0 }
	/** Bumped by every socket attempt; a token read or reauth of an older attempt does nothing. */
	private generation = 0
	/** Failed attempts since the last `Ready`: the backoff's exponent. */
	private attempt = 0
	/** 4001s since the last `Ready`: a second one backs off instead of reconnecting at once. */
	private reauthStreak = 0
	/**
	 * The source answers `LoadByIds`: its last `Ready` said `paging`, or a snapshot carried windows.
	 * Kept across sockets (a catch-up's `Ready` comes after its first `Commit`).
	 */
	private serverPages = false
	/** A refused or unanswered request: no `LoadOlder`/`LoadByIds` before this (epoch ms). */
	private pagingBlockedUntil = 0
	/** Requests in a row that failed retryably (`internal`, timed out): the paging backoff's exponent. */
	private pagingFailures = 0
	private nextRequestId = 0
	private readonly pageRequests = new Map<number, PageRequest>()
	private readonly waiters = new Set<SeqWaiter>()
	private readonly statusListeners = new Set<(status: SyncConnectionStatus) => void>()
	private readonly runListeners = new Set<(run: SyncRun) => void>()
	private readonly ephemeralListeners = new Set<(topic: string, payload: unknown) => void>()

	constructor(options: SyncConnectionOptions) {
		this.options = options
		this.source = `${options.kind}:${options.id}`
		this.url = socketUrl(options.baseUrl, options.kind, options.id)
		this.backoff = { ...DEFAULT_BACKOFF, ...options.backoff }
		this.log = options.log ?? consoleLogger
	}

	get status(): SyncConnectionStatus {
		return this.currentStatus
	}

	/** The lifecycle phase's tag (diagnostics, tests). */
	get phaseTag(): Phase["_tag"] {
		return this.phase._tag
	}

	/** Whether a snapshot completed at least once (a `Ready` arrived). */
	get hasSnapshot(): boolean {
		return this.delivery === "delivered"
	}

	/** Refused or released: nothing more will arrive. */
	private get isStopped(): boolean {
		return this.phase._tag === "Refused" || this.phase._tag === "Released"
	}

	/**
	 * The source itself has answered: its snapshot is in, or it stopped (refused, released). Rows
	 * kept from an earlier load (`prime`) do not count: they cannot hold what arrived since.
	 */
	get isDelivered(): boolean {
		return this.delivery === "delivered" || this.isStopped
	}

	/** Ready once, primed, or stopped: a collection waiting on this source can stop waiting. */
	get isSettled(): boolean {
		return this.delivery !== "none" || this.isStopped
	}

	/**
	 * The source's rows from an earlier load are showing: what waits on this source can stop
	 * waiting, while it still opens and its snapshot replaces them.
	 */
	prime(): void {
		if (this.isSettled) return
		this.delivery = "primed"
		this.setStatus(this.currentStatus)
	}

	get error(): SyncSourceTerminalError | undefined {
		return this.phase._tag === "Refused" || this.phase._tag === "Released" ? this.phase.error : undefined
	}

	/** Resumes after `seq` (rows kept from an earlier load) instead of asking for a snapshot; before `start` only. */
	resumeFrom(seq: SyncSeq | null): void {
		if (this.phase._tag === "Idle") this.lastSeq = seq
	}

	start(): void {
		if (this.phase._tag !== "Idle") return
		void this.connect()
	}

	/** Closes the socket for good (released). Pending `awaitSeq`s fail. */
	close(): void {
		if (this.phase._tag === "Released") return
		const refusal = this.error
		this.enter({ _tag: "Released", error: refusal }, { code: 1000, reason: "released" })
		this.rejectWaiters(
			new SyncConnectionClosedError({
				message: `Connection to ${this.source} closed`,
				source: this.source,
			}),
		)
		// A refused source keeps its terminal status.
		if (refusal === undefined) this.setStatus({ state: "closed" })
		this.statusListeners.clear()
		this.runListeners.clear()
		this.ephemeralListeners.clear()
	}

	/**
	 * Asks a refused source again, in place: the same connection reopens and its leases keep it.
	 * A source refused as not found may exist by now (a thread whose object had no viewers yet).
	 */
	reask(): void {
		if (this.phase._tag !== "Refused") return
		this.attempt = 0
		this.reauthStreak = 0
		void this.connect()
	}

	/** Drops the resume point and reconnects: the source answers with a full `Begin{reset}` snapshot. */
	resync(): void {
		this.lastSeq = null
		if (this.phase._tag === "Idle" || this.isStopped) return
		this.attempt = 0
		void this.connect({ code: 4000, reason: "resync" })
	}

	/** Skips the backoff wait (e.g. the browser came back online). */
	retryNow(): void {
		if (this.phase._tag !== "Backoff") return
		this.attempt = 0
		void this.connect()
	}

	/**
	 * Checks the socket now (e.g. the app came back to the foreground): a failed connection retries
	 * at once, and an open one sends a `Ping` and is dropped and reopened unless some frame arrives
	 * within `timeoutMs`, rather than after up to two heartbeat intervals.
	 */
	verify(timeoutMs = 5_000): void {
		if (this.currentStatus.state === "error") return this.retryNow()
		const open = this.phase
		// Not open yet (connecting, or waiting out a backoff): the open itself answers.
		if (open._tag !== "Open" || open.heartbeat === undefined || open.verifyTimer !== undefined) return
		// The verification has its own deadline: re-arm the heartbeat so its next tick is a whole
		// interval after this `Ping` (it neither expires this probe early nor leaves a heartbeat
		// probe for this timer to judge), and the first frame back ends the check (`onFrame`).
		this.startHeartbeat(open)
		this.send({ _tag: "Ping" })
		open.verifyTimer = setTimeout(() => {
			open.verifyTimer = undefined
			if (this.phase !== open) return
			this.retry(
				new SyncConnectionError({
					message: "Sync socket did not answer after resuming",
					source: this.source,
					reason: "Heartbeat",
				}),
				{ code: 4000, reason: "verify" },
			)
		}, timeoutMs)
	}

	/** Resolves when a `Commit` with `seq >= seq` arrives (or already did). */
	awaitSeq(seq: number, timeoutMs: number): Promise<void> {
		if (this.lastSeq !== null && this.lastSeq >= seq) return Promise.resolve()
		const refusal = this.error
		if (refusal !== undefined) return Promise.reject(refusal)
		if (this.isStopped) {
			return Promise.reject(
				new SyncConnectionClosedError({
					message: `Connection to ${this.source} closed`,
					source: this.source,
				}),
			)
		}
		return new Promise<void>((resolve, reject) => {
			const waiter: SeqWaiter = { seq, resolve, reject, timer: undefined }
			waiter.timer = setTimeout(() => {
				this.waiters.delete(waiter)
				const txid = formatWritePosition({
					kind: this.options.kind,
					id: this.options.id,
					seq: seq as SyncSeq,
				})
				reject(
					new TxIdTimeoutError({
						message: `Timeout waiting for ${txid}`,
						txid,
						timeout: timeoutMs,
					}),
				)
			}, timeoutMs)
			this.waiters.add(waiter)
		})
	}

	/**
	 * The socket is synced, no reset is being received, and the source is not refusing or rate
	 * limiting our requests: a `LoadOlder` now would be answered.
	 */
	get canPage(): boolean {
		const phase = this.phase
		return (
			phase._tag === "Open" &&
			phase.synced &&
			!phase.pagingRefused &&
			phase.run?.reset !== true &&
			this.pagingRetryInMs === 0
		)
	}

	/** Ms until the source takes requests again after a refused or unanswered one (`0`: now). */
	get pagingRetryInMs(): number {
		return Math.max(0, this.pagingBlockedUntil - Date.now())
	}

	/**
	 * Asks for up to `limit` rows of `table` older than `before`. Resolves with the table's new
	 * window once the page is applied, or `undefined` when it cannot be asked now (no synced socket,
	 * a reset in flight), was refused, timed out, or was overtaken by a reset or a reconnect; the
	 * caller re-evaluates then.
	 */
	loadOlder(table: string, before: SyncPageCursor, limit: number): Promise<SyncWindow | undefined> {
		if (!this.canPage) return Promise.resolve(undefined)
		return new Promise((resolve) => {
			const requestId = this.request((answer) => resolve(answer?.window))
			this.send({ _tag: "LoadOlder", requestId, table, before, limit })
		})
	}

	/** {@link canPage}, and the source said it answers `LoadByIds` (older sources do not). */
	get canLoadByIds(): boolean {
		return this.canPage && this.serverPages
	}

	/**
	 * Asks for the rows of `table` among `ids` (at most {@link SYNC_LOAD_BY_IDS_MAX}). Resolves `true`
	 * once they are applied, `false` when it cannot be asked now or was refused, timed out or overtaken.
	 */
	loadByIds(table: string, ids: ReadonlyArray<string>): Promise<boolean> {
		if (!this.canLoadByIds || ids.length === 0) return Promise.resolve(false)
		return new Promise((resolve) => {
			const requestId = this.request((answer) => resolve(answer !== undefined))
			this.send({ _tag: "LoadByIds", requestId, table, ids: ids.slice(0, SYNC_LOAD_BY_IDS_MAX) })
		})
	}

	/**
	 * Resolves once the source itself has answered ({@link isDelivered}): `undefined` when its
	 * snapshot is in (or it closed), the error when stopped for good.
	 */
	whenDelivered(): Promise<SyncSourceTerminalError | undefined> {
		return this.when(() => this.isDelivered)
	}

	/** Resolves once {@link isSettled}: `undefined` when ready (or closed), the error when stopped for good. */
	whenSettled(): Promise<SyncSourceTerminalError | undefined> {
		return this.when(() => this.isSettled)
	}

	subscribeStatus(listener: (status: SyncConnectionStatus) => void): () => void {
		this.statusListeners.add(listener)
		return () => this.statusListeners.delete(listener)
	}

	subscribeRuns(listener: (run: SyncRun) => void): () => void {
		this.runListeners.add(listener)
		return () => this.runListeners.delete(listener)
	}

	subscribeEphemeral(listener: (topic: string, payload: unknown) => void): () => void {
		this.ephemeralListeners.add(listener)
		return () => this.ephemeralListeners.delete(listener)
	}

	// -------------------------------------------------------------------------
	// Transitions

	/**
	 * Moves to `next`, tearing down what the current phase owns. A socket left behind is closed
	 * with `close` (none: it closed itself), its run dropped and its requests settled.
	 */
	private enter(next: Phase, close?: CloseWith): void {
		const previous = this.phase
		this.phase = next
		switch (previous._tag) {
			case "Open": {
				const ws = previous.socket
				if (previous.heartbeat !== undefined) clearInterval(previous.heartbeat)
				if (previous.verifyTimer !== undefined) clearTimeout(previous.verifyTimer)
				if (previous.reauthTimer !== undefined) clearTimeout(previous.reauthTimer)
				ws.onopen = null
				ws.onmessage = null
				ws.onclose = null
				ws.onerror = null
				this.settlePages()
				if (close !== undefined) {
					try {
						ws.close(close.code, close.reason)
					} catch {
						// Already closed.
					}
				}
				return
			}
			case "Backoff":
				clearTimeout(previous.timer)
				return
			default:
				return
		}
	}

	/** The socket `ws` is the current one. */
	private openWith(ws: WebSocketLike): OpenPhase | undefined {
		const phase = this.phase
		return phase._tag === "Open" && phase.socket === ws ? phase : undefined
	}

	/** Opens a new socket: reads a token (`AwaitingToken`), then `Open` (or `Backoff` on failure). */
	private async connect(close?: CloseWith): Promise<void> {
		const generation = ++this.generation
		this.enter({ _tag: "AwaitingToken", generation }, close)
		this.setStatus({ state: "connecting", attempt: this.attempt })

		let token: SyncTokenResult
		let tokenTimer: ReturnType<typeof setTimeout> | undefined
		try {
			token = await Promise.race([
				this.options.getToken(),
				new Promise<"unavailable">((resolve) => {
					tokenTimer = setTimeout(
						() => resolve("unavailable"),
						this.options.tokenTimeoutMs ?? 15_000,
					)
				}),
			])
		} catch (cause) {
			this.log("warning", "Sync token read failed", { source: this.source, cause })
			token = "unavailable"
		} finally {
			clearTimeout(tokenTimer)
		}
		if (this.phase._tag !== "AwaitingToken" || this.phase.generation !== generation) return

		if (token === "unavailable") {
			return this.retry(
				new SyncConnectionError({
					message: "The API did not answer the token exchange",
					source: this.source,
					reason: "TokenUnavailable",
				}),
			)
		}
		// No session: keep retrying; the app re-reads the session and signs out if it ended.
		if (token === null) {
			return this.retry(
				new SyncConnectionError({
					message: "No session to sync with",
					source: this.source,
					reason: "NoSession",
				}),
			)
		}

		const Ctor = this.options.WebSocket ?? (globalThis.WebSocket as unknown as WebSocketConstructor)
		let ws: WebSocketLike
		try {
			ws = new Ctor(this.url, [SYNC_SUBPROTOCOL, token])
		} catch (cause) {
			return this.retry(
				new SyncConnectionError({
					message: "Could not open the sync socket",
					source: this.source,
					reason: "Network",
					cause,
				}),
			)
		}
		this.enter({
			_tag: "Open",
			generation,
			socket: ws,
			token,
			synced: false,
			run: null,
			pingOutstanding: false,
			pagingRefused: false,
			heartbeat: undefined,
			verifyTimer: undefined,
			reauthTimer: undefined,
		})

		const hello: SyncClientFrame = { _tag: "Hello", since: this.lastSeq, paging: true }
		// Over the mux the Hello rides with the open: the snapshot comes back on the same round trip.
		const sendFirst = ws.sendFirst?.bind(ws)
		const helloWithOpen = sendFirst !== undefined
		if (sendFirst !== undefined) sendFirst(JSON.stringify(hello))
		ws.onopen = () => {
			const open = this.openWith(ws)
			if (open === undefined) return
			if (!helloWithOpen) this.send(hello)
			this.startHeartbeat(open)
		}
		ws.onmessage = (event) => {
			const open = this.openWith(ws)
			if (open !== undefined) this.onFrame(open, event.data)
		}
		ws.onclose = (event) => {
			const open = this.openWith(ws)
			if (open !== undefined) this.onSocketClosed(open, event.code, event.reason)
		}
		// A close event always follows.
		ws.onerror = () => {}
	}

	/** A failed attempt: `Backoff`, then {@link connect} again. */
	private retry(error: SyncConnectionError, close?: CloseWith): void {
		if (this.isStopped) return
		this.attempt++
		const delay = backoffDelay(this.backoff, this.attempt)
		this.log("warning", "Sync connection failed, retrying", {
			source: this.source,
			reason: error.reason,
			attempt: this.attempt,
			delayMs: Math.round(delay),
		})
		const timer = setTimeout(() => {
			if (this.phase._tag === "Backoff" && this.phase.timer === timer) void this.connect()
		}, delay)
		this.enter({ _tag: "Backoff", timer }, close)
		this.setStatus({ state: "error", error, terminal: false, retryInMs: delay })
	}

	/** The source refused the principal: `Refused`, pending waits fail. */
	private fail(error: SyncSourceTerminalError, close?: CloseWith): void {
		if (this.isStopped) return
		this.enter({ _tag: "Refused", error }, close)
		this.log("warning", "Sync source refused, stopping", { source: this.source, error: error._tag })
		this.rejectWaiters(error)
		this.setStatus({ state: "error", error, terminal: true })
	}

	// -------------------------------------------------------------------------

	private onSocketClosed(open: OpenPhase, code: number, reason: string): void {
		switch (code) {
			case SyncCloseCode.Reauth: {
				this.options.invalidateToken?.(open.token)
				this.reauthStreak++
				// A fresh token at once; a second 4001 before any `Ready` backs off instead of looping.
				if (this.reauthStreak <= 1) {
					this.log("debug", "Sync token expired, reconnecting", { source: this.source })
					void this.connect()
					return
				}
				return this.retry(
					new SyncConnectionError({
						message: "The source rejected a fresh token",
						source: this.source,
						reason: "Reauth",
						closeCode: code,
					}),
				)
			}
			case SyncCloseCode.Forbidden:
				return this.fail(
					new SyncSourceForbiddenError({
						message: reason || `Not allowed to read ${this.source}`,
						source: this.source,
					}),
				)
			case SyncCloseCode.NotFound:
				return this.fail(
					new SyncSourceNotFoundError({
						message: reason || `${this.source} does not exist`,
						source: this.source,
					}),
				)
			default:
				return this.retry(
					new SyncConnectionError({
						message: reason || `Sync socket closed (${code})`,
						source: this.source,
						reason: "Network",
						closeCode: code,
					}),
				)
		}
	}

	private onFrame(open: OpenPhase, data: unknown): void {
		if (typeof data !== "string") return
		let json: unknown
		try {
			json = JSON.parse(data)
		} catch (cause) {
			this.log("warning", "Sync frame is not JSON", { source: this.source, cause })
			return
		}
		const decoded = decodeFrame(json)
		if (Result.isFailure(decoded)) {
			this.log("warning", "Unknown sync frame", { source: this.source, cause: decoded.failure })
			return
		}
		// Any frame proves the socket alive, and answers a verification in flight.
		open.pingOutstanding = false
		if (open.verifyTimer !== undefined) clearTimeout(open.verifyTimer)
		open.verifyTimer = undefined
		const frame = decoded.success

		switch (frame._tag) {
			case "Begin": {
				if (open.run !== null) {
					this.log("warning", "Sync Begin inside an open run; dropping it", { source: this.source })
				}
				const request = frame.request
				if (frame.reset) {
					for (const pending of this.pageRequests.values()) pending.stale = true
					if (frame.windows !== undefined) this.serverPages = true
				}
				const pending = request === undefined ? undefined : this.pageRequests.get(request)
				open.run = {
					reset: frame.reset,
					tables: new Map(),
					windows: new Map((frame.windows ?? []).map((window) => [window.table, window])),
					request,
					stale: request !== undefined && (pending === undefined || pending.stale),
				}
				return
			}
			case "Rows": {
				if (open.run === null) {
					this.log("warning", "Sync Rows outside a run", {
						source: this.source,
						table: frame.table,
					})
					return
				}
				let table = open.run.tables.get(frame.table)
				if (table === undefined) {
					table = { upserts: [], deletes: [] }
					open.run.tables.set(frame.table, table)
				}
				for (const row of frame.upserts) table.upserts.push(row)
				for (const key of frame.deletes) table.deletes.push(key)
				return
			}
			case "Commit": {
				const run: OpenRun = open.run ?? {
					reset: false,
					tables: new Map(),
					windows: new Map(),
					request: undefined,
					stale: false,
				}
				open.run = null
				this.lastSeq = frame.seq
				open.synced = true
				// A request that timed out between Begin and Commit already answered its caller.
				const stale = run.stale || (run.request !== undefined && !this.pageRequests.has(run.request))
				if (!stale) for (const table of run.tables.keys()) this.tablesSeen.add(table)
				const committed: SyncRun = {
					source: this.source,
					reset: run.reset,
					seq: frame.seq,
					tables: stale ? new Map() : run.tables,
					windows: stale ? new Map() : run.windows,
					page: run.request !== undefined,
				}
				// Rows first, so a write is visible by the time its `awaitSeq` resolves.
				for (const listener of this.runListeners) {
					try {
						listener(committed)
					} catch (cause) {
						this.log("error", "Sync run listener failed", { source: this.source, cause })
					}
				}
				for (const waiter of this.waiters) {
					if (waiter.seq > frame.seq) continue
					clearTimeout(waiter.timer)
					this.waiters.delete(waiter)
					waiter.resolve()
				}
				if (run.request !== undefined) {
					const pending = this.takeRequest(run.request)
					if (pending !== undefined && !stale) this.pagingFailures = 0
					pending?.resolve(stale ? undefined : { window: run.windows.values().next().value })
				}
				// Requests a reset overtook: settled now that the reset's window is applied.
				if (run.reset) this.settlePages((pending) => pending.stale)
				return
			}
			case "Ready": {
				this.attempt = 0
				this.reauthStreak = 0
				this.delivery = "delivered"
				this.serverPages = frame.paging === true
				this.setStatus({ state: "ready" })
				// A status listener may have closed or resynced the connection: no timer on a dead phase.
				if (this.phase !== open) return
				this.scheduleReauth(open, frame.expiresInMs)
				return
			}
			case "Reauthed":
				this.scheduleReauth(open, frame.expiresInMs)
				return
			case "Pong":
				return
			case "Ephemeral": {
				for (const listener of this.ephemeralListeners) listener(frame.topic, frame.payload)
				return
			}
			case "Error": {
				this.log("warning", "Sync source error", {
					source: this.source,
					code: frame.code,
					message: frame.message,
				})
				// A refused request gets no run: settle it, and hold requests off before the next one.
				// A request that already timed out was settled then: its late answer is stale.
				const pending = frame.request === undefined ? undefined : this.takeRequest(frame.request)
				if (pending !== undefined) {
					if (frame.code === "rate_limited") {
						this.holdPagingUntil(Date.now() + (frame.retryInMs ?? 1_000))
					} else if (isRetryableRequestError(frame.code)) {
						this.pagingFailed()
					} else {
						// Asking again would get the same answer: no more requests on this socket.
						open.pagingRefused = true
					}
					pending.resolve(undefined)
				}
				if (frame.code === "forbidden") {
					this.fail(new SyncSourceForbiddenError({ message: frame.message, source: this.source }), {
						code: 1000,
						reason: "stopped",
					})
				} else if (frame.code === "not_found") {
					this.fail(new SyncSourceNotFoundError({ message: frame.message, source: this.source }), {
						code: 1000,
						reason: "stopped",
					})
				}
				return
			}
		}
	}

	// -------------------------------------------------------------------------
	// Requests

	/** Registers a request; its answer (or a timeout) resolves it. */
	private request(resolve: PageRequest["resolve"]): number {
		const requestId = ++this.nextRequestId
		const timer = setTimeout(() => {
			if (this.pageRequests.get(requestId)?.timer !== timer) return
			this.pageRequests.delete(requestId)
			this.log("warning", "Sync request got no answer", { source: this.source, requestId })
			this.pagingFailed()
			resolve(undefined)
		}, this.options.pageTimeoutMs ?? 30_000)
		this.pageRequests.set(requestId, { resolve, stale: false, timer })
		return requestId
	}

	private takeRequest(requestId: number): PageRequest | undefined {
		const pending = this.pageRequests.get(requestId)
		if (pending === undefined) return undefined
		this.pageRequests.delete(requestId)
		clearTimeout(pending.timer)
		return pending
	}

	/** A request failed in a way worth retrying: hold requests off for a growing delay. */
	private pagingFailed(): void {
		this.pagingFailures++
		this.holdPagingUntil(Date.now() + backoffDelay(this.backoff, this.pagingFailures))
	}

	/** Holds requests off until `until`, never shortening a longer pause already in force. */
	private holdPagingUntil(until: number): void {
		this.pagingBlockedUntil = Math.max(this.pagingBlockedUntil, until)
	}

	/** Settles page requests (all, or those `which` picks) with `undefined`. */
	private settlePages(which: (pending: PageRequest) => boolean = () => true): void {
		for (const [requestId, pending] of this.pageRequests) {
			if (!which(pending)) continue
			this.takeRequest(requestId)
			pending.resolve(undefined)
		}
	}

	// -------------------------------------------------------------------------

	private when(isDone: () => boolean): Promise<SyncSourceTerminalError | undefined> {
		if (isDone()) return Promise.resolve(this.error)
		return new Promise((resolve) => {
			const unsubscribe = this.subscribeStatus(() => {
				if (!isDone()) return
				unsubscribe()
				resolve(this.error)
			})
		})
	}

	private send(frame: SyncClientFrame): void {
		if (this.phase._tag !== "Open") return
		try {
			this.phase.socket.send(JSON.stringify(frame))
		} catch (cause) {
			this.log("warning", "Sync send failed", { source: this.source, cause })
		}
	}

	private startHeartbeat(open: OpenPhase): void {
		if (open.heartbeat !== undefined) clearInterval(open.heartbeat)
		open.pingOutstanding = false
		const interval = this.options.heartbeatIntervalMs ?? 25_000
		open.heartbeat = setInterval(() => {
			if (this.phase !== open) return
			if (open.pingOutstanding) {
				// Nothing arrived for a whole interval after the last `Ping`: the socket is dead.
				this.retry(
					new SyncConnectionError({
						message: "Sync heartbeat timed out",
						source: this.source,
						reason: "Heartbeat",
					}),
					{ code: 4000, reason: "heartbeat" },
				)
				return
			}
			open.pingOutstanding = true
			this.send({ _tag: "Ping" })
		}, interval)
	}

	/**
	 * Sends `Reauth` with a fresh token `reauthLeadMs` before the socket expires (at the latest
	 * halfway there). Nothing to schedule when it does not expire.
	 */
	private scheduleReauth(open: OpenPhase, expiresInMs: number | null | undefined): void {
		if (open.reauthTimer !== undefined) clearTimeout(open.reauthTimer)
		open.reauthTimer = undefined
		if (expiresInMs === null || expiresInMs === undefined || expiresInMs <= 0) return
		const lead = this.options.reauthLeadMs ?? 30_000
		// setTimeout overflows past 2^31 - 1 ms; a later run reschedules.
		const delay = Math.min(Math.max(expiresInMs - lead, expiresInMs / 2), 2 ** 31 - 1)
		open.reauthTimer = setTimeout(() => {
			open.reauthTimer = undefined
			void this.reauth(open)
		}, delay)
	}

	/** A failed refresh changes nothing: the source closes with 4001 at expiry and we reconnect. */
	private async reauth(open: OpenPhase): Promise<void> {
		const current = open.token
		const read = async (): Promise<string | undefined> => {
			try {
				const token = await this.options.getToken()
				return typeof token === "string" && token !== "unavailable" ? token : undefined
			} catch (cause) {
				this.log("warning", "Sync token read failed", { source: this.source, cause })
				return undefined
			}
		}
		let token = await read()
		// A cached token is the one the socket already has: drop it and exchange once more.
		if (token !== undefined && token === current) {
			this.options.invalidateToken?.(token)
			token = await read()
		}
		// The socket was left meanwhile (closed, replaced, released).
		if (this.phase !== open) return
		if (token === undefined || token === current) return
		open.token = token
		this.log("debug", "Sync token refreshed in band", { source: this.source })
		this.send({ _tag: "Reauth", token })
	}

	private rejectWaiters(error: unknown): void {
		for (const waiter of this.waiters) {
			clearTimeout(waiter.timer)
			waiter.reject(error)
		}
		this.waiters.clear()
	}

	private setStatus(status: SyncConnectionStatus): void {
		this.currentStatus = status
		for (const listener of this.statusListeners) {
			try {
				listener(status)
			} catch (cause) {
				this.log("error", "Sync status listener failed", { source: this.source, cause })
			}
		}
	}
}
