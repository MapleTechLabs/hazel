import { Rpc, RpcGroup } from "effect/rpc"
import { Schema } from "effect"
import { InternalServerError, UnauthorizedError } from "../errors"
import { AttachmentId } from "@hazel/schema"
import { Attachment } from "../models"
import { TransactionId } from "@hazel/schema"
import { AuthMiddleware } from "./middleware"
import { RequiredScopes } from "../scopes/required-scopes"
import { RouteChannelId } from "./routing-fields"

/**
 * Error thrown when an attachment is not found.
 * Used in delete operations.
 */
export class AttachmentNotFoundError extends Schema.TaggedError<
	AttachmentNotFoundError,
	{ readonly brand: unique symbol }
>()("AttachmentNotFoundError", {
	attachmentId: AttachmentId,
}) {}

/**
 * The attachment is not in a state the call can move it from (e.g. completing a failed upload).
 */
export class AttachmentInvalidStateError extends Schema.TaggedError<
	AttachmentInvalidStateError,
	{ readonly brand: unique symbol }
>()("AttachmentInvalidStateError", {
	attachmentId: AttachmentId,
	status: Schema.String,
}) {}

/**
 * Attachment RPC Group
 *
 * Defines RPC methods for attachment operations:
 * - AttachmentDelete: Delete an attachment
 *
 * All methods require authentication via AuthMiddleware.
 *
 * Example usage from frontend:
 * ```typescript
 * const client = yield* RpcClient
 *
 * // Delete attachment
 * yield* client.AttachmentDelete({ id: "..." })
 * ```
 */
export class AttachmentRpcs extends RpcGroup.make(
	/**
	 * AttachmentDelete
	 *
	 * Deletes an attachment (soft delete).
	 * Only the uploader or users with appropriate permissions can delete.
	 *
	 * @param payload - Attachment ID to delete
	 * @returns Transaction ID
	 * @throws AttachmentNotFoundError if attachment doesn't exist
	 * @throws UnauthorizedError if user lacks permission
	 * @throws InternalServerError for unexpected errors
	 */
	Rpc.make("attachment.delete", {
		payload: Schema.Struct({ id: AttachmentId, channelId: RouteChannelId }),
		success: Schema.Struct({ transactionId: TransactionId }),
		error: Schema.Union([AttachmentNotFoundError, UnauthorizedError, InternalServerError]),
	})
		.annotate(RequiredScopes, ["attachments:write"])
		.middleware(AuthMiddleware),

	/**
	 * AttachmentComplete
	 *
	 * Marks an attachment as complete after direct upload to R2.
	 * Only the original uploader can mark as complete, and only while it is `uploading`; a retry
	 * of a completed upload answers with it.
	 *
	 * @param payload - Attachment ID to mark complete
	 * @returns The completed attachment model
	 * @throws AttachmentNotFoundError if attachment doesn't exist (or was deleted)
	 * @throws AttachmentInvalidStateError if the upload already failed
	 * @throws UnauthorizedError if user is not the uploader
	 * @throws InternalServerError for unexpected errors
	 */
	Rpc.make("attachment.complete", {
		payload: Schema.Struct({ id: AttachmentId, channelId: RouteChannelId }),
		success: Attachment.Schema,
		error: Schema.Union([
			AttachmentNotFoundError,
			AttachmentInvalidStateError,
			UnauthorizedError,
			InternalServerError,
		]),
	})
		.annotate(RequiredScopes, ["attachments:write"])
		.middleware(AuthMiddleware),

	/**
	 * AttachmentFail
	 *
	 * Marks an attachment as failed after an upload error.
	 * Only the original uploader can mark as failed. A no-op unless it is still `uploading`.
	 *
	 * @param payload - Attachment ID and optional failure reason
	 * @returns void
	 * @throws AttachmentNotFoundError if attachment doesn't exist
	 * @throws UnauthorizedError if user is not the uploader
	 * @throws InternalServerError for unexpected errors
	 */
	Rpc.make("attachment.fail", {
		payload: Schema.Struct({
			channelId: RouteChannelId,
			id: AttachmentId,
			reason: Schema.optional(Schema.String),
		}),
		success: Schema.Void,
		error: Schema.Union([AttachmentNotFoundError, UnauthorizedError, InternalServerError]),
	})
		.annotate(RequiredScopes, ["attachments:write"])
		.middleware(AuthMiddleware),
) {}
