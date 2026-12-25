/**
 * Recomputes `channel_access` from org-local tables. Inside an `OrgObject`, call it through
 * `worker/objects/org/channel-access.ts` (`syncChannelAccess`, `syncChannelTree`, `syncMemberAccess`),
 * which also projects the result. TODO(do-sync): fold into that module and delete this service once
 * bots and chat-sync have moved to those helpers. A Connect host channel's access includes the
 * conversation's participants from other orgs (`worker/objects/org/connect.ts`).
 */
import { Database, SQLite, schema } from "@hazel/db"
import type { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { Array, Context, Effect, Layer } from "effect"
import { ID_BATCH, rowsPerInsert } from "../lib/sql-limits"

/** A `channel_access` row binds 3 parameters, and the upsert's `set` 2 more. */
const ROW_BATCH = rowsPerInsert(3, 2)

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

			/**
			 * Make `userIds` the channel's rows, writing only those that differ (each write is a change
			 * its reader's sync follows). A shared channel's (`rewrite`) are all written: what a guest
			 * sees of the others in it is recomputed from their own row's change. Whether they differed.
			 */
			const upsertChannelUsers = Effect.fn("ChannelAccessSyncService.upsertChannelUsers")(function* (
				channelId: ChannelId,
				organizationId: OrganizationId,
				userIds: readonly UserId[],
				rewrite: boolean,
			) {
				const desired = new Set(userIds)
				const current = yield* db.run(
					SQLite.from(schema.channelAccessTable)
						.select("userId", "organizationId")
						.where(($) => [$.channelId.eq(channelId)]),
				)
				const kept = new Set(
					current.filter((row) => row.organizationId === organizationId).map((row) => row.userId),
				)
				const missing = [...desired].filter((userId) => !kept.has(userId))
				yield* upsertRows(
					organizationId,
					(rewrite ? [...desired] : missing).sort().map((userId) => ({ userId, channelId })),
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
				return missing.length + stale.length > 0
			})

			const removeChannel = Effect.fn("ChannelAccessSyncService.removeChannel")(function* (
				channelId: ChannelId,
			) {
				const removed = yield* db.run(
					SQLite.deleteFrom(schema.channelAccessTable)
						.where(($) => [$.channelId.eq(channelId)])
						.returning("userId"),
				)
				return removed.length > 0
			})

			/** Recompute the channel's rows. True when its readers changed. */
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
					return yield* removeChannel(channelId)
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
						return yield* upsertChannelUsers(channel.id, channel.organizationId, [], false)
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

				// A shared channel is also read by the other orgs' participants. This org's own read it by
				// membership, above: their participant row only lists them, and grants nothing.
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
							.where(($) => [
								$.conversationId.eq(conversationId),
								$.homeOrganizationId.neq(channel.organizationId),
								$.deletedAt.isNull(),
							]),
					)
					userIds = [...userIds, ...participants.map((p) => p.userId)]
				}

				return yield* upsertChannelUsers(
					channel.id,
					channel.organizationId,
					userIds,
					connectMount._tag === "Some",
				)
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

					// Threads take their access from the parent, as in `syncChannel`.
					const membershipChannels = yield* db.run(
						SQLite.from(schema.channelMembersTable, "cm")
							.innerJoin(schema.channelsTable, "c", (cm, c) =>
								SQLite.and(
									c.id.eq(cm.channelId),
									c.organizationId.eq(organizationId),
									c.type.neq("thread"),
									c.deletedAt.isNull(),
								),
							)
							.select(($) => ({ channelId: $.channelId }))
							.where(($) => [$.userId.eq(userId), $.deletedAt.isNull()]),
					)

					// Shared channels they read as another org's participant, as in `syncChannel`.
					const participantChannels = yield* db.run(
						SQLite.from(schema.connectParticipantsTable, "cp")
							.innerJoin(schema.connectConversationChannelsTable, "cc", (cp, cc) =>
								SQLite.and(
									cc.conversationId.eq(cp.conversationId),
									cc.organizationId.eq(organizationId),
									cc.deletedAt.isNull(),
								),
							)
							.select(($) => ({ channelId: $.cc.channelId }))
							.where(($) => [
								$.userId.eq(userId),
								$.homeOrganizationId.neq(organizationId),
								$.deletedAt.isNull(),
							]),
					)

					const baseChannelIds = new Set<ChannelId>(
						channels.filter((channel) => channel.type === "public").map((channel) => channel.id),
					)
					for (const memberChannel of membershipChannels) {
						baseChannelIds.add(memberChannel.channelId)
					}
					const live = new Set(channels.map((channel) => channel.id))
					for (const { channelId } of participantChannels) {
						if (live.has(channelId)) baseChannelIds.add(channelId)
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
