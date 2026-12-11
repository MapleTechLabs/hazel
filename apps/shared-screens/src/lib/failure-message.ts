/**
 * The app's error convention (`docs/decisions/error-convention.md`), in one place for every platform:
 * a failure a Command can't name itself collapses to a `CommonReason`, `update` turns reasons into copy
 * with `toFailureMessage`, and retry policy is decided from the reason, apart from the copy. No server
 * or defect text is ever shown.
 */
import type { RateLimitExceededError } from "@hazel/domain"
import type {
	InternalServerError,
	InvalidBearerTokenError,
	SessionLoadError,
	SessionNotProvidedError,
	UnauthorizedError,
} from "@hazel/domain/errors"
import type { OptimisticActionError, SyncError } from "@hazel/effect-db-collection"
import { Cause, Effect, Match, Option, Predicate, Schema } from "effect"
import type { HttpClientError } from "effect/http"
import type { RpcClientError } from "effect/rpc"

/** The closed set every RPC, HTTP API and optimistic-action failure collapses to. */
export const CommonReason = Schema.Literals([
	"Offline",
	"Timeout",
	"SignedOut",
	"RateLimited",
	"Unavailable",
	"Unexpected",
])
export type CommonReason = typeof CommonReason.Type

/**
 * The errors any backend call can fail with besides its own: transport and decoding, the auth middleware,
 * the server's catch-alls, and the optimistic-action machinery.
 */
export type CommonError =
	// Transport and decoding
	| HttpClientError.HttpClientError
	| RpcClientError.RpcClientError
	| Schema.SchemaError
	| Cause.TimeoutError
	// The auth middleware (`AuthFailure`)
	| UnauthorizedError
	| SessionNotProvidedError
	| SessionLoadError
	| InvalidBearerTokenError
	// Server catch-alls
	| InternalServerError
	| RateLimitExceededError
	// Optimistic actions
	| OptimisticActionError
	| SyncError

/** The HTTP-level reason tags an `HttpClientError` (or an RPC's `HttpError.kind`) carries. */
type HttpReasonTag = HttpClientError.HttpClientErrorReason["_tag"]

const httpReason = (tag: HttpReasonTag, status: number | undefined): CommonReason => {
	if (tag === "TransportError") return "Offline"
	if (tag !== "StatusCodeError" || status === undefined) return "Unexpected"
	if (status === 401) return "SignedOut"
	if (status === 429) return "RateLimited"
	if (status === 502 || status === 503 || status === 504) return "Unavailable"
	return "Unexpected"
}

const offline = (): CommonReason => "Offline"
const signedOut = (): CommonReason => "SignedOut"
const unavailable = (): CommonReason => "Unavailable"
const unexpected = (): CommonReason => "Unexpected"
const timedOut = (): CommonReason => "Timeout"

const rpcClientReason = (error: RpcClientError.RpcClientError): CommonReason =>
	Match.valueTags(error.reason, {
		HttpError: (reason) => httpReason(reason.kind, undefined),
		// The socket and worker transports: the connection is gone or never opened.
		SocketReadError: offline,
		SocketWriteError: offline,
		SocketOpenError: offline,
		SocketCloseError: offline,
		SocketUpgradeError: offline,
		WorkerSpawnError: unexpected,
		WorkerSendError: unexpected,
		WorkerReceiveError: unexpected,
		WorkerUnknownError: unexpected,
		RpcClientDefect: unexpected,
	})

/** The reason a `CommonError` collapses to. Exhaustive: a new member of the union must be classified here. */
const commonReasonOf = (error: CommonError): CommonReason =>
	Match.valueTags(error, {
		HttpClientError: (e) => httpReason(e.reason._tag, e.response?.status),
		RpcClientError: rpcClientReason,
		SchemaError: unexpected,
		TimeoutError: timedOut,
		UnauthorizedError: signedOut,
		SessionNotProvidedError: signedOut,
		InvalidBearerTokenError: signedOut,
		SessionLoadError: unavailable,
		RateLimitExceededError: (): CommonReason => "RateLimited",
		// The write may have landed; only the confirmation timed out.
		SyncError: timedOut,
		InternalServerError: unexpected,
		OptimisticActionError: unexpected,
	})

const commonTags: ReadonlySet<string> = new Set<CommonError["_tag"]>([
	"HttpClientError",
	"RpcClientError",
	"SchemaError",
	"TimeoutError",
	"UnauthorizedError",
	"SessionNotProvidedError",
	"InvalidBearerTokenError",
	"SessionLoadError",
	"RateLimitExceededError",
	"SyncError",
	"InternalServerError",
	"OptimisticActionError",
])

const isCommonError = (error: unknown): error is CommonError =>
	Predicate.hasProperty(error, "_tag") && typeof error._tag === "string" && commonTags.has(error._tag)

/** The reason for any failure value: a `CommonError`'s reason, anything else is `Unexpected`. */
export const reasonOf = (error: unknown): CommonReason =>
	isCommonError(error) ? commonReasonOf(error) : "Unexpected"

// THE BOUNDARY

/** A failed Effect's error to `onError`; a defect is logged, then `onDefect`; an interrupt stays one. */
const boundary = <A, E, R, B, E2, R2>(
	effect: Effect.Effect<A, E, R>,
	onError: (error: E) => Effect.Effect<B, E2, R2>,
	onDefect: () => Effect.Effect<B, E2, R2>,
): Effect.Effect<A | B, E2, R | R2> =>
	Effect.catchCause(effect, (cause) =>
		Option.match(Cause.findErrorOption(cause), {
			onSome: onError,
			onNone: () =>
				Cause.hasInterruptsOnly(cause)
					? Effect.interrupt
					: Effect.logError("Command failed unexpectedly", cause).pipe(Effect.andThen(onDefect())),
		}),
	)

/**
 * The one boundary for a Command, answering with an Effect. Run it after `Effect.catchTags` has
 * handled the feature's own errors: every error left must be a `CommonError` (a feature error nothing
 * handled is a type error) and becomes its common reason. A defect goes to the logger (and so the
 * error reporter) and becomes "Unexpected", the generic toast. Interrupts stay interrupts.
 */
export const catchCommonWith =
	<B, E2, R2>(onReason: (reason: CommonReason) => Effect.Effect<B, E2, R2>) =>
	<A, E extends CommonError, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | B, E2, R | R2> =>
		boundary(
			effect,
			(error) => onReason(commonReasonOf(error)),
			() => onReason("Unexpected"),
		)

/** `catchCommonWith` answering with a message. */
export const catchCommon =
	<M>(onReason: (reason: CommonReason) => M) =>
	<A, E extends CommonError, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | M, never, R> =>
		catchCommonWith((reason) => Effect.succeed(onReason(reason)))(effect)

/**
 * The boundary for a Command that answers every failure with its copy: the feature's own errors by
 * tag (`own` must name every error that is not a `CommonError`, so a new one is a type error), any
 * other by its common reason, and a defect as "Unexpected".
 *
 * @example catchFailureMessage({ BotNotFoundError: { title: "Application not found" } }, (copy) => toast(errorToast(copy)))
 */
export const catchFailureMessage =
	<Own extends { readonly [tag: string]: FailureMessage }, B, E2, R2>(
		own: Own,
		onMessage: (message: FailureMessage) => Effect.Effect<B, E2, R2>,
	) =>
	<A, E extends CommonError | { readonly _tag: keyof Own & string }, R>(
		effect: Effect.Effect<A, E, R>,
	): Effect.Effect<A | B, E2, R | R2> =>
		boundary(
			effect,
			(error) =>
				onMessage(
					isCommonError(error)
						? toFailureMessage(commonReasonOf(error))
						: (own[error._tag] ?? UNEXPECTED_FAILURE),
				),
			() => onMessage(UNEXPECTED_FAILURE),
		)

/** A failure already in the feature's words: a literal, or a value with no `_tag`. */
type OwnFailure = string | { readonly _tag?: never; readonly [key: string]: unknown }

/**
 * Keeps the feature's own failures and turns a common error into its reason, so a host can hand its
 * page one failure type. Every tagged error must be mapped to the feature's words first. A defect is
 * logged and fails with `Unexpected`.
 */
export const failCommon =
	<Own extends OwnFailure>() =>
	<A, E extends Own | CommonError, R>(
		effect: Effect.Effect<A, E, R>,
	): Effect.Effect<A, Own | CommonReason, R> =>
		boundary(
			effect,
			(error): Effect.Effect<never, Own | CommonReason> =>
				// SAFETY: a failure that is not a common error is one of `Own`, by `E`'s bound.
				Effect.fail(isCommonError(error) ? commonReasonOf(error) : (error as Own)),
			() => Effect.fail("Unexpected" as const),
		)

// RETRY POLICY

/** Transient reasons, worth retrying the same request. */
export const isRetryableReason = (reason: CommonReason): boolean =>
	reason === "Offline" || reason === "Timeout" || reason === "Unavailable"

/** `isRetryableReason` for a raw failure, e.g. a `Schedule.while` input. */
export const isRetryableError = (error: unknown): boolean => isRetryableReason(reasonOf(error))

// COPY

/** What a toast or an inline error says. Never contains server or defect text. */
export interface FailureMessage {
	readonly title: string
	readonly description?: string | undefined
}

const COMMON_MESSAGES = {
	Offline: { title: "Connection lost", description: "Check your internet connection and try again." },
	Timeout: {
		title: "Request timed out",
		description: "The server is taking too long to respond. Please try again.",
	},
	SignedOut: { title: "Your session has expired", description: "Please sign in again to continue." },
	RateLimited: { title: "Rate limit exceeded", description: "Please wait before trying again." },
	Unavailable: { title: "Service temporarily unavailable", description: "Please try again in a moment." },
	Unexpected: { title: "Something went wrong", description: "Please try again." },
} satisfies { readonly [R in CommonReason]: FailureMessage }

/** The generic message for a failure nothing classified. */
export const UNEXPECTED_FAILURE: FailureMessage = COMMON_MESSAGES.Unexpected

const isCommonReason = Schema.is(CommonReason)

/** The feature's own copy: one message for each of its literals that is not a common reason. */
export type OwnMessages<Own extends string> = { readonly [K in Exclude<Own, CommonReason>]: FailureMessage }

/**
 * The one error-to-text mapper. A common reason gets the shared copy; a feature's own literal gets its
 * entry in `own`, which must cover exactly those literals.
 *
 * @example toFailureMessage(reason, { NotFound: { title: "Channel not found" } })
 * @example toFailureMessage("Offline")
 */
export function toFailureMessage(reason: CommonReason): FailureMessage
export function toFailureMessage<Own extends string>(
	reason: Own | CommonReason,
	own: OwnMessages<Own>,
): FailureMessage
export function toFailureMessage(
	failure: string,
	own: { readonly [reason: string]: FailureMessage } = {},
): FailureMessage {
	return isCommonReason(failure) ? COMMON_MESSAGES[failure] : (own[failure] ?? UNEXPECTED_FAILURE)
}
