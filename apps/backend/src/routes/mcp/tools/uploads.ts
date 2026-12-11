/** The file tools: upload a file's content, or hand out a presigned URL to PUT it to. */
import { isActiveContentType, MAX_ATTACHMENT_SIZE } from "@hazel/domain/http"
import { uuidv7 as randomUUIDv7 } from "@hazel/domain/uuid"
import { AttachmentId, type ChannelId } from "@hazel/schema"
import { Effect, Result } from "effect"
import { Base64 } from "effect/encoding"
import { createAttachmentInChannel } from "../../../services/attachment-uploads"
import {
	argChannel,
	channelInfo,
	describe,
	forward,
	obj,
	str,
	type Tool,
	type ToolContext,
	toolError,
} from "../shared"

/** How long a `create_upload_url` URL stays valid. */
const UPLOAD_URL_TTL_SECONDS = 15 * 60

/** The content type a file is stored with; active types (HTML, SVG…) only as a download. */
const storedContentType = (fileName: string, given: unknown) => {
	const type = typeof given === "string" && given.trim() !== "" ? given.trim() : guessContentType(fileName)
	return isActiveContentType(type) ? "application/octet-stream" : type
}

const EXTENSION_TYPES = new Map([
	["png", "image/png"],
	["jpg", "image/jpeg"],
	["jpeg", "image/jpeg"],
	["gif", "image/gif"],
	["webp", "image/webp"],
	["pdf", "application/pdf"],
	["txt", "text/plain"],
	["md", "text/markdown"],
	["csv", "text/csv"],
	["json", "application/json"],
	["zip", "application/zip"],
	["mp4", "video/mp4"],
	["mov", "video/quicktime"],
	["mp3", "audio/mpeg"],
	["wav", "audio/wav"],
])

const guessContentType = (fileName: string) =>
	EXTENSION_TYPES.get(fileName.split(".").pop()?.toLowerCase() ?? "") ?? "application/octet-stream"

const argFileName = (args: Record<string, unknown>) => {
	const name = typeof args.file_name === "string" ? args.file_name.trim().replace(/[\\/]/g, "_") : ""
	if (name === "" || name.length > 255)
		return Effect.fail(toolError("file_name must be 1 to 255 characters"))
	return Effect.succeed(name)
}

/** The `uploading` row in the channel (the channel refuses a user who cannot see it). */
const startUpload = Effect.fn("Mcp.startUpload")(function* (
	ctx: ToolContext,
	channelId: ChannelId,
	fileName: string,
	fileSize: number,
) {
	if (fileSize < 1 || fileSize > MAX_ATTACHMENT_SIZE)
		return yield* toolError(`Files must be 1 byte to ${MAX_ATTACHMENT_SIZE / 1024 / 1024} MB`)
	const { organizationId } = yield* channelInfo(channelId)
	const id = AttachmentId.make(randomUUIDv7())
	yield* createAttachmentInChannel({
		id,
		organizationId,
		channelId,
		uploadedBy: ctx.user.id,
		fileName,
		fileSize,
	}).pipe(Effect.mapError((error) => toolError(describe(error))))
	return id
})

/** Either Base64 alphabet, padded or not, and wrapped across lines: what MCP clients send varies. */
const decodeBase64 = (value: string) => Result.getSuccess(Base64.decodeLenient(value.replace(/\s+/g, "")))

export const uploadFile: Tool = {
	name: "upload_file",
	title: "Upload file",
	description:
		"Upload a file (up to 10 MB) into a channel from its content: base64 for any file, or text for a text file. Returns an attachment_id; post it with send_message's attachment_ids. For large files or files on disk, use create_upload_url instead.",
	scopes: ["messages:write"],
	readOnly: false,
	inputSchema: obj(
		{
			channel_id: str("The channel (or thread channel) the file will be posted in"),
			file_name: str("The file's name, e.g. report.pdf"),
			content_base64: str("The file's bytes, base64-encoded"),
			text: str("The file's content as text (instead of content_base64)"),
			content_type: str("MIME type; guessed from the file name when omitted"),
		},
		["channel_id", "file_name"],
	),
	run: Effect.fn("Mcp.uploadFile")(function* (args, ctx) {
		const channelId = yield* argChannel(args)
		const fileName = yield* argFileName(args)
		const bytes =
			typeof args.content_base64 === "string"
				? yield* Effect.fromOption(decodeBase64(args.content_base64), () =>
						toolError("content_base64 is not valid base64"),
					)
				: typeof args.text === "string"
					? new TextEncoder().encode(args.text)
					: yield* toolError("Give content_base64 or text")
		// Text with no type and an unknown extension is plain text.
		const contentType = storedContentType(
			fileName,
			args.content_type ??
				(typeof args.content_base64 !== "string" &&
				guessContentType(fileName) === "application/octet-stream"
					? "text/plain"
					: undefined),
		)
		const id = yield* startUpload(ctx, channelId, fileName, bytes.byteLength)
		const { host } = yield* channelInfo(channelId)
		yield* ctx.storage.put(id, bytes as Uint8Array<ArrayBuffer>, contentType).pipe(
			Effect.tapError(() =>
				forward(host, "attachment.fail", { id, channelId, reason: "MCP upload failed" }).pipe(
					Effect.ignore,
				),
			),
			Effect.mapError((error) => toolError(error.message)),
		)
		yield* forward(host, "attachment.complete", { id, channelId })
		return {
			attachment_id: id,
			file_name: fileName,
			size: bytes.byteLength,
			content_type: contentType,
		}
	}),
}

export const createUploadUrl: Tool = {
	name: "create_upload_url",
	title: "Create upload URL",
	description:
		"For a file on disk or too big to inline (up to 10 MB): returns an upload_url valid for 15 minutes. PUT the raw bytes there with the given headers (e.g. curl -X PUT -H 'Content-Type: …' -H 'If-None-Match: *' --data-binary @file '<upload_url>'); the URL stores one file and cannot replace it, then post attachment_id with send_message's attachment_ids.",
	scopes: ["messages:write"],
	readOnly: false,
	inputSchema: obj(
		{
			channel_id: str("The channel (or thread channel) the file will be posted in"),
			file_name: str("The file's name, e.g. demo.mp4"),
			file_size: { type: "integer", minimum: 1, description: "Size in bytes" },
			content_type: str("MIME type; guessed from the file name when omitted"),
		},
		["channel_id", "file_name", "file_size"],
	),
	run: Effect.fn("Mcp.createUploadUrl")(function* (args, ctx) {
		const channelId = yield* argChannel(args)
		const fileName = yield* argFileName(args)
		const fileSize = typeof args.file_size === "number" ? Math.floor(args.file_size) : 0
		const contentType = storedContentType(fileName, args.content_type)
		const id = yield* startUpload(ctx, channelId, fileName, fileSize)
		const uploadUrl = yield* ctx.storage
			.presignPut(id, { contentType, expiresIn: UPLOAD_URL_TTL_SECONDS, createOnly: true })
			.pipe(Effect.mapError((error) => toolError(error.message)))
		return {
			attachment_id: id,
			upload_url: uploadUrl,
			method: "PUT",
			headers: { "Content-Type": contentType, "If-None-Match": "*" },
			expires_in_seconds: UPLOAD_URL_TTL_SECONDS,
		}
	}),
}
