/**
 * Apple Push Notification service: one HTTP/2 request per device (`POST /3/device/<token>`),
 * authenticated with a provider token, an ES256 JWT signed with the team's `.p8` key. Called by
 * the `UserObject` from its outbox (`worker/objects/user/push.ts`).
 *
 * Config (all optional; any one unset disables push, logged once per isolate):
 * - `APNS_KEY_ID`: the key's id (the JWT's `kid`).
 * - `APNS_TEAM_ID`: the Apple developer team (the JWT's `iss`).
 * - `APNS_PRIVATE_KEY`: the `.p8` key, as PEM or as its base64 PKCS#8 body.
 *
 * APNs refuses a provider token refreshed more than once per 20 minutes and one older than an
 * hour, so each isolate signs one per key and reuses it for `PROVIDER_TOKEN_TTL_MS`.
 *
 * Local workerd has no HTTP/2 to APNs: there the request fails as `ApnsRequestError`.
 */
import { Clock, Config, Context, Effect, Layer, Option, Redacted, Schema } from "effect"
import { Base64Url } from "effect/encoding"
import { HttpClient, HttpClientRequest } from "effect/http"

export type ApnsEnvironment = "development" | "production"

export const APNS_HOSTS = {
	production: "https://api.push.apple.com",
	development: "https://api.sandbox.push.apple.com",
} satisfies Record<ApnsEnvironment, string>

/** One request, answer read: well under the outbox's 10 s delivery timeout. */
export const APNS_REQUEST_TIMEOUT_MS = 8_000

/** How long a signed provider token is reused. */
export const PROVIDER_TOKEN_TTL_MS = 50 * 60 * 1000

/**
 * The notification category of a push about a message: the app registers its actions (Reply, Mark
 * as read) under this identifier (`apps/ios/Shared/PushNotifications.swift`).
 */
export const APNS_MESSAGE_CATEGORY = "MESSAGE"

/**
 * The category of a push that rings for a DM call (`worker/objects/user/call-ring.ts`): the app
 * plays its ringtone (`APNS_RING_SOUND`) and shows it over Focus as time-sensitive.
 */
export const APNS_CALL_CATEGORY = "CALL"
export type ApnsCategory = typeof APNS_MESSAGE_CATEGORY | typeof APNS_CALL_CATEGORY

/** The ringtone the iOS app bundles (`apps/ios/Hazel/Sounds/ring.caf`); a missing file plays the default. */
export const APNS_RING_SOUND = "ring.caf"

/** The JSON body APNs delivers to the app. */
export interface ApnsPayload {
	readonly aps: {
		readonly alert: { readonly title: string; readonly body: string }
		/** `default`, or a sound file the app bundles (`APNS_RING_SOUND`). */
		readonly sound: "default" | typeof APNS_RING_SOUND
		/** Absent leaves the app's badge as it is (a call is not unread). */
		readonly badge?: number
		/** A call shows through Focus; other pushes are `active`, the default. */
		readonly "interruption-level"?: "time-sensitive"
		readonly "thread-id": string
		/** Set when the app's notification service changes the push before it shows (the sender). */
		readonly "mutable-content"?: 1
		/** The actions the push offers (a message's Reply and Mark as read). */
		readonly category?: ApnsCategory
	}
	readonly hazel: {
		readonly path?: string
		readonly channelId: string
		/** The notification the push is about; absent for a call, which has none. */
		readonly notificationId?: string
		/** What the push is: absent is a notification, `call` a DM call ringing. */
		readonly kind?: "call"
		/** The message the push is about, and its organization: what the push's actions act on. */
		readonly messageId?: string
		readonly organizationId?: string
		/** Who sent the message (`worker/objects/user/push.ts`). */
		readonly sender?: { readonly id: string; readonly name: string; readonly avatarUrl?: string }
		/** The group conversation's name; absent for a 1:1 DM. */
		readonly conversation?: string
	}
}

/**
 * The body of a VoIP (PushKit) push: a DM call ringing CallKit's incoming-call screen, or that ring
 * cancelled. `aps` is empty: the app reports the call itself (`worker/objects/user/call-ring.ts`).
 * `startedAt` (epoch ms) matches a cancel to its ring.
 */
export interface ApnsVoipPayload {
	readonly aps: Record<string, never>
	readonly hazel:
		| {
				readonly kind: "call"
				readonly channelId: string
				readonly startedAt: number
				/** Who the phone shows as calling. */
				readonly title: string
				readonly body: string
				readonly path?: string
				readonly conversation?: string
				readonly sender?: { readonly id: string; readonly name: string; readonly avatarUrl?: string }
		  }
		| {
				readonly kind: "callEnded"
				readonly channelId: string
				readonly startedAt: number
				readonly reason: "ended" | "answered"
		  }
}

/** `alert`: a notification shown by iOS. `voip`: a PushKit push to the app's VoIP token, for CallKit. */
export type ApnsPushType = "alert" | "voip"

export interface ApnsNotification {
	readonly environment: ApnsEnvironment
	readonly token: string
	/** Absent is `alert`. A `voip` push goes to the VoIP token, topic `<bundleId>.voip`. */
	readonly pushType?: ApnsPushType
	/** The app's bundle id (`<bundleId>.voip` for a VoIP push). */
	readonly topic: string
	/** Epoch seconds after which APNs stops trying. */
	readonly expiration: number
	/** Copies with one collapse id show as one on the phone (a retried send). */
	readonly collapseId: string
	readonly payload: ApnsPayload | ApnsVoipPayload
}

/** APNs's answer: the status and, on a failure, its `reason`. */
export interface ApnsResult {
	readonly status: number
	readonly reason: string | null
}

/**
 * APNs was not reached (network, no HTTP/2, a timeout). No cause: the HTTP client's errors carry
 * the URL, which names the device token, and this ends up in logs and the outbox's `last_error`.
 */
export class ApnsRequestError extends Schema.TaggedError<
	ApnsRequestError,
	{ readonly brand: unique symbol }
>()("ApnsRequestError", {
	message: Schema.String,
}) {}

/** APNs answered with a failure worth retrying (429, 5xx, a stale provider token). */
export class ApnsRetryableError extends Schema.TaggedError<
	ApnsRetryableError,
	{ readonly brand: unique symbol }
>()("ApnsRetryableError", {
	status: Schema.Finite,
	reason: Schema.NullOr(Schema.String),
}) {}

export interface ApnsSender {
	/** False when the `APNS_*` config is missing or the key does not import. */
	readonly enabled: boolean
	/** One push. On `ExpiredProviderToken` the next send signs a new provider token. */
	readonly send: (notification: ApnsNotification) => Effect.Effect<ApnsResult, ApnsRequestError>
}

// PROVIDER TOKEN

const encoder = new TextEncoder()

const base64UrlJson = (value: unknown) => Base64Url.encode(JSON.stringify(value))

/** The `.p8` key's PKCS#8 bytes, from PEM (escaped newlines too) or the bare base64 body. */
export const pkcs8Of = (key: string): Uint8Array<ArrayBuffer> => {
	const body = key
		.replace(/\\n/g, "\n")
		.replace(/-----(BEGIN|END) [A-Z ]+-----/g, "")
		.replace(/\s+/g, "")
	return Uint8Array.from(atob(body), (char) => char.charCodeAt(0))
}

export const importApnsKey = (key: string): Promise<CryptoKey> =>
	crypto.subtle.importKey("pkcs8", pkcs8Of(key), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"])

/**
 * The provider token: `{alg: ES256, kid}.{iss, iat}`, signed. WebCrypto's ECDSA signature is
 * already the raw `r || s` JWS wants.
 */
export const signProviderToken = async (input: {
	readonly key: CryptoKey
	readonly keyId: string
	readonly teamId: string
	readonly nowMs: number
}): Promise<string> => {
	const signingInput = `${base64UrlJson({ alg: "ES256", kid: input.keyId })}.${base64UrlJson({
		iss: input.teamId,
		iat: Math.floor(input.nowMs / 1000),
	})}`
	const signature = await crypto.subtle.sign(
		{ name: "ECDSA", hash: "SHA-256" },
		input.key,
		encoder.encode(signingInput),
	)
	return `${signingInput}.${Base64Url.encode(new Uint8Array(signature))}`
}

/** Signed tokens by `teamId.keyId`, shared by every object in the isolate. */
const providerTokens = new Map<string, { readonly token: string; readonly issuedAtMs: number }>()

let loggedDisabled = false

const ReasonBody = Schema.fromJsonString(Schema.Struct({ reason: Schema.optional(Schema.String) }))

const disabled: ApnsSender = {
	enabled: false,
	send: () => Effect.fail(new ApnsRequestError({ message: "APNs is not configured" })),
}

export class ApnsClient extends Context.Service<ApnsClient, ApnsSender>()("@hazel/backend/ApnsClient") {
	/** APNs over the ambient `HttpClient`; the `APNS_*` config is read once. */
	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			const client = yield* HttpClient.HttpClient
			const config = yield* Effect.all({
				keyId: Config.option(Config.String("APNS_KEY_ID")),
				teamId: Config.option(Config.String("APNS_TEAM_ID")),
				privateKey: Config.option(Config.Redacted("APNS_PRIVATE_KEY")),
			}).pipe(
				Effect.catchTag("ConfigError", () =>
					Effect.succeed({
						keyId: Option.none(),
						teamId: Option.none(),
						privateKey: Option.none(),
					}),
				),
			)
			if (
				Option.isNone(config.keyId) ||
				Option.isNone(config.teamId) ||
				Option.isNone(config.privateKey)
			) {
				if (!loggedDisabled) {
					loggedDisabled = true
					yield* Effect.logInfo(
						"APNS_KEY_ID, APNS_TEAM_ID or APNS_PRIVATE_KEY is not set; push is off",
					)
				}
				return disabled
			}
			const keyId = config.keyId.value.trim()
			const teamId = config.teamId.value.trim()
			const rawKey = Redacted.value(config.privateKey.value)
			const key = yield* Effect.tryPromise({
				try: () => importApnsKey(rawKey),
				catch: () =>
					new ApnsRequestError({ message: "APNS_PRIVATE_KEY does not import; push is off" }),
			}).pipe(
				Effect.catchTag("ApnsRequestError", (error) =>
					Effect.logError(error.message).pipe(Effect.as(undefined)),
				),
			)
			if (key === undefined) return disabled
			const cacheKey = `${teamId}.${keyId}`

			const providerToken = Effect.gen(function* () {
				const nowMs = yield* Clock.currentTimeMillis
				const cached = providerTokens.get(cacheKey)
				if (cached !== undefined && nowMs - cached.issuedAtMs < PROVIDER_TOKEN_TTL_MS)
					return cached.token
				const token = yield* Effect.tryPromise({
					try: () => signProviderToken({ key, keyId, teamId, nowMs }),
					catch: () => new ApnsRequestError({ message: "Could not sign the provider token" }),
				})
				providerTokens.set(cacheKey, { token, issuedAtMs: nowMs })
				return token
			})

			const send = Effect.fn("ApnsClient.send")(function* (notification: ApnsNotification) {
				// The peer by name (the service map's edge); the URL, which holds the token, is never recorded.
				yield* Effect.annotateCurrentSpan({
					"apns.environment": notification.environment,
					"apns.push_type": notification.pushType ?? "alert",
					"peer.service": "apns",
					"server.address": new URL(APNS_HOSTS[notification.environment]).host,
				})
				const token = yield* providerToken
				const request = HttpClientRequest.post(
					`${APNS_HOSTS[notification.environment]}/3/device/${notification.token}`,
				).pipe(
					HttpClientRequest.setHeaders({
						authorization: `bearer ${token}`,
						"apns-topic": notification.topic,
						"apns-push-type": notification.pushType ?? "alert",
						"apns-priority": "10",
						"apns-expiration": String(notification.expiration),
						"apns-collapse-id": notification.collapseId,
					}),
					HttpClientRequest.bodyJsonUnsafe(notification.payload),
				)
				const result = yield* client.execute(request).pipe(
					Effect.flatMap((response) =>
						response.status === 200
							? Effect.succeed<ApnsResult>({ status: 200, reason: null })
							: // A failure's body is `{"reason": "BadDeviceToken"}`; anything else has no reason.
								response.text.pipe(
									Effect.flatMap(Schema.decodeUnknownEffect(ReasonBody)),
									Effect.map((body): ApnsResult => ({
										status: response.status,
										reason: body.reason ?? null,
									})),
									Effect.catchTag("SchemaError", () =>
										Effect.succeed<ApnsResult>({ status: response.status, reason: null }),
									),
								),
					),
					Effect.timeout(APNS_REQUEST_TIMEOUT_MS),
					// The client's own span would record the URL (the device token), and its trace
					// headers have no business at Apple: this span is the request's.
					Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
					Effect.catchTags({
						HttpClientError: (error) =>
							Effect.fail(
								new ApnsRequestError({
									message: `APNs request failed (${error.reason._tag})`,
								}),
							),
						TimeoutError: () =>
							Effect.fail(new ApnsRequestError({ message: "APNs request timed out" })),
					}),
				)
				// Compare and delete: of several sends refused with the same token, one re-signs.
				if (result.status === 403 && result.reason === "ExpiredProviderToken") {
					if (providerTokens.get(cacheKey)?.token === token) providerTokens.delete(cacheKey)
				}
				yield* Effect.annotateCurrentSpan({
					"apns.status": result.status,
					"apns.reason": result.reason ?? "",
				})
				return result
			})

			return { enabled: true, send } satisfies ApnsSender
		}),
	)

	/** Push off (tools and tests that never send). */
	static readonly layerDisabled = Layer.succeed(this, disabled)
}
