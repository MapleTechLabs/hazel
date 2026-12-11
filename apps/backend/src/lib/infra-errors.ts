/**
 * The one boundary for infrastructure failures: storage (`DatabaseError`, `SqlError`) and a row that
 * does not decode (`SchemaError`). They are the server's fault, never the caller's, so a request
 * answers them as a client-safe `InternalServerError`; the failure itself stays its server-side
 * `cause`, which `ServerFailureReporterLive` logs with the full `Cause`, and the span records it.
 *
 * Object calls (`worker/objects/call-receivers.ts`) apply the same rule as a defect at their one
 * receiver boundary, so a receiver never catches them itself.
 */
import { InternalServerError } from "@hazel/domain"
import { Effect, Predicate } from "effect"

export type InfraErrorTag = "DatabaseError" | "SchemaError" | "SqlError"

/** A storage or decoding failure, by tag (each comes from a different package). */
export type InfraError = { readonly _tag: InfraErrorTag }

export const isInfraError = (error: unknown): error is InfraError =>
	Predicate.isTagged(error, "DatabaseError") ||
	Predicate.isTagged(error, "SchemaError") ||
	Predicate.isTagged(error, "SqlError")

/** `effect`'s infrastructure failures as `InternalServerError { message }`, cause attached. */
export const orInternalServerError =
	(message: string) =>
	<A, E, R>(
		effect: Effect.Effect<A, E, R>,
	): Effect.Effect<A, Exclude<E, InfraError> | InternalServerError, R> =>
		Effect.catchIf(
			effect,
			(error): error is Extract<E, InfraError> => isInfraError(error),
			(cause) =>
				Effect.annotateCurrentSpan({ "error.infra": cause._tag }).pipe(
					Effect.andThen(
						Effect.fail(InternalServerError.withCause({ message, detail: cause._tag, cause })),
					),
				),
		) as Effect.Effect<A, Exclude<E, InfraError> | InternalServerError, R>

/** `effect`'s infrastructure failures as defects: for a boundary that reports defects itself. */
export const infraAsDefect = <A, E, R>(
	effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, Exclude<E, InfraError>, R> =>
	Effect.catchIf(
		effect,
		(error): error is Extract<E, InfraError> => isInfraError(error),
		(cause) => Effect.die(cause),
	) as Effect.Effect<A, Exclude<E, InfraError>, R>
