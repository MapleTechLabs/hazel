/**
 * Hazel's sign-in settings, read from the env, apart from the sign-in itself (`./hazel-auth.ts`):
 * checking an access token needs only these, so the sync routes (`worker/sync-http.ts`) get by
 * without loading the auth library.
 */
import * as AccessToken from "@hazel/auth/access-token"
import { InstanceAccessConfig } from "@hazel/auth/instance-access"
import type { HazelAuth, HazelAuthConfig } from "@hazel/auth/server"
import { devSignInGitHubClient, sessionCookieName } from "@hazel/auth/settings"
import { Config, Context, Effect, Layer, Option, Redacted, Schema } from "effect"
import { Base64Url } from "effect/encoding"
import { NonProductionStage } from "../lib/stage"

const keyringOf = (material: Redacted.Redacted<string>) => ({
	activeKeyId: "v1",
	keys: [{ id: "v1", material }],
})

/** A 32-byte key derived from the dev sign-in secret, for stages without auth keys of their own. */
const derivedKey = (secret: Redacted.Redacted<string>, purpose: string) =>
	Effect.promise(() =>
		crypto.subtle.digest(
			"SHA-256",
			new TextEncoder().encode(`hazel-dev-sign-in/${purpose}:${Redacted.value(secret)}`),
		),
	).pipe(Effect.map((digest) => Redacted.make(Base64Url.encode(new Uint8Array(digest)))))

const keyring = (name: string, devSecret: Option.Option<Redacted.Redacted<string>>) =>
	Effect.gen(function* () {
		const material = yield* Config.option(Config.Redacted(name))
		if (Option.isSome(material)) return keyringOf(material.value)
		if (Option.isSome(devSecret)) return keyringOf(yield* derivedKey(devSecret.value, name))
		return keyringOf(yield* Config.Redacted(name))
	})

const origins = (name: string) =>
	Config.String(name).pipe(
		Config.map((value) =>
			value
				.split(",")
				.map((origin) => origin.trim())
				.filter((origin) => origin !== ""),
		),
		Config.withDefault([] as Array<string>),
	)

const AuthConfig = Config.all({
	githubClientId: Config.option(Config.String("AUTH_GITHUB_CLIENT_ID")),
	apiBaseUrl: Config.String("API_BASE_URL"),
	frontendUrl: Config.String("FRONTEND_URL"),
	extraOrigins: origins("AUTH_TRUSTED_ORIGINS"),
	passkeyRpId: Config.option(Config.String("AUTH_PASSKEY_RP_ID")),
	googleClientId: Config.option(Config.String("AUTH_GOOGLE_CLIENT_ID")),
	accessTokenKid: Config.String("AUTH_ACCESS_TOKEN_KID").pipe(Config.withDefault("v1")),
	accessTokenJwk: Config.option(Config.Redacted("AUTH_ACCESS_TOKEN_PRIVATE_JWK")),
	devSignInSecret: Config.option(Config.Redacted("DEV_SIGNIN_SECRET")),
	// `ALLOWED_EMAIL_DOMAINS` and the rest (`@hazel/auth/server` `instance-access.ts`).
	access: InstanceAccessConfig,
})

const PrivateJwk = Schema.fromJsonString(Schema.Unknown)

const make = Effect.gen(function* () {
	const env = yield* AuthConfig
	const configuredDevSecret = Option.filter(env.devSignInSecret, (secret) => Redacted.value(secret) !== "")
	// Signs in as anyone: never on prd, even when the secret was set there by hand.
	const nonProduction = yield* NonProductionStage
	if (Option.isSome(configuredDevSecret) && !nonProduction) {
		yield* Effect.logError("[auth] DEV_SIGNIN_SECRET is set on prd; ignoring it (remove the secret)")
	}
	const devSignInSecret = nonProduction ? configuredDevSecret : Option.none<Redacted.Redacted<string>>()
	if (env.access.allowedEmailDomains.length > 0) {
		yield* Effect.logInfo("[auth] sign-in is limited to the allowed email domains", {
			domains: env.access.allowedEmailDomains,
		})
	}
	if (
		Option.isNone(env.githubClientId) &&
		Option.isNone(env.googleClientId) &&
		Option.isNone(devSignInSecret)
	) {
		yield* Effect.logInfo(
			"[auth] neither AUTH_GITHUB_CLIENT_ID nor AUTH_GOOGLE_CLIENT_ID is set; Hazel sign-in is disabled",
		)
		return Option.none()
	}
	const github = Option.isSome(env.githubClientId)
		? {
				clientId: env.githubClientId.value,
				clientSecret: yield* Config.Redacted("AUTH_GITHUB_CLIENT_SECRET"),
			}
		: // Without an OAuth app only the dev sign-in signs anyone in; the routes still need a
			// provider, and the sign-in page is never offered this one.
			Option.isNone(env.googleClientId)
			? devSignInGitHubClient
			: undefined
	const google = Option.isSome(env.googleClientId)
		? {
				clientId: env.googleClientId.value,
				clientSecret: yield* Config.Redacted("AUTH_GOOGLE_CLIENT_SECRET"),
			}
		: undefined

	const origin = new URL(env.apiBaseUrl).origin
	const appOrigin = new URL(env.frontendUrl).origin
	const trustedOrigins = [...new Set([appOrigin, ...env.extraOrigins])]

	const config: HazelAuthConfig = {
		origin,
		appOrigin,
		trustedOrigins,
		// `undefined`: not offered.
		github,
		google,
		passkey: {
			rpId: Option.getOrElse(env.passkeyRpId, () => new URL(appOrigin).hostname),
			origins: trustedOrigins,
		},
		keys: {
			binding: yield* keyring("AUTH_BINDING_KEY", devSignInSecret),
			transaction: yield* keyring("AUTH_TRANSACTION_KEY", devSignInSecret),
		},
		returnTargets: ["/"],
		registrationPath: "/auth/register",
		continuePath: "/auth/continue",
		access: env.access,
	}

	const accessTokens = Option.isNone(env.accessTokenJwk)
		? Option.none<AccessToken.SigningKey>()
		: Option.some<AccessToken.SigningKey>({
				kid: env.accessTokenKid,
				privateJwk: Redacted.make(
					yield* Schema.decodeEffect(PrivateJwk)(Redacted.value(env.accessTokenJwk.value)).pipe(
						Effect.mapError(
							() =>
								new AccessToken.AccessTokenConfigurationError({
									key: "AUTH_ACCESS_TOKEN_PRIVATE_JWK",
									message: "Expected valid JSON",
								}),
						),
					),
				),
			})

	return Option.some({
		config,
		accessTokens,
		devSignInSecret,
		sessionCookieName: sessionCookieName(origin),
	})
})

/** The settings; `None` until an OAuth app or the dev sign-in is configured. */
export class HazelAuthSettings extends Context.Service<HazelAuthSettings>()(
	"@hazel/backend/HazelAuthSettings",
	{ make },
) {
	static readonly layer = Layer.effect(this, this.make)
}

/** The session store could not be loaded, so no session can be checked right now. */
export class SessionStoreUnavailable extends Schema.TaggedError<
	SessionStoreUnavailable,
	{ readonly brand: unique symbol }
>()("SessionStoreUnavailable", { cause: Schema.Defect() }) {}

type VerifySession = Context.Service.Shape<typeof HazelAuth>["verifySession"]

/**
 * Verifies a session credential (cookie or bearer) against the session store. Absent while sign-in
 * is disabled. `HazelAuthServicesLive` provides it, `lazySessionVerifier` on first use.
 */
export class SessionVerifier extends Context.Service<
	SessionVerifier,
	{
		readonly verifySession: (
			credential: Parameters<VerifySession>[0],
		) => Effect.Effect<
			Effect.Success<ReturnType<VerifySession>>,
			Effect.Error<ReturnType<VerifySession>> | SessionStoreUnavailable
		>
	}
>()("@hazel/backend/SessionVerifier") {}
