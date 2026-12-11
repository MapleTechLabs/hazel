/**
 * LiveKit's SDK, as the call's Effects reach it. The SDK is imported on the first join, so it does
 * not weigh on the app's first download; everything it returns as a Promise is run here through
 * `Effect.tryPromise`, so a rejection is a typed failure the call decides about, never a defect.
 */
import { CallControlError, CallJoinError } from "@hazel/shared-screens/voice/media"
import { Effect } from "effect"
import { errorOf, joinFailureOf } from "./failures"

export type LiveKit = typeof import("livekit-client")

/** What a rejection says, in one line: its name, then its message. */
export const said = (cause: unknown): string => {
	const { name, message } = errorOf(cause)
	return [name, message].filter((part) => part !== "" && part !== "Error").join(": ")
}

/** The SDK, loaded on the first join. */
export const loadLiveKit: Effect.Effect<LiveKit, CallJoinError> = Effect.tryPromise({
	try: () => import("livekit-client"),
	catch: (cause) => new CallJoinError({ reason: "failed", message: said(cause) }),
})

/** `run`, one of the SDK's switches; a rejection is a `CallControlError` for `control`. */
export const sdkCall = <A>(control: string, run: () => Promise<A>): Effect.Effect<A, CallControlError> =>
	Effect.tryPromise({
		try: run,
		catch: (cause) => new CallControlError({ control, message: said(cause) }),
	})

/**
 * A switch whose failure changes nothing the call shows: the call keeps its last working state, and
 * the next change tries again. Logged, so it is not lost.
 */
export const skipped = <A, R>(effect: Effect.Effect<A, CallControlError, R>): Effect.Effect<void, never, R> =>
	effect.pipe(
		Effect.asVoid,
		Effect.catchTag("CallControlError", (error) =>
			Effect.logDebug(`[voice] ${error.control} skipped: ${error.message}`),
		),
	)

/** A join that failed on this device: the mic it could not open, or the connect. */
export const joinFailed = (error: CallControlError): CallJoinError =>
	new CallJoinError({ reason: joinFailureOf({ name: "", message: error.message }), message: error.message })
