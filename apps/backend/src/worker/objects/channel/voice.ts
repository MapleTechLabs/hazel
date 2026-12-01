/**
 * Who is in the channel's voice call, inside its `ChannelObject` (`voice_sessions`, not synced).
 * The media runs on LiveKit, so presence comes from the clients: each says it is in the
 * call (`voice.heartbeat`) every `VOICE_HEARTBEAT_MS`, and the object's alarm drops a session
 * nobody refreshed for `VOICE_PRESENCE_TTL_MS` (a closed tab, a crash).
 *
 * The call's sessions live here because this object is the call: it authorizes its readers
 * (`channel_viewers`) and serves a Connect host channel's guest mounts too, so one list covers
 * everyone in the call. Its org's sidebar reads a copy (`voice_participants`, `../org/voice.ts`),
 * sent whenever the list changes: someone joined, left or expired. A heartbeat that changes nothing
 * writes `lastSeenAt` here and nothing anywhere else.
 *
 * The call itself is a row too (`voice_calls`, synced to the channel's viewers) with a message in the
 * channel, its card: posted when the first person joins, kept up to date with who is in the call on
 * every join and leave, and ended when the last one goes (`syncCall`). The message's thread is the
 * call's chat. A call does not notify, reach bots or mirror to a synced Slack or Discord channel:
 * the card is the channel's own record of it, not something someone said.
 *
 * The list is what the clients say, so it decides nothing about access: who may be in the room is
 * LiveKit's to enforce, with the token `voice.join` signs and, once someone loses the channel,
 * `revokeVoiceAccess`.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { VOICE_PRESENCE_TTL_MS } from "@hazel/domain/rpc"
import { ChannelId, ConnectConversationId, MessageId, type UserId } from "@hazel/schema"
import { Clock, Effect, Option } from "effect"
import { CHANNEL_CONVERSATION_KEY, CHANNEL_ORG_KEY } from "../effects/channel-effects"
import { enqueueEffect } from "../effects/registry"
import { REMOVE_PARTICIPANTS_BATCH, VoiceEffects } from "../effects/voice-effects"
import { readObjectMeta } from "../meta"
import { byIdBatch } from "../../../lib/sql-limits"
import { VoiceOrgEffects } from "../voice-wire"

/** What the call's card says in the message's own text: what a client without the card shows. */
export const CALL_MESSAGE_CONTENT = "Started a call"

/** `before` and then each of `next` it lacks, in order. */
const joinedOf = (before: ReadonlyArray<UserId>, next: ReadonlyArray<UserId>): Array<UserId> => [
	...before,
	...next.filter((userId) => !before.includes(userId)),
]

const sameIds = (a: ReadonlyArray<UserId>, b: ReadonlyArray<UserId>) =>
	a.length === b.length && a.every((id, index) => id === b[index])

/**
 * The channel's call record (`voice_calls`) for `present`, who is in the call now (in join order):
 * someone in a channel with no call going starts one (its card message, by them); an empty list
 * ends the one going. Joins the caller's transaction.
 */
const syncCall = Effect.fn("ChannelObject.syncVoiceCall")(function* (present: ReadonlyArray<UserId>) {
	const db = yield* Database.Database
	const now = new Date(yield* Clock.currentTimeMillis)
	const live = yield* db.first(
		SQLite.from(schema.voiceCallsTable)
			.select()
			.where(($) => [$.endedAt.isNull()])
			.orderBy(($) => [[$.startedAt, "desc"]])
			.limit(1),
	)
	if (Option.isSome(live)) {
		const call = live.value
		if (present.length === 0) {
			yield* db.run(
				SQLite.update(schema.voiceCallsTable)
					.set({ endedAt: now, presentIds: [] })
					.where(($) => [$.id.eq(call.id)]),
			)
			yield* Effect.annotateCurrentSpan({ "voice.call": "ended" })
			return
		}
		const joinedIds = joinedOf(call.joinedIds, present)
		if (sameIds(call.presentIds, present) && sameIds(call.joinedIds, joinedIds)) return
		yield* db.run(
			SQLite.update(schema.voiceCallsTable)
				.set({ presentIds: [...present], joinedIds })
				.where(($) => [$.id.eq(call.id)]),
		)
		yield* Effect.annotateCurrentSpan({ "voice.call": "updated" })
		return
	}
	const starter = present[0]
	if (starter === undefined) return
	// The object's own channel: a thread's object is the thread's.
	const channelId = yield* readObjectMeta("id")
	if (Option.isNone(channelId)) return
	const conversation = yield* readObjectMeta(CHANNEL_CONVERSATION_KEY)
	const id = MessageId.make(crypto.randomUUID())
	yield* db.run(
		SQLite.insertInto(schema.messagesTable).values({
			id,
			channelId: ChannelId.make(channelId.value),
			conversationId: Option.getOrNull(
				Option.map(conversation, (value) => ConnectConversationId.make(value)),
			),
			authorId: starter,
			content: CALL_MESSAGE_CONTENT,
			embeds: null,
			replyToMessageId: null,
			threadChannelId: null,
			createdAt: now,
			deletedAt: null,
		}),
	)
	yield* db.run(
		SQLite.insertInto(schema.voiceCallsTable).values({
			id,
			channelId: ChannelId.make(channelId.value),
			startedBy: starter,
			startedAt: now,
			endedAt: null,
			presentIds: [...present],
			joinedIds: [...present],
		}),
	)
	yield* Effect.annotateCurrentSpan({ "voice.call": "started", "voice.call.id": id })
})

/**
 * The call as it is now, to its record and to the org. Joins the caller's transaction, so the list
 * and its change commit together. A channel no org has claimed yet has nobody to tell.
 */
const publishParticipants = Effect.gen(function* () {
	const db = yield* Database.Database
	const sessions = yield* db.run(
		SQLite.from(schema.voiceSessionsTable)
			.select("userId", "joinedAt")
			.orderBy(($) => [
				[$.joinedAt, "asc"],
				[$.userId, "asc"],
			]),
	)
	yield* syncCall(sessions.map((session) => session.userId))
	const organizationId = yield* readObjectMeta(CHANNEL_ORG_KEY)
	if (Option.isNone(organizationId)) return
	yield* enqueueEffect(
		VoiceOrgEffects.setVoiceParticipants,
		{ kind: "org", id: organizationId.value },
		{
			participants: sessions.map((session) => ({
				userId: session.userId,
				joinedAt: session.joinedAt.getTime(),
			})),
		},
	)
	yield* Effect.annotateCurrentSpan({ "voice.participants": sessions.length })
})

/**
 * `voice.heartbeat`: list `userId` in the call (or keep them listed), from `clientId`. The org
 * hears of it only when the list changed.
 */
export const beatVoiceSession = Effect.fn("ChannelObject.beatVoiceSession")(function* (
	userId: UserId,
	clientId: string,
) {
	const db = yield* Database.Database
	const now = new Date(yield* Clock.currentTimeMillis)
	yield* db.transaction(
		Effect.gen(function* () {
			const session = yield* db.first(
				SQLite.from(schema.voiceSessionsTable)
					.select("userId")
					.where(($) => [$.userId.eq(userId)])
					.limit(1),
			)
			yield* db.run(
				SQLite.insertInto(schema.voiceSessionsTable)
					.values({ userId, clientId, joinedAt: now, lastSeenAt: now })
					// The newest client to say so is the one in the call; `joinedAt` stays the first's.
					.onConflictDoUpdate({ target: ["userId"], set: { clientId, lastSeenAt: now } }),
			)
			const joined = Option.isNone(session)
			yield* Effect.annotateCurrentSpan({ "voice.joined": joined })
			if (joined) yield* publishParticipants
		}),
	)
})

/**
 * `voice.leave`: `userId` left on `clientId`. A session another client took over since stays: a tab
 * LiveKit dropped for a newer one of the same user says "left" after the newer one said "here".
 */
export const endVoiceSession = Effect.fn("ChannelObject.endVoiceSession")(function* (
	userId: UserId,
	clientId: string,
) {
	const db = yield* Database.Database
	yield* db.transaction(
		Effect.gen(function* () {
			const ended = yield* db.run(
				SQLite.deleteFrom(schema.voiceSessionsTable)
					.where(($) => [$.userId.eq(userId), $.clientId.eq(clientId)])
					.returning("userId"),
			)
			yield* Effect.annotateCurrentSpan({ "voice.ended": ended.length })
			if (ended.length > 0) yield* publishParticipants
		}),
	)
})

/**
 * `channel.setViewers` took these users' access away: they leave the list at once (their next
 * heartbeat is refused, so they would otherwise stay until they expire). Joins the caller's transaction.
 */
export const dropVoiceSessions = Effect.fn("ChannelObject.dropVoiceSessions")(function* (
	userIds: ReadonlyArray<UserId>,
) {
	if (userIds.length === 0) return
	const db = yield* Database.Database
	const dropped = yield* byIdBatch(userIds, (ids) =>
		db.run(
			SQLite.deleteFrom(schema.voiceSessionsTable)
				.where(($) => [$.userId.in_(...ids)])
				.returning("userId"),
		),
	)
	if (dropped.length > 0) yield* publishParticipants
})

/**
 * `channel.setViewers` took these users' access away: LiveKit disconnects them from the call's room
 * and refuses the tokens they hold (`../effects/voice-effects.ts`), right after the caller's
 * transaction commits, which this joins.
 *
 * Every one of them, in the list or not: the list is the clients' word (`voice.heartbeat`), and a
 * client that never said it joined, or that holds a token it has not used yet, is in none.
 */
export const revokeVoiceAccess = Effect.fn("ChannelObject.revokeVoiceAccess")(function* (
	userIds: ReadonlyArray<UserId>,
) {
	for (let start = 0; start < userIds.length; start += REMOVE_PARTICIPANTS_BATCH) {
		yield* enqueueEffect(
			VoiceEffects.removeParticipants,
			{ kind: "voice" },
			{ userIds: userIds.slice(start, start + REMOVE_PARTICIPANTS_BATCH) },
		)
	}
})

/** When the session heard from longest ago expires, for the object's one alarm (`./timers.ts`). */
export const voiceDeadlines = Effect.gen(function* () {
	const db = yield* Database.Database
	const oldest = yield* db.first(
		SQLite.from(schema.voiceSessionsTable)
			.select("lastSeenAt")
			.orderBy(($) => [[$.lastSeenAt, "asc"]])
			.limit(1),
	)
	return Option.match(oldest, {
		onNone: () => [],
		onSome: ({ lastSeenAt }) => [lastSeenAt.getTime() + VOICE_PRESENCE_TTL_MS],
	})
}).pipe(
	Effect.catchTag("DatabaseError", (error) =>
		Effect.logWarning("Voice session deadline lookup failed", { error: error.message }).pipe(
			Effect.as([]),
		),
	),
)

/** Drop the sessions nobody refreshed in time (due at their deadline, inclusive); returns how many. */
export const expireVoiceSessions = Effect.gen(function* () {
	const db = yield* Database.Database
	const now = yield* Clock.currentTimeMillis
	const expired = yield* db.transaction(
		Effect.gen(function* () {
			const rows = yield* db.run(
				SQLite.deleteFrom(schema.voiceSessionsTable)
					.where(($) => [$.lastSeenAt.lte(new Date(now - VOICE_PRESENCE_TTL_MS))])
					.returning("userId"),
			)
			if (rows.length > 0) yield* publishParticipants
			return rows.length
		}),
	)
	yield* Effect.annotateCurrentSpan({ "voice.expired": expired })
	return expired
}).pipe(
	Effect.catchTags({
		DatabaseError: (error) =>
			Effect.logWarning("Voice session expiry failed", { error: error.message }).pipe(Effect.as(0)),
		SchemaError: (error) =>
			Effect.logWarning("Voice session expiry failed", { error: error.message }).pipe(Effect.as(0)),
	}),
	Effect.withSpan("ChannelObject.expireVoiceSessions"),
)
