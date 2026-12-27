import { Cause } from "effect"

/** What an error may carry besides its message. */
interface ErrorFacts {
	readonly _tag?: unknown
	readonly message?: unknown
	readonly status?: unknown
	readonly code?: unknown
	readonly reason?: { readonly _tag?: unknown }
	readonly response?: { readonly status?: unknown }
	readonly cause?: unknown
}

/** Errors whose message is made from the value or the address they failed on: named by tag alone. */
const TAG_ONLY: ReadonlySet<string> = new Set(["SchemaError", "HttpClientError"])

/** The reason, status and code an error carries. */
const factsOf = (facts: ErrorFacts) => {
	const status = facts.status ?? facts.response?.status
	return [
		facts.reason?._tag,
		status === undefined ? undefined : `status ${status}`,
		facts.code === undefined ? undefined : `code ${facts.code}`,
	].filter((fact): fact is string => typeof fact === "string")
}

/** What an error came from, when that is a typed error: its tag, reason, status and code. */
const originOf = (cause: unknown): ReadonlyArray<string> => {
	const facts = (cause ?? {}) as ErrorFacts
	return typeof facts._tag === "string" ? [`from ${facts._tag}`, ...factsOf(facts)] : []
}

/**
 * One line for a typed error: its tag, its message, and the reason, status and code it carries or
 * came from. A text (`Effect.die("...")`) is its own line; any other value is named by its type, as
 * it may hold what it was made from.
 */
export const summarizeError = (error: unknown): string => {
	const facts = (error ?? {}) as ErrorFacts
	const tag = facts._tag
	if (typeof tag !== "string") {
		if (typeof error === "string") return error
		return error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : typeof error
	}
	const { message } = facts
	const text =
		TAG_ONLY.has(tag) || typeof message !== "string" || message === "" ? tag : `${tag}: ${message}`
	const said = [...factsOf(facts), ...originOf(facts.cause)].filter((fact) => !text.includes(fact))
	return said.length === 0 ? text : `${text} (${said.join(", ")})`
}

/** The failure of an effect as a stored `lastError` says it: a typed error's line, or a defect's stack. */
export const summarizeCause = (cause: Cause.Cause<unknown>): string =>
	summarizeError(Cause.squash(cause)).slice(0, 500)
