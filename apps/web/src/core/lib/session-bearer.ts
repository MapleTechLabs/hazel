import { Context, Effect } from "effect"
import { desktopAuthClient } from "../../platform/desktop"
import { desktopSessionBearer } from "../../platform/desktop-auth"

/**
 * `Authorization` for the current session, or `null`. A browser sends the API's session cookie and
 * needs none; the desktop app has no cookie, so its requests carry its own session as a bearer
 * (`null` when signed out, or when its store cannot be read: the request then goes without one).
 */
export const sessionAuthorizationEffect: Effect.Effect<string | null> =
	desktopAuthClient === null
		? Effect.succeed(null)
		: Effect.map(desktopSessionBearer, (credential) =>
				credential === null ? null : `Bearer ${credential}`,
			)

/** Where API requests read their `Authorization` from: the session's, unless a test provides another. */
export const SessionAuthorization = Context.Reference<Effect.Effect<string | null>>(
	"hazel/web/SessionAuthorization",
	{ defaultValue: () => sessionAuthorizationEffect },
)
