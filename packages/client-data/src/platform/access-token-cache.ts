/**
 * The sync sockets' access token, cached: one exchange at a time, renewed shortly before it expires.
 * Each host brings its exchange (the web's cookie or bearer `fetch`, iOS's keychain bearer); the
 * cache, the sharing of a running exchange, its retries and sign-out's supersession live here.
 */
import type { SyncTokenResult } from "@hazel/effect-db-collection"
import { Clock, Deferred, Duration, Effect, Fiber, Schedule, Schema, SynchronizedRef } from "effect"

/** Renew this long before expiry, so a token is never sent seconds from expiring. */
const RENEW_BEFORE_MS = 60_000
/** A token with less left than this is not sent (`peek`): it could expire on the way. */
const PEEK_MIN_REMAINING_MS = 15_000
/** Attempts per exchange: a network error or 5xx right after sign-in is usually momentary. */
const EXCHANGE_ATTEMPTS = 3

/** The API could not answer the exchange: unreachable, a 5xx, a body that isn't a token, or no answer in time. */
export class TokenExchangeUnavailable extends Schema.TaggedError<
	TokenExchangeUnavailable,
	{ readonly brand: unique symbol }
>()("TokenExchangeUnavailable", {
	cause: Schema.optional(Schema.Defect()),
}) {}

/** What one exchange learned: a token and how long it lives, or that there is no session to exchange. */
export type Exchanged =
	| { readonly _tag: "Token"; readonly token: string; readonly expiresInMs: number }
	| { readonly _tag: "NoSession" }

export interface AccessTokenCache {
	/**
	 * The current token, exchanged again shortly before it expires: `null` when there is no session
	 * (or sign-out superseded the exchange), `"unavailable"` when the API did not answer.
	 */
	readonly read: Effect.Effect<SyncTokenResult>
	/**
	 * The cached token without waiting; `null` when there is none or it is nearly expired. Starts the
	 * renewal when the token is due for one; never a first exchange.
	 */
	readonly peek: Effect.Effect<string | null>
	/** Forgets `token` after a host rejected it, so the next read exchanges a new one. */
	readonly invalidate: (token: string) => Effect.Effect<void>
	/** Sign-in or sign-out: drops the token, and a running exchange answers `null`. */
	readonly reset: Effect.Effect<void>
}

interface Pending {
	readonly deferred: Deferred.Deferred<SyncTokenResult>
	readonly fiber: Fiber.Fiber<void>
}

interface State {
	readonly cached: { readonly token: string; readonly expiresAtMs: number } | null
	readonly pending: Pending | null
}

export const makeAccessTokenCache = (options: {
	/** One attempt; the cache times it out after `timeout` and retries it. */
	readonly exchange: Effect.Effect<Exchanged, TokenExchangeUnavailable>
	/** How long one attempt may take before it is abandoned (its request interrupted) and retried. */
	readonly timeout: Duration.Input
	/** The clock, for a test; Effect's `Clock` otherwise. */
	readonly now?: () => number
}): Effect.Effect<AccessTokenCache> =>
	Effect.gen(function* () {
		const now = options.now
		const currentTimeMillis = now === undefined ? Clock.currentTimeMillis : Effect.sync(now)
		const state = yield* SynchronizedRef.make<State>({ cached: null, pending: null })

		const attempt = options.exchange.pipe(
			Effect.timeoutOrElse({
				duration: options.timeout,
				orElse: () => Effect.fail(new TokenExchangeUnavailable({ cause: "timed out" })),
			}),
			Effect.retry({
				schedule: Schedule.exponential(Duration.millis(500)),
				times: EXCHANGE_ATTEMPTS - 1,
			}),
		)

		/** Settles `deferred`'s exchange, unless a reset replaced it meanwhile. */
		const settle = (deferred: Deferred.Deferred<SyncTokenResult>, outcome: Exchanged | "unavailable") =>
			Effect.flatMap(currentTimeMillis, (at) =>
				SynchronizedRef.modify(state, (current): [SyncTokenResult, State] => {
					if (current.pending?.deferred !== deferred) return [null, current]
					if (outcome === "unavailable") return ["unavailable", { ...current, pending: null }]
					if (outcome._tag === "NoSession") return [null, { cached: null, pending: null }]
					return [
						outcome.token,
						{
							cached: { token: outcome.token, expiresAtMs: at + outcome.expiresInMs },
							pending: null,
						},
					]
				}),
			).pipe(Effect.flatMap((result) => Deferred.succeed(deferred, result)))

		const read: Effect.Effect<SyncTokenResult> = Effect.flatten(
			SynchronizedRef.modifyEffect(state, (current) =>
				Effect.gen(function* () {
					const at = yield* currentTimeMillis
					if (current.cached !== null && current.cached.expiresAtMs - at > RENEW_BEFORE_MS)
						return [Effect.succeed<SyncTokenResult>(current.cached.token), current] as const
					if (current.pending !== null)
						return [Deferred.await(current.pending.deferred), current] as const
					const deferred = yield* Deferred.make<SyncTokenResult>()
					// Detached: callers that stop waiting leave it to finish for the next one. Settled on
					// any exit, a defect included (a keychain read that throws), so no reader waits forever.
					const fiber = yield* attempt.pipe(
						Effect.matchCauseEffect({
							onFailure: () => settle(deferred, "unavailable"),
							onSuccess: (exchanged) => settle(deferred, exchanged),
						}),
						Effect.asVoid,
						Effect.forkDetach,
					)
					return [Deferred.await(deferred), { ...current, pending: { deferred, fiber } }] as const
				}),
			),
		)

		const peek: Effect.Effect<string | null> = Effect.gen(function* () {
			const { cached } = yield* SynchronizedRef.get(state)
			if (cached === null) return null
			const remainingMs = cached.expiresAtMs - (yield* currentTimeMillis)
			if (remainingMs <= RENEW_BEFORE_MS) yield* Effect.forkDetach(read)
			return remainingMs > PEEK_MIN_REMAINING_MS ? cached.token : null
		})

		const invalidate = (token: string) =>
			SynchronizedRef.update(state, (current) =>
				current.cached?.token === token ? { ...current, cached: null } : current,
			)

		const reset: Effect.Effect<void> = SynchronizedRef.updateEffect(
			state,
			(current) =>
				current.pending === null
					? Effect.succeed<State>({ cached: null, pending: null })
					: // Not awaited: sign-in and sign-out never wait on a request the network may have dropped.
						Effect.forkDetach(Fiber.interrupt(current.pending.fiber)).pipe(
							Effect.andThen(Deferred.succeed(current.pending.deferred, null)),
							Effect.as<State>({ cached: null, pending: null }),
						),
			// The updater and its commit as one: an interrupt between them would leave `pending` on a
			// settled Deferred, and every read `null` until the next reset.
		).pipe(Effect.uninterruptible)

		return { read, peek, invalidate, reset }
	})
