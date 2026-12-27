/**
 * Bot gateway publishes, delivered by the sending `ChannelObject` itself after its commit: one
 * envelope per bot the message goes to, appended to the bot's `BotGateway` object
 * (`bindBotGateways`). Replaces the global message outbox for these. Which bots is the `OrgObject`'s
 * answer at delivery (`../org/message-bots.ts`); a channel whose `channel_bots` is empty (its
 * organization has no bots) does not ask.
 *
 * One outbox row reaches several bots, and a retry (some appends failed) appends to all of them
 * again: each append's `deliveryId` is derived from the row and the bot (`withRowDeliveryIds`), and
 * the `BotGateway` appends a delivery id once.
 */
import { Crypto } from "@hazel/backend-core"
import { Database, SQLite, schema } from "@hazel/db"
import { BotGatewayInteractionCreatePayload, createBotGatewayPartitionKey } from "@hazel/domain"
import { Message } from "@hazel/domain/models"
import { BotId, ChannelId, OrganizationId } from "@hazel/schema"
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
import { MessageBotsCall } from "../org/message-bots"
import { callObject } from "../calls"
import { orgTarget } from "../kinds"
import type { ObjectStubs } from "../protocol"
import { CurrentEffectSender, defineEffect, type EffectReceivers } from "./registry"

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

/** The `deliveryId` of outbox row `rowId`'s append to `botId`: the same on every retry of the row. */
export const rowDeliveryId = (rowId: string, botId: BotId) =>
	Crypto.use((crypto) => crypto.stableUuid(`bot-gateway:${rowId}:${botId}`, 8))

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

/**
 * The channel whose object sends the event, whoever wrote the message: a shared channel's messages are
 * in its host's, those of a thread in the thread's, which is of the organization that opened it.
 */
const sendingChannel = Effect.flatMap(CurrentEffectSender, (sender) =>
	sender.kind === "channel"
		? Effect.succeed(ChannelId.make(sender.id))
		: Effect.die(`A message event sent by ${sender.kind}`),
)

export const botGatewayReceivers = {
	"botGateway.messageEvent": (payload) =>
		Effect.gen(function* () {
			const db = yield* Database.Database
			const transport = yield* BotGatewayTransport
			const installed = yield* db.first(SQLite.from(schema.channelBotsTable).select("botId").limit(1))
			if (Option.isNone(installed)) return
			const channel = yield* sendingChannel
			const bots = yield* callObject(MessageBotsCall, orgTarget(payload.organizationId), {
				channelId: channel,
			})
			yield* Effect.annotateCurrentSpan({ "bot_gateway.bots": bots.length })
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
} satisfies EffectReceivers<
	typeof BotGatewayEffects,
	Database.Database | BotGatewayTransport | Directory | ObjectStubs | CurrentEffectSender
>
