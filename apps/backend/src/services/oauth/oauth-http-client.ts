/**
 * OAuth HTTP Client
 *
 * Effect-based HTTP client for OAuth token operations (exchange and refresh).
 * Uses HttpClient with proper schema validation and error handling.
 */

import { Common } from "@hazel/integrations"
import { FetchHttpClient, HttpBody, HttpClient, type HttpClientResponse } from "effect/http"
import { Context, Duration, Effect, Layer, Option, Schema, SchemaGetter } from "effect"
import type { OAuthIntegrationProvider } from "./provider-config"

// ============================================================================
// Configuration
// ============================================================================

const DEFAULT_TIMEOUT = Duration.seconds(30)

// ============================================================================
// Response Schemas
// ============================================================================

const OAuthTokenApiResponse = Schema.Struct({
	access_token: Schema.String,
	refresh_token: Schema.optionalKey(Schema.String),
	expires_in: Schema.optionalKey(Schema.Finite),
	scope: Schema.optionalKey(Schema.String),
	token_type: Schema.optional(Schema.String).pipe(
		Schema.decodeTo(Schema.toType(Schema.String), {
			decode: SchemaGetter.withDefault(Effect.succeed("Bearer")),
			encode: SchemaGetter.required(),
		}),
	),
})

/** The refusals OAuth 2.0 defines for a token request (RFC 6749, section 5.2). */
const OAuthRefusal = Schema.fromJsonString(
	Schema.Struct({
		error: Schema.Literals([
			"invalid_request",
			"invalid_client",
			"invalid_grant",
			"unauthorized_client",
			"unsupported_grant_type",
			"invalid_scope",
		]),
	}),
)

// ============================================================================
// Error Types
// ============================================================================

export class OAuthHttpError extends Schema.TaggedError<OAuthHttpError, { readonly brand: unique symbol }>()(
	"OAuthHttpError",
	{
		message: Schema.String,
		status: Schema.optional(Schema.Finite),
		/** The OAuth error code of a refusal, when the answer had one. */
		code: Schema.optional(Schema.String),
		cause: Schema.optional(Schema.Unknown),
	},
) {}

// ============================================================================
// Result Types
// ============================================================================

export interface OAuthTokenResult {
	accessToken: string
	refreshToken?: string
	expiresAt?: Date
	scope?: string
	tokenType: string
}

// ============================================================================
// Token URL Map
// ============================================================================

const TOKEN_URLS: Record<OAuthIntegrationProvider, string> = {
	linear: "https://api.linear.app/oauth/token",
	github: "https://github.com/login/oauth/access_token",
	figma: "https://www.figma.com/api/oauth/refresh",
	notion: "https://api.notion.com/v1/oauth/token",
	discord: "https://discord.com/api/oauth2/token",
	slack: "https://slack.com/api/oauth.v2.access",
}

// ============================================================================
// Helper to encode form data
// ============================================================================

const encodeFormData = (params: Record<string, string>): string =>
	Object.entries(params)
		.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
		.join("&")

// ============================================================================
// Reading an answer
// ============================================================================

/** The tokens of an answer, or an error with the step, the status and the OAuth error code. */
const readTokens = Effect.fnUntraced(function* (
	step: "Token exchange" | "Token refresh",
	response: HttpClientResponse.HttpClientResponse,
) {
	if (response.status >= 400) {
		const text = yield* response.text
		const code = Option.getOrUndefined(Schema.decodeUnknownOption(OAuthRefusal)(text))?.error
		const said = code === undefined ? "" : `, code ${code}`
		return yield* new OAuthHttpError({
			message: `${step} failed (status ${response.status}${said})${Common.transientHint(text)}`,
			status: response.status,
			code,
		})
	}

	const data = yield* response.json.pipe(
		Effect.flatMap(Schema.decodeUnknownEffect(OAuthTokenApiResponse)),
		// No `status` field: an answer without tokens is no refusal of the grant.
		Effect.mapError(
			() =>
				new OAuthHttpError({
					message: `${step} answered ${response.status} with no readable token`,
				}),
		),
	)

	return {
		accessToken: data.access_token,
		refreshToken: data.refresh_token,
		expiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000) : undefined,
		scope: data.scope,
		tokenType: data.token_type,
	} satisfies OAuthTokenResult
})

// ============================================================================
// OAuthHttpClient Service
// ============================================================================

/**
 * OAuth HTTP Client Service.
 *
 * Provides Effect-based HTTP methods for OAuth token operations using HttpClient
 * with proper schema validation and error handling.
 */
export class OAuthHttpClient extends Context.Service<OAuthHttpClient>()("OAuthHttpClient", {
	make: Effect.gen(function* () {
		const httpClient = yield* HttpClient.HttpClient

		/**
		 * Exchange authorization code for tokens.
		 */
		const exchangeCode = Effect.fn("OAuthHttpClient.exchangeCode")(function* (
			tokenUrl: string,
			params: {
				code: string
				redirectUri: string
				clientId: string
				clientSecret: string
			},
		) {
			const formData = encodeFormData({
				grant_type: "authorization_code",
				code: params.code,
				redirect_uri: params.redirectUri,
				client_id: params.clientId,
				client_secret: params.clientSecret,
			})

			const response = yield* httpClient
				.post(tokenUrl, {
					headers: {
						"Content-Type": "application/x-www-form-urlencoded",
						Accept: "application/json",
					},
					body: HttpBody.text(formData, "application/x-www-form-urlencoded"),
				})
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			return yield* readTokens("Token exchange", response)
		})

		/**
		 * Refresh expired access token.
		 */
		const refreshToken = Effect.fn("OAuthHttpClient.refreshToken")(function* (
			provider: OAuthIntegrationProvider,
			params: {
				refreshToken: string
				clientId: string
				clientSecret: string
			},
		) {
			const tokenUrl = TOKEN_URLS[provider]

			const formData = encodeFormData({
				grant_type: "refresh_token",
				refresh_token: params.refreshToken,
				client_id: params.clientId,
				client_secret: params.clientSecret,
			})

			const response = yield* httpClient
				.post(tokenUrl, {
					headers: {
						"Content-Type": "application/x-www-form-urlencoded",
						Accept: "application/json",
					},
					body: HttpBody.text(formData, "application/x-www-form-urlencoded"),
				})
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			return yield* readTokens("Token refresh", response)
		})

		// Apply error handling for network/timeout errors
		const wrappedExchangeCode = (
			tokenUrl: string,
			params: { code: string; redirectUri: string; clientId: string; clientSecret: string },
		) =>
			exchangeCode(tokenUrl, params).pipe(
				Effect.catchTags({
					TimeoutError: () => Effect.fail(new OAuthHttpError({ message: "Request timed out" })),
					HttpClientError: (error) =>
						Effect.fail(
							new OAuthHttpError({
								message: `Network error: ${String(error)}`,
								cause: error,
							}),
						),
				}),
				Effect.withSpan("OAuthHttpClient.exchangeCode"),
			)

		const wrappedRefreshToken = (
			provider: OAuthIntegrationProvider,
			params: { refreshToken: string; clientId: string; clientSecret: string },
		) =>
			refreshToken(provider, params).pipe(
				Effect.catchTags({
					TimeoutError: () => Effect.fail(new OAuthHttpError({ message: "Request timed out" })),
					HttpClientError: (error) =>
						Effect.fail(
							new OAuthHttpError({
								message: `Network error: ${String(error)}`,
								cause: error,
							}),
						),
				}),
				Effect.withSpan("OAuthHttpClient.refreshToken", { attributes: { provider } }),
			)

		return {
			exchangeCode: wrappedExchangeCode,
			refreshToken: wrappedRefreshToken,
		}
	}),
}) {
	static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(FetchHttpClient.layer))
}
