import { HttpApiBuilder } from "effect/http-api"
import { HttpClient } from "effect/http"
import { KlipyApiError, KlipyCategoriesResponse, KlipySearchResponse } from "@hazel/domain/http"
import { Config, Effect, Option, Redacted, Schema } from "effect"
import { HazelApi } from "../api"

const KLIPY_BASE_URL = "https://api.klipy.com/api/v1"

// Klipy wraps each answer in `{ result, data }`; `data` decodes straight into the response classes,
// which the endpoints encode (a plain object would not encode as a class).
const KlipyRawSearchResponse = Schema.Struct({ result: Schema.Boolean, data: KlipySearchResponse })

const KlipyRawCategoriesResponse = Schema.Struct({ result: Schema.Boolean, data: KlipyCategoriesResponse })

/** One Klipy request; its errors and span name the path and status. */
export const fetchKlipy = (
	httpClient: HttpClient.HttpClient,
	apiKey: Option.Option<string>,
	path: string,
	params: Record<string, string>,
) => {
	// Optional: a stage without a Klipy key (previews, local dev) answers GIF requests with an error.
	if (Option.isNone(apiKey)) {
		return Effect.fail(new KlipyApiError({ message: "GIF search is not configured (KLIPY_API_KEY)" }))
	}
	const searchParams = new URLSearchParams(params)
	const queryString = searchParams.toString()
	const url = `${KLIPY_BASE_URL}/${apiKey.value}${path}${queryString ? `?${queryString}` : ""}`

	return Effect.gen(function* () {
		// In this request's scope: an answer that is not read is closed with it.
		const response = yield* HttpClient.withScope(httpClient).get(url)
		if (response.status >= 400) {
			return yield* new KlipyApiError({ message: `Klipy API error: ${response.status}` })
		}
		return yield* response.json
	}).pipe(
		Effect.scoped,
		Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
		Effect.catchTag("HttpClientError", (error) =>
			Effect.fail(new KlipyApiError({ message: `Klipy request failed (${error.reason._tag})` })),
		),
		Effect.withSpan("Klipy.request", {
			kind: "client",
			attributes: { "peer.service": "klipy", "server.address": "api.klipy.com", "url.path": path },
		}),
	)
}

export const HttpKlipyLive = HttpApiBuilder.group(HazelApi, "klipy", (handlers) =>
	Effect.gen(function* () {
		const httpClient = yield* HttpClient.HttpClient
		const apiKey = Option.map(yield* Config.option(Config.Redacted("KLIPY_API_KEY")), Redacted.value)

		return handlers
			.handle("trending", ({ query }) =>
				Effect.gen(function* () {
					const raw = yield* fetchKlipy(httpClient, apiKey, "/gifs/trending", {
						page: String(query.page),
						per_page: String(query.per_page),
					})
					const parsed = yield* Schema.decodeUnknownEffect(KlipyRawSearchResponse)(raw).pipe(
						Effect.mapError(
							(error) =>
								new KlipyApiError({
									message: `Failed to parse Klipy response: ${String(error)}`,
								}),
						),
					)
					return parsed.data
				}),
			)
			.handle("search", ({ query }) =>
				Effect.gen(function* () {
					const raw = yield* fetchKlipy(httpClient, apiKey, "/gifs/search", {
						q: query.q,
						page: String(query.page),
						per_page: String(query.per_page),
					})
					const parsed = yield* Schema.decodeUnknownEffect(KlipyRawSearchResponse)(raw).pipe(
						Effect.mapError(
							(error) =>
								new KlipyApiError({
									message: `Failed to parse Klipy response: ${String(error)}`,
								}),
						),
					)
					return parsed.data
				}),
			)
			.handle("categories", () =>
				Effect.gen(function* () {
					const raw = yield* fetchKlipy(httpClient, apiKey, "/gifs/categories", {
						locale: "en_US",
					})
					const parsed = yield* Schema.decodeUnknownEffect(KlipyRawCategoriesResponse)(raw).pipe(
						Effect.mapError(
							(error) =>
								new KlipyApiError({
									message: `Failed to parse Klipy categories: ${String(error)}`,
								}),
						),
					)
					return parsed.data
				}),
			)
	}),
)
