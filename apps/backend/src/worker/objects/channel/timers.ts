/**
 * The `ChannelObject`'s own timers, folded into its one alarm: typing expiry (`./typing.ts`),
 * abandoned uploads (`./uploads.ts`) and voice sessions nobody refreshed (`./voice.ts`).
 */
import { Effect } from "effect"
import { expireTypingIndicators, typingDeadlines } from "./typing"
import { failStaleUploads, uploadDeadlines } from "./uploads"
import { expireVoiceSessions, voiceDeadlines } from "./voice"

/** Every timer's next deadline. */
export const channelDeadlines = Effect.map(
	Effect.all([typingDeadlines, uploadDeadlines, voiceDeadlines]),
	(lists) => lists.flat(),
)

/**
 * Run the due timers; returns how many rows they changed (a flush is due when > 0, and with it the
 * outbox: an expired voice session tells the org).
 */
export const runChannelTimers = Effect.map(
	Effect.all([expireTypingIndicators, failStaleUploads, expireVoiceSessions]),
	([typing, uploads, voice]) => typing + uploads + voice,
)
