/**
 * What the browser's refusals mean for a call. `getUserMedia` and `getDisplayMedia` reject with a
 * `DOMException`, whose name (and, for a screen, its message) is all that tells a block from a
 * missing device or a picker the user closed.
 */
import type { JoinFailureReason } from "@hazel/shared-screens/voice/media"
import type { MediaFailure } from "@hazel/shared-screens/voice/protocol"
import { Data } from "effect"

/** The user closed the browser's screen picker: an answer, and no failure to report. */
export class CaptureCancelled extends Data.TaggedError("CaptureCancelled")<{}> {}

/** The name and message of what a browser or the SDK rejected with; empty when it said none. */
export const errorOf = (cause: unknown): { readonly name: string; readonly message: string } =>
	cause instanceof Error
		? { name: cause.name, message: cause.message }
		: { name: "", message: String(cause) }

/**
 * Why a camera or a screen capture did not start, from the error's name (`getUserMedia` and
 * `getDisplayMedia` reject with a `DOMException`).
 */
export const mediaFailureOf = (errorName: string): MediaFailure =>
	errorName === "NotAllowedError" || errorName === "SecurityError"
		? "denied"
		: errorName === "NotFoundError" || errorName === "OverconstrainedError"
			? "missing"
			: "failed"

/**
 * Why a screen capture did not start, or null when the user just closed the browser's picker,
 * which is an answer and no failure. A browser rejects both that and a block the same way
 * (`NotAllowedError`), so only what it says besides tells them apart: Chromium's message names
 * the system when the operating system refused the capture (macOS's Screen Recording permission).
 *
 * Nothing else is taken as a block. How fast the refusal came back is no evidence: a person can
 * close a picker at once, and a toast saying "blocked" for a cancel is worse than no toast for a
 * block. So a block a browser reports in a cancel's own words (Firefox and Safari do) is silent.
 */
export const screenFailureOf = (error: {
	readonly name: string
	readonly message: string
}): MediaFailure | null => {
	const reason = mediaFailureOf(error.name)
	if (reason !== "denied") return reason
	return /\bsystem\b/i.test(error.message) ? "denied" : null
}

/** Why a join failed, from what the mic's capture or the connect rejected with. */
export const joinFailureOf = (error: {
	readonly name: string
	readonly message: string
}): JoinFailureReason =>
	error.name === "NotAllowedError" ||
	error.name === "SecurityError" ||
	/not ?allowed|security|permission|denied/i.test(error.message)
		? "micBlocked"
		: error.name === "NotFoundError" || /not ?found|no (audio|input|microphone)/i.test(error.message)
			? "micMissing"
			: "failed"
