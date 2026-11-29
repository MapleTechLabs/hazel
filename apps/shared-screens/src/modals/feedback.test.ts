/**
 * The Command boundary (`catchCommon`): a failure reads as its common reason (never "Something went
 * wrong" for a failure it can name), a defect as "Unexpected", and an interrupt stays one.
 */
import { assert, describe, it } from "@effect/vitest"
import { Effect, Exit } from "effect"
import { catchCommon, catchCommonWith } from "./feedback"

describe("catchCommon", () => {
	it.effect("names the failure, not its cause", () =>
		Effect.gen(function* () {
			const timeout = yield* Effect.fail({ _tag: "TimeoutError" }).pipe(catchCommon((reason) => reason))
			assert.strictEqual(timeout, "Timeout")
			const signedOut = yield* Effect.fail({ _tag: "UnauthorizedError" }).pipe(
				catchCommon((reason) => reason),
			)
			assert.strictEqual(signedOut, "SignedOut")
		}),
	)

	it.effect("a defect is Unexpected; an interrupt stays an interrupt", () =>
		Effect.gen(function* () {
			const defect = yield* Effect.die(new Error("boom")).pipe(catchCommon((reason) => reason))
			assert.strictEqual(defect, "Unexpected")
			const interrupted = yield* Effect.exit(Effect.interrupt.pipe(catchCommon((reason) => reason)))
			assert.isTrue(Exit.hasInterrupts(interrupted))
		}),
	)

	it.effect("catchCommonWith answers with the Effect it is given", () =>
		Effect.gen(function* () {
			const offline = yield* Effect.fail({
				_tag: "RpcClientError",
				reason: { _tag: "SocketCloseError" },
			}).pipe(catchCommonWith((reason) => Effect.succeed(`toast:${reason}`)))
			assert.strictEqual(offline, "toast:Offline")
		}),
	)
})
