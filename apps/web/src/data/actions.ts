import type { FailureMessage } from "@hazel/shared-screens/lib/failure-message"
import type { ToastRequest } from "../overlay/toasts"

/** The app's one set of toast helpers. The Command boundary is `catchCommon` (`lib/failure-message.ts`). */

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
