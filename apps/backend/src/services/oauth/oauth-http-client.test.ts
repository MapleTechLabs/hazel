import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { recordTelemetry } from "../../test/recorded-telemetry"
import { OAuthHttpClient } from "./oauth-http-client"

const TEXT = "marker-provider-text"

/** Both calls against a provider that answers `respond`: the error, and what telemetry carries. */
const failing = (respond: () => Response | "offline", call: "exchange" | "refresh") =>
	Effect.gen(function* () {
		const telemetry = recordTelemetry()
		const http = HttpClient.make((request) => {
			const answer = respond()
			return answer === "offline"
				? Effect.fail(
						new HttpClientError.HttpClientError({
							reason: new HttpClientError.TransportError({ request }),
						}),
					)
				: Effect.succeed(HttpClientResponse.fromWeb(request, answer))
		})
		const credentials = { clientId: "id", clientSecret: "secret" }
		const error = yield* Effect.gen(function* () {
			const client = yield* OAuthHttpClient.make
			return yield* call === "exchange"
				? client.exchangeCode("https://provider.test/token", {
						code: "code",
						redirectUri: "https://api.test/callback",
						...credentials,
					})
				: client.refreshToken("linear", { refreshToken: "refresh", ...credentials })
		}).pipe(
			Effect.flip,
			Effect.provide(Layer.merge(telemetry.layer, Layer.succeed(HttpClient.HttpClient, http))),
		)
		return { error, recorded: telemetry.text() }
	})

describe.each(["exchange", "refresh"] as const)("a failed token %s", (call) => {
	it.effect("says the status and the OAuth error code", () =>
		Effect.gen(function* () {
			const { error, recorded } = yield* failing(
				() =>
					Response.json(
						{ error: "invalid_grant", error_description: TEXT, hint: TEXT },
						{ status: 400 },
					),
				call,
			)
			expect(error).toMatchObject({ _tag: "OAuthHttpError", status: 400, code: "invalid_grant" })
			expect(error.message).toBe(`Token ${call} failed (status 400, code invalid_grant)`)
			expect(recorded).toContain("status 400, code invalid_grant")
			expect(recorded).not.toContain(TEXT)
		}),
	)

	it.effect.each([
		["an unknown code", () => Response.json({ error: TEXT }, { status: 400 }), 400],
		["a page", () => new Response(`<p>${TEXT}</p>`, { status: 503 }), 503],
	] as const)("says the status for %s", ([, respond, status]) =>
		Effect.gen(function* () {
			const { error, recorded } = yield* failing(respond, call)
			expect(error).toMatchObject({ status, message: `Token ${call} failed (status ${status})` })
			expect(recorded).not.toContain(TEXT)
		}),
	)

	it.effect.each([
		["with another shape", () => Response.json({ access_token: { value: TEXT }, expires_in: TEXT })],
		["that is no JSON", () => new Response(TEXT)],
	] as const)("says an answer %s could not be read", ([, respond]) =>
		Effect.gen(function* () {
			const { error, recorded } = yield* failing(respond, call)
			expect(error.message).toBe(`Token ${call} answered 200 with no readable token`)
			// Without a status it counts as no answer: a later refresh is tried.
			expect(error.status).toBeUndefined()
			expect(recorded).not.toContain(TEXT)
		}),
	)

	it.effect("tells no answer from a refusal", () =>
		Effect.gen(function* () {
			const { error } = yield* failing(() => "offline", call)
			expect(error.status).toBeUndefined()
			expect(error.message).toContain("Network error")
		}),
	)
})
