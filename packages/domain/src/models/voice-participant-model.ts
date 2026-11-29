/**
 * Someone in a channel's voice call, as the channel's `OrgObject` holds it (`voice_participants`,
 * projected by the channel's `ChannelObject`): what the sidebar shows on the channel's row. One row
 * per channel and user.
 */
import { ChannelId, UserId, VoiceParticipantId } from "@hazel/schema"
import { Schema as S } from "effect"
import { JsonDate } from "./utils"

/** The hosted media provider a call runs on; two while they are compared. */
export const Provider = S.Literals(["livekit", "realtimekit"])
export type Provider = typeof Provider.Type

export const Schema = S.Struct({
	id: VoiceParticipantId,
	channelId: ChannelId,
	userId: UserId,
	/** The provider this user is on: people on different providers do not hear each other. */
	provider: Provider,
	joinedAt: JsonDate,
})
export type Type = typeof Schema.Type
