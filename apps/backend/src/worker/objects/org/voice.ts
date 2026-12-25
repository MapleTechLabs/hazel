/**
 * The org's copy of who is in each channel's voice call (`voice_participants`), which its members'
 * sidebars read. The calls themselves are the channels' (`../channel/voice.ts`): this table is
 * written only here, from their deliveries.
 *
 * - `org.setVoiceParticipants`: one of this org's channels sends its call's whole list; the copy
 *   takes it, changing only the rows that differ so an unchanged participant is not sent again.
 * - A direct message's call that goes from nobody to someone rings its other members' phones; one
 *   that ends, or that a member joins, while it still rings stops those rings (`./call-ring.ts`).
 * - Connect: a host channel's call is also its guest mounts' (their readers join the same room), so
 *   the host org passes the list to each guest org (`org.setConnectVoiceParticipants`), stored there
 *   under the guest's mounted channel. A guest that mounts mid-call sees it from the next change.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { ChannelId, type UserId } from "@hazel/schema"
import { Clock, Effect, Option } from "effect"
import { byIdBatch } from "../../../lib/sql-limits"
import { callOriginOf, callRingEndOf, endDmCallRing, ringDmCall, startsCall } from "./call-ring"
import { CurrentEffectSender, enqueueEffect, type EffectSender } from "../effects/registry"
import { orgTarget } from "../kinds"
import {
	type SetConnectVoiceParticipantsPayload,
	type SetVoiceParticipantsPayload,
	VoiceOrgEffects,
	type VoiceParticipantWire,
} from "../voice-wire"

/** Make `channelId`'s rows `participants`, writing only what differs; returns who was in it. */
const replaceParticipants = Effect.fn("OrgObject.replaceVoiceParticipants")(function* (
	channelId: ChannelId,
	participants: ReadonlyArray<VoiceParticipantWire>,
) {
	const db = yield* Database.Database
	const current = yield* db.run(
		SQLite.from(schema.voiceParticipantsTable)
			.select("userId", "joinedAt", "callOrigin")
			.where(($) => [$.channelId.eq(channelId)]),
	)
	const next = new Map<UserId, VoiceParticipantWire>(participants.map((row) => [row.userId, row]))
	const gone = current.filter((row) => !next.has(row.userId)).map((row) => row.userId)
	yield* byIdBatch(gone, (ids) =>
		db.run(
			SQLite.deleteFrom(schema.voiceParticipantsTable).where(($) => [
				$.channelId.eq(channelId),
				$.userId.in_(...ids),
			]),
		),
	)
	const before = current.map(({ userId, joinedAt, callOrigin }) => ({
		userId,
		joinedAt: joinedAt.getTime(),
		callOrigin,
	}))
	// A call lasts from the first join through the last leave. Persist the
	// same identity for subsequent joins and for cold clients syncing later.
	const callOrigin = callOriginOf(before) ?? participants[0] ?? null
	const previous = new Map(current.map((row) => [row.userId, row]))
	const changed = participants.filter((row) => {
		const was = previous.get(row.userId)
		return was === undefined || was.callOrigin === null || was.joinedAt.getTime() !== row.joinedAt
	})
	for (const row of changed) {
		const joinedAt = new Date(row.joinedAt)
		yield* db.run(
			SQLite.insertInto(schema.voiceParticipantsTable)
				.values({ channelId, userId: row.userId, joinedAt, callOrigin })
				.onConflictDoUpdate({ target: ["channelId", "userId"], set: { joinedAt, callOrigin } }),
		)
	}
	yield* Effect.annotateCurrentSpan({
		"voice.participants": participants.length,
		"voice.removed": gone.length,
		"voice.written": changed.length,
	})
	return before
})

/** Host: pass a host channel's list to each guest org, under its mount. */
const forwardToGuests = Effect.fn("OrgObject.forwardVoiceToGuests")(function* (
	channelId: ChannelId,
	participants: ReadonlyArray<VoiceParticipantWire>,
) {
	const db = yield* Database.Database
	const mount = yield* db.first(
		SQLite.from(schema.connectConversationChannelsTable)
			.select("conversationId", "role")
			.where(($) => [$.channelId.eq(channelId), $.isActive.eq(true), $.deletedAt.isNull()])
			.limit(1),
	)
	if (Option.isNone(mount) || mount.value.role !== "host") return
	const conversationId = mount.value.conversationId
	const guests = yield* db.run(
		SQLite.from(schema.connectConversationChannelsTable)
			.select("organizationId", "channelId")
			.where(($) => [
				$.conversationId.eq(conversationId),
				$.role.eq("guest"),
				$.isActive.eq(true),
				$.deletedAt.isNull(),
			]),
	)
	yield* Effect.forEach(
		guests,
		(guest) =>
			enqueueEffect(
				VoiceOrgEffects.setConnectVoiceParticipants,
				orgTarget(guest.organizationId) as { kind: "org"; id: string },
				{ conversationId, channelId: guest.channelId, participants },
			),
		{ discard: true },
	)
})

/** `org.setVoiceParticipants` from one of this org's channels: the channel is the sender. */
export const setVoiceParticipants = Effect.fn("OrgObject.setVoiceParticipants")(function* (
	payload: SetVoiceParticipantsPayload,
) {
	const sender = yield* Effect.serviceOption(CurrentEffectSender)
	if (Option.isNone(sender) || sender.value.kind !== "channel") return
	const channelId = ChannelId.make(sender.value.id)
	// A deleted channel has no call: a list sent before the deletion starts none, and rings nobody.
	const channel = yield* localChannel(channelId)
	const live = Option.isSome(channel) && channel.value.deletedAt === null
	const participants = live ? payload.participants : []
	const before = yield* replaceParticipants(channelId, participants)
	yield* forwardToGuests(channelId, participants)
	// A DM's call that just started rings its other members; one that ended or was answered while
	// ringing stops those rings (`./call-ring.ts`).
	const [caller] = participants
	if (caller !== undefined && startsCall(before.length, participants)) {
		return yield* ringDmCall(channelId, caller)
	}
	const end = callRingEndOf(before, participants, yield* Clock.currentTimeMillis)
	if (end._tag !== "None") yield* endDmCallRing(channelId, end)
})

/**
 * Guest: a host channel's call, for this org's mount of it. A list that arrives after the mount
 * ended (the host sent it before it heard) is dropped: the channel is no longer that call's.
 */
export const setConnectVoiceParticipants = Effect.fn("OrgObject.setConnectVoiceParticipants")(function* (
	payload: SetConnectVoiceParticipantsPayload,
) {
	const db = yield* Database.Database
	const mount = yield* db.first(
		SQLite.from(schema.connectConversationChannelsTable)
			.select("id")
			.where(($) => [
				$.channelId.eq(payload.channelId),
				$.conversationId.eq(payload.conversationId),
				$.role.eq("guest"),
				$.isActive.eq(true),
				$.deletedAt.isNull(),
			])
			.limit(1),
	)
	yield* Effect.annotateCurrentSpan({ "voice.mounted": Option.isSome(mount) })
	if (Option.isNone(mount)) return
	yield* replaceParticipants(payload.channelId, payload.participants)
})

/** Guest: the mount ended; the host channel's call is no longer this channel's. */
export const dropMountedVoice = Effect.fn("OrgObject.dropMountedVoice")(function* (channelId: ChannelId) {
	const db = yield* Database.Database
	yield* db.run(SQLite.deleteFrom(schema.voiceParticipantsTable).where(($) => [$.channelId.eq(channelId)]))
})

export const voiceOrgReceivers = {
	"org.setVoiceParticipants": setVoiceParticipants,
	"org.setConnectVoiceParticipants": setConnectVoiceParticipants,
}

const localChannel = (channelId: ChannelId) =>
	Effect.flatMap(Database.Database, (db) =>
		db.first(
			SQLite.from(schema.channelsTable)
				.select("id", "deletedAt")
				.where(($) => [$.id.eq(channelId)])
				.limit(1),
		),
	)

/**
 * Who may change this org's copy: `org.setVoiceParticipants` only a channel of this org (its own
 * call), `org.setConnectVoiceParticipants` only the host org of the conversation the named mount
 * belongs to (a mount that has ended since is the receiver's to ignore, not a sender to refuse).
 * Other kinds pass. `Some(reason)` refuses.
 */
export const voiceSenderRefusal = Effect.fn("OrgObject.voiceSenderRefusal")(function* (
	kind: string,
	payload: unknown,
	sender: EffectSender,
) {
	if (kind === VoiceOrgEffects.setVoiceParticipants.name) {
		if (sender.kind !== "channel") return Option.some(`${kind} must come from a channel`)
		const channel = yield* localChannel(ChannelId.make(sender.id))
		return Option.isSome(channel)
			? Option.none<string>()
			: Option.some(`Channel ${sender.id} is not this org's`)
	}
	if (kind === VoiceOrgEffects.setConnectVoiceParticipants.name) {
		if (sender.kind !== "org") return Option.some(`${kind} must come from the host org`)
		const { conversationId, channelId } = payload as SetConnectVoiceParticipantsPayload
		const db = yield* Database.Database
		const conversation = yield* db.first(
			SQLite.from(schema.connectConversationsTable)
				.select("hostOrganizationId")
				.where(($) => [$.id.eq(conversationId), $.deletedAt.isNull()])
				.limit(1),
		)
		if (Option.isNone(conversation) || conversation.value.hostOrganizationId !== sender.id) {
			return Option.some(`Conversation ${conversationId} is not hosted by org ${sender.id}`)
		}
		const mount = yield* db.first(
			SQLite.from(schema.connectConversationChannelsTable)
				.select("id")
				.where(($) => [
					$.channelId.eq(channelId),
					$.conversationId.eq(conversationId),
					$.role.eq("guest"),
				])
				.limit(1),
		)
		const channel = yield* localChannel(channelId)
		return Option.isSome(mount) && Option.isSome(channel)
			? Option.none<string>()
			: Option.some(`Channel ${channelId} is not this org's mount of ${conversationId}`)
	}
	return Option.none<string>()
})
