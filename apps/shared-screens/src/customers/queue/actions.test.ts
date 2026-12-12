import { UnauthorizedError } from "@hazel/domain/errors"
import {
	CustomerSignalTransitionError,
	CustomersInvalidRequestError,
	CustomersNotFoundError,
} from "@hazel/domain/rpc"
import { Effect } from "effect"
import { describe, expect, test } from "vitest"
import { catchSignalFailure, failureCopy, type SignalWriteError } from "./actions"
import { signalId } from "./test-rows"

/** The copy a signal write that fails with `error` shows (the queue modals' toast). */
const copyOf = (error: SignalWriteError) =>
	Effect.runSync(
		Effect.fail(error).pipe(
			catchSignalFailure((failure) => Effect.succeed(failureCopy("done", failure))),
		),
	)

describe("a queue write's failure copy", () => {
	test("a signal that is gone reads as gone, not as something went wrong", () => {
		expect(copyOf(new CustomersNotFoundError({ entity: "signal", id: "s1" }))).toEqual(
			failureCopy("done", "NotFound"),
		)
		expect(failureCopy("done", "NotFound")).not.toEqual(failureCopy("done", "Unexpected"))
	})

	test("someone acting first, or an assignee who left, reads as stale", () => {
		expect(
			copyOf(
				new CustomerSignalTransitionError({ signalId: signalId(1), status: "done", action: "done" }),
			),
		).toEqual(failureCopy("done", "Stale"))
		expect(copyOf(new CustomersInvalidRequestError({ message: "assignee left" }))).toEqual(
			failureCopy("done", "Stale"),
		)
	})

	test("any other failure reads as its common reason", () => {
		expect(copyOf(new UnauthorizedError({ message: "no", detail: "no" }))).toEqual(
			failureCopy("done", "SignedOut"),
		)
	})
})
