import { AttachmentRepo } from "@hazel/backend-core"
import { Database, SQLite, schema } from "@hazel/db"
import { withRemapDbErrors } from "@hazel/domain"
import { AttachmentInvalidStateError, AttachmentNotFoundError, AttachmentRpcs } from "@hazel/domain/rpc"
import { Effect, Option } from "effect"
import { generateTransactionId } from "../../lib/create-transactionId"
import { AttachmentPolicy } from "../../policies/attachment-policy"

/**
 * Attachment RPC handlers. Run in the attachment's `ChannelObject` (routed by the payload's
 * `channelId`), where the upload route created the row (`channel.createAttachment`). Uploads left
 * `uploading` fail on the object's alarm (`worker/objects/channel/uploads.ts`).
 *
 * Lifecycle: `uploading -> complete | failed`, only from `uploading` and only while not deleted
 * (conditional updates, so a late `fail` never undoes a `complete`). `message.create` then links a
 * `complete`, unlinked attachment to its message, once.
 */
export const AttachmentRpcLive = AttachmentRpcs.toLayer(
	Effect.gen(function* () {
		const db = yield* Database.Database
		const attachmentPolicy = yield* AttachmentPolicy
		const attachmentRepo = yield* AttachmentRepo

		return {
			"attachment.delete": ({ id }) =>
				db
					.transaction(
						Effect.gen(function* () {
							yield* attachmentPolicy.canDelete(id)
							yield* attachmentRepo.deleteById(id)

							const txid = yield* generateTransactionId()

							return { transactionId: txid }
						}),
					)
					.pipe(withRemapDbErrors("Attachment", "delete")),

			"attachment.complete": ({ id }) =>
				db
					.transaction(
						Effect.gen(function* () {
							yield* attachmentPolicy.canUpdate(id)
							const [completed] = yield* db.run(
								SQLite.update(schema.attachmentsTable)
									.set({ status: "complete" })
									.where(($) => [
										$.id.eq(id),
										$.status.eq("uploading"),
										$.deletedAt.isNull(),
									])
									.returning(),
							)
							if (completed !== undefined) return completed
							// Not uploading: a retried `complete` answers with the row; anything else is
							// a transition the lifecycle does not allow.
							const current = yield* attachmentRepo.findById(id)
							if (Option.isNone(current) || current.value.deletedAt !== null) {
								return yield* new AttachmentNotFoundError({ attachmentId: id })
							}
							if (current.value.status === "complete") return current.value
							return yield* new AttachmentInvalidStateError({
								attachmentId: id,
								status: current.value.status,
							})
						}),
					)
					.pipe(withRemapDbErrors("Attachment", "update")),

			"attachment.fail": ({ id, reason }) =>
				db
					.transaction(
						Effect.gen(function* () {
							yield* Effect.logWarning(
								`Marking attachment ${id} as failed${reason ? `: ${reason}` : ""}`,
							)

							yield* attachmentPolicy.canUpdate(id)
							// Only an upload still in flight fails: a `fail` sent after a `complete`
							// whose answer was lost must not undo it.
							const failed = yield* db.run(
								SQLite.update(schema.attachmentsTable)
									.set({ status: "failed" })
									.where(($) => [
										$.id.eq(id),
										$.status.eq("uploading"),
										$.deletedAt.isNull(),
									])
									.returning("id"),
							)
							if (failed.length === 0) {
								yield* Effect.logInfo(`Attachment ${id} is no longer uploading; fail ignored`)
							}
						}),
					)
					.pipe(withRemapDbErrors("Attachment", "update")),
		}
	}),
)
