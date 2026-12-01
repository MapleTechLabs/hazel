/**
 * A DM's call ringing its other members, from the `OrgObject` that holds the DM. The org hears of
 * every change to a channel's call (`org.setVoiceParticipants`, `./voice.ts`); the one that takes a
 * direct message's call from nobody to someone started it, and its first participant is the caller.
 * Each other member who has not muted the DM is rung on their phones (`user.ringCall`,
 * `../user/call-ring.ts`). Open clients ring from the synced `voice_participants` themselves
 * (`apps/web/src/voice/IncomingCall.ts`).
 *
 * Only direct messages ring (`single` and `direct`): a channel's call is joined, not answered.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { type ChannelId, OrganizationId, type UserId } from "@hazel/schema"
import { Clock, Effect, Option } from "effect"
import { enqueueEffect } from "../effects/registry"
import { CallRingUserEffects } from "../user/call-ring"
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

/** Ring `channelId`'s other members if it is a DM whose call `caller` just started. */
export const ringDmCall = Effect.fn("OrgObject.ringDmCall")(function* (
	channelId: ChannelId,
	caller: VoiceParticipantWire,
) {
	const db = yield* Database.Database
	const channel = yield* db.first(
		SQLite.from(schema.channelsTable)
			.select("type", "name", "organizationId")
			.where(($) => [$.id.eq(channelId), $.deletedAt.isNull()])
			.limit(1),
	)
	if (Option.isNone(channel) || !isDm(channel.value.type)) return
	const nowMs = yield* Clock.currentTimeMillis
	const members = yield* db.run(
		SQLite.from(schema.channelMembersTable)
			.select("userId", "isMuted", "mutedUntil")
			.where(($) => [$.channelId.eq(channelId), $.deletedAt.isNull()]),
	)
	const rung = members
		.filter((member) => member.userId !== caller.userId && !isMutedAt(member, nowMs))
		.slice(0, MAX_RUNG_MEMBERS)
	yield* Effect.annotateCurrentSpan({ "channel.id": channelId, "call.rung": rung.length })
	if (rung.length === 0) return
	const organizationId = OrganizationId.make(channel.value.organizationId)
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
	const conversation = pushConversation(channel.value, undefined)
	yield* Effect.forEach(
		rung,
		({ userId }: { userId: UserId }) =>
			enqueueEffect(
				CallRingUserEffects.ringCall,
				{ kind: "user", id: userId },
				{
					organizationId,
					channelId,
					callerId: caller.userId,
					startedAt: caller.joinedAt,
					title: pushTitle(name, channel.value, undefined),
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
