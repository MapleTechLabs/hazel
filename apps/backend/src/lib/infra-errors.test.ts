import { describe, expect, it } from "@effect/vitest"
import { InternalServerError } from "@hazel/domain"
import { Cause, Effect, Exit, Schema } from "effect"
import { infraAsDefect, orInternalServerError } from "./infra-errors.ts"

/** A storage failure whose text must never reach a client. */
const databaseError = { _tag: "DatabaseError" as const, message: "SQLITE_BUSY: database is locked" }

describe("infra-errors", () => {
	it.effect("a storage failure answers as InternalServerError, its text kept off the response", () =>
		Effect.gen(function* () {
			const exit = yield* Effect.fail(databaseError).pipe(
				orInternalServerError("Search failed"),
				Effect.exit,
			)
			expect(Exit.isFailure(exit)).toBe(true)
			const error = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
			if (!InternalServerError.is(error)) return expect.fail("expected an InternalServerError")
			// The cause stays on the error for the server's log…
			expect(error.cause).toBe(databaseError)
			// …and what the client is sent names only the kind of failure.
			const sent = yield* Schema.encodeEffect(InternalServerError)(error)
			expect(sent).toEqual({
				_tag: "InternalServerError",
				message: "Search failed",
				detail: "DatabaseError",
			})
			expect(JSON.stringify(sent)).not.toContain("SQLITE_BUSY")
		}),
	)

	it.effect("other failures pass through untouched", () =>
		Effect.gen(function* () {
			const notFound = { _tag: "ChannelNotFound" as const }
			const exit = yield* Effect.fail(notFound).pipe(
				orInternalServerError("Search failed"),
				Effect.exit,
			)
			expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe(notFound)
		}),
	)

	it.effect("at a boundary that reports defects, a storage failure is a defect", () =>
		Effect.gen(function* () {
			const exit = yield* Effect.fail(databaseError).pipe(infraAsDefect, Effect.exit)
			expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true)
			expect(Exit.isFailure(exit) && Cause.hasFails(exit.cause)).toBe(false)
		}),
	)
})
