/**
 * Toasts from a page's `update`: the request that shows one, and a plain one built from its intent and
 * words. A modal's Command body shows its toast through `modals/feedback.ts`'s `toast`.
 */
import { type AppToast, ShowToast } from "../app/requests"

/** The request that shows `toast`. */
export const showToast = (toast: AppToast) => ShowToast.make({ toast })

/** The request that shows a plain toast: an intent, a title and an optional line under it. */
export const showPlainToast = (
	intent: AppToast["intent"],
	title: string,
	description: string | null = null,
) => showToast({ intent, title, description })
