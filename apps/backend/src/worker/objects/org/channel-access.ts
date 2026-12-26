/**
 * A channel's access, inside its `OrgObject`: recompute the org-local `channel_access`
 * (`ChannelAccessSyncService`, which reads only org tables), then project it, in the same
 * transaction, through the outbox:
 *
 * - `channel.setViewers` to the channel's `ChannelObject` (its readers, their roles, the bots that
 *   get its events, its org and conversation);
 * - `directory.upsertChannelIndex`, so the api Worker routes the channel's RPCs.
 *
 * A Connect guest mount instead reports its readers to the host org (`./connect.ts`), and its
 * index row points at the host channel.
 *
 * The object delivers `setViewers` right after the commit, before the RPC answers, even while
 * another request's drain runs; the alarm retries whatever failed. Call `syncChannelAccess` (or `syncChannelTree` for a channel and
 * its threads) wherever a handler called `channelAccessSync.syncChannel`, and `syncMemberAccess`
 * where it called `syncUserInOrganization` (membership and org member changes).
 */
import { Database, SQLite, schema } from "@hazel/db"
import type { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { Clock, Effect, Option } from "effect"
import { byIdBatch } from "../../../lib/sql-limits"
import { ChannelAccessSyncService } from "../../../services/channel-access-sync"
import { ChannelEffects, type SetViewersPayload } from "../effects/channel-effects"
import { DirectoryEffects } from "../effects/directory-effects"
import { enqueueEffect } from "../effects/registry"
import { readObjectMeta, writeObjectMeta } from "../meta"
import { UserEffects } from "../effects/user-effects"
import { ConnectOrgEffects } from "../connect-wire"
import { channelTarget, orgTarget, userTarget } from "../kinds"
import { endFormerMemberRings } from "./call-ring"
import { activeMountOf, conversationOf, dropFormerHostParticipant, mountsOf } from "./connect"
import { publishCustomerMembers } from "./customer-members"
import { toUserProjection } from "./projections"

/** The channel's `setViewers` payload from the org's current tables; `None` for an unknown channel. */
export const channelViewersPayload = Effect.fn("OrgObject.channelViewersPayload")(function* (
	channelId: ChannelId,
) {
	const db = yield* Database.Database
	const channel = yield* db.first(
		SQLite.from(schema.channelsTable)
			.select("id", "organizationId", "deletedAt")
			.where(($) => [$.id.eq(channelId)])
			.limit(1),
	)
	if (Option.isNone(channel)) {
		return Option.none<{
			payload: SetViewersPayload
			deletedAt: Date | null
			role: "host" | "guest" | null
		}>()
	}
	const organizationId = channel.value.organizationId
	const org = yield* db.first(
		SQLite.from(schema.organizationsTable)
			.select("deletedAt")
			.where(($) => [$.id.eq(organizationId)])
			.limit(1),
	)
	// A deleted org's channels are gone with it (`publishOrgChannelsRemoval`).
	const deletedAt = channel.value.deletedAt ?? Option.getOrUndefined(org)?.deletedAt ?? null

	const mount = yield* activeMountOf(channelId)
	// A host channel's other mounts: guest channel ids routed to this channel's object.
	const mountChannelIds = Option.isNone(mount)
		? []
		: (yield* mountsOf(mount.value.conversationId))
				.filter((row) => row.channelId !== channelId && row.isActive && row.deletedAt === null)
				.map((row) => row.channelId)

	const access = yield* db.run(
		SQLite.from(schema.channelAccessTable)
			.select("userId")
			.where(($) => [$.channelId.eq(channelId)]),
	)
	const members = yield* db.run(
		SQLite.from(schema.organizationMembersTable)
			.select("userId", "role")
			.where(($) => [$.organizationId.eq(organizationId), $.deletedAt.isNull()]),
	)
	const participants = Option.isNone(mount)
		? []
		: yield* db.run(
				SQLite.from(schema.connectParticipantsTable)
					.select("userId", "homeOrganizationId")
					.where(($) => [
						$.conversationId.eq(mount.value.conversationId),
						$.homeOrganizationId.neq(organizationId),
						$.deletedAt.isNull(),
					]),
			)
	const roleOf = new Map(members.map((member) => [member.userId, member.role]))
	const homeOf = new Map(participants.map((p) => [p.userId, p.homeOrganizationId]))

	const installed = yield* db.run(
		SQLite.from(schema.botInstallationsTable)
			.select("botId", "region")
			.where(($) => [$.organizationId.eq(organizationId)]),
	)
	const regionOf = new Map(installed.map((row) => [row.botId, row.region]))
	const bots = yield* byIdBatch(
		installed.map((row) => row.botId),
		(ids) =>
			db.run(
				SQLite.from(schema.botsTable)
					.select("id", "userId")
					.where(($) => [$.id.in_(...ids), $.deletedAt.isNull()]),
			),
	)

	const deleted = deletedAt !== null
	const payload: SetViewersPayload = {
		organizationId,
		conversationId: Option.isSome(mount) ? mount.value.conversationId : null,
		mountChannelIds: deleted ? [] : mountChannelIds,
		viewers: deleted
			? []
			: access.map(({ userId }) => {
					const role = roleOf.get(userId)
					return role === undefined
						? {
								userId,
								organizationId: homeOf.get(userId) ?? organizationId,
								role: "guest" as const,
							}
						: { userId, organizationId, role }
				}),
		bots: deleted
			? []
			: bots.map((bot) => ({
					botId: bot.id,
					botUserId: bot.userId,
					region: regionOf.get(bot.id) ?? null,
				})),
	}
	return Option.some({
		payload,
		deletedAt,
		role: Option.isSome(mount) ? mount.value.role : null,
	})
})

const VIEWERS_VERSION_KEY = "viewersVersion"

/**
 * The next `setViewers` version: past the last one and at least the clock, so it keeps increasing
 * even if the org's meta were lost. Inside the write's transaction, so writes can't share one.
 */
const nextViewersVersion = Effect.gen(function* () {
	const last = Option.getOrElse(Option.map(yield* readObjectMeta(VIEWERS_VERSION_KEY), Number), () => 0)
	const version = Math.max(last + 1, yield* Clock.currentTimeMillis)
	yield* writeObjectMeta(VIEWERS_VERSION_KEY, String(version))
	return version
})

/**
 * `grant`: this write only adds access to the channel (it created the channel, or a member gained
 * it), so the delivery revokes nothing and need not land before the answer.
 */
export interface PublishAccessOptions {
	readonly grant?: boolean
}

/**
 * Project the channel's current access: `setViewers` and its directory index row (outbox). The
 * object delivers `setViewers` right after the commit, before it answers, even while a drain is
 * running (`urgentKinds` in `../runtime.ts`), so a removed member loses access in the request.
 * A grant (`options.grant`) is `grantViewers` instead, delivered just after the answer: it
 * revokes nothing, and the channel's object may be new or idle (a second or more to start).
 */
export const publishChannelAccess = Effect.fn("OrgObject.publishChannelAccess")(function* (
	channelId: ChannelId,
	options?: PublishAccessOptions,
) {
	const computed = yield* channelViewersPayload(channelId)
	if (Option.isNone(computed)) return
	const { payload, deletedAt, role } = computed.value
	const hostChannelId = role === "guest" ? yield* publishGuestMount(channelId, payload) : null
	// A guest mount's messages live in the host channel's object; its own object stays unused.
	if (hostChannelId === null) {
		const version = yield* nextViewersVersion
		const effect = options?.grant === true ? ChannelEffects.grantViewers : ChannelEffects.setViewers
		yield* enqueueEffect(effect, channelTarget(channelId), { ...payload, version })
	}
	yield* enqueueEffect(
		DirectoryEffects.upsertChannelIndex,
		{ kind: "directory" },
		{
			channelId,
			organizationId: payload.organizationId,
			hostChannelId,
			deletedAt: deletedAt === null ? null : deletedAt.toISOString(),
		},
	)
})

/**
 * A Connect guest mount: report its readers to the host org as participants (they become viewers
 * of the host channel). Returns the host channel, which the mount's `channel_index` row names.
 */
const publishGuestMount = Effect.fn("OrgObject.publishGuestMount")(function* (
	channelId: ChannelId,
	payload: SetViewersPayload,
) {
	const db = yield* Database.Database
	if (payload.conversationId === null) return null
	const conversation = yield* conversationOf(payload.conversationId)
	if (Option.isNone(conversation)) return null
	const userIds = payload.viewers.map((viewer) => viewer.userId)
	const users = yield* byIdBatch(userIds, (ids) =>
		db.run(
			SQLite.from(schema.usersTable)
				.select()
				.where(($) => [$.id.in_(...ids), $.userType.eq("user")]),
		),
	)
	yield* enqueueEffect(
		ConnectOrgEffects.setParticipants,
		orgTarget(conversation.value.hostOrganizationId),
		{
			conversationId: payload.conversationId,
			organizationId: payload.organizationId,
			channelId,
			users: users.map(toUserProjection),
			addedBy: null,
		},
	)
	return conversation.value.hostChannelId
})

/** Recompute the channel's `channel_access`, then project it. Inside the handler's transaction. */
export const syncChannelAccess = Effect.fn("OrgObject.syncChannelAccess")(function* (
	channelId: ChannelId,
	options?: PublishAccessOptions,
) {
	const channelAccess = yield* ChannelAccessSyncService
	yield* channelAccess.syncChannel(channelId)
	yield* publishChannelAccess(channelId, options)
})

const threadsOf = (channelId: ChannelId) =>
	Effect.flatMap(Database.Database, (db) =>
		db.run(
			SQLite.from(schema.channelsTable)
				.select("id")
				.where(($) => [$.parentChannelId.eq(channelId), $.type.eq("thread")]),
		),
	)

/** The channel and its threads: a parent's access is its threads' too. */
export const syncChannelTree = Effect.fn("OrgObject.syncChannelTree")(function* (channelId: ChannelId) {
	yield* syncChannelAccess(channelId)
	const threads = yield* threadsOf(channelId)
	yield* Effect.forEach(threads, (thread) => syncChannelAccess(thread.id), { discard: true })
})

/** The channel's readers who are in its organization: the ones who read its threads. */
const memberReadersOf = Effect.fn("OrgObject.memberReadersOf")(function* (channelId: ChannelId) {
	const db = yield* Database.Database
	const rows = yield* db.run(
		SQLite.from(schema.channelAccessTable, "ca")
			.innerJoin(schema.organizationMembersTable, "om", (ca, om) =>
				SQLite.and(
					om.organizationId.eq(ca.organizationId),
					om.userId.eq(ca.userId),
					om.deletedAt.isNull(),
				),
			)
			.select(($) => ({ userId: $.userId }))
			.where(($) => [$.channelId.eq(channelId)]),
	)
	return new Set(rows.map((row) => row.userId))
})

/**
 * A shared channel after its participants changed, with its threads when that moved someone of this
 * organization (a guest who is in it too). Most such changes move guests only, who read no thread,
 * so they leave the threads alone; of the threads, only those whose readers changed are projected.
 */
export const syncSharedChannel = Effect.fn("OrgObject.syncSharedChannel")(function* (channelId: ChannelId) {
	const channelAccess = yield* ChannelAccessSyncService
	const before = yield* memberReadersOf(channelId)
	yield* syncChannelAccess(channelId)
	const after = yield* memberReadersOf(channelId)
	if (before.size === after.size && [...before].every((userId) => after.has(userId))) return
	yield* Effect.forEach(
		yield* threadsOf(channelId),
		(thread) =>
			Effect.flatMap(channelAccess.syncChannel(thread.id), (changed) =>
				changed ? publishChannelAccess(thread.id) : Effect.void,
			),
		{ discard: true },
	)
})

/** Whether `userId` reads the channel. */
export const readsChannel = (channelId: ChannelId, userId: UserId) =>
	Effect.flatMap(Database.Database, (db) =>
		db.first(
			SQLite.from(schema.channelAccessTable)
				.select("userId")
				.where(($) => [$.channelId.eq(channelId), $.userId.eq(userId)])
				.limit(1),
		),
	).pipe(Effect.map(Option.isSome))

const accessOf = (userId: UserId) =>
	Effect.flatMap(Database.Database, (db) =>
		db.run(
			SQLite.from(schema.channelAccessTable)
				.select("channelId")
				.where(($) => [$.userId.eq(userId)]),
		),
	).pipe(Effect.map((rows) => new Set(rows.map((row) => row.channelId))))

/**
 * Project `userId`'s membership of `organizationId` (active or removed): the directory's
 * `membership_index` row and the user's `user_organizations` (which `OrgObject`s the client opens).
 */
export const publishMembership = Effect.fn("OrgObject.publishMembership")(function* (
	userId: UserId,
	organizationId: OrganizationId,
) {
	const db = yield* Database.Database
	const member = yield* db.first(
		SQLite.from(schema.organizationMembersTable)
			.select("deletedAt")
			.where(($) => [$.organizationId.eq(organizationId), $.userId.eq(userId)])
			.orderBy(($) => [[$.deletedAt, "asc"]])
			.limit(1),
	)
	const deletedAt = Option.match(member, {
		onNone: () => new Date().toISOString(),
		onSome: (row) => (row.deletedAt === null ? null : row.deletedAt.toISOString()),
	})
	yield* enqueueEffect(
		DirectoryEffects.upsertMembershipIndex,
		{ kind: "directory" },
		{ userId, organizationId, deletedAt },
	)
	yield* enqueueEffect(UserEffects.setOrganization, userTarget(userId), { organizationId, deletedAt })
})

/** This organization's shared channels that `userId` reads through another organization. */
const readAsGuest = Effect.fn("OrgObject.readAsGuest")(function* (
	userId: UserId,
	organizationId: OrganizationId,
) {
	const db = yield* Database.Database
	const rows = yield* db.run(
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
	return new Set(rows.map((row) => row.channelId))
})

/**
 * After `userId`'s membership (org or channel) changed: recompute their `channel_access`, project
 * every channel whose readers changed (all of theirs with `republish`, e.g. a role change), and
 * their membership. Someone who joins or leaves the org and reads a shared channel through another
 * one all along keeps their access, but not their role there. A DM's call that rings them stops
 * ringing once they are out of it. Inside the handler's transaction.
 */
export const syncMemberAccess = Effect.fn("OrgObject.syncMemberAccess")(function* (
	userId: UserId,
	organizationId: OrganizationId,
	options?: {
		readonly republish?: boolean
		readonly membership?: boolean
		/** The channel membership that just ended. */
		readonly left?: schema.ChannelMember
	},
) {
	const channelAccess = yield* ChannelAccessSyncService
	yield* dropFormerHostParticipant(userId, organizationId)
	const before = yield* accessOf(userId)
	yield* channelAccess.syncUserInOrganization(userId, organizationId)
	const after = yield* accessOf(userId)
	const asGuest =
		options?.membership === false ? new Set<ChannelId>() : yield* readAsGuest(userId, organizationId)
	const changed = new Set<ChannelId>()
	for (const id of before) if (!after.has(id) || options?.republish || asGuest.has(id)) changed.add(id)
	// Channels the user only gained: a grant, so the answer does not wait on their objects.
	const granted = new Set<ChannelId>()
	for (const id of after) {
		if (before.has(id) && !options?.republish) continue
		if (before.has(id)) changed.add(id)
		else granted.add(id)
	}
	yield* Effect.forEach(changed, (id) => publishChannelAccess(id), { discard: true })
	yield* endFormerMemberRings(userId, organizationId, options?.left)
	yield* Effect.forEach(granted, (id) => publishChannelAccess(id, { grant: true }), { discard: true })
	if (options?.membership !== false) yield* publishMembership(userId, organizationId)
	// Joined, left, or (`republish`) changed role: the customers object's members.
	if (options?.membership !== false || options?.republish) yield* publishCustomerMembers(organizationId)
	yield* Effect.annotateCurrentSpan({ "org.channels_republished": changed.size })
})

/**
 * The organization was deleted: every channel and thread of it loses its viewers (closing their
 * sockets) and its index row, as `channelViewersPayload` treats them as deleted now.
 */
export const publishOrgChannelsRemoval = Effect.fn("OrgObject.publishOrgChannelsRemoval")(function* (
	organizationId: OrganizationId,
) {
	const db = yield* Database.Database
	const channels = yield* db.run(
		SQLite.from(schema.channelsTable)
			.select("id")
			.where(($) => [$.organizationId.eq(organizationId), $.deletedAt.isNull()]),
	)
	yield* Effect.forEach(channels, (channel) => publishChannelAccess(channel.id), { discard: true })
	yield* Effect.annotateCurrentSpan({ "org.channels_removed": channels.length })
})
