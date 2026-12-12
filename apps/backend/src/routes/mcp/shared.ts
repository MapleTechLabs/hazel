/** What every MCP tool shares: the tool shape, argument parsing, errors, and how messages are shown. */
import { type DatabaseError, SQLite, schema } from "@hazel/db"
import type { CurrentUser } from "@hazel/domain"
import type { AgentScope } from "@hazel/domain/http"
import { ChannelId, MessageId, OrganizationId, type UserId } from "@hazel/schema"
import { DateTime, Effect, Option, Schema } from "effect"
import { ID_BATCH } from "../../lib/sql-limits"
import type { AgentPrincipal } from "../../services/agent-access"
import { Directory } from "../../services/directory"
import type { ObjectStorage } from "../../services/object-storage"
import { checkMessageRateLimit } from "../../services/rate-limit-helpers"
import { forwardRpc } from "../../worker/objects/forward"
import { channelTarget } from "../../worker/objects/kinds"

const MAX_CONTENT_LENGTH = 8000

/** A tool's failure the agent should see (MCP `isError`), not a protocol error. */
export class ToolError extends Schema.TaggedError<ToolError, { readonly brand: unique symbol }>()(
	"ToolError",
	{
		message: Schema.String,
	},
) {}

export const toolError = (message: string) => new ToolError({ message })

/** Any failure of a forwarded call, as the agent sees it: the error's own message when it has one. */
export const describe = (error: unknown): string => {
	if (typeof error === "object" && error !== null) {
		const tagged = error as {
			readonly _tag?: string
			readonly message?: unknown
			readonly entity?: unknown
			readonly id?: unknown
		}
		if (typeof tagged.message === "string" && tagged.message !== "") return tagged.message
		// `CustomersNotFoundError`: which row is missing.
		if (typeof tagged.entity === "string" && typeof tagged.id === "string")
			return `No ${tagged.entity.replace(/_/g, " ")} ${tagged.id}`
		if (typeof tagged._tag === "string")
			return tagged._tag.replace(/Error$/, "").replace(/([a-z])([A-Z])/g, "$1 $2")
	}
	return "The request failed"
}

export interface ToolContext {
	readonly user: CurrentUser.Schema
	readonly agent: AgentPrincipal
	readonly storage: ObjectStorage["Service"]
}

export interface Tool {
	readonly name: string
	readonly title: string
	readonly description: string
	/** The tool exists for a grant holding any of these. */
	readonly scopes: ReadonlyArray<AgentScope>
	readonly inputSchema: Record<string, unknown>
	readonly readOnly: boolean
	/** A storage failure is not the tool's: the request answers it as "Hazel is unavailable" (503). */
	readonly run: (
		args: Record<string, unknown>,
		ctx: ToolContext,
	) => Effect.Effect<unknown, ToolError | DatabaseError, any>
}

export const str = (description: string) => ({ type: "string", description })
export const obj = (properties: Record<string, unknown>, required: ReadonlyArray<string> = []) => ({
	type: "object",
	properties,
	required,
	additionalProperties: false,
})

export const decodeChannelId = Schema.decodeUnknownOption(ChannelId)
export const decodeMessageId = Schema.decodeUnknownOption(MessageId)
export const decodeOrgId = Schema.decodeUnknownOption(OrganizationId)

export const argChannel = (args: Record<string, unknown>, key = "channel_id") =>
	Effect.fromOption(decodeChannelId(args[key]), () => toolError(`${key} must be a channel id (UUID)`))
export const argMessage = (args: Record<string, unknown>, key = "message_id") =>
	Effect.fromOption(decodeMessageId(args[key]), () => toolError(`${key} must be a message id (UUID)`))
export const optMessage = (args: Record<string, unknown>, key: string) =>
	args[key] === undefined || args[key] === null ? Effect.succeed(null) : argMessage(args, key)
export const argContent = (args: Record<string, unknown>) => {
	const content = typeof args.content === "string" ? args.content.trim() : ""
	if (content === "") return Effect.fail(toolError("content must not be empty"))
	if (content.length > MAX_CONTENT_LENGTH)
		return Effect.fail(toolError(`content is longer than ${MAX_CONTENT_LENGTH} characters`))
	return Effect.succeed(content)
}
export const argLimit = (args: Record<string, unknown>, fallback: number, max: number) => {
	const value = typeof args.limit === "number" ? Math.floor(args.limit) : fallback
	return Math.max(1, Math.min(value, max))
}

/** The channel's index row: its org and the `ChannelObject` holding its messages (a Connect mount's host). */
export const channelInfo = Effect.fn("Mcp.channelInfo")(function* (channelId: ChannelId) {
	const index = yield* (yield* Directory).channel(channelId)
	if (Option.isNone(index) || index.value.deletedAt !== null)
		return yield* toolError(`No channel ${channelId}`)
	return {
		organizationId: index.value.organizationId,
		host: channelTarget(index.value.hostChannelId ?? channelId),
	}
})

/** Display names for user ids, from the directory. */
export const namesOf = Effect.fn("Mcp.namesOf")(function* (ids: Iterable<string>) {
	// One statement binds at most 100 parameters (`lib/sql-limits.ts`).
	const unique = [...new Set(ids)].slice(0, ID_BATCH)
	if (unique.length === 0) return new Map<string, string>()
	const rows = yield* (yield* Directory).db.run(
		SQLite.from(schema.usersTable)
			.select("id", "firstName", "lastName")
			.where(($) => [$.id.in_(...(unique as Array<UserId>))]),
	)

	return new Map(rows.map((row) => [row.id as string, `${row.firstName} ${row.lastName}`.trim()]))
})

const MENTION = /@\[userId:([0-9a-f-]{36})\]/gi

export interface MessageLike {
	readonly id: MessageId
	readonly authorId: UserId
	readonly content: string
	readonly createdAt: Date | DateTime.Utc
	readonly updatedAt: Date | DateTime.Utc | null
	readonly replyToMessageId: MessageId | null
	readonly threadChannelId: ChannelId | null
	readonly channelId: ChannelId
}

/** A message as a tool returns it. */
export interface PresentedMessage {
	readonly id: string
	readonly channel_id: string
	readonly author: { readonly id: string; readonly name: string }
	readonly content: string
	readonly created_at: string
	edited_at?: string
	reply_to_message_id?: string
	thread_channel_id?: string
}

/** Messages as the agent reads them: author names, mentions shown as `@Name (userId)`. */
export const present = Effect.fn("Mcp.present")(function* (messages: ReadonlyArray<MessageLike>) {
	const ids: Array<string> = []
	for (const message of messages) {
		ids.push(message.authorId)
		for (const match of message.content.matchAll(MENTION)) {
			const mentioned = match[1]
			if (mentioned !== undefined) ids.push(mentioned)
		}
	}
	const names = yield* namesOf(ids)
	const iso = (at: Date | DateTime.Utc) => (at instanceof Date ? at.toISOString() : DateTime.formatIso(at))
	const ms = (at: Date | DateTime.Utc) => (at instanceof Date ? at.getTime() : DateTime.toEpochMillis(at))
	return messages.map((message) => {
		const shown: PresentedMessage = {
			id: message.id,
			channel_id: message.channelId,
			author: { id: message.authorId, name: names.get(message.authorId) ?? "Unknown" },
			content: message.content.replace(
				MENTION,
				(whole, id: string) => `@${names.get(id) ?? "someone"} (${whole})`,
			),
			created_at: iso(message.createdAt),
		}
		if (message.updatedAt !== null && ms(message.updatedAt) > ms(message.createdAt))
			shown.edited_at = iso(message.updatedAt)
		if (message.replyToMessageId !== null) shown.reply_to_message_id = message.replyToMessageId
		if (message.threadChannelId !== null) shown.thread_channel_id = message.threadChannelId
		return shown
	})
})

export const forward = <A>(
	target: Parameters<typeof forwardRpc>[0],
	tag: Parameters<typeof forwardRpc>[1],
	payload: unknown,
) => forwardRpc<A, unknown>(target, tag, payload).pipe(Effect.mapError((error) => toolError(describe(error))))

export const rateLimited = (ctx: ToolContext) =>
	checkMessageRateLimit(ctx.user.id).pipe(Effect.mapError((error) => toolError(describe(error))))
