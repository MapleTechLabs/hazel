/**
 * Channel and channel member events for the org's installed bots, published from the
 * `OrgObject`'s outbox after the commit (`botGateway.channelEvent`, `botGateway.channelMemberEvent`)
 * instead of inline after the transaction. Same envelopes `BotGatewayService` built.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { type BotGatewayEnvelope, createBotGatewayPartitionKey } from "@hazel/domain"
import { Channel, ChannelMember } from "@hazel/domain/models"
import { type BotId, type ChannelId, OrganizationId } from "@hazel/schema"
import { DateTime, Effect, Schema } from "effect"
import { BotGatewayTransport } from "../../../services/bot-gateway-transport"
import { withoutLastMessage } from "./dm-last-message"

const toEpochMs = (value: Date | DateTime.Utc | null | undefined): number | undefined =>
	value === null || value === undefined
		? undefined
		: value instanceof Date
			? value.getTime()
			: DateTime.toEpochMillis(value)

export const ChannelEventPayload = Schema.Struct({
	eventType: Schema.Literals(["channel.create", "channel.update", "channel.delete"]),
	channel: Channel.Schema,
})

export const ChannelMemberEventPayload = Schema.Struct({
	organizationId: OrganizationId,
	eventType: Schema.Literals(["channel_member.add", "channel_member.remove"]),
	member: ChannelMember.Schema,
})

/** Append each bot's envelope to every bot installed in `organizationId` (org-local `bot_installations`). */
const publishToInstalledBots = Effect.fn("OrgObject.publishToInstalledBots")(function* (
	organizationId: OrganizationId,
	envelopeFor: (botId: BotId) => BotGatewayEnvelope,
) {
	const db = yield* Database.Database
	const transport = yield* BotGatewayTransport
	const installed = yield* db.run(
		SQLite.from(schema.botInstallationsTable)
			.select("botId", "region")
			.where(($) => [$.organizationId.eq(organizationId)]),
	)
	// Each install's region session: the region it was installed for (`bot_installations.region`).
	yield* Effect.forEach(
		installed,
		(row) => transport.append(row.botId, envelopeFor(row.botId), row.region),
		{
			concurrency: 8,
			discard: true,
		},
	)
	yield* Effect.annotateCurrentSpan({ "bot_gateway.bots": installed.length })
})

/** The bots that read the channel now; none once it is deleted. */
const botsReading = (channelId: ChannelId) =>
	Effect.flatMap(Database.Database, (db) =>
		db.run(
			SQLite.from(schema.channelAccessTable, "ca")
				.innerJoin(schema.botsTable, "bot", (ca, bot) => bot.userId.eq(ca.userId))
				.select(($) => ({ botId: $.bot.id }))
				.where(($) => [$.channelId.eq(channelId)]),
		),
	).pipe(Effect.map((rows) => new Set(rows.map((row) => row.botId))))

/** A channel's last message goes to the bots that read it. */
export const publishChannelEvent = Effect.fn("OrgObject.publishChannelEvent")(function* (
	payload: typeof ChannelEventPayload.Type,
) {
	const { channel, eventType } = payload
	const occurredAt = toEpochMs(channel.updatedAt) ?? toEpochMs(channel.createdAt) ?? Date.now()
	const reading = yield* botsReading(channel.id)
	yield* publishToInstalledBots(channel.organizationId, (botId) => ({
		schemaVersion: 1,
		deliveryId: crypto.randomUUID(),
		partitionKey: createBotGatewayPartitionKey({
			organizationId: channel.organizationId,
			channelId: channel.id,
		}),
		occurredAt,
		idempotencyKey: `${eventType}:${channel.id}:${occurredAt}`,
		eventType,
		payload: reading.has(botId) ? channel : withoutLastMessage(channel),
	}))
})

export const publishChannelMemberEvent = (payload: typeof ChannelMemberEventPayload.Type) => {
	const { member, eventType } = payload
	const organizationId = payload.organizationId
	const occurredAt = toEpochMs(member.createdAt) ?? toEpochMs(member.joinedAt) ?? Date.now()
	return publishToInstalledBots(organizationId, () => ({
		schemaVersion: 1,
		deliveryId: crypto.randomUUID(),
		partitionKey: createBotGatewayPartitionKey({ organizationId, channelId: member.channelId }),
		occurredAt,
		idempotencyKey: `${eventType}:${member.id}:${occurredAt}`,
		eventType,
		payload: member,
	}))
}
