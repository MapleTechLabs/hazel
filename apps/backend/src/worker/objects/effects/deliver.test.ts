import { Cause, Effect, Layer, Schema } from "effect"
import { HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http"
import { describe, expect, it } from "vitest"
import { BotGatewayTransport } from "../../../services/bot-gateway-transport"
import { deliverOutboxRow } from "./deliver"

const TEXT = "marker-provider-text"
const uuid = () => crypto.randomUUID()

class ProviderError extends Schema.TaggedError<ProviderError>()("ProviderError", {
	message: Schema.String,
	status: Schema.optional(Schema.Number),
	cause: Schema.optional(Schema.Unknown),
}) {}

/** The error a row stores when what it delivers to fails with `cause`. */
const storedFor = (cause: Cause.Cause<unknown>) => {
	const row = {
		id: uuid(),
		target: "bot-gateway",
		kind: "botGateway.interaction",
		attempts: 0,
		payload: {
			botId: uuid(),
			interaction: {
				interactionId: "i-1",
				actionId: "approve",
				messageId: uuid(),
				channelId: uuid(),
				orgId: uuid(),
				userId: uuid(),
				userName: "Ada",
				timestamp: 1,
			},
		},
	}
	// SAFETY: this kind's receiver uses only the bot gateway.
	const services = Layer.succeed(BotGatewayTransport, {
		append: () => Effect.failCause(cause),
	} as never) as Layer.Layer<Effect.Services<ReturnType<typeof deliverOutboxRow>>>
	return Effect.runPromise(
		deliverOutboxRow(row as never, { kind: "org", id: uuid() }, () => 0).pipe(
			Effect.flip,
			Effect.provide(services),
		),
	)
}

const undecodable = Effect.runSync(
	Effect.flip(Schema.decodeUnknownEffect(Schema.Struct({ token: Schema.Number }))({ token: TEXT })),
)

describe("the error an outbox row stores", () => {
	it("names the step, the error and its status, and not what the error was made from", async () => {
		const error = await storedFor(
			Cause.fail(new ProviderError({ message: "Refused", status: 400, cause: new Error(TEXT) })),
		)
		expect(error.message).toBe("botGateway.interaction failed: ProviderError: Refused (status 400)")
		expect(error.retryable).not.toBe(false)
	})

	it("names what the error came from, by its kind, status and code", async () => {
		const cause = new ProviderError({ message: TEXT, status: 503 })
		const error = await storedFor(Cause.fail(new ProviderError({ message: "Failed to store", cause })))
		expect(error.message).toBe(
			"botGateway.interaction failed: ProviderError: Failed to store (from ProviderError, status 503)",
		)
	})

	it("names an answer that did not decode", async () => {
		const error = await storedFor(Cause.fail(undecodable))
		expect(error.message).toBe("botGateway.interaction failed: SchemaError")
	})

	it("names a request that got no answer", async () => {
		const error = await storedFor(
			Cause.fail(
				new HttpClientError.HttpClientError({
					reason: new HttpClientError.TransportError({
						request: HttpClientRequest.get(`https://provider.test/${TEXT}`),
						description: TEXT,
					}),
				}),
			),
		)
		expect(error.message).toBe("botGateway.interaction failed: HttpClientError (TransportError)")
	})

	it("names a refused request by its status", async () => {
		const request = HttpClientRequest.get(`https://provider.test/${TEXT}`)
		const response = HttpClientResponse.fromWeb(request, new Response(TEXT, { status: 503 }))
		const error = await storedFor(
			Cause.fail(
				new HttpClientError.HttpClientError({
					reason: new HttpClientError.StatusCodeError({ request, response }),
				}),
			),
		)
		expect(error.message).toBe(
			"botGateway.interaction failed: HttpClientError (StatusCodeError, status 503)",
		)
	})

	it("keeps a defect that is a text", async () => {
		const error = await storedFor(Cause.die("The insert returned no row"))
		expect(error.message).toBe("botGateway.interaction failed: The insert returned no row")
	})

	it("names any other value by its type", async () => {
		const error = await storedFor(Cause.die({ answer: TEXT }))
		expect(error.message).toBe("botGateway.interaction failed: object")
	})

	it("keeps a defect's message and place", async () => {
		const error = await storedFor(Cause.die(new TypeError("x is undefined", { cause: TEXT })))
		expect(error.message).toContain("TypeError: x is undefined")
		expect(error.message).toContain("deliver.test.ts")
		expect(error.message).not.toContain(TEXT)
	})
})
