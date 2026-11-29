/**
 * The call at a glance, for what sits outside the call's own surfaces: a channel's header marks the
 * call it is in (`shared-screens/src/app/voice.ts`). `VoiceCall` writes it on every change
 * (`ReportVoicePresence`); a reader gets the call as it is now, then each change.
 */
import { type VoiceCallGlance, VoicePresence } from "@hazel/shared-screens/app/voice"
import { Effect, Layer, Queue, Stream } from "effect"

let current: VoiceCallGlance | null = null
const listeners = new Set<(call: VoiceCallGlance | null) => void>()

export const setVoicePresence = (call: VoiceCallGlance | null): void => {
	current = call
	for (const listener of listeners) listener(call)
}

const call: Stream.Stream<VoiceCallGlance | null> = Stream.callback<VoiceCallGlance | null>((queue) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const listener = (next: VoiceCallGlance | null) => void Queue.offerUnsafe(queue, next)
			listeners.add(listener)
			listener(current)
			return listener
		}),
		(listener) => Effect.sync(() => listeners.delete(listener)),
	),
)

export const voicePresenceWeb = Layer.succeed(VoicePresence, VoicePresence.of({ call }))
