/**
 * Recomputes `channel_access` from org-local tables. Inside an `OrgObject`, call it through
 * `worker/objects/org/channel-access.ts` (`syncChannelAccess`, `syncChannelTree`, `syncMemberAccess`),
 * which also projects the result. TODO(do-sync): fold into that module and delete this service once
 * bots and chat-sync have moved to those helpers. A Connect host channel's access includes the
 * conversation's participants (`worker/objects/org/connect.ts`).
 */
import { Database, SQLite, schema } from "@hazel/db"
import type { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { Array, Context, Effect, Layer } from "effect"

/**
 * Durable Object SQLite binds at most 100 parameters per statement. A `channel_access` row binds 3
 * and the upsert's `set` 2 more, so 30 rows a statement fits; a delete binds its ids 90 at a time.
 */
const ROW_BATCH = 30
const ID_BATCH = 90

export class ChannelAccessSyncService extends Context.Service<ChannelAccessSyncService>()(
	"ChannelAccessSyncService",
	{
		make: Effect.gen(function* () {
			const db = yield* Database.Database

			/** Upserts the rows, in statements that fit the parameter limit. */
			const upsertRows = Effect.fn("ChannelAccessSyncService.upsertRows")(function* (
				organizationId: OrganizationId,
				rows: ReadonlyArray<{ readonly userId: UserId; readonly channelId: ChannelId }>,
			) {
				const updatedAt = new Date()
				for (const batch of Array.chunksOf(rows, ROW_BATCH)) {
					yield* db.run(
						SQLite.insertInto(schema.channelAccessTable)
							.values(batch.map((row) => ({ ...row, organizationId })))
							.onConflictDoUpdate({
								target: ["userId", "channelId"],
								set: { organizationId, updatedAt },
							}),
					)
				}
			})

			const upsertChannelUsers = Effect.fn("ChannelAccessSyncService.upsertChannelUsers")(function* (
				channelId: ChannelId,
				organizationId: OrganizationId,
				userIds: readonly UserId[],
			) {
				const desired = new Set(userIds)
				const current = yield* db.run(
					SQLite.from(schema.channelAccessTable)
						.select("userId")
						.where(($) => [$.channelId.eq(channelId)]),
				)
				yield* upsertRows(
					organizationId,
					[...desired].sort().map((userId) => ({ userId, channelId })),
				)
				// Stale rows are found here, not by a `NOT IN` of every id, to stay under the limit.
				const stale = current.map((row) => row.userId).filter((userId) => !desired.has(userId))
				for (const ids of Array.chunksOf(stale, ID_BATCH)) {
					yield* db.run(
						SQLite.deleteFrom(schema.channelAccessTable).where(($) => [
							$.channelId.eq(channelId),
							$.userId.in_(...ids),
						]),
					)
				}
			})

			const removeChannel = Effect.fn("ChannelAccessSyncService.removeChannel")(function* (
				channelId: ChannelId,
			) {
				yield* db.run(
					SQLite.deleteFrom(schema.channelAccessTable).where(($) => [$.channelId.eq(channelId)]),
				)
			})

			const syncChannel = Effect.fn("ChannelAccessSyncService.syncChannel")(function* (
				channelId: ChannelId,
			) {
				const channelOption = yield* db.first(
					SQLite.from(schema.channelsTable)
						.select("id", "type", "organizationId", "parentChannelId")
						.where(($) => [$.id.eq(channelId), $.deletedAt.isNull()])
						.limit(1),
				)

				if (channelOption._tag === "None") {
					yield* removeChannel(channelId)
					return
				}
				const channel = channelOption.value

				let userIds: readonly UserId[] = []

				if (channel.type === "public") {
					const members = yield* db.run(
						SQLite.from(schema.organizationMembersTable)
							.select("userId")
							.where(($) => [
								$.organizationId.eq(channel.organizationId),
								$.deletedAt.isNull(),
							]),
					)
					userIds = members.map((row) => row.userId)
				} else if (
					channel.type === "private" ||
					channel.type === "direct" ||
					channel.type === "single"
				) {
					const members = yield* db.run(
						SQLite.from(schema.channelMembersTable, "cm")
							.innerJoin(schema.organizationMembersTable, "om", (cm, om) =>
								SQLite.and(
									om.organizationId.eq(channel.organizationId),
									om.userId.eq(cm.userId),
									om.deletedAt.isNull(),
								),
							)
							.select(($) => ({ userId: $.userId }))
							.where(($) => [$.channelId.eq(channel.id), $.deletedAt.isNull()]),
					)
					userIds = members.map((row) => row.userId)
				} else if (channel.type === "thread") {
					if (!channel.parentChannelId) {
						yield* upsertChannelUsers(channel.id, channel.organizationId, [])
						return
					}
					const parentChannelId = channel.parentChannelId

					const parentAccess = yield* db.run(
						SQLite.from(schema.channelAccessTable, "ca")
							.innerJoin(schema.organizationMembersTable, "om", (ca, om) =>
								SQLite.and(
									om.organizationId.eq(channel.organizationId),
									om.userId.eq(ca.userId),
									om.deletedAt.isNull(),
								),
							)
							.select(($) => ({ userId: $.userId }))
							.where(($) => [
								$.channelId.eq(parentChannelId),
								$.organizationId.eq(channel.organizationId),
							]),
					)
					userIds = parentAccess.map((row) => row.userId)
				}

				// If channel is part of a connect conversation, add cross-org participants
				const connectMount = yield* db.first(
					SQLite.from(schema.connectConversationChannelsTable)
						.select("conversationId")
						.where(($) => [$.channelId.eq(channelId), $.deletedAt.isNull()])
						.limit(1),
				)

				if (connectMount._tag === "Some") {
					const conversationId = connectMount.value.conversationId
					const participants = yield* db.run(
						SQLite.from(schema.connectParticipantsTable)
							.select("userId")
							.where(($) => [$.conversationId.eq(conversationId), $.deletedAt.isNull()]),
					)
					userIds = [...userIds, ...participants.map((p) => p.userId)]
				}

				yield* upsertChannelUsers(channel.id, channel.organizationId, userIds)
			})

			const syncChildThreads = Effect.fn("ChannelAccessSyncService.syncChildThreads")(function* (
				parentChannelId: ChannelId,
			) {
				const childThreads = yield* db.run(
					SQLite.from(schema.channelsTable)
						.select("id")
						.where(($) => [
							$.parentChannelId.eq(parentChannelId),
							$.type.eq("thread"),
							$.deletedAt.isNull(),
						]),
				)

				yield* Effect.forEach(childThreads, (thread) => syncChannel(thread.id), { concurrency: 10 })
			})

			const syncUserInOrganization = Effect.fn("ChannelAccessSyncService.syncUserInOrganization")(
				function* (userId: UserId, organizationId: OrganizationId) {
					const activeMembership = yield* db.run(
						SQLite.from(schema.organizationMembersTable)
							.select("id")
							.where(($) => [
								$.organizationId.eq(organizationId),
								$.userId.eq(userId),
								$.deletedAt.isNull(),
							])
							.limit(1),
					)

					if (activeMembership.length === 0) {
						yield* db.run(
							SQLite.deleteFrom(schema.channelAccessTable).where(($) => [
								$.userId.eq(userId),
								$.organizationId.eq(organizationId),
							]),
						)
						return
					}

					const channels = yield* db.run(
						SQLite.from(schema.channelsTable)
							.select("id", "type", "parentChannelId")
							.where(($) => [$.organizationId.eq(organizationId), $.deletedAt.isNull()]),
					)

					const membershipChannels = yield* db.run(
						SQLite.from(schema.channelMembersTable, "cm")
							.innerJoin(schema.channelsTable, "c", (cm, c) =>
								SQLite.and(
									c.id.eq(cm.channelId),
									c.organizationId.eq(organizationId),
									c.deletedAt.isNull(),
								),
							)
							.select(($) => ({ channelId: $.channelId }))
							.where(($) => [$.userId.eq(userId), $.deletedAt.isNull()]),
					)

					const baseChannelIds = new Set<ChannelId>(
						channels.filter((channel) => channel.type === "public").map((channel) => channel.id),
					)
					for (const memberChannel of membershipChannels) {
						baseChannelIds.add(memberChannel.channelId)
					}

					const threadChannelIds = channels
						.filter(
							(channel) =>
								channel.type === "thread" &&
								channel.parentChannelId !== null &&
								baseChannelIds.has(channel.parentChannelId),
						)
						.map((channel) => channel.id)

					const desired = new Set<ChannelId>([...baseChannelIds, ...threadChannelIds])
					const current = yield* db.run(
						SQLite.from(schema.channelAccessTable)
							.select("channelId")
							.where(($) => [$.userId.eq(userId), $.organizationId.eq(organizationId)]),
					)
					yield* upsertRows(
						organizationId,
						[...desired].sort().map((channelId) => ({ userId, channelId })),
					)
					const stale = current
						.map((row) => row.channelId)
						.filter((channelId) => !desired.has(channelId))
					for (const ids of Array.chunksOf(stale, ID_BATCH)) {
						yield* db.run(
							SQLite.deleteFrom(schema.channelAccessTable).where(($) => [
								$.userId.eq(userId),
								$.organizationId.eq(organizationId),
								$.channelId.in_(...ids),
							]),
						)
					}
				},
			)

			return {
				syncChannel,
				syncChildThreads,
				syncUserInOrganization,
				removeChannel,
			}
		}),
	},
) {
	static readonly layer = Layer.effect(this, this.make)
}
