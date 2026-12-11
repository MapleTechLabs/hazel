/**
 * What the sync core runs on: the services its effects see (the `Clock` its timers sleep on, the
 * `Logger`, the `Tracer`), and the few ways the socket callbacks start effects.
 *
 * The connection, the mux, the hub and the pager are state machines driven by socket events and
 * timers. A transition is synchronous: a `Commit`'s rows reach the collections in the same turn as
 * its frame, so a write is visible before its `awaitSeq` resolves, and a stream the mux closes is
 * reopened before the next frame. Their timers and waits are fibers on these services, so a test
 * with `TestClock` drives every delay, and interrupting a fiber cancels its timer.
 */
import {
	Clock,
	Context,
	Duration,
	Effect,
	Exit,
	type Fiber,
	Logger,
	Option,
	Random,
	Schedule,
	type Schema,
} from "effect"
import type { BackoffConfig } from "./types"

/** The sync core's services. */
export interface SyncRuntime {
	readonly services: Context.Context<never>
	/** Starts `effect` now (it runs synchronously up to its first async step). */
	readonly fork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>
	/** Runs a synchronous effect. */
	readonly run: <A, E>(effect: Effect.Effect<A, E>) => A
	/** Runs `effect` for a Promise-shaped caller; a failure rejects with the error. */
	readonly promise: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>
}

/** A runtime over `services` (default: the default `Clock` and console logger). */
export const makeSyncRuntime = (services: Context.Context<never> = Context.empty()): SyncRuntime => ({
	services,
	fork: Effect.runForkWith(services),
	run: Effect.runSyncWith(services),
	promise: Effect.runPromiseWith(services),
})

/** Services that log nothing (tests, benches). */
export const silentServices: Context.Context<never> = Context.make(Logger.CurrentLoggers, new Set())

/**
 * Runs `effect`, then `onDone` with its value unless the fiber was interrupted first. `onDone` runs
 * outside the fiber, so it may interrupt the fiber's siblings (or start the next) freely.
 */
export const forkThen = <A>(
	runtime: SyncRuntime,
	effect: Effect.Effect<A>,
	onDone: (value: A) => void,
): Fiber.Fiber<A> => {
	const fiber = runtime.fork(effect)
	fiber.addObserver((exit) => {
		if (Exit.isSuccess(exit)) onDone(exit.value)
	})
	return fiber
}

/** Calls `f` after `ms` on the runtime's clock; interrupt the fiber to cancel. */
export const after = (runtime: SyncRuntime, ms: number, f: () => void): Fiber.Fiber<void> =>
	forkThen(runtime, Effect.sleep(Duration.millis(Math.max(0, ms))), f)

/** Cancels a timer or wait; `undefined` is nothing to cancel. */
export const cancel = (fiber: Fiber.Fiber<unknown, unknown> | undefined): void => {
	if (fiber !== undefined && fiber.pollUnsafe() === undefined) fiber.interruptUnsafe()
}

export type SyncLogLevel = "debug" | "warning" | "error"

/** Logs `message` with `annotations` through the runtime's `Logger`. */
export const log = (
	runtime: SyncRuntime,
	level: SyncLogLevel,
	message: string,
	annotations: Record<string, unknown>,
): void => {
	const entry =
		level === "error"
			? Effect.logError(message)
			: level === "warning"
				? Effect.logWarning(message)
				: Effect.logDebug(message)
	runtime.run(Effect.annotateLogs(entry, annotations))
}

/**
 * Calls a listener the sync core does not own: one that throws is logged, and the rest still run.
 */
export const callListener = (
	runtime: SyncRuntime,
	message: string,
	annotations: Record<string, unknown>,
	listener: () => void,
): void =>
	runtime.run(
		Effect.try(listener).pipe(
			Effect.catchTag("UnknownError", (error) =>
				Effect.logError(message).pipe(Effect.annotateLogs({ ...annotations, cause: error.cause })),
			),
		),
	)

/** Runs `f` (a socket call that throws once the socket is closing); `false` when it threw. */
export const attempt = (runtime: SyncRuntime, f: () => void): boolean =>
	runtime.run(
		Effect.try(f).pipe(
			Effect.as(true),
			Effect.orElseSucceed(() => false),
		),
	)

/**
 * Decodes with `decode`, logging what it rejects.
 *
 * BOUNDARY: `input` is a frame as it came off the socket; this is where it gets its schema.
 */
export const decodeOrLog = <A>(
	runtime: SyncRuntime,
	decode: (input: unknown) => Effect.Effect<A, Schema.SchemaError>,
	input: unknown,
	message: string,
	annotations: Record<string, unknown>,
): Option.Option<A> =>
	runtime.run(
		decode(input).pipe(
			Effect.asSome,
			Effect.catchTag("SchemaError", (cause) =>
				Effect.logWarning(message).pipe(
					Effect.annotateLogs({ ...annotations, cause: cause.message }),
					Effect.as(Option.none<A>()),
				),
			),
		),
	)

export const DEFAULT_BACKOFF: Required<BackoffConfig> = {
	initialDelayMs: 1000,
	maxDelayMs: 30000,
	multiplier: 2,
	jitter: true,
}

/**
 * The reconnect schedule: exponential from `initialDelayMs`, capped at `maxDelayMs`; jitter spreads
 * each delay over 50–150% (never past the cap).
 */
export const backoffSchedule = (config: Required<BackoffConfig>): Schedule.Schedule<Duration.Duration> => {
	const capped = Schedule.exponential(Duration.millis(config.initialDelayMs), config.multiplier).pipe(
		Schedule.modifyDelay(({ duration: delay }) =>
			Effect.succeed(Duration.min(delay, Duration.millis(config.maxDelayMs))),
		),
	)
	if (!config.jitter) return capped
	return capped.pipe(
		Schedule.modifyDelay(({ duration: delay }) =>
			Effect.map(Random.next, (random) =>
				Duration.min(Duration.times(delay, 0.5 + random), Duration.millis(config.maxDelayMs)),
			),
		),
	)
}

/** Steps a backoff schedule by hand: each `next()` is the delay before the next attempt. */
export interface Backoff {
	/** The delay before the next attempt (ms), advancing the schedule. */
	readonly next: () => number
	/** Starts over: the next delay is the first again. */
	readonly reset: () => void
}

export const makeBackoff = (runtime: SyncRuntime, config: Required<BackoffConfig>): Backoff => {
	const schedule = backoffSchedule(config)
	const start = () => runtime.run(Schedule.toStep(schedule))
	let step = start()
	return {
		next: () =>
			runtime.run(
				Effect.flatMap(Clock.currentTimeMillis, (now) =>
					step(now, undefined).pipe(
						Effect.map(([, delay]) => Duration.toMillis(delay)),
						// The schedule recurs forever; a step that ended still waits the cap.
						Effect.orElseSucceed(() => config.maxDelayMs),
					),
				),
			),
		reset: () => {
			step = start()
		},
	}
}
