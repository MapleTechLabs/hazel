import { ChannelId, NotificationId } from "@hazel/schema"
import { ConfigProvider, Effect, Layer } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import type { HttpClientRequest } from "effect/http"
import { describe, expect, it } from "vitest"
import { ApnsClient, type ApnsNotification, importApnsKey, pkcs8Of, signProviderToken } from "./apns"

const decoder = new TextDecoder()

const fromBase64Url = (value: string) =>
	Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0))

const json = (part: string) => JSON.parse(decoder.decode(fromBase64Url(part)))

const generateKey = async () => {
	const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
		"sign",
		"verify",
	])) as CryptoKeyPair
	const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey))
	const base64 = btoa(String.fromCharCode(...pkcs8))
	const pem = `-----BEGIN PRIVATE KEY-----\n${base64.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----`
	return { pair, base64, pem }
}

const CHANNEL = ChannelId.make("00000000-0000-4000-8000-0000000000c1")

const notification: ApnsNotification = {
	environment: "development",
	token: "ab".repeat(32),
	topic: "app.hazel.ios",
	expiration: 1_900_000_000,
	collapseId: "n-1",
	payload: {
		aps: {
			alert: { title: "Ada · #general", body: "hi" },
			sound: "default",
			badge: 2,
			"thread-id": CHANNEL,
		},
		hazel: {
			path: `/acme/chat/${CHANNEL}`,
			channelId: CHANNEL,
			notificationId: NotificationId.make("00000000-0000-4000-8000-0000000000a1"),
		},
	},
}

describe("APNs provider token", () => {
	it("signs an ES256 JWT the public key verifies", async () => {
		const { pair, pem } = await generateKey()
		const key = await importApnsKey(pem)
		const token = await signProviderToken({
			key,
			keyId: "KEY123",
			teamId: "TEAM456",
			nowMs: 1_800_000_000_500,
		})
		const [header, claims, signature] = token.split(".")
		expect(json(header!)).toEqual({ alg: "ES256", kid: "KEY123" })
		expect(json(claims!)).toEqual({ iss: "TEAM456", iat: 1_800_000_000 })
		const raw = fromBase64Url(signature!)
		// JWS ES256: the raw r || s, 64 bytes.
		expect(raw.length).toBe(64)
		const valid = await crypto.subtle.verify(
			{ name: "ECDSA", hash: "SHA-256" },
			pair.publicKey,
			raw,
			new TextEncoder().encode(`${header}.${claims}`),
		)
		expect(valid).toBe(true)
	})

	it("reads the key as PEM, PEM with escaped newlines, or bare base64", async () => {
		const { base64, pem } = await generateKey()
		const bytes = pkcs8Of(base64)
		expect(pkcs8Of(pem)).toEqual(bytes)
		expect(pkcs8Of(pem.replace(/\n/g, "\\n"))).toEqual(bytes)
	})
})

describe("ApnsClient", () => {
	const clientWith = async (answer: (request: HttpClientRequest.HttpClientRequest) => Response) => {
		const { pem } = await generateKey()
		const requests: Array<HttpClientRequest.HttpClientRequest> = []
		const http = Layer.succeed(
			HttpClient.HttpClient,
			HttpClient.make((request) =>
				Effect.sync(() => {
					requests.push(request)
					return HttpClientResponse.fromWeb(request, answer(request))
				}),
			),
		)
		const config = ConfigProvider.layer(
			ConfigProvider.fromUnknown({
				APNS_KEY_ID: "KEY123",
				APNS_TEAM_ID: `TEAM-${crypto.randomUUID()}`,
				APNS_PRIVATE_KEY: pem,
			}),
		)
		const layer = ApnsClient.layer.pipe(Layer.provide(Layer.mergeAll(http, config)))
		return { layer, requests }
	}

	it("posts to the environment's host with the APNs headers, reusing one provider token", async () => {
		const { layer, requests } = await clientWith(() => new Response(null, { status: 200 }))
		const results = await Effect.runPromise(
			Effect.gen(function* () {
				const apns = yield* ApnsClient
				expect(apns.enabled).toBe(true)
				const first = yield* apns.send(notification)
				const second = yield* apns.send({ ...notification, environment: "production" })
				return [first, second]
			}).pipe(Effect.provide(layer)),
		)
		expect(results).toEqual([
			{ status: 200, reason: null },
			{ status: 200, reason: null },
		])
		expect(requests.map((request) => request.url)).toEqual([
			`https://api.sandbox.push.apple.com/3/device/${notification.token}`,
			`https://api.push.apple.com/3/device/${notification.token}`,
		])
		const headers = requests[0]!.headers
		expect(headers["apns-topic"]).toBe("app.hazel.ios")
		expect(headers["apns-push-type"]).toBe("alert")
		expect(headers["apns-priority"]).toBe("10")
		expect(headers["apns-expiration"]).toBe("1900000000")
		expect(headers["apns-collapse-id"]).toBe("n-1")
		// No trace propagation to Apple.
		expect(headers.traceparent).toBeUndefined()
		expect(headers.b3).toBeUndefined()
		expect(headers.authorization).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/)
		expect(requests[1]!.headers.authorization).toBe(headers.authorization)
		const body = requests[0]!.body
		expect(body._tag).toBe("Uint8Array")
		if (body._tag === "Uint8Array") {
			expect(JSON.parse(decoder.decode(body.body))).toEqual(notification.payload)
		}
	})

	it("reads the reason of a refusal", async () => {
		const { layer } = await clientWith(
			() => new Response(JSON.stringify({ reason: "Unregistered", timestamp: 1 }), { status: 410 }),
		)
		const result = await Effect.runPromise(
			ApnsClient.use((apns) => apns.send(notification)).pipe(Effect.provide(layer)),
		)
		expect(result).toEqual({ status: 410, reason: "Unregistered" })
	})

	it("re-signs the provider token once APNs calls it expired", async () => {
		let answers = [403, 200]
		const { layer, requests } = await clientWith(() => {
			const status = answers[0]!
			answers = answers.slice(1)
			return status === 403
				? new Response(JSON.stringify({ reason: "ExpiredProviderToken" }), { status })
				: new Response(null, { status })
		})
		const results = await Effect.runPromise(
			ApnsClient.use((apns) => Effect.all([apns.send(notification), apns.send(notification)])).pipe(
				Effect.provide(layer),
			),
		)
		expect(results).toEqual([
			{ status: 403, reason: "ExpiredProviderToken" },
			{ status: 200, reason: null },
		])
		expect(requests[1]!.headers.authorization).not.toBe(requests[0]!.headers.authorization)
	})

	it("fails a request that never reached APNs without naming the device", async () => {
		const { pem } = await generateKey()
		const http = Layer.succeed(
			HttpClient.HttpClient,
			HttpClient.make((request) =>
				Effect.fail(
					new HttpClientError.HttpClientError({
						reason: new HttpClientError.TransportError({ request, description: "no HTTP/2" }),
					}),
				),
			),
		)
		const config = ConfigProvider.layer(
			ConfigProvider.fromUnknown({ APNS_KEY_ID: "K", APNS_TEAM_ID: "T", APNS_PRIVATE_KEY: pem }),
		)
		const error = await Effect.runPromise(
			ApnsClient.use((apns) => Effect.flip(apns.send(notification))).pipe(
				Effect.provide(ApnsClient.layer.pipe(Layer.provide(Layer.mergeAll(http, config)))),
			),
		)
		expect(error._tag).toBe("ApnsRequestError")
		expect(error.message).toBe("APNs request failed (TransportError)")
		expect(JSON.stringify(error)).not.toContain(notification.token)
	})

	it("is off without config", async () => {
		const enabled = await Effect.runPromise(
			ApnsClient.use((apns) => Effect.succeed(apns.enabled)).pipe(
				Effect.provide(
					ApnsClient.layer.pipe(
						Layer.provide(
							Layer.mergeAll(
								Layer.succeed(
									HttpClient.HttpClient,
									HttpClient.make(() => Effect.die("no request expected")),
								),
								ConfigProvider.layer(ConfigProvider.fromUnknown({})),
							),
						),
					),
				),
			),
		)
		expect(enabled).toBe(false)
	})
})
