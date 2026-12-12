/** A sync wait after a write never fails the write: it answers whether the row synced. */
import { assert, describe, it } from "@effect/vitest"
import { AwaitTxIdError, InvalidTxIdError, TxIdTimeoutError } from "@hazel/effect-db-collection"
import { Cause, Effect, Exit } from "effect"
import { awaitSynced } from "./await-synced"

describe("awaitSynced", () => {
	it.effect("passes the wait's answer through", () =>
		Effect.gen(function* () {
			assert.isTrue(yield* awaitSynced(Effect.succeed(true)))
		}),
	)

	it.effect("reads a slow stream, a bad id and a broken wait as not synced", () =>
		Effect.gen(function* () {
			const failures = [
				new TxIdTimeoutError({ message: "slow", txid: "org:o:1", timeout: 10 }),
				new InvalidTxIdError({ message: "bad", receivedType: "number" }),
				new AwaitTxIdError({ message: "broken", txid: "org:o:1" }),
			]
			for (const failure of failures) assert.isFalse(yield* awaitSynced(Effect.fail(failure)))
		}),
	)

	it.effect("leaves a defect a defect", () =>
		Effect.gen(function* () {
			const exit = yield* Effect.exit(awaitSynced(Effect.die("boom")))
			assert.isTrue(Exit.isFailure(exit) && Cause.hasDies(exit.cause))
		}),
	)
})
