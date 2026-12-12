/**
 * What every modal shares: its one event, the toasts it shows and the boundary for a failed write.
 * Its copy is `toFailureMessage` (`lib/failure-message.ts`): a failure the modal can't name itself
 * collapses to a common reason, and no server text is ever shown.
 */
import { UiSchema } from "@effect/ui"
import type { ChannelId } from "@hazel/schema"
import { Effect } from "effect"
import { type AppToast, AppRequest, AppRequests } from "../app/requests"
import type { FailureMessage } from "../lib/failure-message"

/** A modal asks the app to stop drawing it: cancelled, dismissed or done. */
export const ModalEvents = UiSchema.TaggedEnum({ RequestedClose: {} })
export type ModalEvents = typeof ModalEvents.Type

/** The event a modal emits to close. */
export const closeModal = ModalEvents.RequestedClose()

export const successToast = (title: string, description: string | null = null): AppToast => ({
	intent: "success",
	title,
	description,
})

export const warningToast = (title: string): AppToast => ({ intent: "warning", title, description: null })

export const errorToast = (copy: FailureMessage): AppToast => ({
	intent: "error",
	title: copy.title,
	description: copy.description ?? null,
})

/** Shows `toast` through the app, from a Command body. */
export const toast = (toast: AppToast) =>
	Effect.flatMap(Effect.service(AppRequests), ({ send }) => send(AppRequest.ShowToast({ toast })))

/** Navigates in the app, from a Command body. */
export const navigate = (href: string) =>
	Effect.flatMap(Effect.service(AppRequests), ({ send }) =>
		send(AppRequest.Navigate({ href, replace: false })),
	)

/** The org's chat channel link, as the web app names it. */
export const channelHref = (orgSlug: string, channelId: ChannelId) => `/${orgSlug}/chat/${channelId}`
