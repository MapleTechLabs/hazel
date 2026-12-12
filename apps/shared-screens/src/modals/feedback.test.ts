/**
 * The Command boundary (`catchCommon`): a failure reads as its common reason (never "Something went
 * wrong" for a failure it can name), a defect as "Unexpected", and an interrupt stays one.
 */
import { assert, describe, it } from "@effect/vitest"
import { UnauthorizedError } from "@hazel/domain/errors"
import { ChannelNotFoundError } from "@hazel/domain/rpc"
import { ChannelId } from "@hazel/schema"
import { Cause, Effect, Exit } from "effect"
import { HttpClientError } from "effect/http"
import { RpcClientError } from "effect/rpc"
import {
	catchCommon,
	catchCommonWith,
	catchFailureMessage,
	failCommon,
	toFailureMessage,
	UNEXPECTED_FAILURE,
} from "../lib/failure-message"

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

describe("catchFailureMessage", () => {
	const own = { ChannelNotFoundError: { title: "Channel not found" } }
	const copy = catchFailureMessage(own, Effect.succeed)

	it.effect("a feature error picks its own copy; a common one gets the shared copy", () =>
		Effect.gen(function* () {
			const notFound = yield* Effect.fail(
				new ChannelNotFoundError({
					channelId: ChannelId.make("00000000-0000-4000-8000-000000000001"),
				}),
			).pipe(copy)
			assert.deepStrictEqual(notFound, own.ChannelNotFoundError)
			const timeout = yield* Effect.fail(new Cause.TimeoutError()).pipe(copy)
			assert.deepStrictEqual(timeout, toFailureMessage("Timeout"))
		}),
	)

	it.effect("a defect reads as the generic copy", () =>
		Effect.gen(function* () {
			assert.deepStrictEqual(yield* Effect.die(new Error("boom")).pipe(copy), UNEXPECTED_FAILURE)
		}),
	)
})

describe("failCommon", () => {
	it.effect("keeps the feature's own failure and fails a common one with its reason", () =>
		Effect.gen(function* () {
			const own = yield* Effect.flip(Effect.fail("NotFound" as const).pipe(failCommon<"NotFound">()))
			assert.strictEqual(own, "NotFound")
			const common = yield* Effect.flip(
				Effect.fail(new Cause.TimeoutError()).pipe(failCommon<"NotFound">()),
			)
			assert.strictEqual(common, "Timeout")
			const defect = yield* Effect.flip(Effect.die(new Error("boom")).pipe(failCommon<"NotFound">()))
			assert.strictEqual(defect, "Unexpected")
		}),
	)
})
