import { inspect } from "node:util"
import { Effect, Exit, Tracer } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DiscordApiClient, type DiscordApiError } from "./api-client.ts"

afterEach(() => vi.unstubAllGlobals())

const WEBHOOK = { webhookId: "700000000000000001", webhookToken: "stored-value" }

type Api = DiscordApiClient["Service"]

const calls: ReadonlyArray<
	readonly [name: string, method: string, call: (api: Api) => Effect.Effect<unknown, unknown>]
> = [
	["execute", "POST", (api) => api.executeWebhookMessage({ ...WEBHOOK, content: "hi" })],
	[
		"update",
		"PATCH",
		(api) => api.updateWebhookMessage({ ...WEBHOOK, webhookMessageId: "1", content: "hi" }),
	],
	["delete", "DELETE", (api) => api.deleteWebhookMessage({ ...WEBHOOK, webhookMessageId: "1" })],
]

const answers: ReadonlyArray<readonly [name: string, answer: () => Response, status?: number]> = [
	["an answer", () => Response.json({ id: "100000000000000010" }), 200],
	["a refusal", () => Response.json({ message: "Unknown Webhook", code: 10015 }, { status: 404 }), 404],
	["an unreadable answer", () => new Response("not json"), 200],
	[
		"no answer",
		() => {
			throw new TypeError("fetch failed")
		},
	],
]

const errorOf = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) ? (exit.cause.reasons[0] as { error?: DiscordApiError }).error : undefined

/** What a failed span reports; a successful one reports no value. */
const failureOf = (status: Tracer.SpanStatus) =>
	status._tag === "Ended" && Exit.isFailure(status.exit) ? status.exit.cause : null

/** Runs `call` against `answer`: the requests made, the exit, and every span as text. */
const record = async (call: (api: Api) => Effect.Effect<unknown, unknown>, answer: () => Response) => {
	const requests: Array<string> = []
	vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init)
		requests.push(`${request.method} ${request.url}`)
		return answer()
	})
	const spans: Array<Tracer.NativeSpan> = []
	const tracer = Tracer.make({
		span: (options) => {
			const span = new Tracer.NativeSpan(options)
			spans.push(span)
			return span
		},
	})
	const exit = await Effect.runPromiseExit(
		Effect.flatMap(DiscordApiClient, call).pipe(
			Effect.provide(DiscordApiClient.layer),
			Effect.withTracer(tracer),
		),
	)
	const traced = spans
		.map(({ name, attributes, events, status }) =>
			inspect([name, [...attributes], events, failureOf(status)], { depth: 30 }),
		)
		.join("\n")
	return { requests, exit, spans, traced }
}

describe("Discord webhook messages", () => {
	for (const [name, method, call] of calls) {
		for (const [outcome, answer, status] of answers) {
			it(`${name} is traced by its method and status (${outcome})`, async () => {
				const { requests, exit, spans, traced } = await record(call, answer)
				expect(requests).toHaveLength(1)
				expect(requests[0]).toContain(
					`${method} https://discord.com/api/v10/webhooks/${WEBHOOK.webhookId}/${WEBHOOK.webhookToken}`,
				)
				expect(traced).not.toContain(WEBHOOK.webhookToken)
				expect(inspect(exit, { depth: 30 })).not.toContain(WEBHOOK.webhookToken)
				const request = spans.find((span) => span.name === "Discord.webhook")
				expect(request?.attributes.get("http.request.method")).toBe(method)
				expect(request?.attributes.get("http.response.status_code")).toBe(status)
			})
		}

		it(`${name} fails with Discord's status when it is refused`, async () => {
			const { exit, spans } = await record(call, answers[1]![1])
			expect(errorOf(exit)).toMatchObject({ _tag: "DiscordApiError", status: 404, code: 10015 })
			const request = spans.find((span) => span.name === "Discord.webhook")
			expect(request && failureOf(request.status)).not.toBeNull()
		})
	}

	it("a thread's messages name the thread", async () => {
		const threadId = "300000000000000001"
		const target = { ...WEBHOOK, threadId }
		const answer = () => Response.json({ id: "100000000000000010" })
		const base = `https://discord.com/api/v10/webhooks/${WEBHOOK.webhookId}/${WEBHOOK.webhookToken}`
		const posted = await record((api) => api.executeWebhookMessage({ ...target, content: "hi" }), answer)
		expect(posted.requests).toEqual([`POST ${base}?wait=true&thread_id=${threadId}`])
		const removed = await record(
			(api) => api.deleteWebhookMessage({ ...target, webhookMessageId: "1" }),
			answer,
		)
		expect(removed.requests).toEqual([`DELETE ${base}/messages/1?thread_id=${threadId}`])
	})

	it("a request without an answer fails as Discord's API, with no status", async () => {
		const { exit } = await record(calls[0]![2], answers[3]![1])
		const error = errorOf(exit)
		expect(error).toMatchObject({ _tag: "DiscordApiError" })
		expect(error?.status).toBeUndefined()
	})
})
