/**
 * A DM's call ringing its other members, from the `OrgObject` that holds the DM. The org hears of
 * every change to a channel's call (`org.setVoiceParticipants`, `./voice.ts`); the one that takes a
 * direct message's call from nobody to someone started it, and its first participant is the caller.
 * Each other member who has not muted the DM is rung on their phones (`user.ringCall`,
 * `../user/call-ring.ts`): whoever is in both the DM and the organization now. Open clients ring
 * from the synced `voice_participants` themselves (`apps/shared-screens/src/voice/IncomingCall.ts`).
 *
 * A phone rung through CallKit keeps ringing until told otherwise, so while the call still rings
 * (`DM_CALL_RING_MS` from its start) the org also stops rings (`user.endCallRing`): everyone's when
 * the call ends with nobody left, and a member's own when they join it (answered on some device) or
 * leave the DM or the organization (`endFormerMemberRings`).
 *
 * Only direct messages ring (`single` and `direct`): a channel's call is joined, not answered.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { type ChannelId, OrganizationId, type UserId } from "@hazel/schema"
import { Clock, Effect, Option } from "effect"
import { enqueueEffect } from "../effects/registry"
import { CallRingUserEffects, type EndCallRingPayload, isRinging } from "../user/call-ring"
import type { VoiceParticipantWire } from "../voice-wire"
import { displayNameOf, pushAvatarUrl, pushConversation, pushPath, pushTitle } from "./push-content"

/** A group DM rings at most this many of its members. */
export const MAX_RUNG_MEMBERS = 25

const isDm = (type: schema.Channel["type"]) => type === "single" || type === "direct"

/** Whether `before` to `after` starts a call: nobody was in it, someone is now. Pure. */
export const startsCall = (before: number, after: ReadonlyArray<VoiceParticipantWire>) =>
	before === 0 && after.length > 0

/** A member's mute, at `nowMs`: muted indefinitely, or until a time still ahead. Pure. */
const isMutedAt = (member: { isMuted: boolean; mutedUntil: Date | null }, nowMs: number) =>
	member.isMuted || (member.mutedUntil !== null && member.mutedUntil.getTime() > nowMs)

/** How a change to a call's participants stops its ring, if it does. */
export type CallRingEnd =
	| { readonly _tag: "None" }
	/** Nobody is left; `inCall` were in it until now (they answered: their ring already stopped). */
	| {
			readonly _tag: "Ended"
			readonly callerId: UserId
			readonly startedAt: number
			readonly originalStart?: true
			readonly inCall: ReadonlyArray<UserId>
	  }
	/** `answerers` just joined the call: their own ring stops. */
	| {
			readonly _tag: "Answered"
			readonly callerId: UserId
			readonly startedAt: number
			readonly originalStart?: true
			readonly answerers: ReadonlyArray<UserId>
	  }

type CallOrigin = NonNullable<schema.VoiceParticipantRow["callOrigin"]>
type Present = VoiceParticipantWire & { readonly callOrigin?: CallOrigin | null }

/** The ring outlives the first participant. Fall back to the earliest visible
 * join only for calls already in progress when the column was added. */
export const callOriginOf = (before: ReadonlyArray<Present>): CallOrigin | undefined => {
	const saved = before.find((row) => row.callOrigin != null)?.callOrigin
	if (saved) return saved
	const first = before.reduce<Present | undefined>(
		(earliest, row) => (earliest === undefined || row.joinedAt < earliest.joinedAt ? row : earliest),
		undefined,
	)
	return first && { userId: first.userId, joinedAt: first.joinedAt, inferred: true }
}

/**
 * Whether `before` to `after` stops a still-ringing call's ring, at `nowMs`. The call started when
 * its first participant (the caller) joined: the `startedAt` its ring carried. Pure.
 */
export const callRingEndOf = (
	before: ReadonlyArray<Present>,
	after: ReadonlyArray<VoiceParticipantWire>,
	nowMs: number,
): CallRingEnd => {
	const caller = callOriginOf(before)
	if (caller === undefined || !isRinging(caller.joinedAt, nowMs)) return { _tag: "None" }
	// Preserve provenance through the outbox. Older workers may use a
	// remaining participant's join time after a group starter leaves.
	const call = {
		callerId: caller.userId,
		startedAt: caller.joinedAt,
		originalStart: caller.inferred ? undefined : (true as const),
	}
	if (after.length === 0) return { _tag: "Ended", ...call, inCall: before.map((row) => row.userId) }
	const was = new Set(before.map((row) => row.userId))
	const answerers = after
		.map((row) => row.userId)
		.filter((userId) => !was.has(userId) && userId !== caller.userId)
	return answerers.length === 0 ? { _tag: "None" } : { _tag: "Answered", ...call, answerers }
}

/**
 * `channelId` if it is a DM (a deleted one too: its call ends with it), and the members its call by
 * `callerId` rings (`ringDmCall`): those in it who are in its organization.
 */
const rungMembers = Effect.fn("OrgObject.rungMembers")(function* (channelId: ChannelId, callerId: UserId) {
	const db = yield* Database.Database
	const channel = yield* db.first(
		SQLite.from(schema.channelsTable)
			.select("type", "name", "organizationId", "deletedAt")
			.where(($) => [$.id.eq(channelId)])
			.limit(1),
	)
	if (Option.isNone(channel) || !isDm(channel.value.type)) return Option.none()
	const { organizationId } = channel.value
	const nowMs = yield* Clock.currentTimeMillis
	const members = yield* db.run(
		SQLite.from(schema.channelMembersTable, "cm")
			.innerJoin(schema.organizationMembersTable, "om", (cm, om) =>
				SQLite.and(
					om.organizationId.eq(organizationId),
					om.userId.eq(cm.userId),
					om.deletedAt.isNull(),
				),
			)
			.select(($) => ({ userId: $.userId, isMuted: $.isMuted, mutedUntil: $.mutedUntil }))
			.where(($) => [$.channelId.eq(channelId), $.deletedAt.isNull()]),
	)
	const rung: ReadonlyArray<UserId> = members
		.filter((member) => member.userId !== callerId && !isMutedAt(member, nowMs))
		.slice(0, MAX_RUNG_MEMBERS)
		.map((member) => member.userId)
	return Option.some({ channel: channel.value, rung })
})

/** Ring `channelId`'s other members if it is a DM whose call `caller` just started. */
export const ringDmCall = Effect.fn("OrgObject.ringDmCall")(function* (
	channelId: ChannelId,
	caller: VoiceParticipantWire,
) {
	const db = yield* Database.Database
	const dm = yield* rungMembers(channelId, caller.userId)
	if (Option.isNone(dm) || dm.value.channel.deletedAt !== null) return
	const { channel, rung } = dm.value
	yield* Effect.annotateCurrentSpan({ "channel.id": channelId, "call.rung": rung.length })
	if (rung.length === 0) return
	const organizationId = OrganizationId.make(channel.organizationId)
	const user = yield* db.first(
		SQLite.from(schema.usersTable)
			.select("firstName", "lastName", "avatarUrl")
			.where(($) => [$.id.eq(caller.userId)])
			.limit(1),
	)
	const organization = yield* db.first(
		SQLite.from(schema.organizationsTable)
			.select("slug")
			.where(($) => [$.id.eq(organizationId)])
			.limit(1),
	)
	const name = displayNameOf(Option.getOrUndefined(user))
	const path = Option.match(organization, {
		onNone: () => undefined,
		onSome: (row) => pushPath(row.slug, channelId),
	})
	const conversation = pushConversation(channel, undefined)
	yield* Effect.forEach(
		rung,
		(userId) =>
			enqueueEffect(
				CallRingUserEffects.ringCall,
				{ kind: "user", id: userId },
				{
					organizationId,
					channelId,
					callerId: caller.userId,
					startedAt: caller.joinedAt,
					title: pushTitle(name, channel, undefined),
					body: conversation === undefined ? "Incoming call" : `Incoming call in ${conversation}`,
					path,
					sender: {
						id: caller.userId,
						name,
						avatarUrl: pushAvatarUrl(Option.getOrUndefined(user)?.avatarUrl),
					},
					conversation,
				},
				// One ring per member per call, however often the list is resent.
				{ id: `call-ring:${channelId}:${caller.joinedAt}:${userId}` },
			),
		{ discard: true },
	)
})

/** Stop `userId`'s ring for a call. One stop per member per call, whatever stops it first. */
const stopRing = (userId: UserId, call: EndCallRingPayload) =>
	enqueueEffect(CallRingUserEffects.endCallRing, { kind: "user", id: userId }, call, {
		id: `call-ring-end:${call.channelId}:${call.startedAt}:${userId}`,
	})

/**
 * Stop the ring of `channelId`'s call, if it is a DM: every rung member's when the call ended (but
 * those who were in it), the answerers' own when they joined. One stop per member per call: an
 * answerer who leaves before the call ends is not stopped again.
 */
export const endDmCallRing = Effect.fn("OrgObject.endDmCallRing")(function* (
	channelId: ChannelId,
	end: CallRingEnd,
) {
	if (end._tag === "None") return
	const dm = yield* rungMembers(channelId, end.callerId)
	if (Option.isNone(dm)) return
	const reason = end._tag === "Ended" ? "ended" : "answered"
	const stopped =
		end._tag === "Ended"
			? dm.value.rung.filter((userId) => !end.inCall.includes(userId))
			: dm.value.rung.filter((userId) => end.answerers.includes(userId))
	yield* Effect.annotateCurrentSpan({
		"channel.id": channelId,
		"call.end_reason": reason,
		"call.stopped": stopped.length,
	})
	const organizationId = OrganizationId.make(dm.value.channel.organizationId)
	const { startedAt, originalStart } = end
	yield* Effect.forEach(
		stopped,
		(userId) => stopRing(userId, { organizationId, channelId, startedAt, originalStart, reason }),
		{ discard: true },
	)
})

/** A person's place in a DM, as far as its ring goes. */
type RungMembership = Pick<schema.ChannelMember, "channelId" | "isMuted" | "mutedUntil">

/** The channels `userId` was in when they left `organizationId`; none while they are in it. */
const membershipsLeft = Effect.fn("OrgObject.membershipsLeft")(function* (
	userId: UserId,
	organizationId: OrganizationId,
) {
	const db = yield* Database.Database
	const member = yield* db.first(
		SQLite.from(schema.organizationMembersTable)
			.select("id")
			.where(($) => [$.organizationId.eq(organizationId), $.userId.eq(userId), $.deletedAt.isNull()])
			.limit(1),
	)
	if (Option.isSome(member)) return []
	return yield* db.run(
		SQLite.from(schema.channelMembersTable)
			.select("channelId", "isMuted", "mutedUntil")
			.where(($) => [$.userId.eq(userId), $.deletedAt.isNull()]),
	)
})

/**
 * `userId` left a DM (`left`, their membership of it until now) or, without it, maybe the
 * organization: stop their ring for each call that still rings them there. Not for the caller,
 * someone in the call, or a member who muted the DM: none of them is ringing. Nor in a guest
 * organization, which lists its host's call and rings nobody for it.
 */
export const endFormerMemberRings = Effect.fn("OrgObject.endFormerMemberRings")(function* (
	userId: UserId,
	organizationId: OrganizationId,
	left?: RungMembership,
) {
	const db = yield* Database.Database
	const nowMs = yield* Clock.currentTimeMillis
	// Few rows: only the DM calls going on now.
	const inCalls = yield* db.run(
		SQLite.from(schema.voiceParticipantsTable, "vp")
			.innerJoin(schema.channelsTable, "c", (vp, c) =>
				SQLite.and(
					c.id.eq(vp.channelId),
					c.organizationId.eq(organizationId),
					c.type.in_("single", "direct"),
				),
			)
			.select(($) => ({
				channelId: $.channelId,
				userId: $.userId,
				joinedAt: $.joinedAt,
				callOrigin: $.callOrigin,
			}))
			.where(($) => [
				SQLite.not(
					SQLite.inSubquery(
						$.channelId,
						SQLite.from(schema.connectConversationChannelsTable)
							.select("channelId")
							.where((mount) => [mount.role.eq("guest"), mount.deletedAt.isNull()]),
					),
				),
			]),
	)
	if (inCalls.length === 0) return
	const memberships = left === undefined ? yield* membershipsLeft(userId, organizationId) : [left]
	let stopped = 0
	for (const membership of memberships) {
		const { channelId } = membership
		const present = inCalls
			.filter((row) => row.channelId === channelId)
			.map((row) => ({ ...row, joinedAt: row.joinedAt.getTime() }))
		const origin = callOriginOf(present)
		if (origin === undefined || !isRinging(origin.joinedAt, nowMs)) continue
		if (origin.userId === userId || present.some((row) => row.userId === userId)) continue
		if (isMutedAt(membership, nowMs)) continue
		stopped += 1
		yield* stopRing(userId, {
			organizationId,
			channelId,
			startedAt: origin.joinedAt,
			originalStart: origin.inferred ? undefined : (true as const),
			reason: "ended",
		})
	}
	yield* Effect.annotateCurrentSpan({ "call.stopped": stopped })
})
