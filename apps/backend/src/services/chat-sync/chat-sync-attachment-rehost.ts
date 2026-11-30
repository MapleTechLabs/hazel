/**
 * Inbound attachments served from Hazel's own bucket. A provider attachment arrives as a link to
 * the provider's file (`attachments.externalUrl`), and some of those links stop working: Discord's
 * signed CDN links expire about a day after they are handed out. `chatSync.rehostAttachment` copies
 * the file into the uploads bucket at the attachment's id (where uploads live) and clears
 * `externalUrl`, so clients load `<S3_PUBLIC_URL>/<id>` from then on. Run by the `ChannelObject`'s
 * own outbox after the ingest commits; a file the provider no longer has, or one too large to
 * copy, keeps its provider link.
 *
 * Attachments ingested before this existed are queued once per channel, on its next activation
 * (`scheduleAttachmentRehostBackfill`).
 */
import { Database, SQLite, schema } from "@hazel/db"
import { isActiveContentType } from "@hazel/domain/http"
import type { AttachmentId } from "@hazel/schema"
import { Effect, Option } from "effect"
import { enqueueEffect, type EffectReceivers } from "../../worker/objects/effects/registry"
import { readObjectMeta, writeObjectMeta } from "../../worker/objects/meta"
import { ObjectStorage } from "../object-storage"
import { ChatSyncAttachmentEffects, type RehostAttachmentPayload } from "./chat-sync-effects"
import { ChatSyncProviders } from "./chat-sync-providers"
import { ChatSyncProviderApiError, isRetryableStatus } from "./provider"
import { isDiscordCdnUrl } from "./providers/discord/client"

/** The largest file copied; a bigger one keeps its provider link (a delivery holds it in memory). */
export const REHOST_MAX_BYTES = 25 * 1024 * 1024

/** Queue the copy of attachments just ingested from `provider` (in the ingest's transaction). */
export const enqueueAttachmentRehost = (provider: string, attachmentIds: ReadonlyArray<AttachmentId>) =>
	Effect.forEach(
		attachmentIds,
		(attachmentId) =>
			enqueueEffect(
				ChatSyncAttachmentEffects.rehostAttachment,
				{ kind: "chat-sync" },
				{ provider, attachmentId },
			),
		{ discard: true },
	)

const rehostAttachment = Effect.fn("ChatSync.rehostAttachment")(function* (payload: RehostAttachmentPayload) {
	yield* Effect.annotateCurrentSpan({
		"chat_sync.provider": payload.provider,
		"attachment.id": payload.attachmentId,
	})
	const db = yield* Database.Database
	const row = yield* db.first(
		SQLite.from(schema.attachmentsTable)
			.select("id", "fileName", "fileSize", "externalUrl")
			.where(($) => [$.id.eq(payload.attachmentId), $.deletedAt.isNull()])
			.limit(1),
	)
	const externalUrl = Option.getOrUndefined(row)?.externalUrl?.trim()
	if (Option.isNone(row) || externalUrl === undefined || externalUrl === "") return
	const attachment = row.value
	const { client } = yield* (yield* ChatSyncProviders).get(payload.provider)
	if (client.downloadAttachment === undefined) return
	if (attachment.fileSize > REHOST_MAX_BYTES) {
		yield* Effect.annotateCurrentSpan({ "chat_sync.outcome": "too_large" })
		return
	}

	const storage = yield* ObjectStorage
	// A retry after the copy was stored but before the row was updated: the file is there already.
	const stored = yield* storage.storedSize(attachment.id)
	let fileSize = Option.getOrUndefined(stored)
	if (fileSize === undefined) {
		const downloaded = yield* client
			.downloadAttachment({ url: externalUrl, maxBytes: REHOST_MAX_BYTES })
			.pipe(Effect.asSome, Effect.catchTag("ChatSyncProviderApiError", keepLinkUnlessRetryable))
		if (Option.isNone(downloaded)) return
		const { bytes, contentType } = downloaded.value
		// Attachments are public on the uploads domain: a type a browser runs is stored as a download.
		const type =
			contentType.trim() === "" || isActiveContentType(contentType)
				? "application/octet-stream"
				: contentType
		yield* storage.put(attachment.id, bytes, type)
		fileSize = bytes.byteLength
	}
	yield* db.run(
		SQLite.update(schema.attachmentsTable)
			.set({ externalUrl: null, fileSize })
			.where(($) => [$.id.eq(attachment.id)]),
	)
	yield* Effect.annotateCurrentSpan({ "chat_sync.outcome": "rehosted", "attachment.size": fileSize })
})

/** The provider refused for good (gone, too large): keep the link. Otherwise fail, to be retried. */
const keepLinkUnlessRetryable = (error: ChatSyncProviderApiError) =>
	isRetryableStatus(error.status)
		? Effect.fail(error)
		: Effect.logWarning("Attachment not rehosted; keeping the provider link", {
				status: error.status,
				message: error.message,
			}).pipe(
				Effect.andThen(
					Effect.annotateCurrentSpan({ "chat_sync.outcome": `kept_link_${error.status}` }),
				),
				Effect.as(Option.none()),
			)

export const chatSyncAttachmentReceivers = {
	"chatSync.rehostAttachment": rehostAttachment,
} satisfies EffectReceivers<
	typeof ChatSyncAttachmentEffects,
	Database.Database | ChatSyncProviders | ObjectStorage
>

/** `_object_meta` key set once a channel queued the copy of its older Discord attachments. */
const BACKFILL_KEY = "chatSyncAttachmentRehostBackfill"
/** Spaced so a channel with a long imported history stays within Discord's rate limits. */
const BACKFILL_SPACING_MS = 1_000

/**
 * Once per channel: queue the copy of every live attachment still linked to Discord's CDN (ingested
 * before attachments were copied on arrival). Run at the `ChannelObject`'s activation, before its
 * outbox runs: answers how many it queued, so the caller arms the alarm for them.
 */
export const scheduleAttachmentRehostBackfill = Effect.fn("ChatSync.scheduleAttachmentRehostBackfill")(
	function* () {
		if (Option.isSome(yield* readObjectMeta(BACKFILL_KEY))) return 0
		const db = yield* Database.Database
		return yield* db.transaction(
			Effect.gen(function* () {
				const rows = yield* db.run(
					SQLite.from(schema.attachmentsTable)
						.select("id", "externalUrl")
						.where(($) => [$.externalUrl.isNotNull(), $.deletedAt.isNull()]),
				)
				const discordRows = rows.filter(
					(row) => row.externalUrl !== null && isDiscordCdnUrl(row.externalUrl),
				)
				yield* Effect.forEach(
					discordRows,
					(row, index) =>
						enqueueEffect(
							ChatSyncAttachmentEffects.rehostAttachment,
							{ kind: "chat-sync" },
							{ provider: "discord", attachmentId: row.id },
							{ delayMs: index * BACKFILL_SPACING_MS },
						),
					{ discard: true },
				)
				yield* writeObjectMeta(BACKFILL_KEY, String(discordRows.length))
				if (discordRows.length > 0)
					yield* Effect.logInfo("Queued Discord attachment rehost backfill", {
						count: discordRows.length,
					})
				return discordRows.length
			}),
		)
	},
)
