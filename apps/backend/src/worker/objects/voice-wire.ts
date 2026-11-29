/**
 * Who is in a channel's voice call, across objects (`./channel/voice.ts` owns the call's sessions,
 * `./org/voice.ts` the org's copy the sidebar reads):
 *
 * - `org.setVoiceParticipants`: a `ChannelObject` tells its org who is in its call, whenever that
 *   changes. The whole list each time, so a delivery that never arrived is made up by the next.
 * - `org.setConnectVoiceParticipants`: a Connect host org passes a host channel's list to each
 *   guest org, under the guest's mounted channel id.
 */
import { VoiceProvider } from "@hazel/domain/rpc"
import { ChannelId, ConnectConversationId, UserId } from "@hazel/schema"
import { Schema } from "effect"
import { defineEffect } from "./effects/registry"

/** Someone in the call: the provider they are on and when they joined (epoch ms). */
export const VoiceParticipantWire = Schema.Struct({
	userId: UserId,
	provider: VoiceProvider,
	joinedAt: Schema.Finite,
})
export type VoiceParticipantWire = typeof VoiceParticipantWire.Type

/** The call of the sending channel: the org takes the channel from the sender, never the payload. */
export const SetVoiceParticipantsPayload = Schema.Struct({
	participants: Schema.Array(VoiceParticipantWire),
})
export type SetVoiceParticipantsPayload = typeof SetVoiceParticipantsPayload.Type

export const SetConnectVoiceParticipantsPayload = Schema.Struct({
	conversationId: ConnectConversationId,
	/** The guest org's mounted channel. */
	channelId: ChannelId,
	participants: Schema.Array(VoiceParticipantWire),
})
export type SetConnectVoiceParticipantsPayload = typeof SetConnectVoiceParticipantsPayload.Type

export const VoiceOrgEffects = {
	setVoiceParticipants: defineEffect("org.setVoiceParticipants", "org", SetVoiceParticipantsPayload),
	setConnectVoiceParticipants: defineEffect(
		"org.setConnectVoiceParticipants",
		"org",
		SetConnectVoiceParticipantsPayload,
	),
}
