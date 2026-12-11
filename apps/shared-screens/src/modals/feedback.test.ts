/**
 * The Command boundary (`catchCommon`): a failure reads as its common reason (never "Something went
 * wrong" for a failure it can name), a defect as "Unexpected", and an interrupt stays one.
 */
import { assert, describe, it } from "@effect/vitest"
import { UnauthorizedError } from "@hazel/domain/errors"
import { Cause, Effect, Exit } from "effect"
import { HttpClientError } from "effect/http"
import { RpcClientError } from "effect/rpc"
import { catchCommon, catchCommonWith } from "../lib/failure-message"

describe("catchCommon", () => {
	it.effect("names the failure, not its cause", () =>
		Effect.gen(function* () {
			const timeout = yield* Effect.fail(new Cause.TimeoutError()).pipe(catchCommon((reason) => reason))
			assert.strictEqual(timeout, "Timeout")
			const signedOut = yield* Effect.fail(new UnauthorizedError({ message: "no", detail: "no" })).pipe(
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
			const offline = yield* Effect.fail(
				new RpcClientError.RpcClientError({
					reason: new HttpClientError.HttpClientErrorSchema({
						_tag: "HttpError",
						kind: "TransportError",
					}),
				}),
			).pipe(catchCommonWith((reason) => Effect.succeed(`toast:${reason}`)))
			assert.strictEqual(offline, "toast:Offline")
		}),
	)
})
