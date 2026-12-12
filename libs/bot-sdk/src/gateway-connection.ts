/**
 * The bot gateway's WebSocket client: one connection's handshake, heartbeat and batches, and the
 * loop that reconnects from the last acknowledged offset.
 */

import {
	BotGatewayClientFrame,
	BotGatewayDispatchFrame,
	BotGatewayHeartbeatAckFrame,
	BotGatewayHelloFrame,
	BotGatewayInvalidSessionFrame,
	BotGatewayReadyFrame,
	BotGatewayReconnectFrame,
} from "@hazel/domain"
import {
	Cause,
	Deferred,
	Duration,
	Effect,
	Fiber,
	Match,
	Option,
	Queue,
	Ref,
	Schedule,
	Schema,
	Scope,
	Stream,
} from "effect"
import type { BotId } from "@hazel/schema"
import { Socket } from "effect/socket"
import { GatewayReadError } from "./errors.ts"
import { createGatewayWebSocketUrl } from "./gateway.ts"

/**
 * `BotGatewayServerFrame` with a DISPATCH batch's events left undecoded, so each envelope is read
 * on its own rather than the whole frame failing over one.
 */
const LenientServerFrame = Schema.Union([
	BotGatewayHelloFrame,
	BotGatewayReadyFrame,
	Schema.Struct({ ...BotGatewayDispatchFrame.fields, events: Schema.Array(Schema.Unknown) }),
	BotGatewayHeartbeatAckFrame,
	BotGatewayReconnectFrame,
	BotGatewayInvalidSessionFrame,
])
type LenientServerFrame = Schema.Schema.Type<typeof LenientServerFrame>
export type GatewayReadyFrame = Extract<LenientServerFrame, { readonly op: "READY" }>
type GatewayDispatchFrame = Extract<LenientServerFrame, { readonly op: "DISPATCH" }>

const decodeServerFrame = Schema.decodeUnknownEffect(Schema.fromJsonString(LenientServerFrame))
const textDecoder = new TextDecoder()
const textOf = (data: Uint8Array | string) => (typeof data === "string" ? data : textDecoder.decode(data))

/**
 * Close codes the client sends. `WebSocket.close()` only accepts 1000 or 3000-4999, so
 * application reasons use the 4000 range.
 */
export const GatewayCloseCode = {
	InvalidFrame: 4000,
	DispatchFailed: 4001,
	Reconnect: 4002,
	InvalidSession: 4003,
} as const

/** Where the next connection resumes from. */
export interface GatewayCursor {
	readonly resumeOffset: string
	readonly sessionId: string | null
}

/** Frames are handled only before `Closed`; anything that arrives later is dropped. */
type Phase =
	| { readonly _tag: "AwaitingHello" }
	| { readonly _tag: "Handshaking" }
	| { readonly _tag: "Ready"; readonly sessionId: string }
	| { readonly _tag: "Closed" }

/** Work that runs one after another, after the batch before it. */
type Job = { readonly _tag: "Batch"; readonly frame: GatewayDispatchFrame } | { readonly _tag: "Reset" }

interface Ending {
	readonly error?: unknown
	readonly close?: { readonly code: number; readonly reason: string }
}

export interface GatewayLoopOptions<E, ES, R> {
	readonly gatewayUrl: string
	readonly botToken: string
	readonly botId: BotId
	/** Overrides the interval the server's HELLO asks for. */
	readonly heartbeatIntervalMs?: number | undefined
	/** How long a closed connection waits for its batch in flight before reconnecting without it. */
	readonly dispatchDrainTimeoutMs?: number | undefined
	/** Where a fresh session starts, after INVALID_SESSION. */
	readonly defaultResumeOffset: string
	/** The one place the resume point lives: every ACK advances it, every reconnect reads it. */
	readonly cursor: Ref.Ref<GatewayCursor>
	/** Runs one DISPATCH batch's handlers. A failure closes the connection without acknowledging it. */
	readonly processBatch: (events: ReadonlyArray<unknown>) => Effect.Effect<void, E, R>
	/** Persists the offset after a batch's handlers ran, before it is acknowledged. */
	readonly saveOffset: (offset: string) => Effect.Effect<void, ES, R>
	/** Runs after READY, alongside the connection. */
	readonly onReady: (frame: GatewayReadyFrame) => Effect.Effect<void, never, R>
	/** Forgets the saved session after INVALID_SESSION. */
	readonly resetSession: Effect.Effect<void, never, R>
}

/**
 * Which frames reached the socket after it reported an error. `effect/socket` hands back frames
 * buffered before an error before it fails the pull, and frames that arrive in the same tick after
 * the error after them, so the reader alone cannot tell the two apart. Counting both events on the
 * socket itself, in the order they fired, can.
 */
interface ErrorWatermark {
	/** The socket's error, when the `n`th frame (from 1) arrived after it. */
	readonly errorBefore: (n: number) => Option.Option<Socket.SocketError>
}

const openWebSocket = (url: string) =>
	Effect.gen(function* () {
		const makeWebSocket = yield* Socket.WebSocketConstructor
		let received = 0
		let failure: { readonly after: number; readonly error: Socket.SocketError } | undefined
		const onMessage = () => {
			received += 1
		}
		const onError = (event: unknown) => {
			failure ??= {
				after: received,
				error: new Socket.SocketError({ reason: new Socket.SocketReadError({ cause: event }) }),
			}
		}
		const watermark: ErrorWatermark = {
			errorBefore: (n) =>
				failure !== undefined && n > failure.after ? Option.some(failure.error) : Option.none(),
		}
		const socket = yield* Socket.fromWebSocket(
			Effect.acquireRelease(
				Effect.try({
					try: () => {
						const ws = makeWebSocket(url)
						// Registered before `effect/socket` registers its own, so both see the same order.
						ws.addEventListener("message", onMessage)
						ws.addEventListener("error", onError)
						return ws
					},
					catch: (cause) =>
						new Socket.SocketError({
							reason: new Socket.SocketOpenError({ kind: "Unknown", cause }),
						}),
				}),
				(ws) =>
					Effect.sync(() => {
						ws.removeEventListener("message", onMessage)
						ws.removeEventListener("error", onError)
						ws.close(1000)
					}),
			),
			// One socket per connection: a write after it closed fails instead of waiting for a redial.
			{ disableReconnects: true },
		)
		return { socket, watermark }
	})

/**
 * One connection, from dial to close. Succeeds when the server or the client closed it cleanly
 * and fails when it broke; either way the cursor is final once it returns.
 *
 * Batches run on a worker in `batchScope`, outside the connection: when the connection ends, the
 * batch in flight gets `dispatchDrainTimeoutMs` to finish. If it does not, the connection is
 * abandoned: the batch keeps running, but its late result must not move a cursor the next
 * connection already owns.
 */
const runConnection = <E, ES, R>(options: GatewayLoopOptions<E, ES, R>, batchScope: Scope.Scope) =>
	Effect.gen(function* () {
		const scope = yield* Effect.scope
		const { socket, watermark } = yield* openWebSocket(
			createGatewayWebSocketUrl(options.gatewayUrl).toString(),
		)
		const writer = yield* socket.writer
		const reader = yield* socket.reader

		const phase = yield* Ref.make<Phase>({ _tag: "AwaitingHello" })
		const abandoned = yield* Ref.make(false)
		const ended = yield* Deferred.make<Ending>()
		const jobs = yield* Queue.unbounded<Job, Cause.Done>()
		const isLive = Ref.get(phase).pipe(Effect.map((current) => current._tag !== "Closed"))

		const send = (frame: BotGatewayClientFrame) =>
			Effect.gen(function* () {
				if (yield* isLive) {
					yield* writer.write(JSON.stringify(frame)).pipe(Effect.ignore)
				}
			})

		/** Ends this connection once: later frames are dropped and queued batches skipped. */
		const finish = (ending: Ending) =>
			Effect.gen(function* () {
				const previous = yield* Ref.getAndSet(phase, { _tag: "Closed" })
				if (previous._tag === "Closed") {
					return
				}
				if (ending.close) {
					const { code, reason } = ending.close
					yield* writer
						.write(new Socket.CloseEvent(code, reason))
						.pipe(
							Effect.catchTag("SocketError", (error) =>
								Effect.logWarning("Failed to close the gateway websocket", { error, code }),
							),
						)
				}
				yield* Queue.end(jobs)
				yield* Deferred.succeed(ended, ending)
			})

		const dispatchFailed = (error: unknown) =>
			finish({ error, close: { code: GatewayCloseCode.DispatchFailed, reason: "dispatch_failed" } })

		const runBatch = (frame: GatewayDispatchFrame) =>
			Effect.gen(function* () {
				if (!(yield* isLive)) {
					return
				}
				yield* options.processBatch(frame.events)
				if (yield* Ref.get(abandoned)) {
					return
				}
				yield* options.saveOffset(frame.nextOffset)
				if (yield* Ref.get(abandoned)) {
					return
				}
				// The handlers ran: even if this socket died meanwhile, the next connection must not
				// replay this batch.
				yield* Ref.update(options.cursor, (cursor) => ({ ...cursor, resumeOffset: frame.nextOffset }))
				yield* send({ op: "ACK", sessionId: frame.sessionId, nextOffset: frame.nextOffset })
			}).pipe(
				Effect.catch((error) => dispatchFailed(error)),
				// A handler that throws must end the connection too, or the worker dies and nothing
				// awaits it: the socket stays open and the bot never reconnects.
				Effect.catchDefect((defect) => dispatchFailed(defect)),
			)

		const resetSession = Effect.gen(function* () {
			// A reset that outlived the drain must not rewind the next connection's cursor.
			if (yield* Ref.get(abandoned)) {
				return
			}
			yield* options.resetSession
			if (yield* Ref.get(abandoned)) {
				return
			}
			yield* Ref.set(options.cursor, { resumeOffset: options.defaultResumeOffset, sessionId: null })
		})

		const worker = yield* Stream.fromQueue(jobs).pipe(
			Stream.runForEach((job) => (job._tag === "Batch" ? runBatch(job.frame) : resetSession)),
			Effect.forkIn(batchScope),
		)

		const heartbeat = (intervalMs: number) =>
			Effect.gen(function* () {
				const current = yield* Ref.get(phase)
				const cursor = yield* Ref.get(options.cursor)
				yield* send({
					op: "HEARTBEAT",
					sessionId: (current._tag === "Ready" ? current.sessionId : cursor.sessionId) ?? undefined,
				})
			}).pipe(Effect.delay(Duration.millis(intervalMs)), Effect.forever)

		const handleFrame = (frame: LenientServerFrame) =>
			Match.value(frame).pipe(
				Match.discriminatorsExhaustive("op")({
					HELLO: (hello) =>
						Effect.gen(function* () {
							if ((yield* Ref.get(phase))._tag !== "AwaitingHello") {
								return
							}
							yield* heartbeat(options.heartbeatIntervalMs ?? hello.heartbeatIntervalMs).pipe(
								Effect.forkIn(scope),
							)
							const cursor = yield* Ref.get(options.cursor)
							// Before sending: the reply may arrive before `send` returns.
							yield* Ref.set(phase, { _tag: "Handshaking" })
							yield* send(
								cursor.sessionId
									? {
											op: "RESUME",
											botToken: options.botToken,
											sessionId: cursor.sessionId,
											resumeOffset: cursor.resumeOffset,
										}
									: {
											op: "IDENTIFY",
											botToken: options.botToken,
											resumeOffset: cursor.resumeOffset,
										},
							)
						}),
					READY: (ready) =>
						Effect.gen(function* () {
							if ((yield* Ref.get(phase))._tag !== "Handshaking") {
								return
							}
							yield* Ref.set(phase, { _tag: "Ready", sessionId: ready.sessionId })
							yield* Ref.update(options.cursor, (cursor) => ({
								...cursor,
								sessionId: ready.sessionId,
							}))
							yield* options.onReady(ready).pipe(Effect.forkIn(batchScope))
						}),
					DISPATCH: (dispatch) =>
						Effect.gen(function* () {
							if ((yield* Ref.get(phase))._tag === "Ready") {
								yield* Queue.offer(jobs, { _tag: "Batch", frame: dispatch })
							}
						}),
					HEARTBEAT_ACK: () => Effect.void,
					RECONNECT: () =>
						finish({ close: { code: GatewayCloseCode.Reconnect, reason: "reconnect" } }),
					// Reached only by the live socket: a replaced one is closed, so it cannot wipe the
					// session that replaced it. The reset waits for the batch in flight.
					INVALID_SESSION: () =>
						Queue.offer(jobs, { _tag: "Reset" }).pipe(
							Effect.andThen(
								finish({
									close: {
										code: GatewayCloseCode.InvalidSession,
										reason: "invalid_session",
									},
								}),
							),
						),
				}),
			)

		const framesRead = yield* Ref.make(0)
		const handleData = (data: Uint8Array | string) =>
			Effect.gen(function* () {
				const n = yield* Ref.updateAndGet(framesRead, (count) => count + 1)
				const failed = watermark.errorBefore(n)
				if (Option.isSome(failed)) {
					// The socket had already failed: end with its error here, so batches queued before
					// it are skipped too.
					return yield* finish({ error: failed.value })
				}
				if (!(yield* isLive)) {
					return
				}
				yield* decodeServerFrame(textOf(data)).pipe(
					Effect.matchEffect({
						onFailure: (error) =>
							finish({
								error,
								close: {
									code: GatewayCloseCode.InvalidFrame,
									reason: "invalid_gateway_frame",
								},
							}),
						onSuccess: handleFrame,
					}),
				)
			})

		yield* Stream.fromIterableEffectRepeat(reader.pull).pipe(
			Stream.runForEach(handleData),
			Effect.catchTag("SocketError", (error) =>
				// The server closing is a clean end; anything else broke the connection.
				finish(error.reason._tag === "SocketCloseError" ? {} : { error }),
			),
			Effect.forkIn(scope),
		)

		// The bot stopping: say so before the socket is released.
		yield* Effect.addFinalizer(() =>
			Effect.gen(function* () {
				if (yield* isLive) {
					yield* writer.write(new Socket.CloseEvent(1000, "bot_stopped")).pipe(Effect.ignore)
				}
			}),
		)

		const ending = yield* Deferred.await(ended)
		const drainMs = options.dispatchDrainTimeoutMs ?? 30_000
		const drained = yield* Fiber.await(worker).pipe(Effect.timeoutOption(Duration.millis(drainMs)))
		if (Option.isNone(drained)) {
			yield* Ref.set(abandoned, true)
			yield* Effect.logWarning(
				"Gateway batch still running after the connection closed; reconnecting without it",
				{ botId: options.botId, drainTimeoutMs: drainMs },
			)
		}
		if (ending.error !== undefined) {
			return yield* new GatewayReadError({
				message: "Bot gateway connection failed",
				cause: ending.error,
			})
		}
	}).pipe(
		Effect.catchTag("SocketError", (cause) =>
			Effect.fail(
				new GatewayReadError({ message: "Failed to connect to bot gateway websocket", cause }),
			),
		),
		Effect.scoped,
	)

/**
 * Connects, and reconnects from the cursor whenever a connection ends, until interrupted. A
 * broken connection waits a second before the next attempt.
 */
export const runGatewayLoop = <E, ES, R>(options: GatewayLoopOptions<E, ES, R>) =>
	Effect.gen(function* () {
		const batchScope = yield* Effect.scope
		return yield* runConnection(options, batchScope).pipe(
			Effect.catchTag("GatewayReadError", (error) =>
				Ref.get(options.cursor).pipe(
					Effect.flatMap((cursor) =>
						Effect.logWarning("Bot gateway websocket failed, retrying", {
							error,
							botId: options.botId,
							offset: cursor.resumeOffset,
							sessionId: cursor.sessionId,
						}),
					),
					Effect.andThen(Effect.sleep(Duration.seconds(1))),
				),
			),
			Effect.repeat(Schedule.spaced(Duration.millis(250))),
			Effect.provide(Socket.layerWebSocketConstructorGlobal),
		)
	})
