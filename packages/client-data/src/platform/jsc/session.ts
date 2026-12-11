/**
 * `Session` on iOS, as the hybrid app signs in (`apps/ios/web/host.ts`, `HostBridge.swift`):
 * the session credential lives in the keychain's one vault record (`@hazel/auth/desktop`'s JSON,
 * the same item the hybrid writes), RPCs send it as `Authorization: Bearer`, and the sync sockets'
 * access token is exchanged for it at `POST <api>/auth/token` and cached by `makeAccessTokenCache`, as
 * the web app's `access-token.ts`.
 *
 * A 401 on the exchange is a session the API refused: the shell hears it (`__native.session.rejected`,
 * where the web dispatches `hazel:session-rejected` on `window`), and so do `onSessionRejected` listeners.
 */
import { SessionLoadError } from "@hazel/domain/errors"
import { Context, Duration, Effect, Layer, Option, Ref, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { type Exchanged, makeAccessTokenCache, TokenExchangeUnavailable } from "../access-token-cache"
import { ClientDataConfig, Session } from "../services"
import { type NativeBridge, nativeBridge } from "./bridge"

/** The vault record's session slot (`BrowserLogin.VaultRecord`, encoded); other fields are kept as they are. */
const VaultRecord = Schema.fromJsonString(
	Schema.Struct({
		credentials: Schema.Struct({
			session: Schema.optional(
				Schema.Struct({ credential: Schema.String, expiresAtMillis: Schema.Finite }),
			),
		}),
	}),
)
const decodeVault = Schema.decodeUnknownOption(VaultRecord)

const TokenResponse = Schema.Struct({ token: Schema.String, expiresIn: Schema.Finite })
const decodeToken = Schema.decodeUnknownEffect(TokenResponse)

/**
 * One attempt that has not answered by then is abandoned (its request interrupted) and retried, as
 * the web's: a request the network dropped never settles, and every sync socket waits on it.
 */
const EXCHANGE_TIMEOUT_MS = 8_000
/** The shell hears a rejected session at most this often (the web's subscriber throttles the same). */
const REJECTED_EVERY_MS = 30_000

const rejectedListeners = new Set<() => void>()

/** Calls `listener` each time the API refuses the session; returns the unsubscribe. */
export const onSessionRejected = (listener: () => void): (() => void) => {
	rejectedListeners.add(listener)
	return () => rejectedListeners.delete(listener)
}

export interface NativeSessionOptions {
	readonly bridge: NativeBridge
	readonly http: HttpClient.HttpClient
	readonly apiUrl: string
	readonly now?: () => number
	/** How long one exchange attempt may take. @default 8000 */
	readonly exchangeTimeoutMs?: number | undefined
}

/** The service, and the controls a sign-in screen needs on iOS. */
export const makeNativeSession = (options: NativeSessionOptions) =>
	Effect.gen(function* () {
		const { bridge, http, apiUrl } = options
		const now = options.now ?? Date.now
		const lastRejectedAt = yield* Ref.make(Number.NEGATIVE_INFINITY)

		/** The keychain's live session credential; the configured token on a host with no vault. */
		const credential = (): string | null => {
			const stored = bridge.session?.read() ?? null
			if (stored !== null) {
				const session = Option.getOrUndefined(decodeVault(stored))?.credentials.session
				if (session !== undefined && session.expiresAtMillis > now()) return session.credential
			}
			return bridge.config.token
		}

		/** The shell and the listeners hear a refused session, at most every `REJECTED_EVERY_MS`. */
		const rejected = Effect.gen(function* () {
			const at = now()
			if (at - (yield* Ref.get(lastRejectedAt)) < REJECTED_EVERY_MS) return
			yield* Ref.set(lastRejectedAt, at)
			yield* Effect.sync(() => {
				bridge.session?.rejected()
				for (const listener of [...rejectedListeners]) listener()
			})
		})

		const unavailable = (cause: unknown) => new TokenExchangeUnavailable({ cause })

		const exchange: Effect.Effect<Exchanged, TokenExchangeUnavailable> = Effect.gen(function* () {
			const bearer = credential()
			// Signed out: nothing to exchange.
			if (bearer === null) return { _tag: "NoSession" } as const
			const response = yield* http
				.execute(
					HttpClientRequest.post(`${apiUrl}/auth/token`).pipe(
						HttpClientRequest.setHeader("authorization", `Bearer ${bearer}`),
					),
				)
				.pipe(Effect.mapError(unavailable))
			if (response.status >= 500) return yield* unavailable(`HTTP ${response.status}`)
			if (response.status === 401) {
				yield* rejected
				return { _tag: "NoSession" } as const
			}
			if (response.status < 200 || response.status >= 300) return { _tag: "NoSession" } as const
			const body = yield* response.json.pipe(Effect.flatMap(decodeToken), Effect.mapError(unavailable))
			return { _tag: "Token", token: body.token, expiresInMs: body.expiresIn * 1000 } as const
		}).pipe(Effect.scoped)

		const tokens = yield* makeAccessTokenCache({
			exchange,
			timeout: Duration.millis(options.exchangeTimeoutMs ?? EXCHANGE_TIMEOUT_MS),
			now,
		})

		const service = Session.of({
			getAccessToken: tokens.read,
			invalidateAccessToken: tokens.invalidate,
			authorization: Effect.try({
				try: () => {
					const bearer = credential()
					return bearer === null ? null : `Bearer ${bearer}`
				},
				catch: () =>
					new SessionLoadError({
						message: "Could not read the session",
						detail: "The keychain did not answer",
					}),
			}),
		})

		return {
			service,
			/** Whether there is a session to use (the keychain's, or a fixture's stand-in); no API call. */
			hasCredential: (): boolean => credential() !== null,
			/**
			 * Keeps a sign-in's vault record (the desktop sign-in's JSON); whether the keychain took it.
			 * The one way the record is written (the sign-in screen's vault goes through it), so the token
			 * cached for the last session, and an exchange still running for it, are dropped.
			 */
			signIn: (record: string): Effect.Effect<boolean> =>
				tokens.reset.pipe(Effect.andThen(Effect.sync(() => bridge.session?.write(record) ?? false))),
			/** Forgets the session here; the API call that ends it is the sign-out screen's. */
			signOut: tokens.reset.pipe(Effect.andThen(Effect.sync(() => bridge.session?.clear()))),
		}
	})

/** A sign-in or sign-out screen's hold on the native session. */
export class NativeSessionControls extends Context.Service<
	NativeSessionControls,
	Pick<Effect.Success<ReturnType<typeof makeNativeSession>>, "hasCredential" | "signIn" | "signOut">
>()("@hazel/client-data/jsc/NativeSessionControls") {}

/** `Session` over the keychain and URLSession, with its `NativeSessionControls`. */
export const SessionJsc = Layer.effectContext(
	Effect.gen(function* () {
		const http = yield* HttpClient.HttpClient
		const config = yield* ClientDataConfig
		const { service, hasCredential, signIn, signOut } = yield* makeNativeSession({
			bridge: nativeBridge(),
			http,
			apiUrl: config.apiUrl,
		})
		return Context.make(Session, service).pipe(
			Context.add(NativeSessionControls, { hasCredential, signIn, signOut }),
		)
	}),
)
