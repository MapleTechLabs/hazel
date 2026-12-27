/**
 * Golden outputs of every hash, derived id and signature the server stores or hands out. Bot and
 * webhook token hashes, thread, participant and delivery ids live in production rows, so a change
 * here is a data migration, not a refactor: these values must never change.
 */
import type {
	BotId,
	ChannelId,
	ConnectConversationId,
	HtmlRenderId,
	MessageId,
	OrganizationId,
	UserId,
} from "@hazel/schema"
import { OrganizationExportId } from "@hazel/schema"
import { ConfigProvider, Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { derivedThreadChannelId } from "@hazel/domain/thread-id"
import { Crypto, type Cryptography } from "@hazel/backend-core"
import { describe, expect, it } from "vitest"
import { HANDBACK_SCRIPT, HANDBACK_SCRIPT_HASH } from "./oauth-broker/broker"
import { rowDeliveryId } from "../worker/objects/effects/bot-gateway-effects"
import { stableParticipantId } from "../worker/objects/org/connect"
import { HtmlRenderStore, HtmlRenders } from "./html-renders"
import { OrgExportStore, OrgExports } from "./org-exports"
import { open, verifyBrokerState, verifyCustomerState } from "./oauth-broker/crypto"

const BOT_TOKEN = "hzl_bot_0123456789abcdef"
const BOT_TOKEN_HASH = "a7720527bab107e8f39424f51a059c99bfe6f35ce7deffdc31ec9003a389bbbf"

const run = <A>(f: (crypto: Cryptography) => Effect.Effect<A>) => Effect.runPromise(Crypto.use(f))

describe("golden: token hashes", () => {
	it("hashes a bot token to its stored SHA-256 hex", async () => {
		expect(await run((crypto) => crypto.sha256Hex(BOT_TOKEN))).toBe(BOT_TOKEN_HASH)
	})

	it("hashes a webhook token to its stored SHA-256 hex", async () => {
		expect(await run((crypto) => crypto.sha256Hex("a".repeat(64)))).toBe(
			"ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb",
		)
	})

	it("versions a Discord edit without a timestamp by its content hash", async () => {
		expect((await run((crypto) => crypto.sha256Hex("m1:hello"))).slice(0, 16)).toBe("f30e8642b9e460e5")
	})

	it("signs a GitHub webhook body", async () => {
		const tag = await run((crypto) =>
			Effect.flatMap(crypto.hmacKey("gh-secret").pipe(Effect.orDie), (key) =>
				crypto.hmac(key, '{"a":1}'),
			),
		)
		expect(Buffer.from(tag).toString("hex")).toBe(
			"8896aa4867dcea79cd0317037519038346f341fda6aa7fbef5446a7abd8f20b6",
		)
	})

	it("pins the broker hand-back script's CSP hash", async () => {
		const digest = await run((crypto) => crypto.sha256(HANDBACK_SCRIPT))
		expect(`sha256-${Buffer.from(digest).toString("base64")}`).toBe(HANDBACK_SCRIPT_HASH)
	})
})

describe("golden: derived ids", () => {
	it("derives a message's thread id (v4-shaped)", async () => {
		expect(
			await Effect.runPromise(
				derivedThreadChannelId("0d1f6b2a-7c55-4a3e-9e61-3f0f1d2c4b5a" as MessageId),
			),
		).toBe("c56988f6-7dba-4cea-bd90-52eca90221d3" as ChannelId)
	})

	it("derives an outbox row's bot delivery id (v8-shaped)", async () => {
		expect(
			await Effect.runPromise(rowDeliveryId("row-1", "6c8e0c3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f" as BotId)),
		).toBe("5e25a39a-347f-8355-a9c1-a0610b073435")
	})

	it("derives a Connect participant id (v8-shaped)", async () => {
		expect(
			await Effect.runPromise(
				stableParticipantId(
					"2b0a8c1e-3d4f-4a5b-9c6d-7e8f9a0b1c2d" as ConnectConversationId,
					"5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9" as UserId,
				),
			),
		).toBe("c6df15ae-96cf-8822-915b-7add7e6a3216")
	})

	it("derives an integration bot's user id and a GitHub event's message id (variant 8)", async () => {
		expect(await run((crypto) => crypto.stableUuidVariant8("integration-bot-github"))).toBe(
			"9ec9d2ac-28cd-4c80-86a9-01aac18e65ae",
		)
		expect(await run((crypto) => crypto.stableUuidVariant8("github:delivery-1:sub-1"))).toBe(
			"76b8b9cf-9eca-4b70-8041-79002591adc0",
		)
	})
})

describe("golden: signed URLs", () => {
	it("signs an org export download URL", async () => {
		const exportsLayer = Layer.effect(OrgExports, OrgExports.make).pipe(
			Layer.provide(OrgExportStore.layerMemory(new Map())),
			Layer.provide(
				ConfigProvider.layer(
					ConfigProvider.fromUnknown({
						API_BASE_URL: "http://api.test",
						INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
					}),
				),
			),
		)
		const location = {
			organizationId: "0b7c8f8e-4a71-4d2e-9a43-0c7c4b0f8a11" as OrganizationId,
			exportId: OrganizationExportId.make("6f1c1b62-3e1f-4f6e-8f0a-9a1d2c3b4e5f"),
			parts: 3,
		}
		const signed = await Effect.runPromise(
			OrgExports.use((service) => service.downloadUrl(location, 1_700_000_000_000)).pipe(
				Effect.provide(exportsLayer),
			),
		)
		expect(signed.url).toBe(
			"http://api.test/exports/0b7c8f8e-4a71-4d2e-9a43-0c7c4b0f8a11/6f1c1b62-3e1f-4f6e-8f0a-9a1d2c3b4e5f?parts=3&exp=1700000900000&sig=DP3Ze2BjoKbL-_EL81CTxxslm8_Qjl9IE2q8PQLj-CM",
		)
		const verified = await Effect.runPromise(
			OrgExports.use((service) =>
				service.verify(
					location,
					1_700_000_900_000,
					"DP3Ze2BjoKbL-_EL81CTxxslm8_Qjl9IE2q8PQLj-CM",
					1_700_000_000_000,
				),
			).pipe(Effect.provide(exportsLayer)),
		)
		expect(verified).toBe(true)
	})

	it("signs an HTML render URL", async () => {
		const rendersLayer = Layer.effect(HtmlRenders, HtmlRenders.make).pipe(
			Layer.provide(
				Layer.succeed(HtmlRenderStore, {
					put: () => Effect.void,
					getText: () => Effect.die("unused"),
					remove: () => Effect.void,
				}),
			),
			Layer.provide(
				ConfigProvider.layer(
					ConfigProvider.fromUnknown({
						API_BASE_URL: "http://api.test",
						S3_SECRET_ACCESS_KEY: "secret",
					}),
				),
			),
		)
		const location = {
			channelId: "c1" as ChannelId,
			authorId: "u1" as UserId,
			renderId: "r1" as HtmlRenderId,
		}
		const [signed, verified] = await Effect.runPromise(
			Effect.andThen(
				TestClock.setTime(1_700_000_000_000),
				HtmlRenders.use((service) =>
					Effect.all([
						service.signedUrl(location),
						service.verify(
							location,
							1_700_003_600_000,
							"PgEXBUgYQ0qw5tVcLLj2_t8_08q5Gcm56nKwizykTtg",
						),
					]),
				),
			).pipe(Effect.provide(Layer.mergeAll(rendersLayer, TestClock.layer()))),
		)
		expect(signed.url).toBe(
			"http://api.test/html-renders/c1/u1/r1?exp=1700003600000&sig=PgEXBUgYQ0qw5tVcLLj2_t8_08q5Gcm56nKwizykTtg",
		)
		expect(verified).toBe(true)
	})
})

/** Keys generated once by `generateInstanceKeys` / `generateBrokerSigningKey`; test-only. */
const INSTANCE_KEYS = {
	privateKey: {
		enc: {
			kty: "EC",
			crv: "P-256",
			x: "ZPr0N8gheomusCoOVfSX3U9-XsYzoI0rHYpg0MKGYHI",
			y: "use-NskUH7FxXy8GSN8FuPbwhCc69GalasH-OTFcKFQ",
			d: "tDxcmjhbMzACbO1J-GJqrfk_x4CMWdArt42CZVRNAjQ",
		},
	},
	publicKey: {
		sig: {
			kty: "EC",
			crv: "P-256",
			x: "KKmAu0YSuJJxnOi8nRpMtTi6Z5JKu368eeI4y_BCxME",
			y: "C4tkiiEGuywO95GnH6RbQShyanr7u6DvZI2TM81ChZY",
		},
	},
}
const BROKER_PUBLIC_KEY = {
	kty: "EC",
	crv: "P-256",
	x: "xIWe2ZgeBwysgrF3D6ipS8OSE-VGJ5DV6xmVoPS7vJE",
	y: "KMHpfgu7uhPK6CeQywKtMW7buQLhuhhE44A4SyJnQno",
}
const NOW = 1_700_000_000

describe("golden: OAuth broker", () => {
	it("verifies a broker state signed by the HMAC key", async () => {
		const token =
			"hzb1.eyJpIjoiYWNtZSIsInAiOiJzbGFjayIsInMiOiJpbm5lciIsImwiOiJvcmdhbml6YXRpb24iLCJpYXQiOjE3MDAwMDAwMDAsImV4cCI6MTcwMDAwMDkwMCwibiI6IjZzNHFteUFiQVA2eTB6NHJqMUhPSmcifQ.NEeesC-nmCTwMZP8DuMYtVrc3SayxAOSB3Q46wnidnE"
		const verified = await Effect.runPromise(
			verifyBrokerState(Buffer.alloc(32, 7).toString("base64url"), token, {
				provider: "slack",
				now: NOW,
			}),
		)
		expect(verified).toMatchObject({ ok: true, value: { i: "acme", s: "inner", l: "organization" } })
		const tampered = await Effect.runPromise(
			verifyBrokerState(Buffer.alloc(32, 8).toString("base64url"), token, {
				provider: "slack",
				now: NOW,
			}),
		)
		expect(tampered).toEqual({ ok: false, reason: "bad signature" })
	})

	it("verifies an instance's signed customer state", async () => {
		const token =
			"eyJ2IjoxLCJpbnN0YW5jZSI6ImFjbWUiLCJwcm92aWRlciI6InNsYWNrIiwib3JnYW5pemF0aW9uSWQiOiIwYjdjOGY4ZS00YTcxLTRkMmUtOWE0My0wYzdjNGIwZjhhMTEiLCJ1c2VySWQiOiI1ZTZmN2E4Yi05YzBkLTRlMWYtYTJiMy1jNGQ1ZTZmN2E4YjkiLCJsZXZlbCI6InVzZXIiLCJyZXR1cm5UbyI6Ii94IiwiZXhwIjoxNzAwMDAwOTAwLCJub25jZSI6InU5U25HX0dWZkM0cE44OVpvSjN6ZEEifQ.6eNqF3nS_IIk1PTmhcjgpQbd2xrJm8lLyZ_Y3_YUsGAZ1RO4i7-ERgFRZPbNFZ5O-vTWv4yLxeYJG9MRSre1ug"
		const verified = await Effect.runPromise(
			verifyCustomerState(INSTANCE_KEYS.publicKey.sig, token, {
				instanceId: "acme",
				provider: "slack",
				now: NOW,
			}),
		)
		expect(verified).toMatchObject({ ok: true, value: { level: "user", returnTo: "/x" } })
	})

	it("opens a payload the broker sealed", async () => {
		const sealed =
			"eyJ2IjoxLCJhbGciOiJFQ0RILUVTK0hLREYtU0hBMjU2K0EyNTZHQ00iLCJraWQiOiJhY21lIiwiZXBrIjp7Imt0eSI6IkVDIiwiY3J2IjoiUC0yNTYiLCJ4IjoibUFEeUpJbHdGTHJhZVB0aU1HMnRWRWtJUFo4QmZWeHZ0akFjVW5IcmtTYyIsInkiOiJsMVFYa1pyeVYteEZBU3Q3NER6ZjluTEQtVjNLVnZRQXZtMUoxMjVQZHEwIn19.BtLbRb6AiYBS6Mnh.uyizzaycg1RJVXrDqbT3FIcnt2QltwrBGIq7ie3yqMdFpyAxXWNASYKvpMS60u-EwIutDFgiAa6jJLf9reYaCJ0PRK_QBXrtEqXBA8J1SxVXhXEdzAzvVdKkbj2Kn0n3usCYNV6xfxJPrbW3odLsZRco0mePGgGZtMkR2muGStfYDBF6X4hfE8HhdSUWEg.WV9IAAK5ssOpTQmlNL4K8XEsxKRSO3R5jhbN5eN5wlcFD9aAiWFXj9YBb-aDXmn-ROhkbqE-E4wI-xKfuSXqlw"
		const opened = await Effect.runPromise(
			open({
				sealed,
				instanceId: "acme",
				instancePrivateEncKey: INSTANCE_KEYS.privateKey.enc,
				brokerPublicKey: BROKER_PUBLIC_KEY,
				provider: "slack",
				kind: "refresh",
				now: NOW,
			}),
		)
		expect(opened).toMatchObject({ ok: true, value: { aud: "acme", data: { a: 1 } } })
	})
})
