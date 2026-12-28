import { Cause, ConfigProvider, Effect, Exit, Layer, Logger, Option, Tracer } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import type { HttpClientRequest } from "effect/http"
import { describe, expect, it } from "vitest"
import { ThreadNamer, threadNamingPrompt } from "./thread-namer"

const decoder = new TextDecoder()

const namerWith = (answer: () => Response) => {
	const requests: Array<HttpClientRequest.HttpClientRequest> = []
	const http = Layer.succeed(
		HttpClient.HttpClient,
		HttpClient.make((sent) =>
			Effect.sync(() => {
				requests.push(sent)
				return HttpClientResponse.fromWeb(sent, answer())
			}),
		),
	)
	const config = ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENROUTER_API_KEY: "sk-test" }))
	return { layer: ThreadNamer.layer.pipe(Layer.provide(Layer.mergeAll(http, config))), requests }
}

const name = (layer: Layer.Layer<ThreadNamer>) =>
	Effect.runPromiseExit(
		Effect.flatMap(ThreadNamer, (namer) =>
			namer.name({
				original: { author: "Participant 1", content: "Shall we ship Friday?" },
				replies: [{ author: "Participant 2", content: "yes" }],
			}),
		).pipe(Effect.provide(layer)),
	)

describe("threadNamingPrompt", () => {
	it("carries messages as they were written, whatever characters they hold", () => {
		const original = "costs $$5, $& and $` and $', see {threadMessages}"
		const reply = "PATH=$$ or $' {originalContent}"
		const prompt = threadNamingPrompt({
			original: { author: "Participant $&", content: original },
			replies: [{ author: "Participant 2", content: reply }],
		})
		expect(prompt).toContain(`Author: Participant $&\nContent: ${original}\n\nThread replies:`)
		expect(prompt).toContain(`Thread replies:\nParticipant 2: ${reply}\n\nGenerate a concise`)
	})
})

describe("ThreadNamer", () => {
	it("names a thread with a model OpenRouter serves", async () => {
		const { layer, requests } = namerWith(() =>
			Response.json({ choices: [{ message: { content: '"Friday ship plan"' } }] }),
		)
		expect(await name(layer)).toEqual(Exit.succeed(Option.some("Friday ship plan")))
		const body = requests[0]!.body
		expect(body._tag).toBe("Uint8Array")
		if (body._tag !== "Uint8Array") return
		// `anthropic/claude-3.5-haiku` was retired: every naming answered 404.
		expect(JSON.parse(decoder.decode(body.body)).model).toBe("anthropic/claude-haiku-5.5")
	})

	it("puts neither the messages nor the name on its spans", async () => {
		const spans: Array<Tracer.NativeSpan> = []
		const tracer = Tracer.make({
			span: (options) => {
				const span = new Tracer.NativeSpan(options)
				spans.push(span)
				return span
			},
		})
		const { layer } = namerWith(() =>
			Response.json({ choices: [{ message: { content: "Friday ship plan" } }] }),
		)
		await name(layer.pipe(Layer.provideMerge(Layer.succeed(Tracer.Tracer, tracer))))
		expect(spans.map((span) => span.name)).toContain("ThreadNamer.name")
		const exported = JSON.stringify(spans.map((span) => [span.name, [...span.attributes], span.events]))
		expect(exported).not.toMatch(/Friday|ship/)
	})

	it("gives up on a refused request, so the outbox does not retry it for good", async () => {
		const refused = (status: number) =>
			name(namerWith(() => Response.json({ error: { code: status } }, { status })).layer)
		// A retired model, a bad key, no credits: the thread keeps its name.
		expect(await refused(404)).toEqual(Exit.succeed(Option.none()))
		expect(await refused(401)).toEqual(Exit.succeed(Option.none()))
		expect(await refused(402)).toEqual(Exit.succeed(Option.none()))
		// A rate limit or a provider error passes: retried.
		expect(Exit.isFailure(await refused(429))).toBe(true)
		expect(Exit.isFailure(await refused(503))).toBe(true)
	})

	it("logs a refusal by its status and model, and leaves the answer unread", async () => {
		const logged: Array<unknown> = []
		const logger = Logger.layer([Logger.make(({ message }) => void logged.push(message))])
		const answer = Response.json({ error: { message: "in: Shall we ship Friday?" } }, { status: 400 })
		const { layer } = namerWith(() => answer)
		expect(await name(layer.pipe(Layer.provideMerge(logger)))).toEqual(Exit.succeed(Option.none()))
		expect(logged).toEqual([
			["Thread naming was refused", { status: 400, model: "anthropic/claude-haiku-5.5" }],
		])
		expect(answer.bodyUsed).toBe(false)
	})

	it.each([
		["is not JSON", "Friday ship plan"],
		["has another shape", JSON.stringify({ choices: "Friday ship plan" })],
	])("fails without quoting an answer that %s", async (_, body) => {
		const spans: Array<Tracer.NativeSpan> = []
		const tracer = Tracer.make({
			span: (options) => {
				const span = new Tracer.NativeSpan(options)
				spans.push(span)
				return span
			},
		})
		const { layer } = namerWith(() => new Response(body))
		const exit = await name(layer.pipe(Layer.provideMerge(Layer.succeed(Tracer.Tracer, tracer))))
		// What the outbox stores and logs.
		const failure = Exit.isFailure(exit) ? Cause.pretty(exit.cause) : ""
		expect(failure).toContain("Unexpected OpenRouter answer")
		const ended = spans.map((span) =>
			span.status._tag === "Ended" && Exit.isFailure(span.status.exit)
				? Cause.pretty(span.status.exit.cause)
				: "",
		)
		expect(ended.join()).toContain("Unexpected OpenRouter answer")
		expect(failure + ended.join()).not.toMatch(/Friday|ship/)
	})
})
