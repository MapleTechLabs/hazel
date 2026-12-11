/** `Crypto`: the failure rules and edge cases. Stored outputs are pinned in `crypto-golden.test.ts`. */
import { Effect, Option } from "effect"
import { describe, expect, it } from "vitest"
import { base64url, Crypto, type Cryptography } from "./crypto"

const run = <A, E>(f: (crypto: Cryptography) => Effect.Effect<A, E>) => Effect.runPromise(Crypto.use(f))

describe("base64url", () => {
	it("round-trips bytes without padding", () => {
		const bytes = new Uint8Array([251, 255, 0, 1, 2])
		const text = base64url.encode(bytes)
		expect(text).toBe("-_8AAQI")
		expect(Option.getOrThrow(base64url.decode(text))).toEqual(bytes)
	})

	it("refuses anything outside the alphabet", () => {
		expect(base64url.decode("ab+/")).toEqual(Option.none())
		expect(base64url.decode("abc=")).toEqual(Option.none())
	})
})

describe("Crypto", () => {
	it("gives as many random bytes as asked, past WebCrypto's 65,536 a call", async () => {
		const bytes = await run((crypto) => crypto.randomBytes(65_536 * 2 + 7))
		expect(bytes.length).toBe(65_536 * 2 + 7)
		// The last chunk is filled too: 7 zero bytes in a row is a 2^-56 chance.
		expect(bytes.subarray(-7).some((byte) => byte !== 0)).toBe(true)
	})

	it("refuses an empty HMAC key with a CryptoError", async () => {
		// A defect is not flipped, so it rejects here and fails the test.
		const error = await Effect.runPromise(Effect.flip(Crypto.use((crypto) => crypto.hmacKey(""))))
		expect(error._tag).toBe("CryptoError")
	})

	it("verifies its own signed URL, and nothing tampered or expired", async () => {
		const [ok, tampered, expired, malformed] = await run((crypto) =>
			Effect.gen(function* () {
				const key = yield* crypto.derivedHmacKey("root", "label")
				const sig = yield* crypto.signUrl(key, "path/100")
				return yield* Effect.all([
					crypto.verifySignedUrl(key, "path/100", sig, { expiresAt: 100, now: 50 }),
					crypto.verifySignedUrl(key, "path/101", sig, { expiresAt: 100, now: 50 }),
					crypto.verifySignedUrl(key, "path/100", sig, { expiresAt: 100, now: 150 }),
					crypto.verifySignedUrl(key, "path/100", "not base64!", { expiresAt: 100, now: 50 }),
				])
			}),
		)
		expect([ok, tampered, expired, malformed]).toEqual([true, false, false, false])
	})

	it("derives different keys for different labels", async () => {
		const [a, b] = await run((crypto) =>
			Effect.gen(function* () {
				const one = yield* crypto.derivedHmacKey("root", "one")
				const two = yield* crypto.derivedHmacKey("root", "two")
				return [yield* crypto.signUrl(one, "x"), yield* crypto.signUrl(two, "x")] as const
			}),
		)
		expect(a).not.toBe(b)
	})
})
