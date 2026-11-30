import { ConfigProvider, Effect, Exit, Layer } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import type { HttpClientRequest } from "effect/http"
import { describe, expect, it } from "vitest"
import { LiveKit, LiveKitRooms, TOKEN_TTL_SECONDS } from "./livekit"

const KEYS = {
	LIVEKIT_URL: "wss://livekit.test",
	LIVEKIT_API_KEY: "lk-key",
	LIVEKIT_API_SECRET: "lk-secret",
}

const participant = { identity: "user-1", name: "Ada Lovelace", avatarUrl: null }

const configured = (config: Record<string, string>) =>
	ConfigProvider.layer(ConfigProvider.fromUnknown(config))

/** A token asked of a LiveKit service configured with `config`: its answer, or the error's tag. */
const accessToken = (config: Record<string, string>) =>
	Effect.runPromise(
		Effect.gen(function* () {
			const liveKit = yield* LiveKit
			return yield* liveKit.accessToken("hazel-room", participant)
		}).pipe(
			Effect.catchTag("VoiceNotConfiguredError", (error) => Effect.succeed(error._tag)),
			Effect.provide(LiveKit.layer.pipe(Layer.provide(configured(config)))),
		),
	)

/** A JWT's claims, once its HS256 signature checks out against `secret`. */
const verifiedClaims = async (token: string, secret: string) => {
	const [header, body, signature] = token.split(".")
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["verify"],
	)
	const verified = await crypto.subtle.verify(
		"HMAC",
		key,
		Buffer.from(signature!, "base64url"),
		new TextEncoder().encode(`${header}.${body}`),
	)
	expect(verified).toBe(true)
	return JSON.parse(Buffer.from(body!, "base64url").toString())
}

/** The server API over an HTTP client that records what it sent and answers with `answer`. */
const roomsWith = (answer: () => Response, config: Record<string, string> = KEYS) => {
	const requests: Array<{ readonly sent: HttpClientRequest.HttpClientRequest; readonly url: string }> = []
	const http = Layer.succeed(
		HttpClient.HttpClient,
		HttpClient.make((sent, url) =>
			Effect.sync(() => {
				requests.push({ sent, url: url.toString() })
				return HttpClientResponse.fromWeb(sent, answer())
			}),
		),
	)
	const layer = LiveKitRooms.layer.pipe(Layer.provide(Layer.mergeAll(http, configured(config))))
	const remove = () =>
		Effect.runPromiseExit(
			Effect.flatMap(LiveKitRooms, (rooms) => rooms.removeParticipant("hazel-room", "user-1")).pipe(
				Effect.provide(layer),
			),
		)
	return { requests, remove }
}

const bodyOf = (sent: HttpClientRequest.HttpClientRequest) => {
	expect(sent.body._tag).toBe("Uint8Array")
	return sent.body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(sent.body.body)) : {}
}

/** A Twirp error, as LiveKit's server answers one. */
const twirp = (status: number, code: string, msg: string) => () => Response.json({ code, msg }, { status })

describe("LiveKit", () => {
	it("hands out the server's URL and a token when every key is set", async () => {
		const answer = await accessToken(KEYS)
		expect(answer).toMatchObject({ url: "wss://livekit.test" })
	})

	it.each(Object.keys(KEYS))("is not configured without %s", async (missing) => {
		const config = Object.fromEntries(Object.entries(KEYS).filter(([name]) => name !== missing))
		expect(await accessToken(config)).toBe("VoiceNotConfiguredError")
	})

	it("a join token opens a connection for ten minutes, no longer", async () => {
		const answer = await accessToken(KEYS)
		if (typeof answer === "string") throw new Error(answer)
		const claims = await verifiedClaims(answer.token, KEYS.LIVEKIT_API_SECRET)
		expect(claims.exp - claims.nbf).toBe(TOKEN_TTL_SECONDS)
		// LiveKit Cloud revokes a removed participant's tokens for 10 minutes: one that lived
		// longer would open a connection again.
		expect(TOKEN_TTL_SECONDS).toBeLessThanOrEqual(10 * 60)
		// Nothing in a join token administers the room.
		expect(claims.video.roomAdmin).toBeUndefined()
		// It joins this room only, as this user, and publishes the mic, the camera and a screen with its sound:
		// removal addresses the participant by this identity, so it must be the user's.
		expect(claims.sub).toBe(participant.identity)
		expect(claims.name).toBe(participant.name)
		expect(claims.metadata).toBe(JSON.stringify({ avatarUrl: participant.avatarUrl }))
		expect(claims.video).toEqual({
			room: "hazel-room",
			roomJoin: true,
			canPublish: true,
			canSubscribe: true,
			canPublishData: true,
			canPublishSources: ["microphone", "camera", "screen_share", "screen_share_audio"],
		})
	})
})

describe("LiveKitRooms.removeParticipant", () => {
	it("asks the server API to remove the identity from the room, as the room's admin", async () => {
		const { requests, remove } = roomsWith(() => Response.json({}))
		const before = Math.floor(Date.now() / 1000)
		expect(await remove()).toEqual(Exit.succeed("removed"))

		expect(requests).toHaveLength(1)
		const { sent, url } = requests[0]!
		expect(sent.method).toBe("POST")
		// The signalling URL (wss) over HTTPS.
		expect(url).toBe("https://livekit.test/twirp/livekit.RoomService/RemoveParticipant")
		const body = bodyOf(sent)
		expect(body).toMatchObject({ room: "hazel-room", identity: "user-1" })
		// The revocation cutoff: now, and a few seconds, well inside the 60 LiveKit accepts.
		const cutoff = Number(body.revokeTokenTs)
		expect(cutoff).toBeGreaterThan(before)
		expect(cutoff).toBeLessThan(before + 60)

		const authorization = sent.headers["authorization"] ?? ""
		expect(authorization).toMatch(/^Bearer /)
		const claims = await verifiedClaims(authorization.slice("Bearer ".length), KEYS.LIVEKIT_API_SECRET)
		expect(claims.iss).toBe(KEYS.LIVEKIT_API_KEY)
		// It administers this room and nothing else, and joins nothing.
		expect(claims.video).toEqual({ roomAdmin: true, room: "hazel-room" })
		expect(claims.exp - claims.nbf).toBe(60)
	})

	it("a ws:// URL is called over http, without its trailing slash", async () => {
		const { requests, remove } = roomsWith(() => Response.json({}), {
			...KEYS,
			LIVEKIT_URL: "ws://localhost:7880/",
		})
		expect(await remove()).toEqual(Exit.succeed("removed"))
		expect(requests[0]!.url).toBe("http://localhost:7880/twirp/livekit.RoomService/RemoveParticipant")
	})

	it.each([
		["participant does not exist"],
		// No room at all: nobody is in the call.
		["requested room does not exist"],
	])("someone who is not there counts as removed: %s", async (msg) => {
		const { requests, remove } = roomsWith(twirp(404, "not_found", msg))
		expect(await remove()).toEqual(Exit.succeed("absent"))
		expect(requests).toHaveLength(1)
	})

	it.each([
		// A wrong URL answers 404 too, with another code: nobody was removed.
		["a route LiveKit does not serve", twirp(404, "bad_route", "no handler for path"), 404],
		["a 404 that is not Twirp's", () => new Response("<html>Not found</html>", { status: 404 }), 404],
		["a refused token", twirp(401, "unauthenticated", "invalid token"), 401],
		["a cutoff LiveKit's clock refuses", twirp(400, "invalid_argument", "revoke_token_ts"), 400],
		["a server error", twirp(503, "unavailable", "try again"), 503],
	])("fails, for the outbox to retry, on %s", async (_name, answer, status) => {
		const { remove } = roomsWith(answer)
		const exit = await remove()
		expect(Exit.isFailure(exit)).toBe(true)
		const error = Exit.isFailure(exit) ? exit.cause.reasons[0] : undefined
		expect(error).toMatchObject({ _tag: "Fail", error: { _tag: "LiveKitRequestError", status } })
	})

	it.each(Object.keys(KEYS))("does nothing when LiveKit is not configured (no %s)", async (missing) => {
		const config = Object.fromEntries(Object.entries(KEYS).filter(([name]) => name !== missing))
		const { requests, remove } = roomsWith(() => Response.json({}), config)
		expect(await remove()).toEqual(Exit.succeed("unconfigured"))
		expect(requests).toEqual([])
	})
})
