/**
 * The server's symmetric cryptography, on WebCrypto: token hashes, HMAC keys and tags, name-derived
 * UUIDs, base64url and signed URLs. Hashes and derived ids are stored in production rows, so every
 * output here is pinned by `apps/backend/src/services/crypto-golden.test.ts`.
 *
 * Every runtime the server runs on (workerd, Node, Bun) has `globalThis.crypto`, so `Crypto` is a
 * reference that defaults to it: no runtime wires a layer, and a test overrides it with
 * `Layer.succeed(Crypto, ...)`.
 *
 * Failure: an operation whose input is ours (a digest, a tag under a key this module imported) cannot
 * fail on a conforming WebCrypto, so a rejection there is a defect, as in `effect/crypto`'s `Digest`.
 * An operation on input from outside (a key's text, a signature) fails with `CryptoError` or answers
 * `false`.
 */
import { uuidFromHash } from "@hazel/domain/uuid"
import { Context, Effect, Option, Redacted, Result, Schema } from "effect"
import { Mac } from "effect/crypto"
import { Base64Url, Hex } from "effect/encoding"

export class CryptoError extends Schema.TaggedError<CryptoError>()("CryptoError", {
	message: Schema.String,
	cause: Schema.optional(Schema.Unknown),
}) {}

type Bytes = Uint8Array<ArrayBuffer>

const encoder = new TextEncoder()

/** UTF-8 for text, a copy for bytes (WebCrypto wants an `ArrayBuffer`-backed view). */
export const bytesOf = (data: string | Uint8Array): Bytes =>
	typeof data === "string" ? (encoder.encode(data) as Bytes) : new Uint8Array(data)

/** base64url without padding, the alphabet every signature and token here uses. */
export const base64url = {
	encode: (data: string | Uint8Array): string => Base64Url.encode(data),
	/** `None` for anything that is not base64url. */
	decode: (text: string): Option.Option<Bytes> =>
		/^[A-Za-z0-9_-]*$/.test(text)
			? Result.match(Base64Url.decode(text), {
					onFailure: () => Option.none(),
					onSuccess: (bytes) => Option.some(new Uint8Array(bytes)),
				})
			: Option.none(),
} as const

/** Whether two byte strings are equal, in time that depends only on their length. */
export const timingSafeEqual = Mac.timingSafeEqual

/** An HMAC-SHA256 key this module imported: it can sign and verify. */
export interface HmacKey {
	readonly _tag: "HmacKey"
	readonly key: CryptoKey
}

/** What a signed URL's verification checks besides the tag. */
export interface SignedUrlExpiry {
	/** Epoch ms the URL stops working; a value that is not a safe integer is refused. */
	readonly expiresAt: number
	readonly now: number
}

export interface Cryptography {
	readonly sha256: (data: string | Uint8Array) => Effect.Effect<Bytes>
	/** Lowercase hex: the form token hashes are stored in. */
	readonly sha256Hex: (data: string | Uint8Array) => Effect.Effect<string>
	/** `size` cryptographically random bytes. */
	readonly randomBytes: (size: number) => Effect.Effect<Bytes>
	/** An HMAC-SHA256 key of `secret`'s bytes; an empty secret is refused. */
	readonly hmacKey: (secret: string | Uint8Array) => Effect.Effect<HmacKey, CryptoError>
	/**
	 * `HMAC(root, label)` as the key, so a root secret (an encryption key, a bucket secret) never signs
	 * itself and each use gets its own key. An empty root secret is a misconfigured deploy: a defect.
	 */
	readonly derivedHmacKey: (
		root: Redacted.Redacted<string> | string,
		label: string,
	) => Effect.Effect<HmacKey>
	readonly hmac: (key: HmacKey, data: string | Uint8Array) => Effect.Effect<Bytes>
	/** Constant time (WebCrypto's `verify`). */
	readonly hmacVerify: (key: HmacKey, tag: Uint8Array, data: string | Uint8Array) => Effect.Effect<boolean>
	/**
	 * A UUID from the SHA-256 of `name`: the same for the same name everywhere. Version 4 or 8
	 * (RFC 9562's custom version) only shapes the bits; both are stored, so neither may change.
	 */
	readonly stableUuid: (name: string, version: 4 | 8) => Effect.Effect<string>
	/**
	 * The older derived-id shape (integration bot users, GitHub event messages): version 4 with the
	 * variant nibble forced to `8`. Stored, so it stays beside {@link stableUuid}.
	 */
	readonly stableUuidVariant8: (name: string) => Effect.Effect<string>
	/** The base64url HMAC of `content`: a signed URL's `sig`. */
	readonly signUrl: (key: HmacKey, content: string) => Effect.Effect<string>
	/** `signature` is `key`'s over `content`, and `expiresAt` is a safe integer not before `now`. */
	readonly verifySignedUrl: (
		key: HmacKey,
		content: string,
		signature: string,
		expiry: SignedUrlExpiry,
	) => Effect.Effect<boolean>
}

const subtle = () => globalThis.crypto.subtle

/** A WebCrypto call on input from outside (a key's text, a peer's public key): it may fail. */
export const trySubtle = <A>(
	name: string,
	run: (subtle: SubtleCrypto) => Promise<A>,
): Effect.Effect<A, CryptoError> =>
	Effect.tryPromise({
		try: () => run(subtle()),
		catch: (cause) => new CryptoError({ message: `${name} failed`, cause }),
	})

/**
 * A WebCrypto call on input the caller controls (its own keys, a digest). It rejects only for an
 * algorithm or key usage the caller never passes, so a rejection is a defect.
 */
export const subtleInfallible = <A>(
	name: string,
	run: (subtle: SubtleCrypto) => Promise<A>,
): Effect.Effect<A> => trySubtle(name, run).pipe(Effect.catchTag("CryptoError", Effect.die))

const webCrypto = <A>(name: string, run: () => Promise<A>) => subtleInfallible(name, run)

const HMAC = { name: "HMAC", hash: "SHA-256" } as const

const importHmac = (bytes: Bytes) =>
	webCrypto("HMAC key import", () =>
		subtle().importKey("raw", bytes, HMAC, false, ["sign", "verify"]),
	).pipe(Effect.map((key): HmacKey => ({ _tag: "HmacKey", key })))

const sha256 = (data: string | Uint8Array) =>
	webCrypto("SHA-256", () => subtle().digest("SHA-256", bytesOf(data))).pipe(
		Effect.map((digest) => new Uint8Array(digest)),
	)

const hmac = (key: HmacKey, data: string | Uint8Array) =>
	webCrypto("HMAC sign", () => subtle().sign("HMAC", key.key, bytesOf(data))).pipe(
		Effect.map((tag) => new Uint8Array(tag)),
	)

const hmacVerify = (key: HmacKey, tag: Uint8Array, data: string | Uint8Array) =>
	webCrypto("HMAC verify", () => subtle().verify("HMAC", key.key, bytesOf(tag), bytesOf(data)))

export const webCryptoLive: Cryptography = {
	sha256,
	sha256Hex: (data) => Effect.map(sha256(data), Hex.encode),
	randomBytes: (size) =>
		Effect.sync(() => {
			const bytes = new Uint8Array(size)
			// getRandomValues fills at most 65,536 bytes a call.
			for (let at = 0; at < size; at += 65_536) {
				globalThis.crypto.getRandomValues(bytes.subarray(at, at + 65_536))
			}
			return bytes
		}),
	hmacKey: (secret) => {
		const bytes = bytesOf(secret)
		return bytes.length === 0
			? Effect.fail(new CryptoError({ message: "An HMAC key cannot be empty" }))
			: importHmac(bytes)
	},
	derivedHmacKey: (root, label) =>
		Effect.gen(function* () {
			const rootBytes = bytesOf(Redacted.isRedacted(root) ? Redacted.value(root) : root)
			if (rootBytes.length === 0)
				return yield* Effect.die(new Error(`An empty root secret for ${label}`))
			return yield* importHmac(yield* hmac(yield* importHmac(rootBytes), label))
		}),
	hmac,
	hmacVerify,
	stableUuid: (name, version) => Effect.map(sha256(name), (digest) => uuidFromHash(digest, version)),
	stableUuidVariant8: (name) =>
		Effect.map(sha256(name), (digest) => {
			digest[8] = ((digest[8] ?? 0) & 0x0f) | 0x80
			return uuidFromHash(digest, 4)
		}),
	signUrl: (key, content) => Effect.map(hmac(key, content), base64url.encode),
	verifySignedUrl: (key, content, signature, { expiresAt, now }) => {
		if (!Number.isSafeInteger(expiresAt) || expiresAt < now) return Effect.succeed(false)
		return Option.match(base64url.decode(signature), {
			onNone: () => Effect.succeed(false),
			onSome: (tag) => hmacVerify(key, tag, content),
		})
	},
}

/** The server's cryptography; defaults to {@link webCryptoLive}. */
export const Crypto = Context.Reference<Cryptography>("@hazel/backend-core/Crypto", {
	defaultValue: () => webCryptoLive,
})
