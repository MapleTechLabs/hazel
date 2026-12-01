/**
 * A call in a channel, as its `ChannelObject` holds it (`voice_calls`): `id` is the message the call
 * posted (the chat draws it as the call's card, and its thread is the call's chat).
 */
import { ChannelId, MessageId, UserId } from "@hazel/schema"
import { Schema as S } from "effect"
import { JsonDate } from "./utils"

export const Schema = S.Struct({
	id: MessageId,
	channelId: ChannelId,
	startedBy: UserId,
	startedAt: JsonDate,
	endedAt: S.NullOr(JsonDate),
	/** Who is in it now, in the order they joined; empty once it ended. */
	presentIds: S.Array(UserId),
	/** Everyone who was in it, in the order they first joined. */
	joinedIds: S.Array(UserId),
})
export type Type = typeof Schema.Type
