// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { UiSchema } from "@effect/ui"
import { ChannelId, UserId } from "@hazel/schema"
import { Schema } from "effect"
import { CommonReason } from "~/lib/error-messages"
import { Sent } from "./model"

export const Message = UiSchema.TaggedEnum({
	/** The org layout's user and route channel, as of `nowMs` (null user: outside the layout). */
	ChangedContext: {
		userId: Schema.NullOr(UserId),
		activeChannelId: Schema.NullOr(ChannelId),
		nowMs: Schema.Finite,
	},
	/** The window gained or lost focus, or the document was shown or hidden. */
	ChangedWindowFocus: { isFocused: Schema.Boolean },
	/** Input in this tab (throttled). */
	DetectedActivity: { atMs: Schema.Finite },
	/** Another tab saw input. */
	ReceivedRemoteActivity: { atMs: Schema.Finite },
	/** The AFK deadline of the latest activity passed. */
	ReachedAfkTimeout: { nowMs: Schema.Finite },
	ElapsedSyncDebounce: { version: Schema.Finite },
	/** The server confirmed the write `version` for `userId`; it now holds `sent`. */
	SucceededSendPresenceUpdate: { userId: UserId, version: Schema.Finite, sent: Sent },
	FailedSendPresenceUpdate: { userId: UserId, version: Schema.Finite, reason: CommonReason },
	/** The backoff `version` after a failed write ran out: sync again. */
	ElapsedSyncRetry: { userId: UserId, version: Schema.Finite },
	TickedHeartbeat: {},
	SucceededSendHeartbeat: {},
	FailedSendHeartbeat: { reason: CommonReason },
})
export type Message = typeof Message.Type
