import { InternalServerError, UnauthorizedError } from "@hazel/domain/errors"
import { Cause, Effect, Exit, Fiber, Schema } from "effect"
import { HttpClientError, HttpClientRequest } from "effect/http"
import { RpcClientError } from "effect/rpc"
import { describe, expect, test } from "vitest"
import {
	catchCommon,
	isRetryableError,
	reasonOf,
	toFailureMessage,
} from "@hazel/shared-screens/lib/failure-message"
import { errorToast, errorToastOf, successToast } from "./actions"

/** The Command side of the error convention, and its copy. */

class ChannelNotFoundError extends Schema.TaggedError<
	ChannelNotFoundError,
	{ readonly brand: unique symbol }
>()("ChannelNotFoundError", {
	message: Schema.String,
}) {}

const request = HttpClientRequest.get("https://api.hazel.test/rpc")
const offline = new HttpClientError.HttpClientError({
	reason: new HttpClientError.TransportError({ request, description: "Failed to fetch" }),
})
const rpcOffline = new RpcClientError.RpcClientError({
	reason: new HttpClientError.HttpClientErrorSchema({ _tag: "HttpError", kind: "TransportError" }),
})
const unauthorized = new UnauthorizedError({ message: "no", detail: "no" })
const serverError = new InternalServerError({ message: "pg: relation users does not exist" })

const Failed = (reason: string) => ({ _tag: "Failed" as const, reason })

describe("catchCommon", () => {
	test("a common error becomes its reason", async () => {
		expect(await Effect.runPromise(Effect.fail(offline).pipe(catchCommon(Failed)))).toEqual(
			Failed("Offline"),
		)
		expect(await Effect.runPromise(Effect.fail(rpcOffline).pipe(catchCommon(Failed)))).toEqual(
			Failed("Offline"),
		)
		expect(await Effect.runPromise(Effect.fail(unauthorized).pipe(catchCommon(Failed)))).toEqual(
			Failed("SignedOut"),
		)
		expect(await Effect.runPromise(Effect.fail(serverError).pipe(catchCommon(Failed)))).toEqual(
			Failed("Unexpected"),
		)
	})

	test("feature errors are caught first with catchTags", async () => {
		const result = await Effect.runPromise(
			Effect.fail(new ChannelNotFoundError({ message: "gone" })).pipe(
				Effect.catchTags({ ChannelNotFoundError: () => Effect.succeed(Failed("NotFound")) }),
				catchCommon(Failed),
			),
		)
		expect(result).toEqual(Failed("NotFound"))
	})

	test("a defect becomes Unexpected instead of crashing the app", async () => {
		expect(await Effect.runPromise(Effect.die(new Error("boom")).pipe(catchCommon(Failed)))).toEqual(
			Failed("Unexpected"),
		)
	})

	test("an interrupt stays an interrupt", async () => {
		const exit = await Effect.runPromise(
			Effect.never.pipe(
				catchCommon(Failed),
				Effect.forkChild,
				Effect.flatMap((fiber) => Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber)))),
			),
		)
		expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
	})
})

describe("retry policy", () => {
	test("network drops are retryable, server and auth failures are not", () => {
		expect(isRetryableError(offline)).toBe(true)
		expect(isRetryableError(rpcOffline)).toBe(true)
		expect(isRetryableError(unauthorized)).toBe(false)
		expect(isRetryableError(serverError)).toBe(false)
		expect(isRetryableError(new Error("boom"))).toBe(false)
	})
})

describe("toFailureMessage", () => {
	test("a common reason gets the shared copy", () => {
		expect(toFailureMessage("Offline").title).toBe("Connection lost")
		expect(toFailureMessage("SignedOut").title).toBe("Your session has expired")
	})

	test("a feature's own reason gets its own copy", () => {
		const own = { NotFound: { title: "Channel not found" } }
		expect(toFailureMessage<"NotFound">("NotFound", own)).toEqual({ title: "Channel not found" })
		expect(toFailureMessage<"NotFound">("Timeout", own).title).toBe("Request timed out")
	})

	test("a cause gets its tag's own copy, else its reason's shared copy (the modals' path)", () => {
		const own = { ChannelNotFoundError: { title: "Channel not found" } }
		const notFound = new ChannelNotFoundError({ message: "gone" })
		expect(toFailureMessage(Cause.fail(notFound), own)).toEqual({ title: "Channel not found" })
		expect(toFailureMessage(Cause.fail(notFound))).toEqual(toFailureMessage("Unexpected"))
		expect(toFailureMessage(Cause.fail(offline), own)).toEqual(toFailureMessage("Offline"))
		expect(toFailureMessage(Cause.fail(unauthorized), own)).toEqual(toFailureMessage("SignedOut"))
		expect(toFailureMessage(Cause.fail(serverError), own)).toEqual(toFailureMessage("Unexpected"))
		expect(toFailureMessage(Cause.die(new Error("boom")), own)).toEqual(toFailureMessage("Unexpected"))
	})

	test("server text never reaches the copy", () => {
		expect(toFailureMessage(reasonOf(serverError))).toEqual(toFailureMessage("Unexpected"))
		expect(toFailureMessage(reasonOf(new Error("boom")))).toEqual(toFailureMessage("Unexpected"))
	})

	test("an error toast carries the copy", () => {
		const copy = toFailureMessage("Offline")
		expect(errorToastOf(copy)).toEqual(errorToast(copy.title, copy.description))
		expect(successToast("Renamed").intent).toBe("success")
	})
})
