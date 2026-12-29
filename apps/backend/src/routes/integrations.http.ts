import { HttpApiBuilder } from "effect/http-api"
import { ChatSyncInstallations } from "../services/chat-sync/chat-sync-installations"
import { isChatSyncProviderId } from "../services/chat-sync/provider"
import { chatSyncProviders } from "../services/chat-sync/providers"
import { HttpServerRequest, HttpServerResponse, Cookies } from "effect/http"
import { CurrentUser, InternalServerError, UnauthorizedError } from "@hazel/domain"
import { type IntegrationConnectionId, OrganizationId, type UserId } from "@hazel/schema"
import {
	ConnectApiKeyResponse,
	ConnectionStatusResponse,
	IntegrationUnavailableError,
	InvalidApiKeyError,
	InvalidOAuthStateError,
	UnsupportedProviderError,
} from "@hazel/domain/http"
import {
	CraftApiClient,
	CraftApiError,
	CraftNotFoundError,
	CraftRateLimitError,
} from "@hazel/integrations/craft"
import type { IntegrationConnection } from "@hazel/domain/models"
import { Cause, Config, DateTime, Effect, Layer, Match, Option, Redacted, Schedule, Schema } from "effect"
import { HazelApi } from "../api"
import { Directory } from "../services/directory"
import { HazelSession, type VerifiedSession } from "../services/hazel-session"
import { claimGitHubInstallation, handleBrokerProviderCallback } from "../services/oauth-broker/broker"
import { brokerAuthorizationUrl } from "../services/oauth-broker/client"
import { isBrokeredProvider, loadBrokerClientConfig } from "../services/oauth-broker/config"
import { isBrokerState } from "../services/oauth-broker/crypto"
import { invalidConnectLinkPage, signInToConnectPage } from "./connect-page"
import { requireMember } from "./integration-resources.http"
import {
	type AccountInfoError,
	type OAuthAccountInfo,
	OAuthProviderRegistry,
	type OAuthTokens,
} from "../services/oauth"
import { callObject, type ObjectCallError } from "../worker/objects/calls"
import { orgTarget } from "../worker/objects/kinds"
import {
	type ConnectFlowRefusedError,
	FinishConnectFlowCall,
	FLOW_MAX_AGE,
	StartConnectFlowCall,
} from "../worker/objects/org/connect-flows"
import { IsOrgAdminCall } from "../worker/objects/org/api-v1"
import {
	ConnectIntegrationCall,
	DisconnectIntegrationCall,
	IntegrationConnectionCall,
	isPersonalConnection,
} from "../worker/objects/org/integrations"

/**
 * The OAuth `state`: which of the organization's flows this is (`worker/objects/org/connect-flows.ts`
 * holds the flow itself) and the page it goes back to.
 */
const OAuthState = Schema.Struct({
	/** The flow's id. Absent in a state from before flows were recorded, which has to start again. */
	id: Schema.optionalKey(Schema.String),
	organizationId: OrganizationId,
	/** Full URL to redirect after OAuth completes (e.g., http://localhost:3000/org/settings/integrations/github) */
	returnTo: Schema.String,
	/** Environment that initiated the OAuth flow. Used to redirect back to localhost for local dev. */
	environment: Schema.optionalKey(Schema.Literals(["local", "production"])),
})

/**
 * Retry schedule for OAuth operations.
 * Retries up to 3 times with exponential backoff (100ms, 200ms, 400ms)
 */
const oauthRetrySchedule = Schedule.max([Schedule.exponential("100 millis"), Schedule.recurs(3)])

const CRAFT_ALLOWED_HOST = "connect.craft.do"
const CRAFT_BASE_URL_PATH_PATTERN = /^\/links\/[^/]+\/api\/v1$/

const invalidCraftBaseUrlError = () =>
	new InvalidApiKeyError({
		message: "Invalid Craft base URL. Use the link URL from Craft Connect.",
	})

const invalidCraftCredentialsError = () =>
	new InvalidApiKeyError({
		message: "Invalid Craft API token or base URL",
	})

export const validateCraftBaseUrl = (rawBaseUrl: string) =>
	Effect.gen(function* () {
		const parsed = yield* Effect.try({
			try: () => new URL(rawBaseUrl),
			catch: () => invalidCraftBaseUrlError(),
		})

		const normalizedPath = parsed.pathname.replace(/\/+$/, "")
		const isValid =
			parsed.protocol === "https:" &&
			parsed.hostname.toLowerCase() === CRAFT_ALLOWED_HOST &&
			CRAFT_BASE_URL_PATH_PATTERN.test(normalizedPath) &&
			parsed.username.length === 0 &&
			parsed.password.length === 0 &&
			parsed.port.length === 0 &&
			parsed.search.length === 0 &&
			parsed.hash.length === 0

		if (!isValid) {
			return yield* invalidCraftBaseUrlError()
		}

		return `${parsed.origin}${normalizedPath}`
	})

type CraftConnectApiKeyError = CraftApiError | CraftNotFoundError | CraftRateLimitError

/** Rate limits, 5xx and transport failures are Craft being unavailable; other 4xx mean a bad key. */
export const mapCraftConnectApiKeyError = (
	error: CraftConnectApiKeyError,
): InvalidApiKeyError | IntegrationUnavailableError => {
	const unavailable = () =>
		new IntegrationUnavailableError({ message: "Craft API is temporarily unavailable" })
	return Match.value(error).pipe(
		Match.tagsExhaustive({
			CraftNotFoundError: () => invalidCraftCredentialsError(),
			CraftRateLimitError: () => unavailable(),
			CraftApiError: ({ status }) =>
				status !== undefined && status >= 400 && status < 500 && status !== 429
					? invalidCraftCredentialsError()
					: unavailable(),
		}),
	)
}

const craftConnectApiKeyErrorLogFields = (error: CraftConnectApiKeyError): Record<string, unknown> =>
	Match.value(error).pipe(
		Match.tagsExhaustive({
			CraftApiError: (error) => ({
				errorTag: error._tag,
				errorMessage: error.message,
				errorStatus: error.status ?? null,
			}),
			CraftNotFoundError: (error) => ({
				errorTag: error._tag,
				resourceType: error.resourceType,
				resourceId: error.resourceId,
			}),
			CraftRateLimitError: (error) => ({
				errorTag: error._tag,
				errorMessage: error.message,
				retryAfter: error.retryAfter ?? null,
			}),
		}),
	)

/**
 * Error codes for OAuth callback failures (used in redirect URL params)
 */
export type OAuthErrorCode =
	| "token_exchange_failed"
	| "account_info_failed"
	| "db_error"
	| "encryption_error"
	| "invalid_state"
	| "not_allowed"
	| "installation_in_use"
	| "installation_unchanged"

/** What a refused flow tells the person who came back. */
export const flowErrorCode = (
	error: ConnectFlowRefusedError | ObjectCallError,
): Extract<OAuthErrorCode, "db_error" | "invalid_state" | "not_allowed"> =>
	Match.value(error).pipe(
		Match.tagsExhaustive({
			ObjectCallError: () => "db_error" as const,
			ConnectFlowRefusedError: ({ reason }) =>
				reason === "not_allowed" ? ("not_allowed" as const) : ("invalid_state" as const),
		}),
	)

/**
 * Check if an error is retryable (network error, rate limit, or server error)
 */
const isRetryableError = (error: { message: string; cause?: unknown }): boolean => {
	const message = error.message.toLowerCase()
	if (message.includes("network error") || message.includes("timeout")) {
		return true
	}
	// Check for status code in cause
	const cause = error.cause as { status?: number } | undefined
	if (cause?.status) {
		return cause.status === 429 || cause.status >= 500
	}
	return false
}

/** The status and code a failed provider call carries, for its log line. */
const answerOf = (error: { readonly cause?: unknown }) => {
	const cause = error.cause as { readonly status?: unknown; readonly code?: unknown } | undefined
	return { status: cause?.status, code: cause?.code }
}

/**
 * Build redirect URL with connection status query params
 */
export const buildRedirectUrl = (
	returnTo: string,
	provider: string,
	status: "success" | "error",
	errorCode?: OAuthErrorCode,
): string => {
	const url = new URL(returnTo)
	url.searchParams.set("connection_status", status)
	url.searchParams.set("provider", provider)
	if (errorCode) {
		url.searchParams.set("error_code", errorCode)
	}
	return url.toString()
}

/**
 * OAuth session cookie name prefix - combined with provider for uniqueness
 */
const OAUTH_SESSION_COOKIE_PREFIX = "oauth_session_"

const decodeUriComponent = Option.liftThrowable(decodeURIComponent)

const getOAuthStateCandidates = (rawState: string): ReadonlyArray<string> => {
	const candidates: Array<string> = [rawState]
	let current = rawState
	for (let i = 0; i < 2; i++) {
		const decoded = decodeUriComponent(current)
		if (Option.isNone(decoded) || decoded.value === current) {
			break
		}
		candidates.push(decoded.value)
		current = decoded.value
	}
	return candidates
}

const decodeOAuthState = Schema.decodeUnknownOption(Schema.fromJsonString(OAuthState))

/**
 * Parse OAuth state from callback query param.
 * Supports raw JSON, single-encoded JSON, and legacy double-encoded JSON.
 */
export const parseOAuthStateParam = (rawState: string): Option.Option<typeof OAuthState.Type> =>
	Option.firstSomeOf(getOAuthStateCandidates(rawState).map((candidate) => decodeOAuthState(candidate)))

const makeOAuthSessionCookie = (
	name: string,
	value: string,
	options: {
		cookieDomain: string
		secure: boolean
	},
) =>
	Effect.try({
		try: () =>
			Cookies.makeCookieUnsafe(name, value, {
				domain: options.cookieDomain,
				path: "/",
				httpOnly: true,
				secure: options.secure,
				sameSite: "lax",
				maxAge: FLOW_MAX_AGE,
			}),
		catch: (error) =>
			InternalServerError.withCause({
				message: "Failed to create OAuth session cookie",
				cause: error,
			}),
	})

const expireOAuthSessionCookie = (name: string, options: { cookieDomain: string; secure: boolean }) =>
	HttpServerResponse.expireCookieUnsafe(name, {
		domain: options.cookieDomain,
		path: "/",
		httpOnly: true,
		secure: options.secure,
		sameSite: "lax",
	})

/**
 * A path in the web app (`/a/b?c`): rooted, and no `//` or `\\` a browser would read as another
 * host, so a caller-chosen `returnTo` never leaves the frontend's origin.
 */
export const isAppPath = (path: string): boolean =>
	path.startsWith("/") && !path.startsWith("//") && !path.includes("\\") && !/[\u0000-\u001f]/.test(path)

/**
 * Whether a callback may redirect to `url`: a page of the frontend itself. The callback's `state`
 * is not signed, so its `returnTo` is checked here, where it is followed, and not only where the
 * state is written.
 */
export const isFrontendUrl = (url: string, frontendUrl: string): boolean => {
	if (!URL.canParse(url) || !URL.canParse(frontendUrl)) return false
	return new URL(url).origin === new URL(frontendUrl).origin
}

/** This browser's session, by its cookie; none when it is signed out or the session lapsed. */
export const browserSession = Effect.gen(function* () {
	const request = yield* HttpServerRequest.HttpServerRequest
	const sessions = yield* HazelSession
	return yield* sessions.sessionFromCookie(request.headers, request.method).pipe(
		Effect.catchTags({
			InvalidBearerTokenError: () => Effect.succeedNone,
			SessionLoadError: (cause) =>
				Effect.fail(InternalServerError.withCause({ message: "Failed to load the session", cause })),
		}),
	)
})

/** Whether the browser's session is that of an active member of the organization. */
export const isMemberSession = (session: Option.Option<VerifiedSession>, orgId: OrganizationId) =>
	Option.match(session, {
		onNone: () => Effect.succeed(false),
		onSome: ({ user }) =>
			requireMember(orgId).pipe(
				Effect.provideService(CurrentUser.Context, user),
				Effect.as(true),
				Effect.catchTag("UnauthorizedError", () => Effect.succeed(false)),
			),
	})

/**
 * Initiate OAuth flow for a provider.
 * Sets a session cookie with context and redirects to the provider's OAuth consent page.
 */
const handleGetOAuthUrl = Effect.fn("integrations.getOAuthUrl")(function* (
	path: {
		orgId: OrganizationId
		provider: IntegrationConnection.IntegrationProvider
	},
	query: { level?: IntegrationConnection.ConnectionLevel; returnTo?: string },
) {
	const currentUser = yield* CurrentUser.Context
	const { orgId, provider } = path
	const level = query.level ?? "organization"

	yield* requireMember(orgId)

	// Get the OAuth provider from registry. Without its own app for a brokerable provider, a
	// customer install connects through the OAuth broker instead (`services/oauth-broker`).
	const registry = yield* OAuthProviderRegistry
	const providerResult = yield* registry.getProvider(provider).pipe(Effect.result)
	const broker =
		providerResult._tag === "Failure" &&
		providerResult.failure._tag === "ProviderNotConfiguredError" &&
		isBrokeredProvider(provider)
			? yield* loadBrokerClientConfig
			: Option.none()
	if (providerResult._tag === "Failure" && Option.isNone(broker)) {
		return yield* InternalServerError.withCause({
			message: `Provider not available: ${providerResult.failure._tag}`,
			cause: providerResult.failure,
		})
	}

	const frontendUrl = yield* Config.String("FRONTEND_URL")
	const cookieDomain = yield* Config.String("COOKIE_DOMAIN")

	// Get org slug for redirect URL (the directory's `org_index`)
	const orgOption = yield* (yield* Directory).org(orgId).pipe(
		Effect.mapError((error) =>
			InternalServerError.withCause({
				message: "Failed to fetch organization",
				cause: error,
			}),
		),
	)
	const org = yield* Effect.fromOption(
		orgOption,
		() =>
			new UnauthorizedError({
				message: "Organization not found",
				detail: `Could not find organization ${orgId}`,
			}),
	)

	// Determine environment from NODE_ENV config
	// Local dev uses "local" so production can redirect callbacks back to localhost
	const nodeEnv = yield* Config.String("NODE_ENV").pipe(Config.withDefault("production"))
	const environment = nodeEnv === "development" ? "local" : "production"
	const cookieSecure = nodeEnv !== "development"

	const returnTo =
		query.returnTo !== undefined && isAppPath(query.returnTo)
			? `${frontendUrl}${query.returnTo}`
			: level === "user"
				? `${frontendUrl}/${org.slug}/my-settings/linked-accounts`
				: `${frontendUrl}/${org.slug}/settings/integrations/${provider}`

	const session = yield* browserSession
	const flow = yield* callObject(StartConnectFlowCall, orgTarget(orgId), {
		provider,
		userId: currentUser.id,
		level,
		sessionId: Option.match(session, {
			onNone: () => null,
			onSome: ({ user, sessionId }) => (user.id === currentUser.id ? sessionId : null),
		}),
	}).pipe(
		Effect.catchTags({
			ConnectFlowRefusedError: ({ reason }) =>
				Effect.fail(
					new UnauthorizedError({
						message: "Only admins and owners can connect this for the organization",
						detail: reason,
					}),
				),
			ObjectCallError: (cause) =>
				Effect.fail(
					InternalServerError.withCause({ message: "The organization is unavailable", cause }),
				),
		}),
	)

	if (Option.isSome(broker)) {
		const brokerUrl = yield* brokerAuthorizationUrl(broker.value, provider, {
			organizationId: orgId,
			userId: currentUser.id,
			level,
			returnTo,
			flow: flow.id,
		}).pipe(
			Effect.catchTag("CryptoError", (cause) =>
				Effect.fail(
					InternalServerError.withCause({ message: "OAUTH_BROKER_PRIVATE_KEY cannot sign", cause }),
				),
			),
		)
		yield* Effect.logInfo("OAuth flow initiated through the broker", {
			event: "oauth_flow_initiated",
			provider,
			organizationId: orgId,
			userId: currentUser.id,
			level,
			brokered: true,
		})
		return yield* HttpServerResponse.json({ authorizationUrl: brokerUrl }).pipe(
			Effect.catchTag("HttpBodyError", (e) =>
				Effect.fail(
					InternalServerError.withCause({ message: "Failed to serialize response", cause: e }),
				),
			),
		)
	}
	if (providerResult._tag === "Failure") {
		return yield* InternalServerError.withCause({
			message: `Provider not available: ${providerResult.failure._tag}`,
			cause: providerResult.failure,
		})
	}
	const oauthProvider = providerResult.success

	// Keep state as raw JSON; URLSearchParams will apply encoding.
	const stateData: typeof OAuthState.Type = { id: flow.id, organizationId: orgId, returnTo, environment }
	const state = JSON.stringify(stateData)

	// Build authorization URL using the provider
	const authorizationUrl = yield* oauthProvider.buildAuthorizationUrl(state, level)

	yield* Effect.logInfo("OAuth flow initiated", {
		event: "oauth_flow_initiated",
		provider,
		organizationId: orgId,
		userId: currentUser.id,
		level,
	})

	// The state again, for GitHub, which drops the parameter for an app that is already installed
	// (`setup_action=update`).
	const sessionCookieName = `${OAUTH_SESSION_COOKIE_PREFIX}${provider}`

	const sessionCookie = yield* makeOAuthSessionCookie(sessionCookieName, encodeURIComponent(state), {
		cookieDomain,
		secure: cookieSecure,
	})

	// Return JSON response with authorization URL and session cookie
	return yield* HttpServerResponse.json(
		{ authorizationUrl: authorizationUrl.toString() },
		{
			cookies: Cookies.fromIterable([sessionCookie]),
		},
	).pipe(
		Effect.catchTag("HttpBodyError", (e) =>
			Effect.fail(InternalServerError.withCause({ message: "Failed to serialize response", cause: e })),
		),
	)
})

/**
 * Handle OAuth callback from provider.
 * Exchanges authorization code for tokens and stores the connection.
 *
 * For GitHub App: Receives `installation_id` instead of `code`.
 * For standard OAuth: Receives `code` authorization code.
 *
 * It finishes only a flow the organization recorded, named by the `state` (or for GitHub, which may
 * drop it, by the cookie), in the session of the person who started it. A callback GitHub starts
 * itself (`setup_action=update`) connects nothing: it leads a member back to their settings.
 */
const handleOAuthCallback = Effect.fn("integrations.oauthCallback")(function* (
	path: { provider: IntegrationConnection.IntegrationProvider },
	query: {
		code?: string
		state?: string
		guild_id?: string
		permissions?: string
		installation_id?: string
		setup_action?: string
	},
) {
	const { provider } = path
	const { code, state: encodedState, installation_id, setup_action, guild_id, permissions } = query

	// The OAuth broker's own flows come back through this same redirect URI (Hazel's apps have
	// one registered, and a GitHub App only one setup URL); their state says so.
	if (isBrokerState(encodedState) && isBrokeredProvider(provider)) {
		return yield* handleBrokerProviderCallback(provider, {
			state: encodedState,
			code,
			installationId: installation_id,
		})
	}

	// Get request to read cookies
	const request = yield* HttpServerRequest.HttpServerRequest
	const sessionCookieName = `${OAUTH_SESSION_COOKIE_PREFIX}${provider}`
	const sessionCookie = request.cookies[sessionCookieName]
	const cookieDomain = yield* Config.String("COOKIE_DOMAIN")
	const nodeEnv = yield* Config.String("NODE_ENV").pipe(Config.withDefault("production"))
	const cookieSecure = nodeEnv !== "development"
	const appUrl = yield* Config.String("FRONTEND_URL")

	yield* Effect.logInfo("OAuth callback received", {
		event: "integration_callback_start",
		provider,
		hasState: !!encodedState,
		hasSessionCookie: !!sessionCookie,
		hasInstallationId: !!installation_id,
		hasCode: !!code,
		hasGuildId: !!guild_id,
		setupAction: setup_action,
	})

	// Helper to build redirect with cookie clearing
	const buildRedirectWithCookieClear = (url: string) =>
		HttpServerResponse.redirect(url, { status: 302 }).pipe(
			expireOAuthSessionCookie(sessionCookieName, { cookieDomain, secure: cookieSecure }),
		)

	const stateSource = encodedState ? "url" : "cookie"
	const rawState = encodedState || (provider === "github" ? sessionCookie : undefined)
	const parsed = rawState === undefined ? Option.none() : parseOAuthStateParam(rawState)

	// Saved in GitHub's own settings: back to the settings of the installation's org, for its members.
	if (Option.isNone(parsed) && installation_id && setup_action === "update") {
		const directory = yield* Directory
		const frontendUrl = yield* Config.String("FRONTEND_URL")

		yield* Effect.logInfo("GitHub update callback - looking up by installation ID", {
			event: "integration_callback_installation_lookup",
			installationId: installation_id,
		})

		// The installation's org, from the directory's `integration_index`.
		const indexed = yield* directory
			.integration("github", installation_id)
			.pipe(
				Effect.catchTag("DatabaseError", (error) =>
					Effect.logWarning(
						"GitHub update callback: installation lookup failed",
						Cause.fail(error),
					).pipe(Effect.as(Option.none())),
				),
			)

		if (Option.isNone(indexed)) {
			yield* Effect.logWarning("GitHub update callback for unknown installation", {
				event: "integration_callback_update_unknown",
				installationId: installation_id,
			})
			return buildRedirectWithCookieClear(frontendUrl)
		}

		const connection = indexed.value
		if (!(yield* isMemberSession(yield* browserSession, connection.organizationId))) {
			return buildRedirectWithCookieClear(frontendUrl)
		}

		// The redirect below still works without the slug; don't fail the callback over it.
		const orgOption = yield* directory
			.org(connection.organizationId)
			.pipe(
				Effect.catchTag("DatabaseError", (error) =>
					Effect.logWarning(
						"GitHub update callback: organization lookup failed",
						Cause.fail(error),
					).pipe(Effect.as(Option.none())),
				),
			)

		if (Option.isNone(orgOption)) {
			yield* Effect.logWarning("GitHub update callback: organization not found", {
				event: "integration_callback_update_org_not_found",
				organizationId: connection.organizationId,
			})
			return buildRedirectWithCookieClear(frontendUrl)
		}

		const org = orgOption.value

		yield* Effect.logInfo("GitHub update callback processed (installation lookup)", {
			event: "integration_callback_update_success",
			installationId: installation_id,
			organizationId: connection.organizationId,
		})

		// Redirect to the organization's GitHub integration settings with success status
		return buildRedirectWithCookieClear(
			buildRedirectUrl(`${frontendUrl}/${org.slug}/settings/integrations/github`, provider, "success"),
		)
	}

	if (Option.isNone(parsed)) {
		yield* Effect.logWarning("OAuth callback without a readable state", {
			event: "integration_callback_missing_state",
			provider,
			hasSessionCookie: !!sessionCookie,
		})
		return invalidConnectLinkPage
	}
	const state = parsed.value
	const { organizationId } = state

	// Anywhere but the frontend falls back to its root.
	const returnTo = isFrontendUrl(state.returnTo, appUrl) ? state.returnTo : appUrl

	// Helper to redirect with error (clears session cookie)
	const redirectWithError = (errorCode: OAuthErrorCode) =>
		buildRedirectWithCookieClear(buildRedirectUrl(returnTo, provider, "error", errorCode))

	// Check if we need to redirect to local environment
	// This happens when production receives a callback for a local dev flow
	const isProduction = nodeEnv !== "development"

	if (isProduction && state.environment === "local") {
		yield* Effect.logDebug("OAuth callback redirecting to local environment", {
			event: "integration_callback_local_redirect",
			provider,
			stateSource,
		})
		// Redirect to localhost with all params preserved
		const localUrl = new URL(`http://localhost:3003/integrations/${provider}/callback`)
		if (installation_id) localUrl.searchParams.set("installation_id", installation_id)
		if (code) localUrl.searchParams.set("code", code)

		// Always pass normalized JSON state so local callback parsing is consistent.
		localUrl.searchParams.set("state", JSON.stringify(state))

		// Clear the cookie since we're forwarding to local
		return buildRedirectWithCookieClear(localUrl.toString())
	}

	const logRefusal = (reason: string) =>
		Effect.logWarning("OAuth callback refused", {
			event: "integration_callback_refused",
			provider,
			stateSource,
			organizationId,
			reason,
		})
	const refuse = (reason: string, errorCode: OAuthErrorCode = "invalid_state") =>
		logRefusal(reason).pipe(Effect.as(redirectWithError(errorCode)))

	const session = yield* browserSession
	if (Option.isNone(session) || !(yield* isMemberSession(session, organizationId))) {
		yield* logRefusal(Option.isNone(session) ? "signed_out" : "not_a_member")
		return signInToConnectPage(appUrl)
	}
	const userId = session.value.user.id
	const flow = yield* callObject(FinishConnectFlowCall, orgTarget(organizationId), {
		id: state.id ?? "",
		provider,
		userId,
		sessionId: session.value.sessionId,
	}).pipe(Effect.result)
	if (flow._tag === "Failure") {
		const error = flow.failure
		return yield* refuse(
			error._tag === "ConnectFlowRefusedError" ? error.reason : error.message,
			flowErrorCode(error),
		)
	}
	const { level, startedAt } = flow.success

	// Get the OAuth provider from registry
	const registry = yield* OAuthProviderRegistry
	const oauthProvider = yield* registry.getProvider(provider).pipe(
		Effect.tapError((error) =>
			Effect.logError("OAuth provider not available", {
				event: "integration_callback_provider_unavailable",
				provider,
				error: error._tag,
			}),
		),
		Effect.mapError(
			(error) =>
				new InvalidOAuthStateError({
					message: `Provider not available: ${error._tag}`,
				}),
		),
	)

	// GitHub sends an `installation_id`, which stands for the code (the provider handles this).
	const isGitHubAppCallback = provider === "github"
	const authCode = isGitHubAppCallback ? installation_id : code
	if (!authCode) return yield* refuse("no_code")
	if (isGitHubAppCallback) {
		const claim = yield* claimGitHubInstallation({ organizationId }, authCode, startedAt)
		if (claim === "held") return yield* refuse(claim, "installation_in_use")
		if (claim === "not_changed_during_flow") return yield* refuse(claim, "installation_unchanged")
		if (claim !== "ok") return yield* refuse(claim)
	}

	// Exchange code for tokens using the provider (with retry for transient failures)
	yield* Effect.logDebug("OAuth token exchange starting", {
		event: "integration_token_exchange_attempt",
		provider,
		isGitHubApp: isGitHubAppCallback,
	})

	const tokensResult = yield* oauthProvider.exchangeCodeForTokens(authCode).pipe(
		Effect.retry({
			schedule: oauthRetrySchedule,
			while: isRetryableError,
		}),
		Effect.result,
	)

	if (tokensResult._tag === "Failure") {
		const error = tokensResult.failure
		yield* Effect.logError("OAuth token exchange failed", {
			event: "integration_token_exchange_failed",
			provider,
			error: error.message,
			...answerOf(error),
			isGitHubApp: isGitHubAppCallback,
		})
		return redirectWithError("token_exchange_failed")
	}

	const tokens = tokensResult.success
	yield* Effect.logInfo("OAuth token exchange succeeded", {
		event: "integration_token_exchange_success",
		provider,
		hasRefreshToken: !!tokens.refreshToken,
		expiresAt: tokens.expiresAt?.toISOString(),
	})

	// For GitHub App, store the installation ID for token regeneration
	const metadata = isGitHubAppCallback
		? { installationId: installation_id }
		: provider === "discord" && level === "organization"
			? {
					guildId: guild_id ?? null,
					permissions: permissions ?? null,
				}
			: null

	const outcome = yield* completeConnection({
		provider,
		organizationId,
		userId,
		level,
		tokens,
		getAccountInfo: (accessToken) => oauthProvider.getAccountInfo(accessToken),
		metadata,
		audit: { isGitHubApp: isGitHubAppCallback, stateSource },
	})
	if (outcome._tag === "Failed") return redirectWithError(outcome.code)

	// Redirect back to the settings page with success status (clears session cookie)
	const successUrl = buildRedirectUrl(returnTo, provider, "success")
	yield* Effect.logDebug("OAuth callback redirecting with success", {
		event: "integration_callback_redirect",
		provider,
		status: "success",
		stateSource,
		redirectUrl: successUrl,
	})

	return buildRedirectWithCookieClear(successUrl)
})

export type ConnectionOutcome =
	| { readonly _tag: "Connected"; readonly connectionId: IntegrationConnectionId }
	| { readonly _tag: "Failed"; readonly code: OAuthErrorCode }

/**
 * Saves a connection from fresh tokens: the account behind them, the workspace install of a
 * chat-sync provider, then the connection and its tokens in the org's `OrgObject`. The install's
 * own callback and a brokered one (`routes/oauth-broker.http.ts`) both end here.
 */
export const completeConnection = Effect.fn("integrations.completeConnection")(function* (input: {
	readonly provider: IntegrationConnection.IntegrationProvider
	readonly organizationId: OrganizationId
	readonly userId: UserId
	readonly level: IntegrationConnection.ConnectionLevel
	readonly tokens: OAuthTokens
	readonly getAccountInfo: (accessToken: string) => Effect.Effect<OAuthAccountInfo, AccountInfoError>
	readonly metadata: Record<string, unknown> | null
	readonly audit?: Record<string, unknown>
}) {
	const { provider, organizationId, userId, level, tokens } = input
	const failed = (code: OAuthErrorCode): ConnectionOutcome => ({ _tag: "Failed", code })

	yield* Effect.logDebug("OAuth account info fetch starting", {
		event: "integration_account_info_attempt",
		provider,
	})

	const accountInfoResult = yield* input.getAccountInfo(tokens.accessToken).pipe(
		Effect.retry({
			schedule: oauthRetrySchedule,
			while: isRetryableError,
		}),
		Effect.result,
	)

	if (accountInfoResult._tag === "Failure") {
		const error = accountInfoResult.failure
		yield* Effect.logError("OAuth account info fetch failed", {
			event: "integration_account_info_failed",
			provider,
			error: error.message,
			...answerOf(error),
		})
		return failed("account_info_failed")
	}

	const accountInfo = accountInfoResult.success
	yield* Effect.logDebug("OAuth account info fetch succeeded", {
		event: "integration_account_info_success",
		provider,
		externalAccountId: accountInfo.externalAccountId,
	})

	const installsPerWorkspace =
		level === "organization" &&
		isChatSyncProviderId(provider) &&
		chatSyncProviders[provider].workspaceIsInstall

	// A per-workspace install must have granted the bot: an authorize URL stripped of its bot
	// scopes answers with a user token only, which is no install.
	if (installsPerWorkspace && tokens.tokenType !== "bot") {
		return failed("token_exchange_failed")
	}

	// A provider that installs Hazel per workspace: its bot token is the workspace's, for every
	// org synced with it (`chat_sync_installations`). Saved before the connection: an install
	// without a connection is harmless, a connection without its install syncs nothing.
	if (installsPerWorkspace) {
		const saved = yield* Effect.flatMap(ChatSyncInstallations, (installations) =>
			installations.save({
				provider,
				externalWorkspaceId: accountInfo.externalAccountId,
				externalWorkspaceName: accountInfo.externalAccountName,
				token: Redacted.make(tokens.accessToken),
				scope: tokens.scope ?? null,
				installedBy: userId,
			}),
		).pipe(Effect.result)
		if (saved._tag === "Failure") {
			yield* Effect.logError("Chat sync install save failed", {
				event: "integration_install_save_failed",
				provider,
				error: String(saved.failure),
			})
			return failed("db_error")
		}
	}

	// Save the connection, its tokens and the org's integration bot in the org's `OrgObject`, which
	// also reserves a GitHub installation: of two organizations finishing at once, one gets it.
	const connectResult = yield* callObject(ConnectIntegrationCall, orgTarget(organizationId), {
		provider,
		userId: level === "user" ? userId : null,
		connectedBy: userId,
		externalAccountId: accountInfo.externalAccountId,
		externalAccountName: accountInfo.externalAccountName,
		settings: null,
		metadata: input.metadata,
		tokens: {
			accessToken: tokens.accessToken,
			refreshToken: tokens.refreshToken ?? null,
			expiresAt: tokens.expiresAt ?? null,
			scope: tokens.scope ?? null,
		},
	}).pipe(Effect.result)

	if (connectResult._tag === "Failure") {
		const error = connectResult.failure
		yield* Effect.logError("OAuth connection save failed", {
			event: "integration_connect_failed",
			provider,
			error: error.message,
		})
		return failed(error._tag === "IntegrationConnectFailedError" ? error.stage : "db_error")
	}

	yield* Effect.logInfo("AUDIT: Integration connected", {
		event: "integration_connected",
		provider,
		organizationId,
		userId,
		level,
		externalAccountId: accountInfo.externalAccountId,
		connectionId: connectResult.success.connectionId,
		botInstalled: connectResult.success.botInstalled,
		...input.audit,
	})

	return { _tag: "Connected", connectionId: connectResult.success.connectionId } satisfies ConnectionOutcome
})

const notAllowed = (action: "connect" | "disconnect") =>
	new UnauthorizedError({
		message: `Only admins and owners can ${action} this for the organization`,
		detail: "not_allowed",
	})

/** The caller is a member, and for the organization's own connection its admin or owner. */
const requireConnector = Effect.fn("integrations.requireConnector")(function* (
	action: "connect" | "disconnect",
	orgId: OrganizationId,
	provider: IntegrationConnection.IntegrationProvider,
	level: IntegrationConnection.ConnectionLevel,
) {
	yield* requireMember(orgId)
	if (isPersonalConnection(provider, level)) return
	const { id: userId } = yield* CurrentUser.Context
	if (!(yield* callObject(IsOrgAdminCall, orgTarget(orgId), { userId }))) return yield* notAllowed(action)
})

/**
 * Connect an integration using an API key (non-OAuth providers like Craft).
 * Validates the token by calling the provider's API, then stores the connection.
 */
const handleConnectApiKey = Effect.fn("integrations.connectApiKey")(function* (
	path: {
		orgId: OrganizationId
		provider: IntegrationConnection.IntegrationProvider
	},
	payload: { token: string; baseUrl: string },
) {
	const currentUser = yield* CurrentUser.Context
	const { orgId, provider } = path
	const { token, baseUrl } = payload

	yield* requireConnector("connect", orgId, provider, "organization")

	// Validate credentials by calling the provider's API
	let externalAccountName: string | null = null
	let validatedBaseUrl = baseUrl

	if (provider === "craft") {
		validatedBaseUrl = yield* validateCraftBaseUrl(baseUrl)
		const parsedBaseUrl = new URL(validatedBaseUrl)
		const craftApiClient = yield* CraftApiClient
		const spaceInfo = yield* craftApiClient.getSpaceInfo(validatedBaseUrl, token).pipe(
			Effect.catchTags({
				CraftApiError: (error: CraftApiError) =>
					Effect.logWarning("Craft API key validation failed", {
						event: "craft_api_key_validation_failed",
						provider,
						organizationId: orgId,
						baseUrlHost: parsedBaseUrl.hostname,
						baseUrlPath: parsedBaseUrl.pathname,
						...craftConnectApiKeyErrorLogFields(error),
					}).pipe(Effect.andThen(Effect.fail(mapCraftConnectApiKeyError(error)))),
				CraftNotFoundError: (error: CraftNotFoundError) =>
					Effect.logWarning("Craft API key validation failed", {
						event: "craft_api_key_validation_failed",
						provider,
						organizationId: orgId,
						baseUrlHost: parsedBaseUrl.hostname,
						baseUrlPath: parsedBaseUrl.pathname,
						...craftConnectApiKeyErrorLogFields(error),
					}).pipe(Effect.andThen(Effect.fail(mapCraftConnectApiKeyError(error)))),
				CraftRateLimitError: (error: CraftRateLimitError) =>
					Effect.logWarning("Craft API key validation failed", {
						event: "craft_api_key_validation_failed",
						provider,
						organizationId: orgId,
						baseUrlHost: parsedBaseUrl.hostname,
						baseUrlPath: parsedBaseUrl.pathname,
						...craftConnectApiKeyErrorLogFields(error),
					}).pipe(Effect.andThen(Effect.fail(mapCraftConnectApiKeyError(error)))),
			}),
		)
		externalAccountName = spaceInfo.name ?? "Craft Space"
	} else {
		return yield* new UnsupportedProviderError({ provider })
	}

	// Save the connection (settings carry the base URL) and the API key in the org's object.
	const connected = yield* callObject(ConnectIntegrationCall, orgTarget(orgId), {
		provider,
		userId: null,
		connectedBy: currentUser.id,
		externalAccountId: null,
		externalAccountName,
		settings: { baseUrl: validatedBaseUrl },
		metadata: null,
		tokens: { accessToken: token, refreshToken: null, expiresAt: null, scope: null },
	})

	yield* Effect.logInfo("AUDIT: Integration connected via API key", {
		event: "integration_api_key_connected",
		provider,
		organizationId: orgId,
		userId: currentUser.id,
		level: "organization",
		connectionId: connected.connectionId,
	})

	return new ConnectApiKeyResponse({
		connected: true,
		provider,
		externalAccountName,
	})
})

const toDateTime = (value: Date | DateTime.Utc) =>
	DateTime.isDateTime(value) ? value : DateTime.fromDateUnsafe(value)

/**
 * Get connection status for a provider.
 */
const handleGetConnectionStatus = Effect.fn("integrations.getConnectionStatus")(function* (
	path: {
		orgId: OrganizationId
		provider: IntegrationConnection.IntegrationProvider
	},
	query: { level?: IntegrationConnection.ConnectionLevel },
) {
	const { orgId, provider } = path
	const currentUser = yield* CurrentUser.Context
	const level = query.level ?? "organization"
	// A T3 Code link is a member's own, with its own routes (`./t3code.http.ts`).
	if (provider === "t3code") return yield* new UnsupportedProviderError({ provider })

	yield* requireMember(orgId)

	const connectionOption = Option.fromNullishOr(
		yield* callObject(IntegrationConnectionCall, orgTarget(orgId), {
			provider,
			userId: level === "user" ? currentUser.id : null,
		}),
	)

	if (Option.isNone(connectionOption)) {
		return new ConnectionStatusResponse({
			connected: false,
			provider,
			externalAccountName: null,
			status: null,
			connectedAt: null,
			lastUsedAt: null,
		})
	}

	const connection = connectionOption.value
	return new ConnectionStatusResponse({
		connected: connection.status === "active",
		provider,
		externalAccountName: connection.externalAccountName,
		status: connection.status,
		connectedAt: connection.createdAt ? toDateTime(connection.createdAt) : null,
		lastUsedAt: connection.lastUsedAt ? toDateTime(connection.lastUsedAt) : null,
	})
})

/**
 * Disconnect an integration and revoke tokens.
 */
const handleDisconnect = Effect.fn("integrations.disconnect")(function* (
	path: {
		orgId: OrganizationId
		provider: IntegrationConnection.IntegrationProvider
	},
	query: { level?: IntegrationConnection.ConnectionLevel },
) {
	const { orgId, provider } = path
	const currentUser = yield* CurrentUser.Context
	const level = query.level ?? "organization"
	// A T3 Code link is a member's own, with its own routes (`./t3code.http.ts`).
	if (provider === "t3code") return yield* new UnsupportedProviderError({ provider })

	yield* requireConnector("disconnect", orgId, provider, level)

	// Tokens, the connection and (for a user link) re-attribution, in the org's object.
	const connection = yield* callObject(DisconnectIntegrationCall, orgTarget(orgId), {
		provider,
		userId: level === "user" ? currentUser.id : null,
	})

	yield* Effect.logInfo("AUDIT: Integration disconnected", {
		event: "integration_disconnected",
		provider,
		organizationId: orgId,
		level,
		userId: level === "user" ? currentUser.id : null,
		connectionId: connection.id,
		externalAccountId: connection.externalAccountId,
	})
})

const objectErrors = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
	effect.pipe(
		Effect.catchTags({
			ObjectCallError: (error: unknown) =>
				Effect.fail(
					InternalServerError.withCause({
						message: "The organization is unavailable",
						cause: error,
					}),
				),
		}),
	)

export const HttpIntegrationLive = HttpApiBuilder.group(HazelApi, "integrations", (handlers) =>
	handlers
		.handle("getOAuthUrl", ({ params, query }) =>
			handleGetOAuthUrl(params, query).pipe(
				Effect.catchTag("ConfigError", (err) =>
					Effect.fail(
						InternalServerError.withCause({ message: "Missing configuration", cause: err }),
					),
				),
			),
		)
		.handle("oauthCallback", ({ params, query }) =>
			handleOAuthCallback(params, query).pipe(
				Effect.catchTag("ConfigError", (err) =>
					Effect.fail(
						InternalServerError.withCause({ message: "Missing configuration", cause: err }),
					),
				),
			),
		)
		.handle("connectApiKey", ({ params, payload }) =>
			handleConnectApiKey(params, payload).pipe(
				objectErrors,
				Effect.catchTag("IntegrationConnectFailedError", (error) =>
					Effect.fail(
						error.stage === "not_allowed"
							? notAllowed("connect")
							: InternalServerError.withCause({
									message: "Failed to save the connection",
									cause: error,
								}),
					),
				),
			),
		)
		.handle("getConnectionStatus", ({ params, query }) =>
			handleGetConnectionStatus(params, query).pipe(objectErrors),
		)
		.handle("disconnect", ({ params, query }) => handleDisconnect(params, query).pipe(objectErrors)),
).pipe(Layer.provide(CraftApiClient.layer))
