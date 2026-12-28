/**
 * `org.messageBots`: the installed bots a message of a channel goes to. In a public channel that is
 * every one of them; in a private channel or a direct message, the ones that are members of it. A
 * thread goes by its parent. Read from the organization's own rows (the channel, its members, the
 * installs) each time a channel sends a message event (`../effects/bot-gateway-effects.ts`).
 */
import { Database, SQLite, schema } from "@hazel/db"
import { BotId, ChannelId, type OrganizationId, type UserId } from "@hazel/schema"
import { Effect, Option, Schema } from "effect"
import { defineCall } from "../calls"
import { requireOrganizationId } from "./integrations"

export const MessageBotsCall = defineCall("org.messageBots", "org", {
	/** The channel the messages are kept in: for a shared channel its host's, for a thread the thread. */
	payload: Schema.Struct({ channelId: ChannelId }),
	/** With the region each is installed for (`bot_installations.region`, `null` for the default). */
	success: Schema.Array(Schema.Struct({ botId: BotId, region: Schema.NullOr(Schema.String) })),
	error: Schema.Never,
})

const liveChannel = (channelId: ChannelId) =>
	Effect.flatMap(Database.Database, (db) =>
		db.first(
			SQLite.from(schema.channelsTable)
				.select("id", "type", "parentChannelId")
				.where(($) => [$.id.eq(channelId), $.deletedAt.isNull()])
				.limit(1),
		),
	)

/** The channel whose members read `channelId`: itself, or a thread's parent. */
const sourceOf = Effect.fn("OrgObject.messageBotsSource")(function* (channelId: ChannelId) {
	const channel = yield* liveChannel(channelId)
	if (Option.isNone(channel) || channel.value.type !== "thread") return channel
	const { parentChannelId } = channel.value
	return parentChannelId === null ? Option.none() : yield* liveChannel(parentChannelId)
})

/** A member of the channel, which counts while they are in the organization, as for anyone. */
const isIn = <P>(channelId: ChannelId, organizationId: OrganizationId, userId: SQLite.Expr<UserId, P>) =>
	SQLite.and(
		SQLite.exists(
			SQLite.from(schema.channelMembersTable)
				.select("userId")
				.where((cm) => [cm.channelId.eq(channelId), cm.userId.eq(userId), cm.deletedAt.isNull()]),
		),
		SQLite.exists(
			SQLite.from(schema.organizationMembersTable)
				.select("userId")
				.where((om) => [
					om.organizationId.eq(organizationId),
					om.userId.eq(userId),
					om.deletedAt.isNull(),
				]),
		),
	)

export const messageBots = Effect.fn("OrgObject.messageBots")(function* (
	payload: typeof MessageBotsCall.payload.Type,
) {
	const organizationId = yield* requireOrganizationId
	const db = yield* Database.Database
	const organization = yield* db.first(
		SQLite.from(schema.organizationsTable)
			.select("id")
			.where(($) => [$.id.eq(organizationId), $.deletedAt.isNull()])
			.limit(1),
	)
	const source = yield* sourceOf(payload.channelId)
	if (Option.isNone(organization) || Option.isNone(source)) return []

	const { id: sourceId, type } = source.value
	const bots = yield* db.run(
		SQLite.from(schema.botInstallationsTable, "install")
			.innerJoin(schema.botsTable, "bot", (install, bot) =>
				SQLite.and(bot.id.eq(install.botId), bot.deletedAt.isNull()),
			)
			.select(($) => ({ botId: $.botId, region: $.region }))
			.where(($) => [
				$.organizationId.eq(organizationId),
				type === "public" ? undefined : isIn(sourceId, organizationId, $.bot.userId),
			]),
	)
	yield* Effect.annotateCurrentSpan({ "org.message_bots": bots.length })
	return bots
})
