/** The app's side of `@hazel/client-data`'s platform services: its auth and its server. */
import { ClientDataConfig, Session } from "@hazel/client-data"
import { PlatformWeb } from "@hazel/client-data/web"
import { Effect, Layer } from "effect"
import { AccessToken } from "~/lib/access-token"
import { isRetryableError } from "@hazel/shared-screens/lib/failure-message"
import { sessionAuthorizationEffect } from "~/lib/session-bearer"
import { apiUrl } from "~/config/server"

/**
 * The desktop app's bearer; in a browser, the cached access token when there is one (the API
 * verifies it without the session store's D1 round trips) and the cookie session otherwise. The
 * cookie still rides along, so an access token the API refuses falls back to it.
 */
export const SessionWeb = Layer.effect(
	Session,
	Effect.map(Effect.service(AccessToken), (accessToken) => ({
		getAccessToken: accessToken.read,
		invalidateAccessToken: accessToken.invalidate,
		authorization: sessionAuthorizationEffect.pipe(
			Effect.flatMap((authorization) =>
				authorization !== null
					? Effect.succeed(authorization)
					: Effect.map(accessToken.peek, (token) => (token === null ? null : `Bearer ${token}`)),
			),
		),
	})),
).pipe(Layer.provide(AccessToken.layer))

export const ClientDataConfigWeb = Layer.sync(ClientDataConfig, () => ({
	apiUrl: apiUrl(),
	isRetryableError,
}))

/** Everything `@hazel/client-data` needs in the browser. */
export const ClientPlatformWeb = Layer.mergeAll(PlatformWeb, SessionWeb, ClientDataConfigWeb)
