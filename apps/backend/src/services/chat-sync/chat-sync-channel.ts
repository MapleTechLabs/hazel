/**
 * Chat sync inside a `ChannelObject`: it owns the channel's messages, their provider links
 * (`chat_sync_message_links`) and the dedupe receipts (`chat_sync_event_receipts`), and keeps a
 * copy of the channel's active links (`channel.setChatSyncLinks`, from its `OrgObject`).
 *
 * `channel.chatSyncIngest` writes an inbound provider event (its link and author resolved by the
 * org) once per dedupe key; `channel.chatSyncAttachThread` hangs a provider-made thread off the
 * synced message it was started on. Inbound writes run the channel's message events (bots, notifications)
 * like any write, flagged `InboundChatSyncWrite` so they produce no `chatSync.outbound`: a
 * provider message is not echoed back.
 */
import { MessageReactionRepo, MessageRepo } from "@hazel/backend-core"
import { Database, SQLite, schema } from "@hazel/db"
import {
	ConnectConversationId,
	type ExternalMessageId,
	type MessageId,
	type SyncChannelLinkId,
	type SyncConnectionId,
} from "@hazel/schema"
import { Clock, Effect, Layer, Option, Schema } from "effect"
import type { SqlClient } from "effect/sql/SqlClient"
import {
	emitImportedMessage,
	emitMessageEvent,
	type MessageEvent,
} from "../../worker/objects/channel/message-events"
import { setThreadChannel } from "../../worker/objects/channel/thread"
import { enqueueEffect, type EffectReceivers } from "../../worker/objects/effects/registry"
import { readObjectMeta, writeObjectMeta } from "../../worker/objects/meta"
import { inBatches, rowsPerInsert } from "../../lib/sql-limits"
import { enqueueAttachmentRehost } from "./chat-sync-attachment-rehost"
import { isDiscordCdnUrl } from "./providers/discord/client"
import {
	type AttachThreadPayload,
	type ChannelChatSyncIngestPayload,
	ChatSyncChannelEffects,
	ChatSyncDeliveryEffects,
	InboundChatSyncWrite,
	type ReassignAuthorsPayload,
	SetChatSyncLinksPayload,
} from "./chat-sync-effects"

/** `_object_meta` key of the channel's links (the last `channel.setChatSyncLinks`). */
const LINKS_KEY = "chatSyncLinks"
/** Written by `channel.setViewers` (`worker/objects/effects/channel-effects.ts`). */
const CONVERSATION_KEY = "conversationId"

const ChatSyncLinksJson = Schema.fromJsonString(SetChatSyncLinksPayload)
const noLinks: SetChatSyncLinksPayload = { links: [], accounts: [] }

/** A stored value that no longer decodes relays nothing, and says so. */
const decodeLinks = (value: string) =>
	Schema.decodeEffect(ChatSyncLinksJson)(value).pipe(
		Effect.catchTag("SchemaError", (error) =>
			Effect.logWarning("Unreadable chat-sync links in _object_meta; relaying nothing", {
				key: LINKS_KEY,
				error,
			}).pipe(Effect.as(noLinks)),
		),
	)

/** The channel's active links and the org's linked accounts, as last projected. */
export const readChatSyncLinks: Effect.Effect<SetChatSyncLinksPayload, never, Database.Database> =
	readObjectMeta(LINKS_KEY).pipe(
		Effect.flatMap(
			Option.match({
				onNone: () => Effect.succeed(noLinks),
				onSome: decodeLinks,
			}),
		),
		// Invariant: this reads the channel's own storage, a value only its outbox writes; callers have no error channel, so a storage failure is a defect.
		Effect.orDie,
	)

export const writeChatSyncLinks = (payload: SetChatSyncLinksPayload) =>
	writeObjectMeta(LINKS_KEY, Schema.encodeSync(ChatSyncLinksJson)(payload))

/** How far back a newly linked thread looks for Hazel messages written before its link arrived. */
const THREAD_CATCH_UP_MS = 15 * 60 * 1000
const THREAD_CATCH_UP_MAX = 50

/**
 * A Hazel thread is linked to a provider thread only after its first replies may be written (the
 * parent's outbox creates the provider thread, then the org links it here): send what Hazel wrote
 * in it meanwhile, oldest first. Only for a thread's link, only recent messages, and only those not
 * already linked (an inbound message has its link from the moment it is written).
 */
const catchUpNewThreadLinks = Effect.fn("ChannelObject.chatSyncThreadCatchUp")(function* (
	previous: SetChatSyncLinksPayload,
	next: SetChatSyncLinksPayload,
) {
	const known = new Set(previous.links.map((link) => link.channelLinkId))
	const added = next.links.filter(
		(link) =>
			!known.has(link.channelLinkId) &&
			link.parent !== undefined &&
			link.direction !== "external_to_hazel",
	)
	if (added.length === 0) return
	const db = yield* Database.Database
	const since = new Date((yield* Clock.currentTimeMillis) - THREAD_CATCH_UP_MS)
	const recent = yield* db.run(
		SQLite.from(schema.messagesTable)
			.select("id")
			.where(($) => [$.createdAt.gte(since), $.deletedAt.isNull()])
			.orderBy(($) => [
				[$.createdAt, "asc"],
				[$.id, "asc"],
			])
			.limit(THREAD_CATCH_UP_MAX),
	)
	if (recent.length === 0) return
	for (const link of added) {
		const linked = yield* db.run(
			SQLite.from(schema.chatSyncMessageLinksTable)
				.select("hazelMessageId")
				.where(($) => [
					$.channelLinkId.eq(link.channelLinkId),
					$.hazelMessageId.in_(...recent.map((row) => row.id)),
				]),
		)
		const done = new Set<string>(linked.map((row) => row.hazelMessageId))
		const pending = recent.filter((row) => !done.has(row.id))
		yield* Effect.forEach(
			pending,
			(row) =>
				enqueueEffect(
					ChatSyncDeliveryEffects.outbound,
					{ kind: "chat-sync" },
					{
						channelLinkId: link.channelLinkId,
						event: { _tag: "MessageCreate", messageId: row.id },
					},
				),
			{ discard: true },
		)
		yield* Effect.annotateCurrentSpan({ "chat_sync.caught_up": pending.length })
	}
})

const setChatSyncLinks = Effect.fn("ChannelObject.setChatSyncLinks")(function* (
	payload: SetChatSyncLinksPayload,
) {
	const previous = yield* readChatSyncLinks
	yield* writeChatSyncLinks(payload)
	yield* catchUpNewThreadLinks(previous, payload)
	yield* Effect.annotateCurrentSpan({ "chat_sync.links": payload.links.length })
})

type ReceiptKey = {
	readonly syncConnectionId: SyncConnectionId
	readonly source: "hazel" | "external"
	readonly dedupeKey: string
}

/**
 * Record `dedupeKey` for `source` as processed, in the caller's transaction; false when it already
 * was. For a delivery whose effects commit with the receipt (an inbound ingest): if it fails, the
 * receipt rolls back with it.
 */
export const recordReceipt = (params: ReceiptKey & { readonly channelLinkId: SyncChannelLinkId }) =>
	Effect.flatMap(Database.Database, (db) =>
		db.run(
			SQLite.insertInto(schema.chatSyncEventReceiptsTable)
				.values({
					...params,
					externalEventId: null,
					payloadHash: null,
					status: "processed",
					errorMessage: null,
					claimedAt: null,
				})
				.onConflictDoNothing({ target: ["syncConnectionId", "source", "dedupeKey"] })
				.returning("id"),
		),
	).pipe(Effect.map((rows) => rows.length > 0))

/**
 * How long a `claimed` receipt holds its key. Longer than an outbox attempt may run (its timeout
 * interrupts the attempt, which releases the claim): a claim older than this belongs to an attempt
 * that died without settling (eviction, crash).
 */
export const RECEIPT_CLAIM_LEASE_MS = 2 * 60 * 1000

/**
 * Claim `dedupeKey` for `source` for a delivery that talks to a provider outside any transaction:
 * the receipt starts `claimed` and must be settled (`settleReceipt`). False while another delivery
 * holds a live claim or settled the key; a claim past its lease is taken over.
 */
export const claimReceipt = (params: ReceiptKey & { readonly channelLinkId: SyncChannelLinkId }) =>
	Effect.gen(function* () {
		const db = yield* Database.Database
		const now = new Date(yield* Clock.currentTimeMillis)
		const inserted = yield* db.run(
			SQLite.insertInto(schema.chatSyncEventReceiptsTable)
				.values({
					...params,
					externalEventId: null,
					payloadHash: null,
					status: "claimed",
					errorMessage: null,
					claimedAt: now,
				})
				.onConflictDoNothing({ target: ["syncConnectionId", "source", "dedupeKey"] })
				.returning("id"),
		)
		if (inserted.length > 0) return true
		// One statement: of two deliveries finding the same stale claim, one takes it over.
		const expired = new Date(now.getTime() - RECEIPT_CLAIM_LEASE_MS)
		const takenOver = yield* db.run(
			SQLite.update(schema.chatSyncEventReceiptsTable)
				.set({ claimedAt: now })
				.where(($) => [
					$.syncConnectionId.eq(params.syncConnectionId),
					$.source.eq(params.source),
					$.dedupeKey.eq(params.dedupeKey),
					$.status.eq("claimed"),
					SQLite.or($.claimedAt.isNull(), $.claimedAt.lt(expired)),
				])
				.returning("id"),
		)
		return takenOver.length > 0
	})

/**
 * Settle a receipt (processed, ignored, failed), or drop a still-`claimed` one so a retry can claim
 * it again (a settled receipt is never dropped).
 */
export const settleReceipt = (
	params: ReceiptKey,
	outcome: { readonly status: "processed" | "ignored" | "failed"; readonly reason?: string } | "release",
) =>
	Effect.flatMap(Database.Database, (db) =>
		outcome === "release"
			? db.run(
					SQLite.deleteFrom(schema.chatSyncEventReceiptsTable).where(($) => [
						$.syncConnectionId.eq(params.syncConnectionId),
						$.source.eq(params.source),
						$.dedupeKey.eq(params.dedupeKey),
						$.status.eq("claimed"),
					]),
				)
			: db.run(
					SQLite.update(schema.chatSyncEventReceiptsTable)
						.set({
							status: outcome.status,
							errorMessage: outcome.reason ?? null,
							processedAt: new Date(),
							claimedAt: null,
						})
						.where(($) => [
							$.syncConnectionId.eq(params.syncConnectionId),
							$.source.eq(params.source),
							$.dedupeKey.eq(params.dedupeKey),
						]),
				),
	).pipe(Effect.asVoid)

/** The live link between this channel's message and the provider's, by either side. */
export const findMessageLink = (
	by:
		| { readonly channelLinkId: SyncChannelLinkId; readonly externalMessageId: ExternalMessageId }
		| { readonly channelLinkId: SyncChannelLinkId; readonly hazelMessageId: MessageId },
) =>
	Effect.flatMap(Database.Database, (db) =>
		db.first(
			SQLite.from(schema.chatSyncMessageLinksTable)
				.select()
				.where(($) => [
					$.channelLinkId.eq(by.channelLinkId),
					"externalMessageId" in by
						? $.externalMessageId.eq(by.externalMessageId)
						: $.hazelMessageId.eq(by.hazelMessageId),
					$.deletedAt.isNull(),
				])
				.limit(1),
		),
	)

const conversationIdOf = readObjectMeta(CONVERSATION_KEY).pipe(
	Effect.map((value) => Option.getOrNull(Option.map(value, (id) => ConnectConversationId.make(id)))),
)

/** Set a just-written message's `createdAt` (imported history), answering the row as it now is. */
const backdate = (id: MessageId, createdAt: Date) =>
	Effect.flatMap(Database.Database, (db) =>
		db.run(
			SQLite.update(schema.messagesTable)
				.set({ createdAt })
				.where(($) => [$.id.eq(id)])
				.returning(),
		),
	).pipe(Effect.map((rows) => rows[0]!))

const ingest = Effect.fn("ChannelObject.chatSyncIngest")(function* (payload: ChannelChatSyncIngestPayload) {
	const db = yield* Database.Database
	const messages = yield* MessageRepo
	const reactions = yield* MessageReactionRepo
	const { event, channelLinkId, organizationId } = payload
	const receipt = {
		syncConnectionId: payload.syncConnectionId,
		source: "external" as const,
		dedupeKey: payload.dedupeKey,
	}
	yield* Effect.annotateCurrentSpan({
		"chat_sync.event": event._tag,
		"chat_sync.link_id": channelLinkId,
		"chat_sync.dedupe_key": payload.dedupeKey,
	})
	// The whole ingest is the receiving object's transaction: the receipt commits with it.
	if (!(yield* recordReceipt({ ...receipt, channelLinkId }))) {
		yield* Effect.annotateCurrentSpan({ "chat_sync.outcome": "deduped" })
		return
	}
	const ignore = (reason: string) =>
		settleReceipt(receipt, { status: "ignored", reason }).pipe(
			Effect.andThen(Effect.annotateCurrentSpan({ "chat_sync.outcome": reason })),
		)
	const emit = (messageEvent: MessageEvent) =>
		emitMessageEvent(messageEvent).pipe(Effect.provideService(InboundChatSyncWrite, true))

	const linked = yield* findMessageLink({ channelLinkId, externalMessageId: event.externalMessageId })

	if (event._tag === "MessageCreate") {
		if (Option.isSome(linked)) return yield* ignore("already_linked")
		const replyTo =
			event.externalReplyToMessageId === null
				? Option.none()
				: yield* findMessageLink({ channelLinkId, externalMessageId: event.externalReplyToMessageId })
		const [inserted] = yield* messages.insert({
			channelId: payload.channelId,
			conversationId: yield* conversationIdOf,
			authorId: event.authorId,
			content: event.content,
			embeds: null,
			replyToMessageId: Option.getOrNull(Option.map(replyTo, (link) => link.hazelMessageId)),
			threadChannelId: null,
			deletedAt: null,
		})
		// Imported history keeps its provider send time, so it sorts where it was said.
		const sentAt = event.sentAt === undefined ? undefined : new Date(event.sentAt)
		const message =
			sentAt === undefined || Number.isNaN(sentAt.getTime())
				? inserted!
				: yield* backdate(inserted!.id, sentAt)
		const attachments = event.attachments.filter(
			(attachment) => attachment.fileName.trim() !== "" && attachment.publicUrl.trim() !== "",
		)
		if (attachments.length > 0) {
			const uploadedAt = Date.now()
			const rows = attachments.map((attachment, index) => ({
				organizationId,
				channelId: payload.channelId,
				messageId: message.id,
				fileName: attachment.fileName.trim(),
				fileSize:
					Number.isFinite(attachment.fileSize) && attachment.fileSize >= 0
						? attachment.fileSize
						: 0,
				externalUrl: attachment.publicUrl.trim(),
				uploadedBy: event.authorId,
				status: "complete" as const,
				uploadedAt: new Date(uploadedAt + index),
				deletedAt: null,
			}))
			// Up to 11 columns a row: Discord's 10 attachments already fill one statement.
			const insertedAttachments = yield* inBatches(rows, rowsPerInsert(11), (batch) =>
				db.run(SQLite.insertInto(schema.attachmentsTable).values(batch).returning("id")),
			)
			// Served from the provider's link until the copy lands in Hazel's bucket. A link not
			// projected here yet is known by its URL.
			const link = (yield* readChatSyncLinks).links.find((link) => link.channelLinkId === channelLinkId)
			const provider =
				link?.provider ??
				(attachments.some((attachment) => isDiscordCdnUrl(attachment.publicUrl))
					? "discord"
					: undefined)
			if (provider !== undefined)
				yield* enqueueAttachmentRehost(
					provider,
					insertedAttachments.map((row) => row.id),
				)
		}
		yield* db.run(
			SQLite.insertInto(schema.chatSyncMessageLinksTable).values({
				channelLinkId,
				hazelMessageId: message.id,
				externalMessageId: event.externalMessageId,
				source: "external",
				rootHazelMessageId: null,
				rootExternalMessageId: null,
				hazelThreadChannelId: null,
				externalThreadId: null,
				deletedAt: null,
			}),
		)
		if (sentAt === undefined) yield* emit({ _tag: "MessageCreated", message })
		else yield* emitImportedMessage(message)
		yield* Effect.annotateCurrentSpan({
			"chat_sync.outcome": sentAt === undefined ? "created" : "imported",
			"message.id": message.id,
		})
		return
	}

	if (Option.isNone(linked)) return yield* ignore("missing_link")
	const hazelMessageId = linked.value.hazelMessageId

	switch (event._tag) {
		case "MessageUpdate": {
			const updated = yield* messages.update({
				id: hazelMessageId,
				content: event.content,
				updatedAt: new Date(),
			})
			yield* db.run(
				SQLite.update(schema.chatSyncMessageLinksTable)
					.set({ lastSyncedAt: new Date(), updatedAt: new Date() })
					.where(($) => [$.id.eq(linked.value.id)]),
			)
			yield* emit({ _tag: "MessageUpdated", message: updated })
			break
		}
		case "MessageDelete": {
			const deleted = yield* messages.update({
				id: hazelMessageId,
				deletedAt: new Date(),
				updatedAt: new Date(),
			})
			yield* emit({ _tag: "MessageDeleted", message: deleted })
			break
		}
		case "ReactionAdd": {
			const existing = yield* reactions.findByMessageUserEmoji(
				hazelMessageId,
				event.userId,
				event.emoji,
			)
			if (Option.isSome(existing)) return yield* ignore("already_exists")
			const [reaction] = yield* reactions.insert({
				messageId: hazelMessageId,
				channelId: payload.channelId,
				conversationId: yield* conversationIdOf,
				userId: event.userId,
				emoji: event.emoji,
			})
			yield* emit({ _tag: "ReactionCreated", reaction: reaction! })
			break
		}
		case "ReactionRemove": {
			const existing = yield* reactions.findByMessageUserEmoji(
				hazelMessageId,
				event.userId,
				event.emoji,
			)
			if (Option.isNone(existing)) return yield* ignore("already_deleted")
			yield* reactions.deleteById(existing.value.id)
			yield* emit({ _tag: "ReactionDeleted", reaction: existing.value })
			break
		}
	}
	yield* Effect.annotateCurrentSpan({ "chat_sync.outcome": "applied", "message.id": hazelMessageId })
})

/**
 * Point the synced message at its thread, as an inbound write (nothing goes back out). The
 * message's first thread wins (`setThreadChannel`); the message link follows only if this one did.
 */
const attachThread = Effect.fn("ChannelObject.chatSyncAttachThread")(function* (
	payload: AttachThreadPayload,
) {
	const outcome = (value: string) => Effect.annotateCurrentSpan({ "chat_sync.outcome": value })
	yield* Effect.annotateCurrentSpan({ "chat_sync.link_id": payload.channelLinkId })
	const linked = yield* findMessageLink({
		channelLinkId: payload.channelLinkId,
		externalMessageId: payload.externalMessageId,
	})
	if (Option.isNone(linked)) return yield* outcome("missing_link")
	yield* setThreadChannel({
		messageId: linked.value.hazelMessageId,
		threadChannelId: payload.threadChannelId,
	}).pipe(Effect.provideService(InboundChatSyncWrite, true))
	const db = yield* Database.Database
	const message = yield* db.first(
		SQLite.from(schema.messagesTable)
			.select("threadChannelId")
			.where(($) => [$.id.eq(linked.value.hazelMessageId)])
			.limit(1),
	)
	if (Option.isNone(message) || message.value.threadChannelId !== payload.threadChannelId) {
		return yield* outcome("message_has_other_thread")
	}
	yield* db.run(
		SQLite.update(schema.chatSyncMessageLinksTable)
			.set({
				hazelThreadChannelId: payload.threadChannelId,
				externalThreadId: payload.externalThreadId,
				updatedAt: new Date(),
			})
			.where(($) => [$.id.eq(linked.value.id)]),
	)
	yield* outcome("attached")
})

/** Move the channel's provider-synced messages from one author to another. */
const reassignAuthors = Effect.fn("ChannelObject.chatSyncReassignAuthors")(function* (
	payload: ReassignAuthorsPayload,
) {
	if (payload.channelLinkIds.length === 0 || payload.fromAuthorId === payload.toAuthorId) return
	const db = yield* Database.Database
	const synced = SQLite.from(schema.chatSyncMessageLinksTable)
		.select(($) => ({ hazelMessageId: $.hazelMessageId }))
		.where(($) => [
			$.channelLinkId.in_(...payload.channelLinkIds),
			$.source.eq("external"),
			$.deletedAt.isNull(),
		])
	const updated = yield* db.run(
		SQLite.update(schema.messagesTable)
			.set({ authorId: payload.toAuthorId, updatedAt: new Date() })
			.where(($) => [
				$.authorId.eq(payload.fromAuthorId),
				$.deletedAt.isNull(),
				SQLite.inSubquery($.id, synced),
			])
			.returning("id"),
	)
	yield* Effect.annotateCurrentSpan({ "chat_sync.reassigned": updated.length })
})

const repos = Layer.mergeAll(MessageRepo.layer, MessageReactionRepo.layer)

export const chatSyncChannelReceivers = {
	"channel.setChatSyncLinks": setChatSyncLinks,
	"channel.chatSyncIngest": (payload) => ingest(payload).pipe(Effect.provide(repos)),
	"channel.chatSyncReassignAuthors": reassignAuthors,
	"channel.chatSyncAttachThread": attachThread,
} satisfies EffectReceivers<typeof ChatSyncChannelEffects, Database.Database | SqlClient>
