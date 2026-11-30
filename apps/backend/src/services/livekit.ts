/**
 * LiveKit (Cloud or self-hosted), which carries the voice calls: `voice.join` hands a caller an
 * access token for the channel's room (`rpc/handlers/voice.ts`), signed here with the api secret.
 * No media goes through Hazel.
 *
 * LiveKit reads a token only when a client connects, and a connection stays open whatever the
 * token says afterwards. So someone who loses the channel is taken out of its room by the server
 * API (`LiveKitRooms.removeParticipant`, sent from the channel's outbox,
 * `worker/objects/effects/voice-effects.ts`).
 *
 * `LIVEKIT_URL` (wss://...), `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`; with any of them unset a join
 * answers `VoiceNotConfiguredError` and a removal does nothing.
 */
import { VoiceNotConfiguredError } from "@hazel/domain/rpc"
import type { ChannelId } from "@hazel/schema"
import { Clock, Config, Context, Effect, Layer, Option, Redacted, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"

/**
 * How long a join token can open a connection. Short, so a token held back cannot be used long
 * after its holder lost the channel. A call outlives it: LiveKit sends a client a token of its own
 * when it connects and every 5 minutes after (each good for 10), and the client reconnects with
 * the newest (livekit-client's `RTCEngine` keeps it, on `refreshToken`).
 *
 * Not longer: LiveKit Cloud keeps a removed participant's tokens revoked for 10 minutes, and a
 * token that outlived that would work again.
 */
export const TOKEN_TTL_SECONDS = 10 * 60

/** A server API token is used at once, for one request. */
const ADMIN_TOKEN_TTL_SECONDS = 60

/** One request, answer read: several fit in the outbox's 10 s delivery timeout. */
export const LIVEKIT_REQUEST_TIMEOUT_MS = 4_000

/**
 * Added to the time of a removal for its revocation cutoff (`revoke_token_ts`): LiveKit refuses a
 * token whose `nbf` is before the cutoff, both are whole seconds, and its clock is not ours. With
 * it a token issued in the removal's own second is refused too, and someone given the channel back
 * waits these seconds out before a new token works. LiveKit takes a cutoff within 60 s of its own
 * time.
 */
const REVOKE_MARGIN_SECONDS = 10

/** The LiveKit room of a channel: one per channel, a thread its own. */
export const voiceRoomOf = (channelId: ChannelId) => `hazel-${channelId}`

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

/** The server API's base URL: the signalling URL (`wss://host`) over HTTP. */
const apiBaseOf = (url: string) =>
	url
		.trim()
		.replace(/^ws(s?):\/\//i, "http$1://")
		.replace(/\/+$/, "")

/**
 * LiveKit's server API did not do what was asked: unreachable, timed out, or an answer other than
 * success. The outbox retries it.
 */
export class LiveKitRequestError extends Schema.TaggedError<
	LiveKitRequestError,
	{ readonly brand: unique symbol }
>()("LiveKitRequestError", {
	message: Schema.String,
	/** The HTTP status, when LiveKit answered. */
	status: Schema.NullOr(Schema.Finite),
}) {}

/** A Twirp error body: `{"code": "not_found", "msg": "participant does not exist"}`. */
const TwirpError = Schema.fromJsonString(
	Schema.Struct({ code: Schema.optional(Schema.String), msg: Schema.optional(Schema.String) }),
)

export class LiveKit extends Context.Service<LiveKit>()("@hazel/backend/LiveKit", {
	make: Effect.gen(function* () {
		const url = yield* optionalString("LIVEKIT_URL")
		const apiKey = yield* optionalString("LIVEKIT_API_KEY")
		const apiSecret = yield* optionalRedacted("LIVEKIT_API_SECRET")

		/** The server's URL and an access token for `roomName`: join, publish (the mic, the camera, a screen) and subscribe. */
		const accessToken = Effect.fn("LiveKit.accessToken")(function* (
			roomName: string,
			participant: VoiceParticipant,
		) {
			if (Option.isNone(url) || Option.isNone(apiKey) || Option.isNone(apiSecret)) {
				return yield* new VoiceNotConfiguredError()
			}
			const nowSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000)
			const token = yield* signHs256(
				{
					iss: apiKey.value,
					sub: participant.identity,
					name: participant.name,
					nbf: nowSeconds,
					exp: nowSeconds + TOKEN_TTL_SECONDS,
					metadata: JSON.stringify({ avatarUrl: participant.avatarUrl }),
					video: {
						room: roomName,
						roomJoin: true,
						canPublish: true,
						// The mic, the camera and a shared screen's picture. Not a screen's sound: a call
						// plays only voices (`screen_share_audio` stays out).
						canPublishSources: ["microphone", "camera", "screen_share"],
						canSubscribe: true,
						canPublishData: true,
					},
				},
				Redacted.value(apiSecret.value),
			)
			return { url: url.value, token }
		})

		/**
		 * The server API's base URL and a token that administers `roomName` and nothing else, good
		 * for a minute; `None` when LiveKit is not configured.
		 */
		const roomAdminToken = Effect.fn("LiveKit.roomAdminToken")(function* (roomName: string) {
			if (Option.isNone(url) || Option.isNone(apiKey) || Option.isNone(apiSecret)) {
				return Option.none<{ readonly apiUrl: string; readonly token: string }>()
			}
			const nowSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000)
			const token = yield* signHs256(
				{
					iss: apiKey.value,
					nbf: nowSeconds,
					exp: nowSeconds + ADMIN_TOKEN_TTL_SECONDS,
					video: { roomAdmin: true, room: roomName },
				},
				Redacted.value(apiSecret.value),
			)
			return Option.some({ apiUrl: apiBaseOf(url.value), token })
		})

		return { accessToken, roomAdminToken } as const
	}),
}) {
	static readonly layer = Layer.effect(this, this.make)
}

/**
 * What a removal came to. `removed`: LiveKit took it (with a cutoff LiveKit Cloud answers so
 * whether they were connected or not). `absent`: nobody by that identity was in the room.
 * `unconfigured`: LiveKit is not set up, and nothing was asked.
 */
export type RemovedParticipant = "removed" | "absent" | "unconfigured"

/** LiveKit's server API (`RoomService`, Twirp over HTTP), over the ambient `HttpClient`. */
export class LiveKitRooms extends Context.Service<LiveKitRooms>()("@hazel/backend/LiveKitRooms", {
	make: Effect.gen(function* () {
		const liveKit = yield* LiveKit
		const client = yield* HttpClient.HttpClient

		/**
		 * Disconnect `identity` from `roomName`, and have LiveKit refuse the tokens it was issued
		 * until now (LiveKit Cloud does, for 10 minutes: `/rtc/validate` answers "invalid token:
		 * revoked"; elsewhere they run out by themselves, `TOKEN_TTL_SECONDS`). Someone who is not
		 * in the room is a success: they had left, and on LiveKit Cloud their tokens are refused
		 * all the same.
		 */
		const removeParticipant = Effect.fn("LiveKitRooms.removeParticipant")(function* (
			roomName: string,
			identity: string,
		) {
			const admin = yield* liveKit.roomAdminToken(roomName)
			if (Option.isNone(admin)) return "unconfigured" satisfies RemovedParticipant
			const { apiUrl, token } = admin.value
			yield* Effect.annotateCurrentSpan({
				"peer.service": "livekit",
				"server.address": URL.canParse(apiUrl) ? new URL(apiUrl).host : "",
				"livekit.room": roomName,
			})
			const nowSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000)
			const request = HttpClientRequest.post(
				`${apiUrl}/twirp/livekit.RoomService/RemoveParticipant`,
			).pipe(
				HttpClientRequest.bearerToken(token),
				// As LiveKit's own SDKs write the message: camel case, the int64 as a string.
				HttpClientRequest.bodyJsonUnsafe({
					room: roomName,
					identity,
					revokeTokenTs: String(nowSeconds + REVOKE_MARGIN_SECONDS),
				}),
			)
			const answer = yield* client.execute(request).pipe(
				Effect.flatMap((response) =>
					response.status === 200
						? Effect.succeed({ status: 200, code: "", msg: "" })
						: response.text.pipe(
								Effect.flatMap(Schema.decodeUnknownEffect(TwirpError)),
								Effect.map((body) => ({
									status: response.status,
									code: body.code ?? "",
									msg: body.msg ?? "",
								})),
								// Not Twirp's: a proxy's page, a wrong URL.
								Effect.catchTag("SchemaError", () =>
									Effect.succeed({ status: response.status, code: "", msg: "" }),
								),
							),
				),
				Effect.timeout(LIVEKIT_REQUEST_TIMEOUT_MS),
				// The request's span is this one, and our trace headers are not LiveKit's to read.
				Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
				Effect.catchTags({
					HttpClientError: (error) =>
						Effect.fail(
							new LiveKitRequestError({
								message: `LiveKit RemoveParticipant failed (${error.reason._tag})`,
								status: null,
							}),
						),
					TimeoutError: () =>
						Effect.fail(
							new LiveKitRequestError({
								message: "LiveKit RemoveParticipant timed out",
								status: null,
							}),
						),
				}),
			)
			yield* Effect.annotateCurrentSpan({
				"http.response.status_code": answer.status,
				"livekit.error_code": answer.code,
			})
			if (answer.status === 200) return "removed" satisfies RemovedParticipant
			// Nobody by that identity in the room (or no such room): by Twirp's code, since a wrong
			// URL answers 404 too (`bad_route`).
			if (answer.status === 404 && answer.code === "not_found") {
				return "absent" satisfies RemovedParticipant
			}
			return yield* new LiveKitRequestError({
				message: `LiveKit RemoveParticipant answered ${answer.status}${
					answer.code === "" ? "" : ` ${answer.code}`
				}${answer.msg === "" ? "" : `: ${answer.msg.slice(0, 200)}`}`,
				status: answer.status,
			})
		})

		return { removeParticipant } as const
	}),
}) {
	static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(LiveKit.layer))
}
