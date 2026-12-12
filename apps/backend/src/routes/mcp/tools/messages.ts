/** The tools that write messages: send, reply in a thread, edit, delete, react. */
import { ChannelResponse, CreateThreadRequest, type MessageResponse } from "@hazel/domain/rpc"
import { MAX_ATTACHMENT_SIZE } from "@hazel/domain/http"
import { AttachmentId, type ChannelId, type MessageId } from "@hazel/schema"
import { Effect, Option, Schema } from "effect"
import { callObject } from "../../../worker/objects/calls"
import { MessagesByIdsCall, MessageThreadCall } from "../../../worker/objects/channel/api-messages"
import { channelTarget, orgTarget } from "../../../worker/objects/kinds"
import {
	argChannel,
	argContent,
	argMessage,
	channelInfo,
	describe,
	forward,
	obj,
	optMessage,
	type PresentedMessage,
	present,
	rateLimited,
	str,
	type Tool,
	type ToolContext,
	toolError,
} from "../shared"

const decodeAttachmentId = Schema.decodeUnknownOption(AttachmentId)

interface SentResult {
	readonly sent: true
	readonly message: PresentedMessage | undefined
	attachment_ids?: ReadonlyArray<AttachmentId>
}

/** The user's own message in its channel; edits and deletes go no further. */
const ownMessage = Effect.fn("Mcp.ownMessage")(function* (
	ctx: ToolContext,
	host: ReturnType<typeof channelTarget>,
	messageId: MessageId,
) {
	const found = yield* callObject(MessagesByIdsCall, host, {
		userId: ctx.user.id,
		ids: [messageId],
	}).pipe(Effect.mapError((error) => toolError(describe(error))))
	const message = found[0]
	if (message === undefined) return yield* toolError(`No message ${messageId} in this channel`)
	if (message.authorId !== ctx.user.id)
		return yield* toolError("Agents can only edit or delete the user's own messages")
	return message
})

/** At most this many files on one message. */
const MAX_ATTACHMENTS = 10

const optAttachments = (args: Record<string, unknown>) => {
	const raw = args.attachment_ids
	if (raw === undefined || raw === null) return Effect.succeed<ReadonlyArray<AttachmentId>>([])
	if (!Array.isArray(raw) || raw.length > MAX_ATTACHMENTS)
		return Effect.fail(toolError(`attachment_ids must be a list of at most ${MAX_ATTACHMENTS} ids`))
	const ids = raw.map((id) => decodeAttachmentId(id))
	if (ids.some(Option.isNone))
		return Effect.fail(toolError("attachment_ids must be attachment ids (UUIDs)"))
	return Effect.succeed(ids.map((id) => Option.getOrThrow(id)))
}

const sendIn = Effect.fn("Mcp.sendIn")(function* (
	ctx: ToolContext,
	channelId: ChannelId,
	content: string,
	replyToMessageId: MessageId | null,
	attachmentIds: ReadonlyArray<AttachmentId> = [],
	knownHost?: ReturnType<typeof channelTarget>,
) {
	const host = knownHost ?? (yield* channelInfo(channelId)).host
	yield* rateLimited(ctx)
	// A presigned upload is finished once its file is in the bucket; mark it complete then.
	for (const id of attachmentIds) {
		const stored = yield* ctx.storage
			.storedSize(id)
			.pipe(Effect.mapError((error) => toolError(error.message)))
		if (Option.isNone(stored))
			return yield* toolError(`File ${id} is not uploaded yet: PUT it to its upload_url first`)
		// A presigned PUT does not bound the body: the limit is checked on what was stored.
		if (stored.value > MAX_ATTACHMENT_SIZE) {
			yield* forward(host, "attachment.fail", { id, channelId, reason: "Larger than 10 MB" }).pipe(
				Effect.ignore,
			)
			return yield* toolError(`File ${id} is larger than 10 MB`)
		}
		yield* forward(host, "attachment.complete", { id, channelId })
	}
	const response = yield* forward<MessageResponse>(host, "message.create", {
		channelId,
		content,
		authorId: ctx.user.id,
		deletedAt: null,
		embeds: null,
		replyToMessageId,
		threadChannelId: null,
		attachmentIds: [...attachmentIds],
	})
	const sent: SentResult = { sent: true, message: (yield* present([response.data]))[0] }
	if (attachmentIds.length > 0) sent.attachment_ids = attachmentIds
	return sent
})

export const sendMessage: Tool = {
	name: "send_message",
	title: "Send message",
	description:
		"Post a message as the user in a channel, direct message or thread channel. Use reply_to_message_id to quote-reply a message inline.",
	scopes: ["messages:write"],
	readOnly: false,
	inputSchema: obj(
		{
			channel_id: str("Where to post"),
			content: str("Markdown text (may be empty when sending files)"),
			reply_to_message_id: str("Reply to this message (inline quote)"),
			attachment_ids: {
				type: "array",
				items: { type: "string" },
				maxItems: MAX_ATTACHMENTS,
				description: "Files to attach, from upload_file or create_upload_url in this same channel",
			},
		},
		["channel_id"],
	),
	run: Effect.fn("Mcp.sendMessage")(function* (args, ctx) {
		const channelId = yield* argChannel(args)
		const attachmentIds = yield* optAttachments(args)
		const content =
			attachmentIds.length > 0 && (args.content === undefined || args.content === "")
				? ""
				: yield* argContent(args)
		const replyTo = yield* optMessage(args, "reply_to_message_id")
		return yield* sendIn(ctx, channelId, content, replyTo, attachmentIds)
	}),
}

export const replyInThread: Tool = {
	name: "reply_in_thread",
	title: "Reply in thread",
	description: "Answer a message in its thread, opening the thread if it has none yet.",
	scopes: ["messages:write"],
	readOnly: false,
	inputSchema: obj(
		{
			channel_id: str("The channel the message is in"),
			message_id: str("The message to answer"),
			content: str("Markdown text"),
		},
		["channel_id", "message_id", "content"],
	),
	run: Effect.fn("Mcp.replyInThread")(function* (args, ctx) {
		const channelId = yield* argChannel(args)
		const messageId = yield* argMessage(args)
		const content = yield* argContent(args)
		const { host, organizationId } = yield* channelInfo(channelId)
		const existing = yield* callObject(MessageThreadCall, host, {
			userId: ctx.user.id,
			messageId,
		}).pipe(Effect.mapError((error) => toolError(describe(error))))
		const threadId =
			existing ??
			(yield* forward<ChannelResponse>(
				orgTarget(organizationId),
				"channel.createThread",
				new CreateThreadRequest({ messageId, channelId, organizationId }),
			)).data.id
		// A thread is a channel of its own object. A new one may not be in the directory yet
		// (its index row is published after `channel.createThread` answers), so no lookup.
		return {
			thread_channel_id: threadId,
			...(yield* sendIn(ctx, threadId, content, null, [], channelTarget(threadId))),
		}
	}),
}

export const editMessage: Tool = {
	name: "edit_message",
	title: "Edit message",
	description: "Change the text of one of the user's own messages.",
	scopes: ["messages:write"],
	readOnly: false,
	inputSchema: obj(
		{
			channel_id: str("The message's channel"),
			message_id: str("The message"),
			content: str("New Markdown text"),
		},
		["channel_id", "message_id", "content"],
	),
	run: Effect.fn("Mcp.editMessage")(function* (args, ctx) {
		const channelId = yield* argChannel(args)
		const messageId = yield* argMessage(args)
		const content = yield* argContent(args)
		const { host } = yield* channelInfo(channelId)
		yield* ownMessage(ctx, host, messageId)
		yield* rateLimited(ctx)
		const response = yield* forward<MessageResponse>(host, "message.update", {
			id: messageId,
			channelId,
			content,
		})
		return { edited: true, message: (yield* present([response.data]))[0] }
	}),
}

export const deleteMessage: Tool = {
	name: "delete_message",
	title: "Delete message",
	description: "Delete one of the user's own messages. Ask the user first.",
	scopes: ["messages:write"],
	readOnly: false,
	inputSchema: obj({ channel_id: str("The message's channel"), message_id: str("The message") }, [
		"channel_id",
		"message_id",
	]),
	run: Effect.fn("Mcp.deleteMessage")(function* (args, ctx) {
		const channelId = yield* argChannel(args)
		const messageId = yield* argMessage(args)
		const { host } = yield* channelInfo(channelId)
		yield* ownMessage(ctx, host, messageId)
		yield* rateLimited(ctx)
		yield* forward(host, "message.delete", { id: messageId, channelId })
		return { deleted: true }
	}),
}

export const toggleReaction: Tool = {
	name: "toggle_reaction",
	title: "Toggle reaction",
	description: "Add an emoji reaction as the user, or remove it if the user already reacted with it.",
	scopes: ["messages:write"],
	readOnly: false,
	inputSchema: obj(
		{
			channel_id: str("The message's channel"),
			message_id: str("The message"),
			emoji: str("A unicode emoji, e.g. 👍"),
		},
		["channel_id", "message_id", "emoji"],
	),
	run: Effect.fn("Mcp.toggleReaction")(function* (args, ctx) {
		const channelId = yield* argChannel(args)
		const messageId = yield* argMessage(args)
		const emoji = typeof args.emoji === "string" ? args.emoji.trim() : ""
		if (emoji === "" || emoji.length > 50) return yield* toolError("emoji must be one emoji")
		const { host } = yield* channelInfo(channelId)
		const response = yield* forward<{ readonly wasCreated: boolean }>(host, "messageReaction.toggle", {
			messageId,
			channelId,
			emoji,
		})
		return { reacted: response.wasCreated }
	}),
}
