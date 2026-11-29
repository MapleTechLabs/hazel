/**
 * Bot gateway publishes, delivered by the sending `ChannelObject` itself after its commit: one
 * envelope per bot in the channel's `channel_bots` (projected by the `OrgObject`), appended to the
 * bot's `BotGateway` object (`bindBotGateways`). Replaces the global message outbox for these.
 *
 * One outbox row reaches several bots, and a retry (some appends failed) appends to all of them
 * again: each append's `deliveryId` is derived from the row and the bot (`withRowDeliveryIds`), and
 * the `BotGateway` appends a delivery id once.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { BotGatewayInteractionCreatePayload, createBotGatewayPartitionKey } from "@hazel/domain"
import { Message } from "@hazel/domain/models"
import { BotId, OrganizationId } from "@hazel/schema"
import { Effect, Layer, Option, Schema } from "effect"
import { messageEventEnvelope } from "../../../services/bot-gateway-service"
import { BotGatewayTransport } from "../../../services/bot-gateway-transport"
import { Directory } from "../../../services/directory"
import {
	ChannelEventPayload,
	ChannelMemberEventPayload,
	publishChannelEvent,
	publishChannelMemberEvent,
} from "../org/bot-events"
import { defineEffect, type EffectReceivers } from "./registry"

export const MessageEventPayload = Schema.Struct({
	organizationId: OrganizationId,
	eventType: Schema.Literals(["message.create", "message.update", "message.delete"]),
	message: Message.Schema,
})

/** A button press on `botId`'s message (`message.interact`), for that bot alone. */
export const InteractionEventPayload = Schema.Struct({
	botId: BotId,
	interaction: BotGatewayInteractionCreatePayload,
	/** The install's region (`channel_bots.region`); absent on rows enqueued before regions. */
	region: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

export const BotGatewayEffects = {
	interaction: defineEffect("botGateway.interaction", "bot-gateway", InteractionEventPayload),
	messageEvent: defineEffect("botGateway.messageEvent", "bot-gateway", MessageEventPayload),
	/** From an `OrgObject`: to the org's installed bots (`../org/bot-events.ts`). */
	channelEvent: defineEffect("botGateway.channelEvent", "bot-gateway", ChannelEventPayload),
	channelMemberEvent: defineEffect(
		"botGateway.channelMemberEvent",
		"bot-gateway",
		ChannelMemberEventPayload,
	),
}

/** The message's author from the directory, read once for every bot the event goes to. */
const authorOf = (userId: typeof Message.Schema.Type.authorId) =>
	Effect.gen(function* () {
		const directory = yield* Directory
		const user = yield* directory.db.first(
			SQLite.from(schema.usersTable)
				.select("id", "firstName", "lastName", "userType")
				.where(($) => [$.id.eq(userId), $.deletedAt.isNull()])
				.limit(1),
		)
		return Option.map(user, (row) => ({
			id: row.id,
			// Never the email: a bot is not granted members' contact details.
			displayName: [row.firstName, row.lastName].filter(Boolean).join(" ") || "Unknown",
			isBot: row.userType === "machine",
		}))
	})

/** A UUID-shaped id from SHA-256 of `key`: the same for the same key. */
const stableUuid = (key: string) =>
	Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))).pipe(
		Effect.map((digest) => {
			const hex = [...new Uint8Array(digest).slice(0, 16)]
				.map((byte) => byte.toString(16).padStart(2, "0"))
				.join("")
			// RFC 9562 version 8 (custom), variant 10.
			const variant = ((parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16)
			return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
		}),
	)

/** The `deliveryId` of outbox row `rowId`'s append to `botId`: the same on every retry of the row. */
export const rowDeliveryId = (rowId: string, botId: BotId) => stableUuid(`bot-gateway:${rowId}:${botId}`)

/**
 * The transport for delivering outbox row `rowId`: every append carries the row's delivery id for
 * its bot, so the `BotGateway` drops the appends a retry repeats. A receiver appends to a bot once
 * per row.
 */
export const withRowDeliveryIds = (rowId: string) =>
	Layer.effect(
		BotGatewayTransport,
		Effect.map(BotGatewayTransport, (transport) =>
			BotGatewayTransport.of({
				append: (botId, envelope, region) =>
					Effect.flatMap(rowDeliveryId(rowId, botId), (deliveryId) =>
						transport.append(botId, { ...envelope, deliveryId }, region),
					),
			}),
		),
	)

export const botGatewayReceivers = {
	"botGateway.messageEvent": (payload) =>
		Effect.gen(function* () {
			const db = yield* Database.Database
			const transport = yield* BotGatewayTransport
			const bots = yield* db.run(SQLite.from(schema.channelBotsTable).select("botId", "region"))
			if (bots.length === 0) return
			const author = Option.getOrUndefined(yield* authorOf(payload.message.authorId))
			yield* Effect.forEach(
				bots,
				(bot) =>
					transport.append(
						bot.botId,
						messageEventEnvelope(
							payload.organizationId,
							payload.eventType,
							payload.message,
							author,
						),
						bot.region,
					),
				{ concurrency: 8, discard: true },
			)
			yield* Effect.annotateCurrentSpan({ "bot_gateway.bots": bots.length })
		}),
	"botGateway.interaction": ({ botId, interaction, region }) =>
		Effect.flatMap(BotGatewayTransport, (transport) =>
			transport.append(
				botId,
				{
					schemaVersion: 1,
					deliveryId: crypto.randomUUID(),
					partitionKey: createBotGatewayPartitionKey({
						organizationId: interaction.orgId,
						channelId: interaction.channelId,
					}),
					occurredAt: interaction.timestamp,
					idempotencyKey: `interaction.create:${interaction.interactionId}`,
					eventType: "interaction.create",
					payload: interaction,
				},
				region ?? null,
			),
		),
	"botGateway.channelEvent": publishChannelEvent,
	"botGateway.channelMemberEvent": publishChannelMemberEvent,
} satisfies EffectReceivers<typeof BotGatewayEffects, Database.Database | BotGatewayTransport | Directory>
