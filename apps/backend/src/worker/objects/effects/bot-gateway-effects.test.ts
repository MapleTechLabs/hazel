/**
 * One bot gateway outbox row fans out to several bots; a retry after a partial failure appends to
 * every bot again. Each append's delivery id comes from the row and the bot, so the retry repeats
 * the ids the `BotGateway` already appended (it appends a delivery id once, `event-store.ts`).
 */
import type { BotGatewayEnvelope } from "@hazel/domain"
import type { BotId, ChannelId, MessageId, OrganizationId, UserId } from "@hazel/schema"
import { Effect, Layer } from "effect"
import { describe, expect, it } from "vitest"
import { BotGatewayTransport } from "../../../services/bot-gateway-transport"
import { botGatewayReceivers, withRowDeliveryIds } from "./bot-gateway-effects"

const uuid = () => crypto.randomUUID()

const recordingTransport = () => {
	const appended: Array<{ botId: BotId; deliveryId: string }> = []
	const layer = Layer.succeed(
		BotGatewayTransport,
		BotGatewayTransport.of({
			append: (botId, envelope: BotGatewayEnvelope) =>
				Effect.sync(() => void appended.push({ botId, deliveryId: envelope.deliveryId })),
		}),
	)
	return { appended, layer }
}

describe("bot gateway delivery ids", () => {
	it("are the same on every retry of a row, and differ across bots and rows", async () => {
		const { appended, layer } = recordingTransport()
		const [botA, botB] = [uuid(), uuid()] as Array<BotId>
		const fanOut = (rowId: string) =>
			Effect.flatMap(BotGatewayTransport, (transport) =>
				Effect.forEach(
					[botA, botB],
					(botId) =>
						transport.append(botId, {
							schemaVersion: 1,
							// What a receiver makes fresh on each attempt.
							deliveryId: uuid(),
							partitionKey: "p",
							occurredAt: 1,
							idempotencyKey: "k",
							eventType: "channel.update",
							payload: {} as never,
						}),
					{ discard: true },
				),
			).pipe(Effect.provide(withRowDeliveryIds(rowId).pipe(Layer.provide(layer))))

		const row = uuid()
		await Effect.runPromise(fanOut(row))
		await Effect.runPromise(fanOut(row))
		await Effect.runPromise(fanOut(uuid()))

		const [first, retry, other] = [appended.slice(0, 2), appended.slice(2, 4), appended.slice(4, 6)]
		expect(retry).toEqual(first)
		expect(new Set(first.map((append) => append.deliveryId)).size).toBe(2)
		for (const append of other) {
			expect(first.map((a) => a.deliveryId)).not.toContain(append.deliveryId)
		}
		expect(first[0]!.deliveryId).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		)
	})

	it("a receiver's retried append carries the row's id, not a fresh one", async () => {
		const { appended, layer } = recordingTransport()
		const botId = uuid() as BotId
		const deliver = botGatewayReceivers["botGateway.interaction"]({
			botId,
			interaction: {
				interactionId: "i-1",
				actionId: "approve",
				messageId: uuid() as MessageId,
				channelId: uuid() as ChannelId,
				orgId: uuid() as OrganizationId,
				userId: uuid() as UserId,
				userName: "Ada",
				timestamp: 1,
			},
		}).pipe(Effect.provide(withRowDeliveryIds("row-1").pipe(Layer.provide(layer))))
		await Effect.runPromise(deliver)
		await Effect.runPromise(deliver)
		expect(appended).toHaveLength(2)
		expect(appended[1]).toEqual(appended[0])
	})
})
