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
import { Cause, Match, Option, Predicate, Schema } from "effect"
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

/** The reason for a failed Effect's cause: its failure's reason; a defect or an interrupt is `Unexpected`. */
export const reasonOfCause = (cause: Cause.Cause<unknown>): CommonReason =>
	Option.match(Cause.findErrorOption(cause), { onNone: unexpected, onSome: reasonOf })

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

/** Copy keyed by a failure's `_tag`, for a failed Effect's cause. */
export type TagMessages = { readonly [tag: string]: FailureMessage }

const tagOf = (error: unknown): string | undefined =>
	Predicate.hasProperty(error, "_tag") && typeof error._tag === "string" ? error._tag : undefined

/**
 * The one error-to-text mapper. A common reason gets the shared copy; a feature's own literal gets its
 * entry in `own`, which must cover exactly those literals. Given a failed Effect's cause, its failure's
 * `_tag` picks from `own`, else the failure's common reason does; a defect reads as `Unexpected`.
 *
 * @example toFailureMessage(reason, { NotFound: { title: "Channel not found" } })
 * @example toFailureMessage("Offline")
 * @example toFailureMessage(cause, { BotNotFoundError: { title: "Bot not found" } })
 */
export function toFailureMessage(reason: CommonReason): FailureMessage
export function toFailureMessage<Own extends string>(
	reason: Own | CommonReason,
	own: OwnMessages<Own>,
): FailureMessage
export function toFailureMessage(cause: Cause.Cause<unknown>, own?: TagMessages): FailureMessage
export function toFailureMessage(
	failure: string | Cause.Cause<unknown>,
	own: TagMessages = {},
): FailureMessage {
	if (typeof failure === "string")
		return isCommonReason(failure) ? COMMON_MESSAGES[failure] : (own[failure] ?? UNEXPECTED_FAILURE)
	const error = Option.getOrUndefined(Cause.findErrorOption(failure))
	const tag = tagOf(error)
	return (tag === undefined ? undefined : own[tag]) ?? COMMON_MESSAGES[reasonOf(error)]
}
