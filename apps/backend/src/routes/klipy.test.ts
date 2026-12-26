import { Cause, Effect, Exit, Layer, Option, Tracer } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"
import { describe, expect, it } from "vitest"
import { fetchKlipy } from "./klipy.http"

/** One request through the real client over `fetch`, with its result and every span's fields. */
const request = async (fetch: (init?: RequestInit) => Promise<Response>) => {
	const urls: Array<string> = []
	const spans: Array<Tracer.NativeSpan> = []
	const tracer = Tracer.make({
		span: (options) => {
			const span = new Tracer.NativeSpan(options)
			spans.push(span)
			return span
		},
	})
	const exit = await Effect.flatMap(HttpClient.HttpClient, (client) =>
		fetchKlipy(client, Option.some("the-key"), "/gifs/trending", { page: "1" }),
	).pipe(
		Effect.provide(
			Layer.mergeAll(
				FetchHttpClient.layer,
				Layer.succeed(Tracer.Tracer, tracer),
				Layer.succeed(FetchHttpClient.Fetch, ((input: RequestInfo | URL, init?: RequestInit) => {
					urls.push(String(input))
					return fetch(init)
				}) as typeof globalThis.fetch),
			),
		),
		Effect.runPromiseExit,
	)
	const recorded = spans.map((span) => [
		span.name,
		...[...span.attributes].map(([key, value]) => `${key}=${String(value)}`),
		span.status._tag === "Ended" && Exit.isFailure(span.status.exit)
			? Cause.pretty(span.status.exit.cause)
			: "",
	])
	return { exit, urls, recorded: JSON.stringify(recorded) }
}

const messageOf = (exit: Exit.Exit<unknown, { readonly message: string }>) =>
	Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause))?.message : undefined

describe("Klipy requests", () => {
	it("answers with Klipy's JSON, and records the path", async () => {
		const { exit, urls, recorded } = await request(async () => Response.json({ result: true }))
		expect(exit).toEqual(Exit.succeed({ result: true }))
		expect(urls).toEqual(["https://api.klipy.com/api/v1/the-key/gifs/trending?page=1"])
		expect(recorded).toContain("url.path=/gifs/trending")
		expect(recorded).not.toContain("the-key")
	})

	it.each([
		["a refusal", async () => new Response("refused: the-key", { status: 403 }), "Klipy API error: 403"],
		[
			"a failed request",
			() => Promise.reject(new TypeError("fetch failed")),
			"Klipy request failed (TransportError)",
		],
		[
			"an answer that is not JSON",
			async () => new Response("the-key"),
			"Klipy request failed (DecodeError)",
		],
	])("reports %s by its status or kind", async (_, fetch, message) => {
		const { exit, recorded } = await request(fetch)
		expect(messageOf(exit)).toBe(message)
		expect(recorded + JSON.stringify(exit)).not.toContain("the-key")
	})

	it("closes a refusal without reading it", async () => {
		let signal: AbortSignal | null | undefined
		const { exit } = await request(async (init) => {
			signal = init?.signal
			// Never ends: reading it would wait for ever.
			return new Response(new ReadableStream(), { status: 503 })
		})
		expect(messageOf(exit)).toBe("Klipy API error: 503")
		expect(signal?.aborted).toBe(true)
	})
})
