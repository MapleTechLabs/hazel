/**
 * LiveKit server API calls a `ChannelObject` makes from its own outbox (`voice` target): run in the
 * sender after the commit, never inside a transaction; the alarm retries a failed one.
 *
 * - `voice.removeParticipants`: take people who lost the channel out of its call's room
 *   (`../channel/voice.ts`, `revokeVoiceAccess`). LiveKit reads an access token only when a client
 *   connects, so without this they would keep hearing the call, and speaking in it, until they left.
 *
 * The room is the sending object's own channel, as `voice.join` names it (`rpc/handlers/voice.ts`),
 * never anything from the payload: a Connect host channel's object removes its guests from the
 * host's room, the one they joined.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { ChannelId, UserId } from "@hazel/schema"
import { Effect, Result, Schema } from "effect"
import { LiveKitRooms, voiceRoomOf } from "../../../services/livekit"
import { CurrentEffectSender, defineEffect, type EffectReceivers, EffectSenderRefusedError } from "./registry"

export const RemoveVoiceParticipantsPayload = Schema.Struct({
	/** Who lost the channel; their LiveKit identity is their user id. */
	userIds: Schema.Array(UserId),
})
export type RemoveVoiceParticipantsPayload = typeof RemoveVoiceParticipantsPayload.Type

export const VoiceEffects = {
	removeParticipants: defineEffect("voice.removeParticipants", "voice", RemoveVoiceParticipantsPayload),
}

/**
 * How many people one effect removes: its requests run `REMOVE_CONCURRENCY` at a time, so even
 * when each takes its whole timeout they end inside the outbox's 10 s delivery timeout.
 */
export const REMOVE_PARTICIPANTS_BATCH = 8
const REMOVE_CONCURRENCY = 4

const removeParticipants = Effect.fn("VoiceEffects.removeParticipants")(function* (
	payload: RemoveVoiceParticipantsPayload,
) {
	const sender = yield* CurrentEffectSender
	if (sender.kind !== "channel") {
		return yield* new EffectSenderRefusedError({
			kind: VoiceEffects.removeParticipants.name,
			message: `${VoiceEffects.removeParticipants.name} sent by ${sender.kind}`,
		})
	}
	if (payload.userIds.length === 0) return
	const db = yield* Database.Database
	// A retry can run minutes after the removal: someone given the channel back since keeps their
	// seat (and the token they joined with).
	const readers = yield* db.run(
		SQLite.from(schema.channelViewersTable)
			.select("userId")
			.where(($) => [$.userId.in_(...payload.userIds)]),
	)
	const back = new Set<UserId>(readers.map((reader) => reader.userId))
	const gone = payload.userIds.filter((userId) => !back.has(userId))
	const rooms = yield* LiveKitRooms
	const room = voiceRoomOf(ChannelId.make(sender.id))
	// Every one is asked, whatever the others answer: one failure must not leave the rest in the
	// call. Then the effect fails with the first, and its retry asks for all of them again (the
	// ones already out answer "not found").
	const outcomes = yield* Effect.forEach(
		gone,
		(userId) => Effect.result(rooms.removeParticipant(room, userId)),
		{ concurrency: REMOVE_CONCURRENCY },
	)
	const failures = outcomes.filter(Result.isFailure)
	yield* Effect.annotateCurrentSpan({
		"channel.id": sender.id,
		"livekit.room": room,
		"voice.revoked": gone.length,
		"voice.readers_again": back.size,
		"voice.remove_failures": failures.length,
	})
	const [failed] = failures
	if (failed !== undefined) return yield* failed.failure
})

export const voiceReceivers = {
	"voice.removeParticipants": removeParticipants,
} satisfies EffectReceivers<typeof VoiceEffects, Database.Database | LiveKitRooms | CurrentEffectSender>
