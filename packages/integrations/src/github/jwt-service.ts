import { createPrivateKey, type KeyObject } from "node:crypto"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { Context, Config, Effect, Layer, Option, Redacted, Schema } from "effect"
import { Base64Url } from "effect/encoding"
import { GITHUB_USER_AGENT } from "./user-agent.ts"

// ============================================================================
// Error Types
// ============================================================================

/**
 * Error when JWT generation fails.
 */
export class GitHubAppJWTError extends Schema.TaggedError<GitHubAppJWTError>()("GitHubAppJWTError", {
	message: Schema.String,
	cause: Schema.optional(Schema.Unknown),
}) {}

/**
 * Error when installation token generation fails.
 */
export class GitHubInstallationTokenError extends Schema.TaggedError<GitHubInstallationTokenError>()(
	"GitHubInstallationTokenError",
	{
		installationId: Schema.String,
		message: Schema.String,
		status: Schema.optional(Schema.Number),
		cause: Schema.optional(Schema.Unknown),
	},
) {}

// ============================================================================
// Types
// ============================================================================

/**
 * GitHub App configuration loaded from environment.
 */
export interface GitHubAppConfig {
	readonly appId: string
	readonly appSlug: string
	readonly privateKey: string // PEM format (decoded from base64)
}

/**
 * Installation access token response from GitHub.
 */
export interface InstallationToken {
	readonly token: string
	readonly expiresAt: Date
}

// ============================================================================
// API Response Schemas
// ============================================================================

const InstallationApiResponse = Schema.Struct({
	created_at: Schema.String,
	updated_at: Schema.String,
})

// GitHub API installation token response schema
const InstallationTokenApiResponse = Schema.Struct({
	token: Schema.String,
	expires_at: Schema.String,
})

// GitHub API error response schema
const GitHubErrorApiResponse = Schema.Struct({
	message: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("Unknown error"))),
})

// ============================================================================
// Configuration
// ============================================================================

/**
 * Load GitHub App configuration from environment variables.
 *
 * Required env vars:
 * - GITHUB_APP_ID: The numeric App ID
 * - GITHUB_APP_SLUG: The app slug (from URL)
 * - GITHUB_APP_PRIVATE_KEY: Base64-encoded PEM private key
 */
const GITHUB_APP_KEYS = ["GITHUB_APP_ID", "GITHUB_APP_SLUG", "GITHUB_APP_PRIVATE_KEY"] as const

export const loadGitHubAppConfig = Effect.withSpan("GitHubAppJWTService.loadConfig")(
	Effect.gen(function* () {
		const appId = yield* Config.String("GITHUB_APP_ID")
		const appSlug = yield* Config.String("GITHUB_APP_SLUG")
		const privateKeyBase64 = yield* Config.Redacted("GITHUB_APP_PRIVATE_KEY")

		// Decode the base64 private key
		const privateKey = Buffer.from(Redacted.value(privateKeyBase64), "base64").toString("utf-8")

		return {
			appId,
			appSlug,
			privateKey,
		} satisfies GitHubAppConfig
	}),
)

// ============================================================================
// JWT Generation
// ============================================================================

const RS256 = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const

/** What `signingKeyOf` reads from a private KeyObject: Node's and workerd's both have it. */
export interface PrivateKeySource {
	readonly toCryptoKey?: KeyObject["toCryptoKey"]
	readonly export: (options: { format: "jwk" }) => JsonWebKey
}

/**
 * A private KeyObject as a WebCrypto signing key: directly where the runtime can, else through a JWK.
 * workerd defines `toCryptoKey` but throws ERR_METHOD_NOT_IMPLEMENTED, so that error takes the JWK path.
 */
export const signingKeyOf = async (keyObject: PrivateKeySource): Promise<CryptoKey> => {
	if (typeof keyObject.toCryptoKey === "function") {
		try {
			return (await keyObject.toCryptoKey(RS256, false, ["sign"])) as CryptoKey
		} catch (error) {
			if ((error as { code?: unknown } | null)?.code !== "ERR_METHOD_NOT_IMPLEMENTED") throw error
		}
	}
	return crypto.subtle.importKey("jwk", keyObject.export({ format: "jwk" }), RS256, false, ["sign"])
}

/**
 * The PEM as a WebCrypto signing key. Node's `createPrivateKey` reads both PKCS#1 ("RSA PRIVATE KEY",
 * what GitHub generates) and PKCS#8.
 */
const importSigningKey = (privateKeyPem: string): Promise<CryptoKey> =>
	signingKeyOf(createPrivateKey(privateKeyPem))

/**
 * Generate a JWT for authenticating as the GitHub App.
 *
 * The JWT is used to request installation access tokens.
 * It has a short TTL (10 minutes max per GitHub's requirements).
 *
 * @see https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app
 */
export const generateAppJWT = (
	appId: string,
	privateKeyPem: string,
): Effect.Effect<string, GitHubAppJWTError> =>
	Effect.tryPromise({
		try: async () => {
			const now = Math.floor(Date.now() / 1000)
			const header = Base64Url.encode(JSON.stringify({ alg: "RS256" }))
			const payload = Base64Url.encode(
				JSON.stringify({
					iat: now - 30, // 30 seconds in the past for clock drift
					exp: now + 600, // 10 minutes from now (max allowed by GitHub)
					iss: appId,
				}),
			)
			const signingInput = `${header}.${payload}`
			const key = await importSigningKey(privateKeyPem)
			const signature = await crypto.subtle.sign(
				RS256.name,
				key,
				new TextEncoder().encode(signingInput),
			)
			return `${signingInput}.${Base64Url.encode(new Uint8Array(signature))}`
		},
		catch: (error) =>
			new GitHubAppJWTError({
				message: `Failed to generate GitHub App JWT: ${String(error)}`,
				cause: error,
			}),
	})

// ============================================================================
// GitHub App JWT Service
// ============================================================================

const GITHUB_API_BASE_URL = "https://api.github.com"

/**
 * GitHub App JWT Service.
 *
 * Provides methods for generating GitHub App JWTs and installation access tokens.
 *
 * ## Usage
 *
 * ```typescript
 * const jwtService = yield* GitHubAppJWTService
 *
 * // Generate an installation token for making API calls
 * const token = yield* jwtService.getInstallationToken(installationId)
 * // token.token is the access token
 * // token.expiresAt is when it expires (1 hour from now)
 * ```
 */
export class GitHubAppJWTService extends Context.Service<GitHubAppJWTService>()("GitHubAppJWTService", {
	make: Effect.gen(function* () {
		// Optional: a stage without a GitHub App (none of the three keys: previews, local dev) still
		// serves everything else, and only the GitHub integration fails, with `GitHubAppJWTError`.
		// A partial config is still a fatal startup error.
		const present = yield* Config.all(
			GITHUB_APP_KEYS.map((key) => Config.option(Config.String(key)).pipe(Config.map(Option.isSome))),
		)
		const config = present.includes(true)
			? Option.some(yield* loadGitHubAppConfig.pipe(Effect.orDie))
			: Option.none<GitHubAppConfig>()
		const httpClient = yield* HttpClient.HttpClient

		const requireConfig = Option.match(config, {
			onNone: () =>
				Effect.fail(
					new GitHubAppJWTError({
						message:
							"GitHub App is not configured (GITHUB_APP_ID, GITHUB_APP_SLUG, GITHUB_APP_PRIVATE_KEY)",
					}),
				),
			onSome: Effect.succeed,
		})

		/**
		 * Build the installation URL for redirecting users.
		 */
		const buildInstallationUrl = (state: string): Effect.Effect<URL, GitHubAppJWTError> =>
			Effect.map(requireConfig, ({ appSlug }) => {
				// Use select_target to let users choose which org/account to install on
				const url = new URL(`https://github.com/apps/${appSlug}/installations/select_target`)
				url.searchParams.set("state", state)
				return url
			})

		/**
		 * Generate an installation access token using the App JWT.
		 *
		 * This token is used to make API calls on behalf of a specific installation.
		 * Tokens expire after 1 hour.
		 */
		const generateInstallationToken = (
			installationId: string,
			appJwt: string,
		): Effect.Effect<InstallationToken, GitHubInstallationTokenError> =>
			Effect.gen(function* () {
				const url = `${GITHUB_API_BASE_URL}/app/installations/${installationId}/access_tokens`

				// Create client with GitHub headers
				const client = httpClient.pipe(
					HttpClient.mapRequest(
						HttpClientRequest.setHeaders({
							Accept: "application/vnd.github+json",
							Authorization: `Bearer ${appJwt}`,
							"X-GitHub-Api-Version": "2022-11-28",
							"User-Agent": GITHUB_USER_AGENT,
						}),
					),
				)

				const response = yield* client.post(url).pipe(Effect.scoped)

				// Handle error status codes
				if (response.status >= 400) {
					const errorBody = yield* response.json.pipe(
						Effect.flatMap(Schema.decodeUnknownEffect(GitHubErrorApiResponse)),
						Effect.catch((error) =>
							Effect.logDebug(`Failed to parse GitHub error response: ${String(error)}`).pipe(
								Effect.as({ message: "Unknown error" }),
							),
						),
					)
					return yield* Effect.fail(
						new GitHubInstallationTokenError({
							installationId,
							message: `GitHub API error: ${response.status} ${errorBody.message}`,
							status: response.status,
						}),
					)
				}

				// Parse successful response
				const data = yield* response.json.pipe(
					Effect.flatMap(Schema.decodeUnknownEffect(InstallationTokenApiResponse)),
					Effect.mapError(
						(error) =>
							new GitHubInstallationTokenError({
								installationId,
								message: `Failed to parse installation token response: ${String(error)}`,
								cause: error,
							}),
					),
				)

				return {
					token: data.token,
					expiresAt: new Date(data.expires_at),
				} satisfies InstallationToken
			}).pipe(
				Effect.catchTag("HttpClientError", (error) =>
					Effect.fail(
						new GitHubInstallationTokenError({
							installationId,
							message: error.response
								? `Response error: ${String(error)}`
								: `Network error: ${String(error)}`,
							status: error.response?.status,
							cause: error,
						}),
					),
				),
				Effect.withSpan("GitHubAppJWTService.generateInstallationToken", {
					attributes: { installationId },
				}),
			)

		/**
		 * Generate a fresh installation access token.
		 */
		const getInstallationToken = Effect.fn("GitHubAppJWTService.getInstallationToken")(function* (
			installationId: string,
		) {
			const { appId, privateKey } = yield* requireConfig
			// Generate a fresh JWT for this request
			const jwt = yield* generateAppJWT(appId, privateKey)

			// Exchange JWT for installation token
			const token = yield* generateInstallationToken(installationId, jwt)

			return token
		})

		/**
		 * An installation's timestamps (`GET /app/installations/{id}`, as the app): the OAuth broker
		 * accepts an installation id from a setup redirect only when it was just created or changed.
		 */
		const getInstallation = Effect.fn("GitHubAppJWTService.getInstallation")(
			function* (installationId: string) {
				const { appId, privateKey } = yield* requireConfig
				const jwt = yield* generateAppJWT(appId, privateKey)
				const response = yield* httpClient
					.get(`${GITHUB_API_BASE_URL}/app/installations/${encodeURIComponent(installationId)}`, {
						headers: {
							Accept: "application/vnd.github+json",
							Authorization: `Bearer ${jwt}`,
							"X-GitHub-Api-Version": "2022-11-28",
							"User-Agent": GITHUB_USER_AGENT,
						},
					})
					.pipe(Effect.scoped)
				if (response.status >= 400) {
					return yield* new GitHubInstallationTokenError({
						installationId,
						message: `GitHub API error: ${response.status}`,
						status: response.status,
					})
				}
				const data = yield* response.json.pipe(
					Effect.flatMap(Schema.decodeUnknownEffect(InstallationApiResponse)),
					Effect.mapError(
						(error) =>
							new GitHubInstallationTokenError({
								installationId,
								message: `Failed to parse installation response: ${String(error)}`,
								cause: error,
							}),
					),
				)
				return { createdAt: new Date(data.created_at), updatedAt: new Date(data.updated_at) }
			},
			Effect.catchTag("HttpClientError", (error) =>
				Effect.fail(
					new GitHubInstallationTokenError({
						message: `Network error: ${String(error)}`,
						installationId: "",
						cause: error,
					}),
				),
			),
		)

		return {
			isConfigured: Option.isSome(config),
			buildInstallationUrl,
			getInstallationToken,
			getInstallation,
		}
	}),
}) {
	static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(FetchHttpClient.layer))
}
