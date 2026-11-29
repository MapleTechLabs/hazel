/**
 * LiveKit (Cloud or self-hosted), which carries the voice calls: `voice.join` hands a caller an
 * access token for the channel's room (`rpc/handlers/voice.ts`), signed here with the api secret.
 * No media and no request goes through Hazel.
 *
 * `LIVEKIT_URL` (wss://...), `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`; with any of them unset a join
 * answers `VoiceNotConfiguredError`.
 */
import { VoiceNotConfiguredError } from "@hazel/domain/rpc"
import { Clock, Config, Context, Effect, Layer, Option, Redacted } from "effect"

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

export class LiveKit extends Context.Service<LiveKit>()("@hazel/backend/LiveKit", {
	make: Effect.gen(function* () {
		const url = yield* optionalString("LIVEKIT_URL")
		const apiKey = yield* optionalString("LIVEKIT_API_KEY")
		const apiSecret = yield* optionalRedacted("LIVEKIT_API_SECRET")

		/** The server's URL and an access token for `roomName`: join, publish (the mic) and subscribe. */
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
						// A voice call: nothing but the mic, so no client publishes a screen or its sound.
						canPublishSources: ["microphone"],
						canSubscribe: true,
						canPublishData: true,
					},
				},
				Redacted.value(apiSecret.value),
			)
			return { url: url.value, token }
		})

		return { accessToken } as const
	}),
}) {
	static readonly layer = Layer.effect(this, this.make)
}
