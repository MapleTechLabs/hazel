/**
 * The signed-in user's own voice call, as far as a page shows it: a channel's header marks the call
 * it is in and counts its people. The host that runs calls says so (`VoicePresence`); a host
 * without calls provides nothing, and a page then shows no call.
 *
 * Only the user's own call is known here. Who else is in a channel's call is synced separately
 * (`voice_participants`), and the sidebar reads it (`channel-sidebar`).
 */
import { VoiceProvider } from "@hazel/domain/rpc"
import { ChannelId } from "@hazel/schema"
import { Context, Schema, type Stream } from "effect"

export const VoiceCallGlance = Schema.Struct({
	channelId: ChannelId,
	/** The channel's title when the call was joined. */
	name: Schema.String,
	provider: VoiceProvider,
	phase: Schema.Literals(["Joining", "Connected", "Reconnecting"]),
	/** Everyone in the call, the user included; 0 until it has connected. */
	people: Schema.Finite,
})
export type VoiceCallGlance = typeof VoiceCallGlance.Type

export class VoicePresence extends Context.Service<
	VoicePresence,
	{
		/** The call the user is in now (null: none), then each change. */
		readonly call: Stream.Stream<VoiceCallGlance | null>
	}
>()("hazel/app/VoicePresence") {}
