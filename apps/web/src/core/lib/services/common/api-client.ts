import { Effect } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"
import { fetchWithAuthorization } from "../../auth-fetch"
import { SessionAuthorization } from "../../session-bearer"

/** The HTTP client `HazelApiClient` (`src/rpc.ts`) is built on. */
export const CustomFetchLive = FetchHttpClient.layer

/**
 * Every request of `HazelApiClient` goes through `fetchWithAuthorization` (the session's bearer in the
 * desktop and iOS apps, the cookie in a browser), provided per request. Provided to the layer it
 * was lost: the RPC client builds the same `FetchHttpClient.layer`, which is built once, with the
 * plain `fetch`, so the apps' API calls (GIFs) went out with no session.
 */
export const withSessionFetch = (client: HttpClient.HttpClient): HttpClient.HttpClient =>
	HttpClient.transform(client, (response) =>
		Effect.flatMap(Effect.flatten(Effect.service(SessionAuthorization)), (authorization) =>
			Effect.provideService(response, FetchHttpClient.Fetch, fetchWithAuthorization(authorization)),
		),
	)
