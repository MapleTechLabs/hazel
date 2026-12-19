/**
 * Who is in a channel's voice call (`apps/backend/src/worker/objects/channel/voice.ts`). The media
 * runs on LiveKit, so the clients say they are in the call and keep saying it.
 *
 * - `voice_sessions`, in the channel's `ChannelObject` (not synced): one row per user in the call,
 *   kept alive by `voice.heartbeat`; the object's alarm deletes a row nobody refreshed.
 * - `voice_calls`, in the channel's `ChannelObject` (synced to its viewers): one row per call, from
 *   the first person in to the last one out, keyed by the message it posted in the channel (the call
 *   card, whose thread is the call's chat).
 * - `voice_participants`, in the `OrgObject`: the channel's list as the org's members see it in
 *   the sidebar, written only by the channel's outbox (and, for a Connect guest's mount, by the
 *   host org's). It changes when someone joins or leaves, never on a heartbeat.
 */
import { ChannelId, MessageId, UserId, VoiceParticipantId } from "@hazel/schema"
import * as SQLite from "@maple-dev/effect-orm/sqlite"
import { jsonb, randomUuid, timestamptz, uuid } from "./columns"

export const voiceSessionsTable = SQLite.table("voice_sessions", {
	columns: {
		userId: uuid(UserId),
		/** The client (a tab, an app) the user is in the call on: only it ends the session. */
		clientId: SQLite.text,
		joinedAt: timestamptz,
		lastSeenAt: timestamptz,
	},
	primaryKey: ["userId"],
	indexes: [SQLite.index("voice_sessions_last_seen_idx", ["lastSeenAt"])],
})
export type VoiceSession = SQLite.SelectRowOf<typeof voiceSessionsTable>

/**
 * Keyed by its own id, not by channel and user: a deleted row's key reaches every socket of the
 * org (the object cannot tell whom a row it no longer has was visible to), and that key must not
 * say who left which channel's call.
 */
export const voiceParticipantsTable = SQLite.table("voice_participants", {
	columns: {
		id: SQLite.column(uuid(VoiceParticipantId), { defaultExpr: randomUuid }),
		/** The channel as this org names it: a Connect guest's mount, not its host channel. */
		channelId: uuid(ChannelId),
		userId: uuid(UserId),
		joinedAt: timestamptz,
		/** Persist the caller across departures. A legacy backfill can only infer the first join. */
		callOrigin: SQLite.nullable(jsonb<{ userId: UserId; joinedAt: number; inferred?: true }>()),
	},
	primaryKey: ["id"],
	indexes: [SQLite.uniqueIndex("voice_participants_channel_user_unique", ["channelId", "userId"])],
})
export type VoiceParticipantRow = SQLite.SelectRowOf<typeof voiceParticipantsTable>

/**
 * One call in the channel: it starts when the first person joins and ends when the last one leaves
 * (or expires). Keyed by the message the call posted (`id`, a message of the same channel, authored
 * by whoever started it), so the chat draws that message as the call's card and syncs this row with
 * its message's page. Written only by the channel's own voice code (`worker/objects/channel/voice.ts`),
 * on a join or a leave, never on a heartbeat.
 */
export const voiceCallsTable = SQLite.table("voice_calls", {
	columns: {
		/** The call's message. */
		id: uuid(MessageId),
		channelId: uuid(ChannelId),
		startedBy: uuid(UserId),
		startedAt: timestamptz,
		/** Null while the call goes on. */
		endedAt: SQLite.nullable(timestamptz),
		/** Who is in it now, in the order they joined; empty once it ended. */
		presentIds: jsonb<UserId[]>(),
		/** Everyone who was in it at some point, in the order they first joined. */
		joinedIds: jsonb<UserId[]>(),
	},
	primaryKey: ["id"],
	indexes: [SQLite.index("voice_calls_ended_at_idx", ["endedAt"])],
})
export type VoiceCallRow = SQLite.SelectRowOf<typeof voiceCallsTable>
