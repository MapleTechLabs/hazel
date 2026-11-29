/**
 * Who is in a channel's voice call (`apps/backend/src/worker/objects/channel/voice.ts`). The media
 * runs on a hosted provider, so the clients say they are in the call and keep saying it.
 *
 * - `voice_sessions`, in the channel's `ChannelObject` (not synced): one row per user in the call,
 *   kept alive by `voice.heartbeat`; the object's alarm deletes a row nobody refreshed.
 * - `voice_participants`, in the `OrgObject`: the channel's list as the org's members see it in
 *   the sidebar, written only by the channel's outbox (and, for a Connect guest's mount, by the
 *   host org's). It changes when someone joins, leaves or switches provider, never on a heartbeat.
 */
import { ChannelId, UserId, VoiceParticipantId } from "@hazel/schema"
import * as SQLite from "@maple-dev/effect-orm/sqlite"
import { randomUuid, textEnum, timestamptz, uuid } from "./columns"

export const voiceProviderEnum = textEnum(["livekit", "realtimekit"])

export const voiceSessionsTable = SQLite.table("voice_sessions", {
	columns: {
		userId: uuid(UserId),
		provider: voiceProviderEnum,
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
		provider: voiceProviderEnum,
		joinedAt: timestamptz,
	},
	primaryKey: ["id"],
	indexes: [SQLite.uniqueIndex("voice_participants_channel_user_unique", ["channelId", "userId"])],
})
export type VoiceParticipantRow = SQLite.SelectRowOf<typeof voiceParticipantsTable>
