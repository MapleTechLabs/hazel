/**
 * Short-lived access token for what cannot carry the API's session cookie: the sync sockets
 * and the live message sockets (`Sec-WebSocket-Protocol`). The backend exchanges the HttpOnly session
 * cookie for an ES256 JWT at `POST /auth/token`. Requests to the API itself send the token too
 * when one is at hand (`peekAccessToken`): the API verifies it without the session store's round
 * trips, and falls back to the cookie when it is missing or expired.
 *
 * The cache itself (one exchange at a time, renewal, sign-out's supersession) is client-data's
 * `makeAccessTokenCache`, shared with iOS; this module brings the browser's exchange.
 */

import {
	type AccessTokenCache,
	type Exchanged,
	makeAccessTokenCache,
	TokenExchangeUnavailable,
} from "@hazel/client-data/platform"
import { Context, Duration, Effect, Layer, Schema } from "effect"
import { sessionAuthorizationEffect } from "./session-bearer"
import { apiUrl } from "../config/server"

/**
 * Dispatched on `window` when the API refuses to exchange the session for a token: the session
 * has likely ended. The app re-reads the session and, if it has, sends the user to sign-in.
 */
export const SESSION_REJECTED_EVENT = "hazel:session-rejected"

const TokenResponse = Schema.Struct({ token: Schema.String, expiresIn: Schema.Finite })
const decodeTokenResponse = Schema.decodeUnknownEffect(TokenResponse)

/** The exchange `index.html` starts before the app's script has loaded. */
interface EarlyToken {
	readonly response: Promise<Response | null>
	readonly startedAtMs: number
	/** Aborts the early request (absent from a page cached before it existed). */
	readonly abort?: () => void
}

declare global {
	interface Window {
		__hazelEarlyToken?: EarlyToken | undefined
	}
}

/** Older than this, the early exchange is not reused: the page sat on a screen long enough to matter. */
const EARLY_TOKEN_MAX_AGE_MS = 30_000

/**
 * The early exchange's response, taken once. Only a token is reused: a refused or failed early
 * exchange is asked again here, so it never reports a session that ended in between.
 */
const takeEarlyToken: Effect.Effect<Response | null> = Effect.suspend(() => {
	const early = typeof window === "undefined" ? undefined : window.__hazelEarlyToken
	if (early === undefined) return Effect.succeed(null)
	window.__hazelEarlyToken = undefined
	if (Date.now() - early.startedAtMs > EARLY_TOKEN_MAX_AGE_MS) return Effect.succeed(null)
	return Effect.tryPromise(() => early.response).pipe(
		Effect.map((response) => (response?.ok ? response : null)),
		// A failed early request is asked again below.
		Effect.catchTag("UnknownError", () => Effect.succeed(null)),
		// An attempt that timed out waiting on it takes the request down with it.
		Effect.onInterrupt(() => Effect.sync(() => early.abort?.())),
	)
})

/**
 * One attempt that has not answered by then is abandoned (its request aborted) and retried. A
 * request the network dropped without a word (a laptop back from sleep, a dead keep-alive
 * connection) never settles on its own, and every sync socket waits on this exchange.
 */
const EXCHANGE_TIMEOUT = Duration.seconds(8)

const unavailable = (cause: unknown) => new TokenExchangeUnavailable({ cause })

/** One exchange of the session (the desktop app's bearer, a browser's cookie) for a token. */
const exchange: Effect.Effect<Exchanged, TokenExchangeUnavailable> = Effect.gen(function* () {
	if (typeof window === "undefined") return { _tag: "NoSession" } as const
	const early = yield* takeEarlyToken
	const authorization = yield* sessionAuthorizationEffect
	const response =
		early ??
		(yield* Effect.tryPromise({
			try: (signal) =>
				fetch(`${apiUrl()}/auth/token`, {
					method: "POST",
					signal,
					// The desktop app's session is a bearer; a browser's is the API's cookie.
					...(authorization === null
						? { credentials: "include" as const, headers: { "x-effect-auth-csrf": "1" } }
						: { credentials: "omit" as const, headers: { authorization } }),
				}),
			catch: unavailable,
		}))
	if (response.status >= 500) return yield* unavailable(`HTTP ${response.status}`)
	if (!response.ok) {
		if (response.status === 401)
			yield* Effect.sync(() => window.dispatchEvent(new Event(SESSION_REJECTED_EVENT)))
		return { _tag: "NoSession" } as const
	}
	const body = yield* Effect.tryPromise({ try: () => response.json(), catch: unavailable }).pipe(
		Effect.flatMap(decodeTokenResponse),
		Effect.catchTag("SchemaError", (cause) => Effect.fail(unavailable(cause))),
	)
	return { _tag: "Token", token: body.token, expiresInMs: body.expiresIn * 1000 } as const
})

/**
 * The page's one token cache. EDGE: made once as the module loads, because the sync hub and the
 * live sockets that read it live outside any runtime.
 */
export const accessToken: AccessTokenCache = Effect.runSync(
	makeAccessTokenCache({ exchange, timeout: EXCHANGE_TIMEOUT }),
)

/** The page's access token, for Effects: the same cache as {@link accessToken}. */
export class AccessToken extends Context.Service<AccessToken, AccessTokenCache>()("hazel/web/AccessToken") {
	static readonly layer = Layer.succeed(this, accessToken)
}

/** Sign-out: drops the token and the early exchange; a running exchange answers `null`. */
export const clearAccessToken: Effect.Effect<void> = Effect.sync(() => {
	if (typeof window !== "undefined") window.__hazelEarlyToken = undefined
}).pipe(Effect.andThen(accessToken.reset))
