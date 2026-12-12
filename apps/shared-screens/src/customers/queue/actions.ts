/**
 * How a queue action fails, and its copy (today's attention `commands.ts` and `update.ts`): the signal
 * is gone (`NotFound`), someone acted first or the assignee left (`Stale`), or a common reason.
 */
import type {
	CustomerSignalTransitionError,
	CustomersInvalidRequestError,
	CustomersNotFoundError,
} from "@hazel/domain/rpc"
import { Effect, Schema } from "effect"
import {
	catchCommonWith,
	type CommonError,
	CommonReason,
	type FailureMessage,
	toFailureMessage,
} from "../../lib/failure-message"

export const SignalAction = Schema.Literals(["assign", "snooze", "done", "reopen", "mute"])
export type SignalAction = typeof SignalAction.Type
export const SignalActionFailure = Schema.Union([Schema.Literals(["NotFound", "Stale"]), CommonReason])
export type SignalActionFailure = typeof SignalActionFailure.Type

/** Every error a signal write can fail with. */
export type SignalWriteError =
	| CommonError
	| CustomersNotFoundError
	| CustomerSignalTransitionError
	| CustomersInvalidRequestError

/** A signal write's failure, as its reason: the signal gone, someone acted first, or a common one. */
export const catchSignalFailure =
	<B, R2>(onFailure: (failure: SignalActionFailure) => Effect.Effect<B, never, R2>) =>
	<A, R>(effect: Effect.Effect<A, SignalWriteError, R>): Effect.Effect<A | B, never, R | R2> =>
		effect.pipe(
			Effect.catchTags({
				CustomersNotFoundError: () => onFailure("NotFound"),
				CustomerSignalTransitionError: () => onFailure("Stale"),
				// The assignee left the organization since the menu showed them.
				CustomersInvalidRequestError: () => onFailure("Stale"),
			}),
			catchCommonWith(onFailure),
		)

const VERB = {
	assign: "assign",
	snooze: "snooze",
	done: "mark done",
	reopen: "reopen",
	mute: "mute",
} as const satisfies Record<SignalAction, string>

export const failureCopy = (action: SignalAction, failure: SignalActionFailure): FailureMessage =>
	action === "mute"
		? toFailureMessage(failure, {
				NotFound: { title: "Couldn't mute the customer", description: "It was removed." },
				Stale: { title: "Couldn't mute the customer" },
			})
		: toFailureMessage(failure, {
				NotFound: {
					title: `Couldn't ${VERB[action]} the signal`,
					description: "It was resolved or removed in the meantime.",
				},
				Stale: {
					title: `Couldn't ${VERB[action]} the signal`,
					description: "Someone else acted on it first.",
				},
			})
