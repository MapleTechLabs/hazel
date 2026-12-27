/**
 * Hazel Connect inside an `OrgObject` (`../connect-wire.ts` for who owns what).
 *
 * Host side: the conversation, every mount (a copy of each guest's), the participants (host
 * channel members, and each guest org's readers of its mount as that org reports them). The host
 * channel's access is its own `channel_access` plus the participants (`ChannelAccessSyncService`),
 * projected with `setViewers`, so guests pass `ChannelViewers.require` in the host `ChannelObject`.
 *
 * Guest side: its mounted channel (whose `channel_index` row points at the host channel) and the
 * host's snapshot of the conversation. Recomputing the mount's access reports its readers to the
 * host as participants (`./channel-access.ts`).
 */
import { Crypto } from "@hazel/backend-core"
import { Database, SQLite, schema } from "@hazel/db"
import {
	type ChannelId,
	type ConnectConversationId,
	ConnectParticipantId,
	type OrganizationId,
	type UserId,
} from "@hazel/schema"
import { UnauthorizedError } from "@hazel/domain"
import { Clock, Effect, Option } from "effect"
import {
	ConnectOrgEffects,
	type ConversationSnapshotPayload,
	fromConversationWire,
	fromMountWire,
	type MountWire,
	type SetParticipantsPayload,
	toConversationWire,
	toMountWire,
} from "../connect-wire"
import { byIdBatch } from "../../../lib/sql-limits"
import { type EffectSender, enqueueEffect, isOrgSender } from "../effects/registry"
import { orgTarget } from "../kinds"
import { deleteObjectMeta, readObjectMeta, writeObjectMeta } from "../meta"
// `./channel-access.ts` imports this module back.
import { syncChannelAccess, syncSharedChannel } from "./channel-access"
import { dropMountedSearch, exportToGuest } from "./message-search"
import { dropMountedVoice } from "./voice"
import { removeUserProjection, upsertUserProjection } from "./projections"

/** Derived from `parts`, so a repeated delivery writes the same row. */
export const stableParticipantId = (...parts: ReadonlyArray<string>) =>
	Effect.map(
		Crypto.use((crypto) => crypto.stableUuid(`connect:${parts.join(":")}`, 8)),
		(id) => ConnectParticipantId.make(id),
	)

/**
 * The id of a person's participant row for one organization: they have one for each organization
 * that lets them read the conversation. It is the row they have, else the person's id in the
 * conversation, else (another organization's row has that one, ended or not) an id with the
 * organization.
 */
export const participantIdFor = Effect.fn("OrgObject.connectParticipantIdFor")(function* (
	conversationId: ConnectConversationId,
	userId: UserId,
	homeOrganizationId: OrganizationId,
) {
	const db = yield* Database.Database
	const entries = yield* db.run(
		SQLite.from(schema.connectParticipantsTable)
			.select("id", "homeOrganizationId", "deletedAt")
			.where(($) => [$.conversationId.eq(conversationId), $.userId.eq(userId)])
			.orderBy(($) => [[$.deletedAt, "asc"]]),
	)
	const own = entries.find((entry) => entry.homeOrganizationId === homeOrganizationId)
	if (own !== undefined) return own.id
	const shared = yield* stableParticipantId(conversationId, userId)
	return entries.some((entry) => entry.id === shared)
		? yield* stableParticipantId(conversationId, userId, homeOrganizationId)
		: shared
})

export const conversationOf = (conversationId: ConnectConversationId) =>
	Effect.flatMap(Database.Database, (db) =>
		db.first(
			SQLite.from(schema.connectConversationsTable)
				.select()
				.where(($) => [$.id.eq(conversationId)])
				.limit(1),
		),
	)

/** The live mount of a channel of this org (host or guest). */
export const activeMountOf = (channelId: ChannelId) =>
	Effect.flatMap(Database.Database, (db) =>
		db.first(
			SQLite.from(schema.connectConversationChannelsTable)
				.select()
				.where(($) => [$.channelId.eq(channelId), $.isActive.eq(true), $.deletedAt.isNull()])
				.limit(1),
		),
	)

export const mountsOf = (conversationId: ConnectConversationId) =>
	Effect.flatMap(Database.Database, (db) =>
		db.run(
			SQLite.from(schema.connectConversationChannelsTable)
				.select()
				.where(($) => [$.conversationId.eq(conversationId)]),
		),
	)

/** The host channel whose object holds a guest mount's messages; null for a channel of this org's own. */
export const hostChannelOf = Effect.fn("OrgObject.hostChannelOf")(function* (channelId: ChannelId) {
	const mount = yield* activeMountOf(channelId)
	if (Option.isNone(mount) || mount.value.role !== "guest") return null
	const conversation = yield* conversationOf(mount.value.conversationId)
	return Option.isSome(conversation) ? conversation.value.hostChannelId : null
})

const settlingKey = (channelId: ChannelId) => `connectMountSettling:${channelId}`

/** How long a mount waits for its host's first word before it takes people without it. */
const SETTLING_MS = 24 * 60 * 60 * 1000

/**
 * Guest: tell the host of the mount just made. Until the host's snapshot names it, the mount is
 * settling: it does not have the host channel's type yet, so who may join is not known.
 */
export const announceMount = Effect.fn("OrgObject.connectAnnounceMount")(function* (
	hostOrganizationId: OrganizationId,
	mount: schema.ConnectConversationChannel,
) {
	yield* writeObjectMeta(settlingKey(mount.channelId), String(yield* Clock.currentTimeMillis))
	yield* enqueueEffect(ConnectOrgEffects.mountAdded, orgTarget(hostOrganizationId), {
		mount: toMountWire(mount),
	})
})

/** The channel takes people: it is not a guest's mount that is still settling. */
export const requireSettledMount = Effect.fn("OrgObject.requireSettledMount")(function* (
	channelId: ChannelId,
) {
	const since = yield* readObjectMeta(settlingKey(channelId))
	if (Option.isNone(since)) return
	const mount = yield* activeMountOf(channelId)
	// The marker may be of an earlier mount: a channel shared onward since has a host mount.
	if (Option.isNone(mount) || mount.value.role !== "guest") return
	if ((yield* Clock.currentTimeMillis) - Number(since.value) >= SETTLING_MS) return
	return yield* new UnauthorizedError({
		message: "The shared channel is still being set up",
		detail: `channelId=${channelId}`,
	})
})

const isLive = (mount: schema.ConnectConversationChannel) => mount.isActive && mount.deletedAt === null

const upsertMount = (row: schema.ConnectConversationChannel) =>
	Effect.flatMap(Database.Database, (db) => {
		const { id: _id, ...set } = row
		return db.run(
			SQLite.insertInto(schema.connectConversationChannelsTable)
				.values(row)
				.onConflictDoUpdate({ target: ["id"], set }),
		)
	})

const upsertConversation = (row: schema.ConnectConversation) =>
	Effect.flatMap(Database.Database, (db) => {
		const { id: _id, ...set } = row
		return db.run(
			SQLite.insertInto(schema.connectConversationsTable)
				.values(row)
				.onConflictDoUpdate({ target: ["id"], set }),
		)
	})

type ParticipantEntry = Pick<
	schema.ConnectParticipant,
	"conversationId" | "channelId" | "userId" | "homeOrganizationId" | "isExternal" | "addedBy"
>

/**
 * Insert or reactivate the participant row of a person and the organization that lets them read
 * (`participantIdFor`). A row carries its organization's channel; imported ones can carry another's.
 * One that has this row's channel (a person has one live row per channel) gets its own back, or
 * ends when its organization has none in the conversation.
 */
export const upsertParticipant: (
	row: ParticipantEntry,
) => Effect.Effect<
	schema.ConnectParticipant["id"],
	Effect.Error<ReturnType<typeof participantIdFor>>,
	Effect.Services<ReturnType<typeof participantIdFor>>
> = Effect.fn("OrgObject.connectUpsertParticipant")(function* (row) {
	const db = yield* Database.Database
	const id = yield* participantIdFor(row.conversationId, row.userId, row.homeOrganizationId)
	const now = new Date()
	const misplaced = yield* db.first(
		SQLite.from(schema.connectParticipantsTable)
			.select()
			.where(($) => [
				$.channelId.eq(row.channelId),
				$.userId.eq(row.userId),
				$.id.neq(id),
				$.deletedAt.isNull(),
			])
			.limit(1),
	)
	if (Option.isSome(misplaced)) {
		yield* db.run(
			SQLite.update(schema.connectParticipantsTable)
				.set({ deletedAt: now, updatedAt: now })
				.where(($) => [$.id.eq(misplaced.value.id)]),
		)
	}
	yield* db.run(
		SQLite.insertInto(schema.connectParticipantsTable)
			.values({ ...row, id, createdAt: now, updatedAt: now, deletedAt: null })
			.onConflictDoUpdate({
				target: ["id"],
				set: {
					channelId: row.channelId,
					homeOrganizationId: row.homeOrganizationId,
					isExternal: row.isExternal,
					updatedAt: now,
					deletedAt: null,
				},
			}),
	)
	if (Option.isSome(misplaced)) {
		const { conversationId, homeOrganizationId, userId, isExternal, addedBy } = misplaced.value
		const own = (yield* mountsOf(conversationId)).find(
			(mount) =>
				mount.organizationId === homeOrganizationId && mount.isActive && mount.deletedAt === null,
		)
		if (own !== undefined && own.channelId !== row.channelId) {
			yield* upsertParticipant({
				conversationId,
				channelId: own.channelId,
				userId,
				homeOrganizationId,
				isExternal,
				addedBy,
			})
		}
	}
	return id
})

/** Soft-delete `userId`'s participant row for one organization. */
export const removeParticipant = Effect.fn("OrgObject.connectRemoveParticipant")(function* (
	conversationId: ConnectConversationId,
	userId: UserId,
	homeOrganizationId: OrganizationId,
) {
	const db = yield* Database.Database
	const now = new Date()
	yield* db.run(
		SQLite.update(schema.connectParticipantsTable)
			.set({ deletedAt: now, updatedAt: now })
			.where(($) => [
				$.conversationId.eq(conversationId),
				$.userId.eq(userId),
				$.homeOrganizationId.eq(homeOrganizationId),
				$.deletedAt.isNull(),
			]),
	)
})

/** Soft-delete participants; drops their user copies when nothing else here shows them. */
const removeParticipants = Effect.fn("OrgObject.connectRemoveParticipants")(function* (
	rows: ReadonlyArray<{ readonly id: schema.ConnectParticipant["id"]; readonly userId: UserId }>,
) {
	if (rows.length === 0) return
	const db = yield* Database.Database
	const now = new Date()
	yield* byIdBatch(
		rows.map((row) => row.id),
		(ids) =>
			db.run(
				SQLite.update(schema.connectParticipantsTable)
					.set({ deletedAt: now, updatedAt: now })
					.where(($) => [$.id.in_(...ids)]),
			),
	)
	yield* Effect.forEach(rows, (row) => removeUserProjection({ userId: row.userId }), { discard: true })
})

/**
 * Host: `userId`'s membership here changed. Drops their own-org participant rows for channels they
 * are no longer in, or all of them once they left the org. Their user copy stays: messages here
 * still name them.
 */
export const dropFormerHostParticipant = Effect.fn("OrgObject.connectDropFormerHostParticipant")(function* (
	userId: UserId,
	organizationId: OrganizationId,
) {
	const db = yield* Database.Database
	const now = new Date()
	yield* db.run(
		SQLite.update(schema.connectParticipantsTable)
			.set({ deletedAt: now, updatedAt: now })
			.where(($) => [
				$.userId.eq(userId),
				$.homeOrganizationId.eq(organizationId),
				$.deletedAt.isNull(),
				SQLite.not(
					SQLite.inSubquery(
						$.channelId,
						SQLite.from(schema.channelMembersTable, "cm")
							.innerJoin(schema.organizationMembersTable, "om", (cm, om) =>
								SQLite.and(
									om.organizationId.eq(organizationId),
									om.userId.eq(cm.userId),
									om.deletedAt.isNull(),
								),
							)
							.select(($) => ({ channelId: $.channelId }))
							.where(($) => [$.userId.eq(userId), $.deletedAt.isNull()]),
					),
				),
			]),
	)
})

/** Host: the live conversation of `hostChannelId`, created (with the host mount) on first share. */
export const ensureConversation = Effect.fn("OrgObject.connectEnsureConversation")(function* (
	channel: { readonly id: ChannelId; readonly organizationId: OrganizationId },
	createdBy: UserId,
) {
	const mount = yield* activeMountOf(channel.id)
	if (Option.isSome(mount)) {
		const conversation = yield* conversationOf(mount.value.conversationId)
		if (Option.isSome(conversation)) {
			return { conversation: conversation.value, mount: mount.value, created: false }
		}
	}
	const now = new Date()
	const conversation: schema.ConnectConversation = {
		id: crypto.randomUUID() as ConnectConversationId,
		hostOrganizationId: channel.organizationId,
		hostChannelId: channel.id,
		status: "active",
		settings: null,
		createdBy,
		createdAt: now,
		updatedAt: now,
		deletedAt: null,
	}
	const hostMount: schema.ConnectConversationChannel = {
		id: crypto.randomUUID() as schema.ConnectConversationChannel["id"],
		conversationId: conversation.id,
		organizationId: channel.organizationId,
		channelId: channel.id,
		role: "host",
		allowGuestMemberAdds: false,
		isActive: true,
		createdAt: now,
		updatedAt: now,
		deletedAt: null,
	}
	yield* upsertConversation(conversation)
	yield* upsertMount(hostMount)
	yield* Effect.annotateCurrentSpan({ "connect.conversation_id": conversation.id })
	return { conversation, mount: hostMount, created: true }
})

/** Host: send the conversation and its mounts to every guest org that ever mounted it. */
export const publishConversation = Effect.fn("OrgObject.connectPublishConversation")(function* (
	conversationId: ConnectConversationId,
) {
	const conversation = yield* conversationOf(conversationId)
	if (Option.isNone(conversation)) return
	const mounts = yield* mountsOf(conversationId)
	const db = yield* Database.Database
	const hostChannel = yield* db.first(
		SQLite.from(schema.channelsTable)
			.select("name", "icon", "type")
			.where(($) => [$.id.eq(conversation.value.hostChannelId)])
			.limit(1),
	)
	const payload: ConversationSnapshotPayload = {
		conversation: toConversationWire(conversation.value),
		mounts: mounts.map(toMountWire),
		hostChannel: Option.getOrNull(hostChannel),
	}
	const guests = new Set(mounts.filter((m) => m.role === "guest").map((m) => m.organizationId))
	yield* Effect.forEach(
		guests,
		(organizationId) =>
			enqueueEffect(ConnectOrgEffects.conversationSnapshot, orgTarget(organizationId), payload),
		{ discard: true },
	)
	yield* Effect.annotateCurrentSpan({ "connect.guests": guests.size })
})

/** Host: a guest org mounted the conversation. Adds the host channel's members as participants. */
export const mountAdded = Effect.fn("OrgObject.connectMountAdded")(function* (payload: {
	readonly mount: MountWire
}) {
	const db = yield* Database.Database
	const conversation = yield* conversationOf(payload.mount.conversationId)
	// Unknown or ended here: a stale delivery.
	if (Option.isNone(conversation) || conversation.value.deletedAt !== null) return
	const { hostChannelId, hostOrganizationId } = conversation.value
	yield* upsertMount(fromMountWire(payload.mount))
	yield* db.run(
		SQLite.update(schema.connectConversationsTable)
			.set({ status: "active", updatedAt: new Date() })
			.where(($) => [$.id.eq(conversation.value.id)]),
	)
	// A channel membership outlives leaving the org, so the org's is checked too.
	const hostMembers = yield* db.run(
		SQLite.from(schema.channelMembersTable, "cm")
			.innerJoin(schema.organizationMembersTable, "om", (cm, om) =>
				SQLite.and(
					om.organizationId.eq(hostOrganizationId),
					om.userId.eq(cm.userId),
					om.deletedAt.isNull(),
				),
			)
			.select(($) => ({ userId: $.userId }))
			.where(($) => [$.channelId.eq(hostChannelId), $.deletedAt.isNull()]),
	)
	yield* Effect.forEach(
		hostMembers,
		(member) =>
			upsertParticipant({
				conversationId: conversation.value.id,
				channelId: hostChannelId,
				userId: member.userId,
				homeOrganizationId: hostOrganizationId,
				isExternal: false,
				addedBy: null,
			}),
		{ discard: true },
	)
	yield* syncSharedChannel(hostChannelId)
	yield* publishConversation(conversation.value.id)
	// After the snapshot (same target, FIFO): the guest's search gets the history before the share.
	yield* exportToGuest(hostChannelId, {
		organizationId: payload.mount.organizationId,
		channelId: payload.mount.channelId,
	})
})

/** Host: replace a guest org's participants with the readers of its mount. */
export const setParticipants = Effect.fn("OrgObject.connectSetParticipants")(function* (
	payload: SetParticipantsPayload,
) {
	const db = yield* Database.Database
	const conversation = yield* conversationOf(payload.conversationId)
	if (Option.isNone(conversation) || conversation.value.deletedAt !== null) return
	const mount = yield* db.first(
		SQLite.from(schema.connectConversationChannelsTable)
			.select("id")
			.where(($) => [
				$.conversationId.eq(payload.conversationId),
				$.organizationId.eq(payload.organizationId),
				$.role.eq("guest"),
				$.isActive.eq(true),
				$.deletedAt.isNull(),
			])
			.limit(1),
	)
	// The org is not (or no longer) mounted here.
	if (Option.isNone(mount)) return

	const current = yield* db.run(
		SQLite.from(schema.connectParticipantsTable)
			.select("id", "userId")
			.where(($) => [
				$.conversationId.eq(payload.conversationId),
				$.homeOrganizationId.eq(payload.organizationId),
				$.deletedAt.isNull(),
			]),
	)
	const next = new Set(payload.users.map((user) => user.id))
	yield* Effect.forEach(payload.users, upsertUserProjection, { discard: true })
	yield* Effect.forEach(
		payload.users,
		(user) =>
			upsertParticipant({
				conversationId: payload.conversationId,
				channelId: payload.channelId,
				userId: user.id,
				homeOrganizationId: payload.organizationId,
				isExternal: true,
				addedBy: payload.addedBy,
			}),
		{ discard: true },
	)
	const removed = current.filter((row) => !next.has(row.userId))
	yield* removeParticipants(removed)
	yield* Effect.annotateCurrentSpan({
		"connect.participants": next.size,
		"connect.participants_removed": removed.length,
	})
	yield* syncSharedChannel(conversation.value.hostChannelId)
})

/** Host: take `organizationId` out of the conversation (its mount and its participants). */
export const removeGuestOrg = Effect.fn("OrgObject.connectRemoveGuestOrg")(function* (
	conversationId: ConnectConversationId,
	organizationId: OrganizationId,
) {
	const db = yield* Database.Database
	const conversation = yield* conversationOf(conversationId)
	if (Option.isNone(conversation)) return
	const now = new Date()
	yield* db.run(
		SQLite.update(schema.connectConversationChannelsTable)
			.set({ isActive: false, deletedAt: now, updatedAt: now })
			.where(($) => [
				$.conversationId.eq(conversationId),
				$.organizationId.eq(organizationId),
				$.role.eq("guest"),
				$.deletedAt.isNull(),
			]),
	)
	const participants = yield* db.run(
		SQLite.from(schema.connectParticipantsTable)
			.select("id", "userId")
			.where(($) => [
				$.conversationId.eq(conversationId),
				$.homeOrganizationId.eq(organizationId),
				$.deletedAt.isNull(),
			]),
	)
	yield* removeParticipants(participants)
	yield* syncSharedChannel(conversation.value.hostChannelId)
	yield* publishConversation(conversationId)
})

/**
 * Guest: this org leaves the conversation. Its mount goes (the host is told), its mounted channel
 * is its own again (index row, object), and the host channel's messages leave its search.
 */
export const leaveConversation = Effect.fn("OrgObject.connectLeaveConversation")(function* (
	conversationId: ConnectConversationId,
	organizationId: OrganizationId,
	hostOrganizationId: OrganizationId,
) {
	const db = yield* Database.Database
	const now = new Date()
	const mounts = yield* db.run(
		SQLite.from(schema.connectConversationChannelsTable)
			.select("channelId")
			.where(($) => [
				$.conversationId.eq(conversationId),
				$.organizationId.eq(organizationId),
				$.deletedAt.isNull(),
			]),
	)
	yield* db.run(
		SQLite.update(schema.connectConversationChannelsTable)
			.set({ isActive: false, deletedAt: now, updatedAt: now })
			.where(($) => [$.conversationId.eq(conversationId), $.organizationId.eq(organizationId)]),
	)
	yield* enqueueEffect(ConnectOrgEffects.mountRemoved, orgTarget(hostOrganizationId), {
		conversationId,
		organizationId,
	})
	yield* Effect.forEach(
		mounts,
		(mount) =>
			syncChannelAccess(mount.channelId).pipe(
				Effect.andThen(dropMountedSearch(mount.channelId)),
				Effect.andThen(dropMountedVoice(mount.channelId)),
			),
		{ discard: true },
	)
})

/**
 * Guest: the directory refused this org's accept (the invite was revoked or declined first), so
 * the mount the accept made comes down. No second mount can exist meanwhile: an accept refuses an
 * org already mounted.
 */
const inviteAcceptLost = Effect.fn("OrgObject.connectInviteAcceptLost")(function* (
	payload: typeof ConnectOrgEffects.inviteAcceptLost.payload.Type,
) {
	const conversation = yield* conversationOf(payload.conversationId)
	if (Option.isNone(conversation)) return
	yield* leaveConversation(
		payload.conversationId,
		payload.organizationId,
		conversation.value.hostOrganizationId,
	)
})

/** Host: end the conversation for everyone. Messages keep their `conversationId`. */
export const endConversation = Effect.fn("OrgObject.connectEndConversation")(function* (
	conversationId: ConnectConversationId,
) {
	const db = yield* Database.Database
	const conversation = yield* conversationOf(conversationId)
	if (Option.isNone(conversation)) return
	const now = new Date()
	yield* db.run(
		SQLite.update(schema.connectConversationChannelsTable)
			.set({ isActive: false, deletedAt: now, updatedAt: now })
			.where(($) => [$.conversationId.eq(conversationId), $.deletedAt.isNull()]),
	)
	const participants = yield* db.run(
		SQLite.from(schema.connectParticipantsTable)
			.select("id", "userId")
			.where(($) => [$.conversationId.eq(conversationId), $.deletedAt.isNull()]),
	)
	yield* removeParticipants(participants)
	yield* db.run(
		SQLite.update(schema.connectConversationsTable)
			.set({ status: "disconnected", deletedAt: now, updatedAt: now })
			.where(($) => [$.id.eq(conversationId)]),
	)
	yield* syncSharedChannel(conversation.value.hostChannelId)
	yield* publishConversation(conversationId)
})

/**
 * Guest: the host's conversation and mounts replace the copies here. This org may have mounted the
 * conversation more than once: a mount is live or ended by itself. A live one's channel follows the
 * host channel's name, icon and type; one that ends takes what it brought with it (readers, search,
 * the call), and its channel is this org's own again. A mount that ended here stays ended, whatever
 * a snapshot sent before the host heard of it says: sharing again makes a new mount.
 */
export const conversationSnapshot = Effect.fn("OrgObject.connectConversationSnapshot")(function* (
	payload: ConversationSnapshotPayload,
) {
	const db = yield* Database.Database
	const channelIds = payload.mounts.filter((m) => m.role === "guest").map((m) => m.channelId)
	const local =
		channelIds.length === 0
			? []
			: yield* db.run(
					SQLite.from(schema.channelsTable)
						.select("id", "name", "icon", "type")
						.where(($) => [$.id.in_(...channelIds)]),
				)
	// Not mounted here (a stray delivery): keep nothing.
	if (local.length === 0) return
	const known = yield* mountsOf(payload.conversation.id)
	const ended = new Set(known.filter((mount) => mount.deletedAt !== null).map((mount) => mount.id))
	const wasLive = new Set(known.filter(isLive).map((mount) => mount.channelId))

	yield* upsertConversation(fromConversationWire(payload.conversation))
	// Ended ones first: an org has one live mount of a conversation at a time.
	const mounts = payload.mounts
		.map(fromMountWire)
		.filter((mount) => !(ended.has(mount.id) && isLive(mount)))
		.sort((a, b) => Number(isLive(a)) - Number(isLive(b)))
	yield* Effect.forEach(mounts, upsertMount, { discard: true })

	const live = new Set(
		(yield* mountsOf(payload.conversation.id)).filter(isLive).map((mount) => mount.channelId),
	)
	for (const channel of local) {
		if (payload.hostChannel !== null) yield* deleteObjectMeta(settlingKey(channel.id))
		const before = wasLive.has(channel.id)
		const now = live.has(channel.id) && payload.conversation.deletedAt === null
		if (!before && !now) continue
		const host = payload.hostChannel
		const renamed = host !== null && (host.name !== channel.name || host.icon !== channel.icon)
		const retyped = host !== null && host.type !== channel.type
		if (host !== null && (renamed || retyped)) {
			yield* db.run(
				SQLite.update(schema.channelsTable)
					.set({ name: host.name, icon: host.icon, type: host.type, updatedAt: new Date() })
					.where(($) => [$.id.eq(channel.id)]),
			)
		}
		if (retyped || before !== now) yield* syncSharedChannel(channel.id)
		// Removed by the host (or the conversation ended): the host channel's messages leave search.
		if (before && !now) {
			yield* dropMountedSearch(channel.id)
			yield* dropMountedVoice(channel.id)
		}
	}
})

/** Host: the host channel's name, icon or type changed; guests' mounts mirror it. */
export const publishHostChannel = Effect.fn("OrgObject.connectPublishHostChannel")(function* (
	channelId: ChannelId,
) {
	const mount = yield* activeMountOf(channelId)
	if (Option.isNone(mount) || mount.value.role !== "host") return
	yield* publishConversation(mount.value.conversationId)
})

/**
 * Who may send a Connect effect here (`../effects/deliver.ts` runs it in the receiving
 * transaction): a guest org only about its own mount and readers, the host org only about a
 * conversation it hosts (and never one this org already knows under another host). Other kinds
 * pass. `Some(reason)` refuses.
 */
export const connectSenderRefusal = Effect.fn("OrgObject.connectSenderRefusal")(function* (
	kind: string,
	payload: unknown,
	sender: EffectSender,
) {
	const fromOrg = (organizationId: OrganizationId, what: string) =>
		isOrgSender(sender, organizationId)
			? Option.none<string>()
			: Option.some(
					`${kind} ${what} ${organizationId} sent by ${sender.kind}${"id" in sender ? `:${sender.id}` : ""}`,
				)
	switch (kind) {
		case ConnectOrgEffects.mountAdded.name: {
			const { mount } = payload as typeof ConnectOrgEffects.mountAdded.payload.Type
			if (mount.role !== "guest") return Option.some(`${kind} must add a guest mount`)
			return fromOrg(mount.organizationId, "for org")
		}
		case ConnectOrgEffects.setParticipants.name:
		case ConnectOrgEffects.mountRemoved.name:
		// Sent by the guest org's own directory delivery, about itself.
		case ConnectOrgEffects.inviteAcceptLost.name: {
			const { organizationId } = payload as { readonly organizationId: OrganizationId }
			return fromOrg(organizationId, "for org")
		}
		case ConnectOrgEffects.conversationSnapshot.name: {
			const { conversation } = payload as ConversationSnapshotPayload
			const refused = fromOrg(conversation.hostOrganizationId, "hosted by")
			if (Option.isSome(refused)) return refused
			const known = yield* conversationOf(conversation.id)
			if (
				Option.isSome(known) &&
				(known.value.hostOrganizationId !== conversation.hostOrganizationId ||
					known.value.hostChannelId !== conversation.hostChannelId)
			) {
				return Option.some(`${kind}: conversation ${conversation.id} has another host here`)
			}
			return Option.none()
		}
		default:
			return Option.none()
	}
})

export const connectOrgReceivers = {
	"org.connectMountAdded": mountAdded,
	"org.connectSetParticipants": setParticipants,
	"org.connectMountRemoved": (payload: {
		readonly conversationId: ConnectConversationId
		readonly organizationId: OrganizationId
	}) => removeGuestOrg(payload.conversationId, payload.organizationId),
	"org.connectConversationSnapshot": conversationSnapshot,
	"org.connectInviteAcceptLost": inviteAcceptLost,
}
