/** The OAuth broker's cryptography: what opens, and every way a payload or state is refused. */
import { OrganizationId, UserId } from "@hazel/schema"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import {
	generateBrokerSigningKey,
	generateInstanceKeys,
	generateStateKey,
	isFresh,
	open,
	REQUEST_WINDOW_SECONDS,
	relaySigningInput,
	seal,
	sign,
	signBrokerState,
	signCustomerState,
	verify,
	verifyBrokerState,
	verifyCustomerState,
} from "./crypto"

const broker = await Effect.runPromise(generateBrokerSigningKey)
const acme = await Effect.runPromise(generateInstanceKeys)
const globex = await Effect.runPromise(generateInstanceKeys)

const sealFor = (overrides: Partial<Parameters<typeof seal>[0]> = {}) =>
	seal({
		instanceId: "acme",
		instanceEncKey: acme.publicKey.enc,
		brokerSigningKey: broker.privateKey,
		provider: "slack",
		kind: "connect",
		state: "the-state",
		data: { tokens: { accessToken: "xoxb-secret", tokenType: "bot" } },
		...overrides,
	})

const openAs = (sealed: string, overrides: Partial<Parameters<typeof open>[0]> = {}) =>
	open({
		sealed,
		instanceId: "acme",
		instancePrivateEncKey: acme.privateKey.enc,
		brokerPublicKey: broker.publicKey,
		provider: "slack",
		kind: "connect",
		...overrides,
	})

/** `sealed` with one character of part `index` changed. */
const tamper = (sealed: string, index: number) => {
	const parts = sealed.split(".")
	const part = parts[index] ?? ""
	const at = Math.floor(part.length / 2)
	parts[index] = `${part.slice(0, at)}${part[at] === "A" ? "B" : "A"}${part.slice(at + 1)}`
	return parts.join(".")
}

describe("sealed payloads", () => {
	it("round-trips for the instance it was sealed to", async () => {
		const sealed = await Effect.runPromise(sealFor())
		expect(sealed).not.toContain("xoxb-secret")
		const opened = await Effect.runPromise(openAs(sealed))
		expect(opened).toMatchObject({
			ok: true,
			value: {
				aud: "acme",
				provider: "slack",
				kind: "connect",
				state: "the-state",
				data: { tokens: { accessToken: "xoxb-secret" } },
			},
		})
	})

	it("refuses any tampered part", async () => {
		const sealed = await Effect.runPromise(sealFor())
		for (const index of [0, 1, 2, 3]) {
			const opened = await Effect.runPromise(openAs(tamper(sealed, index)))
			expect(opened.ok).toBe(false)
		}
	})

	it("refuses a payload past its expiry, or issued in the future", async () => {
		const now = Math.floor(Date.now() / 1000)
		const expired = await Effect.runPromise(
			openAs(await Effect.runPromise(sealFor({ now: now - 600, ttlSeconds: 300 }))),
		)
		expect(expired).toEqual({ ok: false, reason: "expired" })
		const future = await Effect.runPromise(openAs(await Effect.runPromise(sealFor({ now: now + 600 }))))
		expect(future).toEqual({ ok: false, reason: "issued in the future" })
	})

	it("refuses a payload sealed to another instance", async () => {
		const forGlobex = await Effect.runPromise(
			sealFor({ instanceId: "globex", instanceEncKey: globex.publicKey.enc }),
		)
		// Acme presenting it as its own: the header names globex.
		expect(await Effect.runPromise(openAs(forGlobex))).toEqual({
			ok: false,
			reason: "for another instance",
		})
		// Even claiming to be globex, acme's key cannot decrypt it.
		expect(await Effect.runPromise(openAs(forGlobex, { instanceId: "globex" }))).toEqual({
			ok: false,
			reason: "cannot decrypt",
		})
		// Globex itself can.
		const own = await Effect.runPromise(
			openAs(forGlobex, {
				instanceId: "globex",
				instancePrivateEncKey: globex.privateKey.enc,
			}),
		)
		expect(own.ok).toBe(true)
	})

	it("refuses a payload encrypted to the instance by anyone but the broker", async () => {
		const impostor = await Effect.runPromise(generateBrokerSigningKey)
		const forged = await Effect.runPromise(sealFor({ brokerSigningKey: impostor.privateKey }))
		expect(await Effect.runPromise(openAs(forged))).toEqual({ ok: false, reason: "bad signature" })
	})

	it("refuses the wrong kind or provider", async () => {
		const sealed = await Effect.runPromise(sealFor())
		expect(await Effect.runPromise(openAs(sealed, { kind: "refresh" }))).toEqual({
			ok: false,
			reason: "wrong kind",
		})
		expect(await Effect.runPromise(openAs(sealed, { provider: "linear" }))).toEqual({
			ok: false,
			reason: "wrong provider",
		})
	})

	it("refuses garbage", async () => {
		expect((await Effect.runPromise(openAs("not.a.sealed.payload"))).ok).toBe(false)
		expect((await Effect.runPromise(openAs("a.b.c"))).ok).toBe(false)
		expect((await Effect.runPromise(openAs("x".repeat(70_000)))).ok).toBe(false)
	})
})

const ORG_ID = OrganizationId.make("0b9c4f0e-9b64-4c1f-a8a3-6f3f6b0f0a01")
const USER_ID = UserId.make("5f0a5b7e-1c2d-4e3f-8a9b-0c1d2e3f4a5b")

describe("the instance's signed state", () => {
	const fields = {
		instance: "acme",
		provider: "slack",
		organizationId: ORG_ID,
		userId: USER_ID,
		level: "organization" as const,
		returnTo: "https://app.acme.test/acme/settings/integrations/slack",
	}

	it("verifies with the instance's public key", async () => {
		const token = await Effect.runPromise(signCustomerState(acme.privateKey.sig, fields))
		const verified = await Effect.runPromise(
			verifyCustomerState(acme.publicKey.sig, token, {
				instanceId: "acme",
				provider: "slack",
			}),
		)
		expect(verified).toMatchObject({ ok: true, value: { organizationId: ORG_ID, userId: USER_ID } })
	})

	it("refuses another instance's key, a tampered body, another provider or a late one", async () => {
		const token = await Effect.runPromise(signCustomerState(acme.privateKey.sig, fields))
		const expect_ = { instanceId: "acme", provider: "slack" }
		expect((await Effect.runPromise(verifyCustomerState(globex.publicKey.sig, token, expect_))).ok).toBe(
			false,
		)
		expect(
			(await Effect.runPromise(verifyCustomerState(acme.publicKey.sig, tamper(token, 0), expect_))).ok,
		).toBe(false)
		expect(
			await Effect.runPromise(
				verifyCustomerState(acme.publicKey.sig, token, { ...expect_, provider: "linear" }),
			),
		).toEqual({
			ok: false,
			reason: "wrong provider",
		})
		expect(
			await Effect.runPromise(
				verifyCustomerState(acme.publicKey.sig, token, { ...expect_, instanceId: "globex" }),
			),
		).toEqual({
			ok: false,
			reason: "for another instance",
		})
		const late = await Effect.runPromise(
			verifyCustomerState(acme.publicKey.sig, token, {
				...expect_,
				now: Math.floor(Date.now() / 1000) + 16 * 60,
			}),
		)
		expect(late).toEqual({ ok: false, reason: "expired" })
	})
})

describe("the broker's state", () => {
	const key = Effect.runSync(generateStateKey)
	const fields = { i: "acme", p: "github", s: "customer-state", l: "organization" as const }

	it("verifies with its HMAC key, and is marked as the broker's", async () => {
		const token = await Effect.runPromise(signBrokerState(key, fields))
		expect(token.startsWith("hzb1.")).toBe(true)
		expect(await Effect.runPromise(verifyBrokerState(key, token, { provider: "github" }))).toMatchObject({
			ok: true,
			value: { i: "acme", s: "customer-state" },
		})
	})

	it("refuses another key, a tampered body, another provider or a late one", async () => {
		const token = await Effect.runPromise(signBrokerState(key, fields))
		expect(
			await Effect.runPromise(
				verifyBrokerState(Effect.runSync(generateStateKey), token, { provider: "github" }),
			),
		).toEqual({
			ok: false,
			reason: "bad signature",
		})
		expect(
			(await Effect.runPromise(verifyBrokerState(key, tamper(token, 1), { provider: "github" }))).ok,
		).toBe(false)
		expect((await Effect.runPromise(verifyBrokerState(key, token, { provider: "slack" }))).ok).toBe(false)
		const late = await Effect.runPromise(
			verifyBrokerState(key, token, {
				provider: "github",
				now: Math.floor(Date.now() / 1000) + 16 * 60,
			}),
		)
		expect(late).toEqual({ ok: false, reason: "expired" })
		expect(
			(await Effect.runPromise(verifyBrokerState(key, "plain-json-state", { provider: "github" }))).ok,
		).toBe(false)
	})
})

describe("signed requests", () => {
	it("bind the body, the instance and the time", async () => {
		const input = {
			provider: "slack",
			instanceId: "acme",
			timestamp: "1700000000",
			event: "",
			delivery: "",
			body: '{"type":"event_callback"}',
		}
		const signature = await Effect.runPromise(sign(broker.privateKey, relaySigningInput(input)))
		expect(await Effect.runPromise(verify(broker.publicKey, relaySigningInput(input), signature))).toBe(
			true,
		)
		for (const changed of [
			{ ...input, body: '{"type":"other"}' },
			{ ...input, instanceId: "globex" },
			{ ...input, timestamp: "1700000001" },
		]) {
			expect(
				await Effect.runPromise(verify(broker.publicKey, relaySigningInput(changed), signature)),
			).toBe(false)
		}
		expect(await Effect.runPromise(verify(broker.publicKey, relaySigningInput(input), "garbage"))).toBe(
			false,
		)
	})

	it("are fresh only within the window", () => {
		const now = 1_700_000_000
		expect(isFresh(String(now), now)).toBe(true)
		expect(isFresh(String(now - REQUEST_WINDOW_SECONDS), now)).toBe(true)
		expect(isFresh(String(now - REQUEST_WINDOW_SECONDS - 1), now)).toBe(false)
		expect(isFresh(String(now + REQUEST_WINDOW_SECONDS + 1), now)).toBe(false)
		expect(isFresh("soon", now)).toBe(false)
		expect(isFresh(undefined, now)).toBe(false)
	})
})
