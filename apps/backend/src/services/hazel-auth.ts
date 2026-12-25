import {
	AccessToken,
	HazelAuth,
	makeDesktopLoginRoutes,
	makeHazelAuthLive,
	makeProvidersRoute,
} from "@hazel/auth/server"
import { Context, Effect, Layer, Option, Redacted, Schema, Stream } from "effect"
import { Headers, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HazelAuthSettings, SessionVerifier } from "./hazel-auth-settings"

/**
 * Hazel's own sign-in (`@hazel/auth/server`). Enabled when an OAuth app is configured
 * (`AUTH_GITHUB_CLIENT_ID`, `AUTH_GOOGLE_CLIENT_ID`, or both), or `DEV_SIGNIN_SECRET` (dev and
 * preview stages, `routes/dev-sign-in.http.ts`); until then nobody can sign in (only bot tokens
 * authenticate) and these routes are not mounted.
 *
 * - `/auth/*`: sign-in, registration, passkeys and sessions (cookie on the API host).
 * - `GET /auth/providers`: the providers configured here, for the sign-in page.
 * - `POST /auth/token`: exchanges the session for a short-lived JWT for the hosts that
 *   cannot see the API's cookie (the actors), when a signing key is set.
 * - `GET /.well-known/jwks.json`: the public key those hosts verify it with.
 */

const instanceOf = Option.map((settings: Option.Option.Value<HazelAuthSettings["Service"]>) => ({
	...makeHazelAuthLive(settings.config),
	...settings,
}))

/**
 * The configured auth instance, shared by the routes (`HazelAuthRoutes`) and the services
 * every request handler can use (`HazelAuthServicesLive`) so both come from one `Http.make`.
 */
export class HazelAuthInstance extends Context.Service<HazelAuthInstance>()(
	"@hazel/backend/HazelAuthInstance",
	{
		make: Effect.map(HazelAuthSettings.make, instanceOf),
	},
) {
	/** With the settings it was made from (`HazelAuthSettings`), which `HazelSession` reads. */
	static readonly layer = Layer.effectContext(
		Effect.map(this.make, (instance) =>
			Context.make(HazelAuthInstance, instance).pipe(Context.add(HazelAuthSettings, instance)),
		),
	)

	/** Over settings already read. */
	static readonly layerSettings = Layer.effect(
		this,
		Effect.map(Effect.service(HazelAuthSettings), instanceOf),
	)
}

/**
 * `HazelAuth` and its storage, for the RPC and HttpApi auth middleware. Empty when disabled.
 * Storage runs over the ambient `SqlClient`: the directory D1 (`DIRECTORY_DB`) on the Worker,
 * committing in D1 batches; node SQLite in tests.
 */
export const HazelAuthServicesLive = Layer.unwrap(
	Effect.map(Effect.service(HazelAuthInstance), (instance) =>
		Option.match(instance, {
			onNone: () => Layer.empty,
			// The hooks refuse sign-ins outside `ALLOWED_EMAIL_DOMAINS` (empty when unset).
			onSome: ({ http, Services, hooks }) =>
				Layer.effect(SessionVerifier, Effect.service(HazelAuth)).pipe(
					Layer.provideMerge(http.layer),
					Layer.provideMerge(Services),
					Layer.provide(hooks),
				),
		}),
	),
)

/** Session → access token exchange, and the key set that verifies those tokens. */
const accessTokenRoutes = (issuerOrigin: string, key: AccessToken.SigningKey) =>
	Layer.unwrap(
		Effect.gen(function* () {
			const issuer = yield* AccessToken.makeIssuer(issuerOrigin, key)
			const publicJwk = yield* AccessToken.publicJwk(key)
			return Layer.mergeAll(
				HttpRouter.add(
					"POST",
					"/auth/token",
					Effect.gen(function* () {
						const auth = yield* HazelAuth
						// The browser sends its session cookie; the desktop app its own session as a bearer.
						const bearer = Option.flatMap(
							Headers.get(
								(yield* HttpServerRequest.HttpServerRequest).headers,
								"authorization",
							),
							(value) =>
								value.startsWith("Bearer ") ? Option.some(value.slice(7)) : Option.none(),
						)
						const session = yield* (
							Option.isSome(bearer)
								? auth
										.verifySession(Redacted.make(bearer.value))
										.pipe(Effect.catchTag("SessionInvalid", () => Effect.succeed(null)))
								: auth.getSession()
						).pipe(
							// The session store did not answer: that says nothing about the session, so
							// the client must retry rather than treat it as signed out.
							Effect.asSome,
							Effect.catchTag("SessionUnavailable", () => Effect.succeedNone),
						)
						if (Option.isNone(session))
							return HttpServerResponse.empty({ status: 503, headers: { "retry-after": "1" } })
						if (session.value === null) return HttpServerResponse.empty({ status: 401 })
						const token = yield* issuer.mint(session.value)
						return yield* HttpServerResponse.json({
							token: Redacted.value(token),
							expiresIn: AccessToken.lifetimeSeconds,
						})
					}),
				),
				HttpRouter.add(
					"GET",
					"/.well-known/jwks.json",
					HttpServerResponse.json({ keys: [publicJwk] }).pipe(
						Effect.map(HttpServerResponse.setHeader("cache-control", "public, max-age=300")),
					),
				),
			)
		}),
	)

const CALLBACK_PATH = /^\/auth\/[^/]+\/callback$/

/** The two bodies a failed callback carries: the operation's failure, or the transport's refusal. */
const CallbackFailure = Schema.fromJsonString(
	Schema.Union([
		Schema.TaggedStruct("Failure", { error: Schema.Struct({ _tag: Schema.String }) }),
		Schema.TaggedStruct("TransportFailure", { reason: Schema.String }),
	]),
)
type CallbackFailure = typeof CallbackFailure.Type

/** The sign-in page's reason (`AuthFailure` in the web app) for a failed callback. */
const signInReason = (failure: CallbackFailure): string => {
	if (failure._tag === "TransportFailure")
		// The flow's binding cookie is gone: the callback was already used, or it expired.
		return failure.reason === "credentials" ? "Expired" : "Unexpected"
	switch (failure.error._tag) {
		case "OAuthRejected":
			return "Rejected"
		case "HookDenied":
			return "Denied"
		case "IdentityConflict":
			return "AccountConflict"
		case "OAuthUnavailable":
		case "OAuthMethodUnsupported":
			return "Unavailable"
		default:
			return "Unexpected"
	}
}

/**
 * The provider redirects the browser to the API, where a failed callback answers with the
 * operation's JSON failure: a dead end, and a reload replays the spent `state`. Send the visitor
 * back to the app's sign-in page, which explains the reason and starts a fresh attempt.
 */
const callbackFailureRedirect = (appOrigin: string) =>
	HttpRouter.middleware((httpEffect) =>
		Effect.gen(function* () {
			const response = yield* httpEffect
			const request = yield* HttpServerRequest.HttpServerRequest
			const path = new URL(request.url, appOrigin).pathname
			if (
				request.method !== "GET" ||
				response.status !== 400 ||
				!CALLBACK_PATH.test(path) ||
				response.body._tag !== "Stream"
			)
				return response
			const failure = yield* Stream.mkString(Stream.decodeText(response.body.stream)).pipe(
				Effect.flatMap((body) => Schema.decodeEffect(CallbackFailure)(body)),
				Effect.option,
			)
			const reason = Option.match(failure, { onNone: () => "Unexpected", onSome: signInReason })
			yield* Effect.logWarning("[auth] OAuth callback failed", {
				path,
				reason,
				failure: Option.getOrUndefined(failure),
			})
			const target = new URL("/sign-in", appOrigin)
			target.searchParams.set("error", reason)
			return HttpServerResponse.redirect(target, {
				status: 303,
				cookies: response.cookies,
				headers: { "cache-control": "no-store" },
			})
		}),
	).layer

/** `/auth/*` routes. Needs `HazelAuthServicesLive` below it. Empty when disabled. */
export const HazelAuthRoutes = Layer.unwrap(
	Effect.map(Effect.service(HazelAuthInstance), (instance) =>
		Option.match(instance, {
			onNone: () => Layer.empty,
			onSome: ({ http, config, accessTokens }) =>
				Layer.mergeAll(
					http.routes().pipe(Layer.provide(callbackFailureRedirect(config.appOrigin))),
					makeDesktopLoginRoutes(config),
					makeProvidersRoute(config),
					Option.match(accessTokens, {
						onNone: () => Layer.empty,
						onSome: (key) => accessTokenRoutes(config.origin, key).pipe(http.middleware),
					}),
				),
		}),
	),
)
