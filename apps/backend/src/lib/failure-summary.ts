import { Cause } from "effect"

/** What an error may carry besides its message. */
interface ErrorFacts {
	readonly _tag?: unknown
	readonly message?: unknown
	readonly status?: unknown
	readonly code?: unknown
	readonly reason?: { readonly _tag?: unknown }
	readonly response?: { readonly status?: unknown }
}

/** Errors whose message is made from the value or the address they failed on: named by tag alone. */
const TAG_ONLY: ReadonlySet<string> = new Set(["SchemaError", "HttpClientError"])

/** One line for a typed error: its tag, its message, and the reason, status and code it carries. */
export const summarizeError = (error: unknown): string => {
	const facts = (error ?? {}) as ErrorFacts
	const tag = facts._tag
	if (typeof tag !== "string") {
		return error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : typeof error
	}
	const { message, code } = facts
	const text =
		TAG_ONLY.has(tag) || typeof message !== "string" || message === "" ? tag : `${tag}: ${message}`
	const status = facts.status ?? facts.response?.status
	const said = [
		facts.reason?._tag,
		status === undefined ? undefined : `status ${status}`,
		code === undefined ? undefined : `code ${code}`,
	].filter((fact): fact is string => typeof fact === "string" && !text.includes(fact))
	return said.length === 0 ? text : `${text} (${said.join(", ")})`
}

/** The failure of an effect as a stored `lastError` says it: a typed error's line, or a defect's stack. */
export const summarizeCause = (cause: Cause.Cause<unknown>): string =>
	summarizeError(Cause.squash(cause)).slice(0, 500)
