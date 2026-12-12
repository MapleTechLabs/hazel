/**
 * One WebSocket to one source object (`/sync/<kind>/<id>`). Reconnects on a jittered exponential
 * `Schedule`, resumes after the last committed `seq`, and buffers each `Begin … Rows … Commit` run
 * so subscribers see it whole.
 *
 * A synchronous state machine over Effect (`./runtime.ts`): socket events move it at once, and its
 * timers (backoff, heartbeat, verify, reauth, request and token timeouts) are fibers on the
 * runtime's `Clock`; leaving a phase interrupts them. Waiters are `Deferred`s, frames are decoded
 * with `Schema.fromJsonString`, and it logs through the runtime's `Logger`.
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
import { Clock, Deferred, Effect, type Fiber, Option, Schema } from "effect"
import {
	SyncConnectionClosedError,
	SyncConnectionError,
	SyncSourceForbiddenError,
	SyncSourceNotFoundError,
	type SyncSourceTerminalError,
	TxIdTimeoutError,
} from "./errors"
import {
	after,
	attempt,
	type Backoff,
	callListener,
	cancel,
	DEFAULT_BACKOFF,
	decodeOrLog,
	forkThen,
	log,
	makeBackoff,
	makeSyncRuntime,
	type SyncLogLevel,
	type SyncRuntime,
} from "./runtime"
import type { SourceKey, SyncTokenResult, WebSocketConstructor, WebSocketLike, BackoffConfig } from "./types"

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
	/** The services its timers and logs run on (`./runtime.ts`); the hub passes its own. */
	readonly runtime?: SyncRuntime
}

/** Why an `awaitSeq` failed. */
export type AwaitSeqError = TxIdTimeoutError | SyncConnectionClosedError | SyncSourceTerminalError

interface SeqWaiter {
	readonly seq: number
	readonly deferred: Deferred.Deferred<void, SyncConnectionClosedError | SyncSourceTerminalError>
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

/** A request's answer: the run's window, if it had one. */
interface PageAnswer {
	readonly window: SyncWindow | undefined
}

interface PageRequest {
	/** `undefined`: not applied (overtaken, socket gone); else the answer. */
	readonly resolve: (answer: PageAnswer | undefined) => void
	/** A reset arrived after it was sent: settle it with `undefined` once the reset commits. */
	stale: boolean
	/** Gives up on an answer that never comes (an `Error` that names no request, a lost frame). */
	readonly timer: Fiber.Fiber<void>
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
	| {
			readonly _tag: "AwaitingToken"
			readonly generation: number
			/** The token read; dropped (interrupted) when the connection moves on. */
			read: Fiber.Fiber<SyncTokenResult> | undefined
	  }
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
			heartbeat: Fiber.Fiber<void> | undefined
			/** A `verify` waiting for any frame back (its own deadline, apart from the heartbeat). */
			verifyTimer: Fiber.Fiber<void> | undefined
			/** The wait before the next in-band refresh, then the refresh's token read. */
			reauthTimer: Fiber.Fiber<unknown> | undefined
	  }
	| { readonly _tag: "Backoff"; readonly timer: Fiber.Fiber<void> }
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

const decodeFrame = Schema.decodeUnknownEffect(Schema.fromJsonString(SyncServerFrame))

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
	private readonly runtime: SyncRuntime
	/** The reconnect schedule; restarts when a `Ready` arrives. */
	private readonly backoff: Backoff
	/** The paging schedule; restarts when a request is answered. */
	private readonly pagingBackoff: Backoff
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
		this.runtime = options.runtime ?? makeSyncRuntime()
		const backoff: Required<BackoffConfig> = { ...DEFAULT_BACKOFF, ...options.backoff }
		this.backoff = makeBackoff(this.runtime, backoff)
		this.pagingBackoff = makeBackoff(this.runtime, backoff)
	}

	private log(level: SyncLogLevel, message: string, annotations: Record<string, unknown>): void {
		log(this.runtime, level, message, annotations)
	}

	private now(): number {
		return this.runtime.run(Clock.currentTimeMillis)
	}

	/** Back to the first attempt's delay. */
	private resetAttempts(): void {
		this.attempt = 0
		this.backoff.reset()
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
		this.connect()
	}

	/** Closes the socket for good (released). Pending `awaitSeq`s fail. */
	close(): void {
		if (this.phase._tag === "Released") return
		const refusal = this.error
		this.enter({ _tag: "Released", error: refusal }, { code: 1000, reason: "released" })
		this.rejectWaiters(this.closedError())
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
		this.resetAttempts()
		this.reauthStreak = 0
		this.connect()
	}

	/** Drops the resume point and reconnects: the source answers with a full `Begin{reset}` snapshot. */
	resync(): void {
		this.lastSeq = null
		if (this.phase._tag === "Idle" || this.isStopped) return
		this.resetAttempts()
		this.connect({ code: 4000, reason: "resync" })
	}

	/** Skips the backoff wait (e.g. the browser came back online). */
	retryNow(): void {
		if (this.phase._tag !== "Backoff") return
		this.resetAttempts()
		this.connect()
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
		open.verifyTimer = after(this.runtime, timeoutMs, () => {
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
		})
	}

	/**
	 * Succeeds when a `Commit` with `seq >= seq` arrives (or already did); fails with
	 * `TxIdTimeoutError` after `timeoutMs`, or when the connection is refused or closed first.
	 * Interrupting it drops the wait.
	 */
	awaitSeqEffect(seq: number, timeoutMs: number): Effect.Effect<void, AwaitSeqError> {
		return Effect.suspend(() => {
			if (this.lastSeq !== null && this.lastSeq >= seq) return Effect.void
			const refusal = this.error
			if (refusal !== undefined) return Effect.fail(refusal)
			if (this.isStopped) return Effect.fail(this.closedError())
			const waiter: SeqWaiter = { seq, deferred: Deferred.makeUnsafe() }
			this.waiters.add(waiter)
			const txid = formatWritePosition({
				kind: this.options.kind,
				id: this.options.id,
				seq: seq as SyncSeq,
			})
			return Deferred.await(waiter.deferred).pipe(
				Effect.timeoutOrElse({
					duration: timeoutMs,
					orElse: () =>
						Effect.fail(
							new TxIdTimeoutError({
								message: `Timeout waiting for ${txid}`,
								txid,
								timeout: timeoutMs,
							}),
						),
				}),
				Effect.ensuring(Effect.sync(() => this.waiters.delete(waiter))),
			)
		})
	}

	/** Waits not yet answered (diagnostics). */
	get pendingWaits(): number {
		return this.waiters.size
	}

	/** {@link awaitSeqEffect} as a Promise: resolves at the seq, rejects with its error. */
	awaitSeq(seq: number, timeoutMs: number): Promise<void> {
		return this.runtime.promise(this.awaitSeqEffect(seq, timeoutMs))
	}

	private closedError(): SyncConnectionClosedError {
		return new SyncConnectionClosedError({
			message: `Connection to ${this.source} closed`,
			source: this.source,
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
		return Math.max(0, this.pagingBlockedUntil - this.now())
	}

	/**
	 * Asks for up to `limit` rows of `table` older than `before`. Resolves with the table's new
	 * window once the page is applied, or `undefined` when it cannot be asked now (no synced socket,
	 * a reset in flight), was refused, timed out, or was overtaken by a reset or a reconnect; the
	 * caller re-evaluates then.
	 */
	loadOlder(table: string, before: SyncPageCursor, limit: number): Promise<SyncWindow | undefined> {
		return this.runtime.promise(
			this.ask((requestId) => ({ _tag: "LoadOlder", requestId, table, before, limit })).pipe(
				Effect.map((answer) => answer?.window),
			),
		)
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
		if (!this.canLoadByIds || ids.length === 0) return this.runtime.promise(Effect.succeed(false))
		return this.runtime.promise(
			this.ask((requestId) => ({
				_tag: "LoadByIds",
				requestId,
				table,
				ids: ids.slice(0, SYNC_LOAD_BY_IDS_MAX),
			})).pipe(Effect.map((answer) => answer !== undefined)),
		)
	}

	/** Sends the request `frame` builds and waits for its answer (`undefined`: not applied). */
	private ask(frame: (requestId: number) => SyncClientFrame): Effect.Effect<PageAnswer | undefined> {
		return Effect.suspend(() => {
			if (!this.canPage) return Effect.undefined
			const answered = Deferred.makeUnsafe<PageAnswer | undefined>()
			const requestId = this.request((answer) => Deferred.doneUnsafe(answered, Effect.succeed(answer)))
			this.send(frame(requestId))
			return Deferred.await(answered)
		})
	}

	/**
	 * Resolves once the source itself has answered ({@link isDelivered}): `undefined` when its
	 * snapshot is in (or it closed), the error when stopped for good.
	 */
	whenDelivered(): Promise<SyncSourceTerminalError | undefined> {
		return this.runtime.promise(this.whenDeliveredEffect())
	}

	/** {@link whenDelivered} as an effect; interrupting it stops the wait. */
	whenDeliveredEffect(): Effect.Effect<SyncSourceTerminalError | undefined> {
		return this.when(() => this.isDelivered)
	}

	/** Resolves once {@link isSettled}: `undefined` when ready (or closed), the error when stopped for good. */
	whenSettled(): Promise<SyncSourceTerminalError | undefined> {
		return this.runtime.promise(this.when(() => this.isSettled))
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
			case "AwaitingToken":
				// Its read is dropped: a token for a socket that will not open.
				cancel(previous.read)
				return
			case "Open": {
				const ws = previous.socket
				cancel(previous.heartbeat)
				cancel(previous.verifyTimer)
				cancel(previous.reauthTimer)
				ws.onopen = null
				ws.onmessage = null
				ws.onclose = null
				ws.onerror = null
				this.settlePages()
				// A throw: already closed.
				if (close !== undefined) attempt(this.runtime, () => ws.close(close.code, close.reason))
				return
			}
			case "Backoff":
				cancel(previous.timer)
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
	private connect(close?: CloseWith): void {
		const generation = ++this.generation
		const awaiting: Extract<Phase, { readonly _tag: "AwaitingToken" }> = {
			_tag: "AwaitingToken",
			generation,
			read: undefined,
		}
		this.enter(awaiting, close)
		this.setStatus({ state: "connecting", attempt: this.attempt })
		// A read that never settles (a token request the network dropped) counts as unavailable.
		const read = Effect.tryPromise({
			try: () => this.options.getToken(),
			catch: (cause) =>
				new SyncConnectionError({
					message: "Sync token read failed",
					source: this.source,
					reason: "TokenUnavailable",
					cause,
				}),
		}).pipe(
			Effect.tapError((error) =>
				Effect.logWarning("Sync token read failed").pipe(
					Effect.annotateLogs({ source: this.source, cause: error.cause }),
				),
			),
			Effect.orElseSucceed((): SyncTokenResult => "unavailable"),
			Effect.timeoutOrElse({
				duration: this.options.tokenTimeoutMs ?? 15_000,
				orElse: () => Effect.succeed<SyncTokenResult>("unavailable"),
			}),
			Effect.withSpan("SyncConnection.readToken", { attributes: { "sync.source": this.source } }),
		)
		const fiber = forkThen(this.runtime, read, (token) => this.onToken(generation, token))
		// A read that settled at once already moved the connection on.
		if (this.phase === awaiting) awaiting.read = fiber
	}

	/** The token for attempt `generation` arrived: open its socket, or back off. */
	private onToken(generation: number, token: SyncTokenResult): void {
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
		const opened = this.runtime.run(
			Effect.try({
				try: () => new Ctor(this.url, [SYNC_SUBPROTOCOL, token]),
				catch: (cause) =>
					new SyncConnectionError({
						message: "Could not open the sync socket",
						source: this.source,
						reason: "Network",
						cause,
					}),
			}).pipe(Effect.result),
		)
		if (opened._tag === "Failure") return this.retry(opened.failure)
		const ws = opened.success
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
		const delay = this.backoff.next()
		this.log("warning", "Sync connection failed, retrying", {
			source: this.source,
			reason: error.reason,
			attempt: this.attempt,
			delayMs: Math.round(delay),
		})
		const backoff: Phase = {
			_tag: "Backoff",
			timer: after(this.runtime, delay, () => {
				if (this.phase === backoff) this.connect()
			}),
		}
		this.enter(backoff, close)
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
					this.connect()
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
		const decoded = decodeOrLog(this.runtime, decodeFrame, data, "Unknown sync frame", {
			source: this.source,
		})
		if (Option.isNone(decoded)) return
		// Any frame proves the socket alive, and answers a verification in flight.
		open.pingOutstanding = false
		cancel(open.verifyTimer)
		open.verifyTimer = undefined
		const frame = decoded.value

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
					callListener(this.runtime, "Sync run listener failed", { source: this.source }, () =>
						listener(committed),
					)
				}
				for (const waiter of this.waiters) {
					if (waiter.seq > frame.seq) continue
					this.waiters.delete(waiter)
					Deferred.doneUnsafe(waiter.deferred, Effect.void)
				}
				if (run.request !== undefined) {
					const pending = this.takeRequest(run.request)
					if (pending !== undefined && !stale) this.pagingSucceeded()
					pending?.resolve(stale ? undefined : { window: run.windows.values().next().value })
				}
				// Requests a reset overtook: settled now that the reset's window is applied.
				if (run.reset) this.settlePages((pending) => pending.stale)
				return
			}
			case "Ready": {
				this.resetAttempts()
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
						this.holdPagingUntil(this.now() + (frame.retryInMs ?? 1_000))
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
		const timer = after(this.runtime, this.options.pageTimeoutMs ?? 30_000, () => {
			if (this.pageRequests.get(requestId)?.timer !== timer) return
			this.pageRequests.delete(requestId)
			this.log("warning", "Sync request got no answer", { source: this.source, requestId })
			this.pagingFailed()
			resolve(undefined)
		})
		this.pageRequests.set(requestId, { resolve, stale: false, timer })
		return requestId
	}

	private takeRequest(requestId: number): PageRequest | undefined {
		const pending = this.pageRequests.get(requestId)
		if (pending === undefined) return undefined
		this.pageRequests.delete(requestId)
		cancel(pending.timer)
		return pending
	}

	/** A request failed in a way worth retrying: hold requests off for a growing delay. */
	private pagingFailed(): void {
		this.holdPagingUntil(this.now() + this.pagingBackoff.next())
	}

	/** A request was answered: the next failure waits the first delay again. */
	private pagingSucceeded(): void {
		this.pagingBackoff.reset()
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

	private when(isDone: () => boolean): Effect.Effect<SyncSourceTerminalError | undefined> {
		return Effect.suspend(() => {
			if (isDone()) return Effect.succeed(this.error)
			const done = Deferred.makeUnsafe<SyncSourceTerminalError | undefined>()
			const unsubscribe = this.subscribeStatus(() => {
				if (!isDone()) return
				unsubscribe()
				Deferred.doneUnsafe(done, Effect.succeed(this.error))
			})
			return Deferred.await(done).pipe(Effect.ensuring(Effect.sync(unsubscribe)))
		})
	}

	private send(frame: SyncClientFrame): void {
		const phase = this.phase
		if (phase._tag !== "Open") return
		if (!attempt(this.runtime, () => phase.socket.send(JSON.stringify(frame)))) {
			this.log("warning", "Sync send failed", { source: this.source, frame: frame._tag })
		}
	}

	/** Pings every `heartbeatIntervalMs`; a `Ping` nothing answered for a whole interval is a dead socket. */
	private startHeartbeat(open: OpenPhase): void {
		cancel(open.heartbeat)
		open.pingOutstanding = false
		const interval = this.options.heartbeatIntervalMs ?? 25_000
		const tick = (): void => {
			open.heartbeat = undefined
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
			open.heartbeat = after(this.runtime, interval, tick)
		}
		open.heartbeat = after(this.runtime, interval, tick)
	}

	/**
	 * Sends `Reauth` with a fresh token `reauthLeadMs` before the socket expires (at the latest
	 * halfway there). Nothing to schedule when it does not expire.
	 */
	private scheduleReauth(open: OpenPhase, expiresInMs: number | null | undefined): void {
		cancel(open.reauthTimer)
		open.reauthTimer = undefined
		if (expiresInMs === null || expiresInMs === undefined || expiresInMs <= 0) return
		const lead = this.options.reauthLeadMs ?? 30_000
		// Past 2^31 - 1 ms a host timer overflows; a later run reschedules.
		const delay = Math.min(Math.max(expiresInMs - lead, expiresInMs / 2), 2 ** 31 - 1)
		open.reauthTimer = after(this.runtime, delay, () => this.reauth(open))
	}

	/** A failed refresh changes nothing: the source closes with 4001 at expiry and we reconnect. */
	private reauth(open: OpenPhase): void {
		const current = open.token
		const read = Effect.tryPromise(() => this.options.getToken()).pipe(
			Effect.map((token) => (typeof token === "string" && token !== "unavailable" ? token : undefined)),
			Effect.tapError((error) =>
				Effect.logWarning("Sync token read failed").pipe(
					Effect.annotateLogs({ source: this.source, cause: error.cause }),
				),
			),
			Effect.orElseSucceed(() => undefined),
		)
		const refresh = Effect.flatMap(read, (token) => {
			// A cached token is the one the socket already has: drop it and exchange once more.
			if (token === undefined || token !== current) return Effect.succeed(token)
			this.options.invalidateToken?.(token)
			return read
		}).pipe(Effect.withSpan("SyncConnection.reauth", { attributes: { "sync.source": this.source } }))
		open.reauthTimer = forkThen(this.runtime, refresh, (token) => {
			// The socket was left meanwhile (closed, replaced, released).
			if (this.phase !== open) return
			open.reauthTimer = undefined
			if (token === undefined || token === current) return
			open.token = token
			this.log("debug", "Sync token refreshed in band", { source: this.source })
			this.send({ _tag: "Reauth", token })
		})
	}

	private rejectWaiters(error: SyncConnectionClosedError | SyncSourceTerminalError): void {
		for (const waiter of this.waiters) Deferred.doneUnsafe(waiter.deferred, Effect.fail(error))
		this.waiters.clear()
	}

	private setStatus(status: SyncConnectionStatus): void {
		this.currentStatus = status
		for (const listener of this.statusListeners) {
			callListener(this.runtime, "Sync status listener failed", { source: this.source }, () =>
				listener(status),
			)
		}
	}
}
