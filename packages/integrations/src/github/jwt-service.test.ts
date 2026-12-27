import { describe, expect, it } from "@effect/vitest"
import { ConfigProvider, Effect, Exit, Layer } from "effect"
import { generateKeyPairSync, verify } from "node:crypto"
import { afterEach, vi } from "vitest"
import { GitHubAppJWTService, generateAppJWT } from "./jwt-service"

afterEach(() => void vi.unstubAllGlobals())

const withEnv = (env: Record<string, string>) =>
	GitHubAppJWTService.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))))

describe("GitHubAppJWTService", () => {
	it.effect("builds without a GitHub App and fails its calls with GitHubAppJWTError", () =>
		Effect.gen(function* () {
			const service = yield* GitHubAppJWTService
			expect(service.isConfigured).toBe(false)
			const url = yield* Effect.flip(service.buildInstallationUrl("state"))
			expect(url._tag).toBe("GitHubAppJWTError")
			const token = yield* Effect.flip(service.getInstallationToken("1"))
			expect(token._tag).toBe("GitHubAppJWTError")
		}).pipe(Effect.provide(withEnv({}))),
	)

	it.effect("builds the installation URL from the app slug", () =>
		Effect.gen(function* () {
			const service = yield* GitHubAppJWTService
			expect(service.isConfigured).toBe(true)
			const url = yield* service.buildInstallationUrl("abc")
			expect(url.toString()).toBe(
				"https://github.com/apps/hazel-test/installations/select_target?state=abc",
			)
		}).pipe(
			Effect.provide(
				withEnv({
					GITHUB_APP_ID: "1",
					GITHUB_APP_SLUG: "hazel-test",
					GITHUB_APP_PRIVATE_KEY: btoa("pem"),
				}),
			),
		),
	)

	it.effect("names the sender of its requests, which GitHub requires", () => {
		const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
		const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString()
		const at = "2026-01-01T00:00:00Z"
		vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
			new Request(input, init).headers.get("user-agent")
				? Response.json({ token: "token", expires_at: at, created_at: at, updated_at: at })
				: Response.json({ message: "Request forbidden" }, { status: 403 }),
		)
		return Effect.gen(function* () {
			const service = yield* GitHubAppJWTService
			const date = new Date(at)
			expect(yield* service.getInstallation("1")).toEqual({ createdAt: date, updatedAt: date })
			expect(yield* service.getInstallationToken("1")).toEqual({ token: "token", expiresAt: date })
		}).pipe(
			Effect.provide(
				withEnv({ GITHUB_APP_ID: "1", GITHUB_APP_SLUG: "hazel", GITHUB_APP_PRIVATE_KEY: btoa(pem) }),
			),
		)
	})

	it.effect("dies on a partial GitHub App config", () =>
		Effect.gen(function* () {
			for (const env of [
				{ GITHUB_APP_ID: "1" },
				{ GITHUB_APP_SLUG: "hazel", GITHUB_APP_PRIVATE_KEY: "a2V5" },
			]) {
				const exit = yield* Effect.exit(
					Effect.provide(Effect.service(GitHubAppJWTService), withEnv(env)),
				)
				expect(Exit.hasDies(exit)).toBe(true)
			}
		}),
	)
})

describe("generateAppJWT", () => {
	it.effect("signs an RS256 JWT a PKCS#1 key verifies", () =>
		Effect.gen(function* () {
			const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
			const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString()
			const jwt = yield* generateAppJWT("12345", pem)
			const [header, payload, signature] = jwt.split(".")
			const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString())
			expect(decode(header!)).toEqual({ alg: "RS256" })
			const claims = decode(payload!)
			expect(claims.iss).toBe("12345")
			expect(claims.exp - claims.iat).toBe(630)
			expect(
				verify(
					"RSA-SHA256",
					Buffer.from(`${header}.${payload}`),
					publicKey,
					Buffer.from(signature!, "base64url"),
				),
			).toBe(true)
		}),
	)

	it.effect("fails with GitHubAppJWTError on a malformed key", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(generateAppJWT("1", "not a pem"))
			expect(error._tag).toBe("GitHubAppJWTError")
		}),
	)
})
