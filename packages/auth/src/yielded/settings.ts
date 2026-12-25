/**
 * What the app reads of the sign-in setup without loading the sign-in itself (`server.ts` and the
 * auth library behind it).
 */
import { Redacted } from "effect"

export interface OAuthClient {
	readonly clientId: string
	readonly clientSecret: Redacted.Redacted<string>
}

/**
 * The GitHub app of a stage signed into only through the dev sign-in (`dev-sign-in.ts`): the
 * routes need at least one provider, and only the simulated GitHub ever sees this one (GitHub
 * itself rejects it). `enabledProviders` never offers it.
 */
export const devSignInGitHubClient: OAuthClient = {
	clientId: "hazel-dev-sign-in-only",
	clientSecret: Redacted.make("hazel-dev-sign-in-only"),
}

/** The browser session cookie: `__Host-` prefixed whenever the API is served over HTTPS. */
export const sessionCookieName = (origin: string) =>
	new URL(origin).protocol === "https:" ? "__Host-effect-auth-session" : "effect-auth-session"
