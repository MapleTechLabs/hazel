import {
	type CommonError,
	type CommonReason,
	type FailureMessage,
	reasonOf,
} from "@hazel/shared-screens/lib/failure-message"
import { Cause, Effect, Option } from "effect"
import type { ToastRequest } from "../overlay/toasts"

/**
 * The Command side of the error convention (`docs/decisions/error-convention.md`), and the app's one set of
 * toast helpers.
 */

/**
 * The one defect boundary for a Command. Run it after `Effect.catchTags` has handled the feature's own errors:
 * every typed error left must be a `CommonError` and becomes its reason; a defect is logged and becomes
 * `"Unexpected"` (the runtime would otherwise crash the app). Interrupts stay interrupts.
 */
export const catchCommon =
	<M>(onReason: (reason: CommonReason) => M) =>
	<A, E extends CommonError, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | M, never, R> =>
		Effect.catchCause(effect, (cause) =>
			Option.match(Cause.findErrorOption(cause), {
				onSome: (error) => Effect.succeed(onReason(reasonOf(error))),
				onNone: () =>
					Cause.hasInterruptsOnly(cause)
						? Effect.interrupt
						: Effect.logError("Command failed unexpectedly", cause).pipe(
								Effect.as(onReason("Unexpected")),
							),
			}),
		)

export const successToast = (title: string, description: string | null = null): ToastRequest => ({
	intent: "success",
	title,
	description,
})

export const errorToast = (title: string, description: string | null = null): ToastRequest => ({
	intent: "error",
	title,
	description,
})

/** Give it an `id` and send the result toast with the same id to replace it. */
export const loadingToast = (title: string): ToastRequest => ({ intent: "loading", title, description: null })

/** A failure's copy as an error toast. */
export const errorToastOf = (message: FailureMessage): ToastRequest =>
	errorToast(message.title, message.description ?? null)
