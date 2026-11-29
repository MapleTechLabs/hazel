/**
 * The two hosted voice providers `voice.join` can hand a caller to (`rpc/handlers/voice.ts`), so
 * their call quality can be compared side by side. Neither carries media through Hazel: LiveKit
 * gets a locally signed access token, RealtimeKit a participant token from its REST API.
 *
 * - LiveKit (Cloud or self-hosted): `LIVEKIT_URL` (wss://...), `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`.
 * - RealtimeKit: `REALTIMEKIT_ACCOUNT_ID`, `REALTIMEKIT_APP_ID`, `REALTIMEKIT_API_TOKEN` (a Cloudflare
 *   API token with Realtime Admin), and `REALTIMEKIT_PRESET` (default `group_call_participant`).
 *
 * A provider with any of its keys unset answers `VoiceProviderNotConfiguredError`.
 */
import { VoiceProviderError, VoiceProviderNotConfiguredError } from "@hazel/domain/rpc"
import { Clock, Config, Context, Effect, Layer, Option, Redacted, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"

/** How long a join token is good for: long enough for one call, reconnects included. */
const TOKEN_TTL_SECONDS = 6 * 60 * 60

export interface VoiceParticipant {
	/** Stable per user, so a rejoin replaces the user's old seat. */
	readonly identity: string
	readonly name: string
	readonly avatarUrl: string | null
}

const optionalString = (name: string) =>
	Config.option(Config.String(name)).pipe(Effect.orElseSucceed(() => Option.none<string>()))

const optionalRedacted = (name: string) =>
	Config.option(Config.Redacted(name)).pipe(
		Effect.orElseSucceed(() => Option.none<Redacted.Redacted<string>>()),
	)

const base64Url = (input: Uint8Array | string) => {
	const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input
	let binary = ""
	for (const byte of bytes) binary += String.fromCharCode(byte)
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

/** An HS256 JWT, as LiveKit's server SDKs sign one (the api secret is the HMAC key). */
const signHs256 = (claims: Record<string, unknown>, secret: string) =>
	Effect.promise(async () => {
		const header = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }))
		const body = base64Url(JSON.stringify(claims))
		const key = await crypto.subtle.importKey(
			"raw",
			new TextEncoder().encode(secret),
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"],
		)
		const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${header}.${body}`))
		return `${header}.${body}.${base64Url(new Uint8Array(signature))}`
	})

const RtkMeeting = Schema.Struct({ data: Schema.Struct({ id: Schema.String }) })
const RtkParticipant = Schema.Struct({ data: Schema.Struct({ token: Schema.String }) })

const isHttpUrl = (value: string | null): value is string => value !== null && /^https?:\/\//.test(value)

export class VoiceProviders extends Context.Service<VoiceProviders>()("@hazel/backend/VoiceProviders", {
	make: Effect.gen(function* () {
		const client = yield* HttpClient.HttpClient

		const livekit = {
			url: yield* optionalString("LIVEKIT_URL"),
			apiKey: yield* optionalString("LIVEKIT_API_KEY"),
			apiSecret: yield* optionalRedacted("LIVEKIT_API_SECRET"),
		}
		const realtimekit = {
			accountId: yield* optionalString("REALTIMEKIT_ACCOUNT_ID"),
			appId: yield* optionalString("REALTIMEKIT_APP_ID"),
			apiToken: yield* optionalRedacted("REALTIMEKIT_API_TOKEN"),
			preset: Option.getOrElse(
				yield* optionalString("REALTIMEKIT_PRESET"),
				() => "group_call_participant",
			),
		}

		/** A LiveKit access token for `roomName`: join, publish (the mic) and subscribe. */
		const liveKitToken = Effect.fn("VoiceProviders.liveKitToken")(function* (
			roomName: string,
			participant: VoiceParticipant,
		) {
			if (
				Option.isNone(livekit.url) ||
				Option.isNone(livekit.apiKey) ||
				Option.isNone(livekit.apiSecret)
			) {
				return yield* new VoiceProviderNotConfiguredError({ provider: "livekit" })
			}
			const nowSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000)
			const token = yield* signHs256(
				{
					iss: livekit.apiKey.value,
					sub: participant.identity,
					name: participant.name,
					nbf: nowSeconds,
					exp: nowSeconds + TOKEN_TTL_SECONDS,
					metadata: JSON.stringify({ avatarUrl: participant.avatarUrl }),
					video: {
						room: roomName,
						roomJoin: true,
						canPublish: true,
						// A voice call: nothing but the mic, so no client publishes a screen or its sound.
						canPublishSources: ["microphone"],
						canSubscribe: true,
						canPublishData: true,
					},
				},
				Redacted.value(livekit.apiSecret.value),
			)
			return { url: livekit.url.value, token }
		})

		const rtkRequest = <A, I>(method: "POST", path: string, body: unknown, decode: Schema.Codec<A, I>) =>
			Effect.gen(function* () {
				if (
					Option.isNone(realtimekit.accountId) ||
					Option.isNone(realtimekit.appId) ||
					Option.isNone(realtimekit.apiToken)
				) {
					return yield* new VoiceProviderNotConfiguredError({ provider: "realtimekit" })
				}
				const url = `https://api.cloudflare.com/client/v4/accounts/${realtimekit.accountId.value}/realtime/kit/${realtimekit.appId.value}${path}`
				yield* Effect.annotateCurrentSpan({
					"peer.service": "cloudflare-realtimekit",
					"server.address": "api.cloudflare.com",
				})
				const request = HttpClientRequest.make(method)(url).pipe(
					HttpClientRequest.bearerToken(Redacted.value(realtimekit.apiToken.value)),
					HttpClientRequest.bodyJsonUnsafe(body),
				)
				const failed = (message: string) =>
					new VoiceProviderError({ provider: "realtimekit", message })
				const response = yield* client
					.execute(request)
					.pipe(Effect.catchTag("HttpClientError", (cause) => Effect.fail(failed(String(cause)))))
				if (response.status < 200 || response.status >= 300) {
					const text = yield* response.text.pipe(
						Effect.catchTag("HttpClientError", () => Effect.succeed("")),
					)
					return yield* failed(
						`RealtimeKit ${path} answered ${response.status}: ${text.slice(0, 300)}`,
					)
				}
				return yield* HttpClientResponse.schemaBodyJson(decode)(response).pipe(
					Effect.catchTags({
						HttpClientError: (cause) => Effect.fail(failed(String(cause))),
						SchemaError: (cause) =>
							Effect.fail(failed(`Unexpected RealtimeKit answer: ${cause}`)),
					}),
				)
			})

		/** A new RealtimeKit meeting; its id is the channel's for good (the caller stores it). */
		const createRealtimeKitMeeting = Effect.fn("VoiceProviders.createRealtimeKitMeeting")(function* (
			title: string,
		) {
			const meeting = yield* rtkRequest("POST", "/meetings", { title }, RtkMeeting)
			return meeting.data.id
		})

		/** A participant token for `meetingId`, valid for `TOKEN_TTL_SECONDS`. */
		const realtimeKitToken = Effect.fn("VoiceProviders.realtimeKitToken")(function* (
			meetingId: string,
			participant: VoiceParticipant,
		) {
			const now = yield* Clock.currentTimeMillis
			const body = {
				custom_participant_id: participant.identity,
				preset_name: realtimekit.preset,
				name: participant.name,
				// RealtimeKit wants a URI; a relative or data avatar is left out (JSON drops `undefined`).
				picture: isHttpUrl(participant.avatarUrl) ? participant.avatarUrl : undefined,
				token: {
					not_before: new Date(now - 60_000).toISOString(),
					expires_on: new Date(now + TOKEN_TTL_SECONDS * 1000).toISOString(),
				},
			}
			const added = yield* rtkRequest(
				"POST",
				`/meetings/${meetingId}/participants`,
				body,
				RtkParticipant,
			)
			return added.data.token
		})

		return { liveKitToken, createRealtimeKitMeeting, realtimeKitToken } as const
	}),
}) {
	static readonly layer = Layer.effect(this, this.make)
}
