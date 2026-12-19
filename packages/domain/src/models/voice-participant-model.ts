/**
 * Someone in a channel's voice call, as the channel's `OrgObject` holds it (`voice_participants`,
 * projected by the channel's `ChannelObject`): what the sidebar shows on the channel's row. One row
 * per channel and user.
 */
import { ChannelId, UserId, VoiceParticipantId } from "@hazel/schema"
import { Schema as S } from "effect"
import { JsonDate } from "./utils"

export const Schema = S.Struct({
	id: VoiceParticipantId,
	channelId: ChannelId,
	userId: UserId,
	joinedAt: JsonDate,
	callOrigin: S.optionalKey(
		S.NullOr(S.Struct({ userId: UserId, joinedAt: S.Finite, inferred: S.optionalKey(S.Literal(true)) })),
	),
})
export type Type = typeof Schema.Type
