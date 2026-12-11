/**
 * What every modal shares: its one event, the toasts it shows and the boundary for a failed write.
 * Its copy is `toFailureMessage` (`lib/failure-message.ts`): a failure the modal can't name itself
 * collapses to a common reason, and no server text is ever shown.
 */
import { UiSchema } from "@effect/ui"
import type { ChannelId } from "@hazel/schema"
import { Cause, Effect, Option } from "effect"
import { type AppToast, AppRequest, AppRequests } from "../app/requests"
import { type CommonReason, type FailureMessage, reasonOf } from "../lib/failure-message"

/** A modal asks the app to stop drawing it: cancelled, dismissed or done. */
export const ModalEvents = UiSchema.TaggedEnum({ RequestedClose: {} })
export type ModalEvents = typeof ModalEvents.Type

/** The event a modal emits to close. */
export const closeModal = ModalEvents.RequestedClose()

/**
 * The one boundary for a Command (today's `catchCommon`), answering with an Effect. Run it after
 * `Effect.catchTags` has handled the feature's own errors: a failure left becomes its common reason;
 * a defect is logged and becomes "Unexpected". Interrupts stay interrupts.
 */
export const catchCommonWith =
	<B, E2, R2>(onReason: (reason: CommonReason) => Effect.Effect<B, E2, R2>) =>
	<A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | B, E2, R | R2> =>
		Effect.catchCause(effect, (cause) =>
			Option.match(Cause.findErrorOption(cause), {
				onSome: (error) => onReason(reasonOf(error)),
				onNone: () =>
					Cause.hasInterruptsOnly(cause)
						? Effect.interrupt
						: Effect.logError("Command failed unexpectedly", cause).pipe(
								Effect.andThen(onReason("Unexpected")),
							),
			}),
		)

/** `catchCommonWith` answering with a message. */
export const catchCommon =
	<M>(onReason: (reason: CommonReason) => M) =>
	<A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | M, never, R> =>
		catchCommonWith((reason) => Effect.succeed(onReason(reason)))(effect)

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
