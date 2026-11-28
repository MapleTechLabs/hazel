/**
 * Suggested channel links: the Foldkit side (the actions' messages and Commands, the toasts and
 * the rows). The data part lives in `@hazel/shared-screens/customers/data/suggestions`, re-exported
 * here at its old path.
 */
import { type CustomerChannelSuggestionId, OrganizationId, UserId } from "@hazel/schema"
import { SuggestionAction, SuggestionRow } from "@hazel/shared-screens/customers/data/suggestions"
import { Effect, Schema } from "effect"
import { Command } from "foldkit"
import { defineMessageUnion } from "foldkit/message"
import { CommonReason, failureMessage } from "~/lib/error-messages"
import { catchCommon, errorToastOf } from "../data/actions"
import type { ToastRequest } from "../overlay/toasts"
import { HazelRpc } from "../rpc"
import { type LinkProps, optimisticLinkAction } from "./channels"

export * from "@hazel/shared-screens/customers/data/suggestions"

/** Accepting where the Customers source is open: the link shows at once (`optimisticLinkAction`). */
const acceptAndShow = optimisticLinkAction(
	(props: LinkProps & { readonly suggestionId: CustomerChannelSuggestionId }) =>
		HazelRpc.use((rpc) =>
			rpc("customers.channel.suggestion.accept", {
				organizationId: props.organizationId,
				suggestionId: props.suggestionId,
			}),
		),
)

/** A refused accept or dismiss: the suggestion or channel is gone, or the channel can't be linked. */
export const SuggestionFailure = Schema.Union([Schema.Literals(["NotFound", "Invalid"]), CommonReason])
export type SuggestionFailure = typeof SuggestionFailure.Type

/** What the actions answer; a page wraps them (`GotSuggestionMessage`). */
export const SuggestionMessage = defineMessageUnion({
	SucceededAccept: { suggestion: SuggestionRow },
	SucceededDismiss: { suggestion: SuggestionRow },
	FailedSuggestionAction: {
		suggestion: SuggestionRow,
		action: SuggestionAction,
		reason: SuggestionFailure,
	},
})
export type SuggestionMessage = typeof SuggestionMessage.Type

/**
 * Link the suggested channel. With `linkedBy` (the overview, the customer page: the Customers
 * source is open) the link shows at once and the Command ends once the synced links hold it;
 * without, the channel's customer arrives through the org source (`channel_customers`).
 */
export const AcceptSuggestion = Command.define("AcceptSuggestion", {
	args: { organizationId: OrganizationId, suggestion: SuggestionRow, linkedBy: Schema.NullOr(UserId) },
	messages: [SuggestionMessage.SucceededAccept, SuggestionMessage.FailedSuggestionAction],
	execute: ({ organizationId, suggestion, linkedBy }) => {
		const failed = (reason: SuggestionFailure) =>
			SuggestionMessage.FailedSuggestionAction({ suggestion, action: "accept", reason })
		const accepted = Effect.gen(function* () {
			if (linkedBy === null) {
				yield* HazelRpc.use((rpc) =>
					rpc("customers.channel.suggestion.accept", {
						organizationId,
						suggestionId: suggestion.id,
					}),
				)
				return
			}
			yield* acceptAndShow({
				organizationId,
				accountId: suggestion.accountId,
				channelId: suggestion.channelId,
				userId: linkedBy,
				suggestionId: suggestion.id,
			})
		})
		return accepted.pipe(
			Effect.as(SuggestionMessage.SucceededAccept({ suggestion })),
			Effect.catchTags({
				CustomersNotFoundError: () => Effect.succeed(failed("NotFound")),
				CustomersInvalidRequestError: () => Effect.succeed(failed("Invalid")),
			}),
			catchCommon(failed),
		)
	},
})

/** That account is never suggested for that channel again; one already gone counts as dismissed. */
export const DismissSuggestion = Command.define("DismissSuggestion", {
	args: { organizationId: OrganizationId, suggestion: SuggestionRow },
	messages: [SuggestionMessage.SucceededDismiss, SuggestionMessage.FailedSuggestionAction],
	execute: ({ organizationId, suggestion }) => {
		const succeeded = SuggestionMessage.SucceededDismiss({ suggestion })
		return HazelRpc.use((rpc) =>
			rpc("customers.channel.suggestion.dismiss", { organizationId, suggestionId: suggestion.id }),
		).pipe(
			Effect.as(succeeded),
			Effect.catchTag("CustomersNotFoundError", () => Effect.succeed(succeeded)),
			catchCommon((reason) =>
				SuggestionMessage.FailedSuggestionAction({ suggestion, action: "dismiss", reason }),
			),
		)
	},
})

/** Why an accept or dismiss failed. */
export const suggestionFailureToast = (action: SuggestionAction, reason: SuggestionFailure): ToastRequest =>
	errorToastOf(
		failureMessage(reason, {
			NotFound: {
				title: action === "accept" ? "Couldn't link the channel" : "Couldn't dismiss the suggestion",
				description: "The suggestion or channel is no longer available.",
			},
			Invalid: {
				title: "Couldn't link the channel",
				description: "Threads and direct messages can't be linked to a customer.",
			},
		}),
	)
