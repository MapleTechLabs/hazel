/**
 * Hazel → provider, from a `ChannelObject`.
 *
 * `enqueueChatSyncOutbound` runs inside a message or reaction write's transaction: one
 * `chatSync.outbound` row per link that sends outbound. The channel's outbox delivers it after the
 * commit, right here (`deliverChatSyncOutbound`, target `chat-sync`): it reads the message and its
 * links from this object, calls the provider, and records the message link and receipt. Rows are
 * delivered in order, so a message's create precedes its update and delete.
 *
 * A failure that may succeed later (rate limits, 5xx, transport) drops the receipt claim and fails,
 * so the outbox retries it; any other failure marks the receipt `failed` and the row done.
 */
import { Database, SQLite, schema } from "@hazel/db"
import {
	type ChannelId,
	type ExternalMessageId,
	type MessageId,
	type MessageReactionId,
	SyncChannelLinkId,
	type SyncMessageLinkId,
	type UserId,
} from "@hazel/schema"
import { Cause, Effect, Match, Option, Schema } from "effect"
import { SqlClient } from "effect/sql/SqlClient"
import type { MessageEventHook } from "../../worker/objects/channel/message-events"
import { enqueueEffect, type EffectReceivers } from "../../worker/objects/effects/registry"
import { orgTarget } from "../../worker/objects/kinds"
import { summarizeError } from "../../lib/failure-summary"
import { byIdBatch } from "../../lib/sql-limits"
import { Directory } from "../directory"
import {
	claimReceipt,
	findMessageLink,
	readChatSyncLinks,
	settleReceipt,
	writeChatSyncLinks,
} from "./chat-sync-channel"
import {
	CHAT_SYNC_LINKS_VERSION,
	type ChatSyncChannelTarget,
	ChatSyncDeliveryEffects,
	type ChatSyncLinkedAccount,
	type ChatSyncOutboundEvent,
	type ChatSyncOutboundPayload,
	type PrepareLinkPayload,
	ChatSyncOrgEffects,
	InboundChatSyncWrite,
} from "./chat-sync-effects"
import { publishChatSyncLinks } from "./chat-sync-org"
import { ChatSyncProviders } from "./chat-sync-providers"
import {
	ChatSyncProviderApiError,
	ChatSyncProviderConfigurationError,
	type ChatSyncLinkContext,
	type ChatSyncProviderDefinition,
	isRetryableStatus,
	NOT_IN_WORKSPACE,
} from "./provider"

/**
 * Mirror a Hazel write on every outbound link of this channel. Call inside the write's
 * transaction, in a `ChannelObject`; never for a write that came from the provider.
 */
export const enqueueChatSyncOutbound = Effect.fn("ChatSync.enqueueOutbound")(function* (
	event: ChatSyncOutboundEvent,
) {
	const { version, links } = yield* readChatSyncLinks
	// An outdated copy may hold a thread's old direction: the delivery checks a fresh one.
	const outdated = (version ?? 1) < CHAT_SYNC_LINKS_VERSION
	const outbound = links.filter((link) => outdated || link.direction !== "external_to_hazel")
	yield* Effect.forEach(
		outbound,
		(link) =>
			enqueueEffect(
				ChatSyncDeliveryEffects.outbound,
				{ kind: "chat-sync" },
				{ channelLinkId: link.channelLinkId, event },
			),
		{ discard: true },
	)
	yield* Effect.annotateCurrentSpan({ "chat_sync.event": event._tag, "chat_sync.links": outbound.length })
})

/** The events a handler passes to `enqueueChatSyncOutbound`. */
export const ChatSyncOutbound = {
	messageCreated: (messageId: MessageId): ChatSyncOutboundEvent => ({ _tag: "MessageCreate", messageId }),
	/** Each edit is its own delivery (`version` keys its receipt). */
	messageUpdated: (messageId: MessageId): ChatSyncOutboundEvent => ({
		_tag: "MessageUpdate",
		messageId,
		version: crypto.randomUUID(),
	}),
	messageDeleted: (messageId: MessageId): ChatSyncOutboundEvent => ({ _tag: "MessageDelete", messageId }),
	reactionCreated: (reaction: {
		readonly id: MessageReactionId
		readonly messageId: MessageId
		readonly emoji: string
	}): ChatSyncOutboundEvent => ({
		_tag: "ReactionCreate",
		reactionId: reaction.id,
		messageId: reaction.messageId,
		emoji: reaction.emoji,
	}),
	reactionDeleted: (reaction: {
		readonly messageId: MessageId
		readonly emoji: string
		readonly userId: UserId
	}): ChatSyncOutboundEvent => ({
		_tag: "ReactionDelete",
		messageId: reaction.messageId,
		emoji: reaction.emoji,
		userId: reaction.userId,
	}),
	threadCreated: (messageId: MessageId, threadChannelId: ChannelId): ChatSyncOutboundEvent => ({
		_tag: "ThreadCreate",
		messageId,
		threadChannelId,
	}),
}

/** The channel's message-event hook (`worker/objects/channel/message-events.ts`). */
export const chatSyncOutboundHook: MessageEventHook = (event) =>
	Effect.gen(function* () {
		if (yield* InboundChatSyncWrite) return
		return yield* enqueueChatSyncOutbound(
			Match.value(event).pipe(
				Match.tagsExhaustive({
					MessageCreated: ({ message }) => ChatSyncOutbound.messageCreated(message.id),
					MessageUpdated: ({ message }) => ChatSyncOutbound.messageUpdated(message.id),
					MessageDeleted: ({ message }) => ChatSyncOutbound.messageDeleted(message.id),
					ReactionCreated: ({ reaction }) => ChatSyncOutbound.reactionCreated(reaction),
					ReactionDeleted: ({ reaction }) => ChatSyncOutbound.reactionDeleted(reaction),
				}),
			),
		)
	})

/** Whether another attempt may succeed: database blips, transport failures, 408/429/5xx. */
export const isRetryableSyncFailure = (error: unknown): boolean => {
	if (error instanceof Database.DatabaseError) return true
	if (error instanceof ChatSyncProviderApiError) return isRetryableStatus(error.status)
	return false
}

const dedupeKeyOf = (event: ChatSyncOutboundEvent): string =>
	Match.value(event).pipe(
		Match.tagsExhaustive({
			MessageCreate: ({ messageId }) => `hazel:message:create:${messageId}`,
			MessageUpdate: ({ messageId, version }) => `hazel:message:update:${messageId}:${version}`,
			MessageDelete: ({ messageId }) => `hazel:message:delete:${messageId}`,
			ReactionCreate: ({ reactionId }) => `hazel:reaction:create:${reactionId}`,
			ReactionDelete: ({ messageId, emoji, userId }) =>
				`hazel:reaction:delete:${messageId}:${emoji}:${userId}`,
			ThreadCreate: ({ threadChannelId }) => `hazel:thread:create:${threadChannelId}`,
		}),
	)

const MENTION_PATTERN = /@\[userId:([^\]]+)\]/g

/** A provider thread's title: the message's first line, mentions dropped, within the limit. */
const threadNameOf = (definition: ChatSyncProviderDefinition, content: string) =>
	content
		.replace(MENTION_PATTERN, "")
		// Bold markers (an email's subject line) are formatting, not the name.
		.replace(/\*\*/g, "")
		.split("\n")[0]!
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, definition.maxThreadNameLength) || "Thread"

/** Directory display names (and external ids) for `userIds` (D1 `users`). */
const displayNames = (userIds: ReadonlyArray<UserId>) =>
	Effect.gen(function* () {
		if (userIds.length === 0)
			return new Map<UserId, { name: string; avatarUrl: string | null; externalId: string }>()
		const directory = yield* Directory
		const rows = yield* byIdBatch([...new Set(userIds)], (ids) =>
			directory.db.run(
				SQLite.from(schema.usersTable)
					.select("id", "externalId", "firstName", "lastName", "avatarUrl")
					.where(($) => [$.id.in_(...ids)]),
			),
		)
		return new Map(
			rows.map((row) => [
				row.id,
				{
					name:
						[row.firstName, row.lastName].filter(Boolean).join(" ").trim() ||
						row.firstName.trim(),
					avatarUrl: row.avatarUrl?.trim() ? row.avatarUrl : null,
					externalId: row.externalId,
				},
			]),
		)
	})

/**
 * `@[userId:…]` → the provider's mention for a linked account or for that provider's own user
 * (their shadow, `<provider>-user-<id>`, picked in Hazel's mention list), else `@Name`.
 */
const outboundContent = (
	definition: ChatSyncProviderDefinition,
	content: string,
	accounts: ReadonlyArray<ChatSyncLinkedAccount>,
) =>
	Effect.gen(function* () {
		const userIds = [...content.matchAll(MENTION_PATTERN)].map((match) => match[1] as UserId)
		if (userIds.length === 0) return content
		const linked = new Map(
			accounts
				.filter((account) => account.provider === definition.id)
				.map((account) => [account.userId, account.externalAccountId]),
		)
		const names = yield* displayNames(userIds.filter((id) => !linked.has(id)))
		return content.replace(MENTION_PATTERN, (_match, userId: string) => {
			const external = linked.get(userId as UserId)
			if (external !== undefined) return definition.mention(external)
			const user = names.get(userId as UserId)
			const shadowPrefix = `${definition.id}-user-`
			if (user?.externalId.startsWith(shadowPrefix))
				return definition.mention(user.externalId.slice(shadowPrefix.length))
			return user?.name ? `@${user.name}` : "@unknown-user"
		})
	})

/**
 * Store new link settings here at once, and at the org (the owner), which re-projects them. A
 * thread's settings are its parent channel's link's, so they are saved there.
 */
const persistLinkSettings = (link: ChatSyncChannelTarget, settings: Record<string, unknown>) =>
	Effect.gen(function* () {
		const current = yield* readChatSyncLinks
		yield* writeChatSyncLinks({
			...current,
			links: current.links.map((entry) =>
				entry.channelLinkId === link.channelLinkId ? { ...entry, settings } : entry,
			),
		})
		yield* enqueueEffect(ChatSyncOrgEffects.chatSyncLinkSettings, orgTarget(link.organizationId), {
			channelLinkId: link.parent?.channelLinkId ?? link.channelLinkId,
			settings,
		})
	})

const findMessage = (id: MessageId) =>
	Effect.flatMap(Database.Database, (db) =>
		db.first(
			SQLite.from(schema.messagesTable)
				.select()
				.where(($) => [$.id.eq(id), $.deletedAt.isNull()])
				.limit(1),
		),
	)

const touchMessageLink = (id: SyncMessageLinkId, set: { readonly deletedAt?: Date }) =>
	Effect.flatMap(Database.Database, (db) =>
		db.run(
			SQLite.update(schema.chatSyncMessageLinksTable)
				.set({ lastSyncedAt: new Date(), updatedAt: new Date(), ...set })
				.where(($) => [$.id.eq(id)]),
		),
	)

type Outcome =
	| { readonly status: "synced" }
	| { readonly status: "ignored"; readonly reason: string }
	/** The provider refused it for good; `reason` is its error. */
	| { readonly status: "failed"; readonly reason: string }
const synced: Outcome = { status: "synced" }
const ignored = (reason: string): Outcome => ({ status: "ignored", reason })
const failed = (reason: string): Outcome => ({ status: "failed", reason })

const deliver = (
	link: ChatSyncChannelTarget,
	accounts: ReadonlyArray<ChatSyncLinkedAccount>,
	event: ChatSyncOutboundEvent,
) =>
	Effect.gen(function* () {
		const db = yield* Database.Database
		const providers = yield* ChatSyncProviders
		const { definition, client } = yield* providers.get(link.provider)
		const channelLinkId = link.channelLinkId
		/** The message's uploaded files, as public links (`S3_PUBLIC_URL`). */
		const attachmentsOf = (messageId: MessageId) =>
			Effect.gen(function* () {
				const rows = yield* db.run(
					SQLite.from(schema.attachmentsTable)
						.select("id", "fileName", "fileSize")
						.where(($) => [
							$.messageId.eq(messageId),
							$.status.eq("complete"),
							$.deletedAt.isNull(),
						])
						.orderBy(($) => [
							[$.uploadedAt, "asc"],
							[$.id, "asc"],
						]),
				)
				if (rows.length === 0) return []
				if (Option.isNone(providers.attachmentPublicUrlBase)) {
					return yield* new ChatSyncProviderConfigurationError({
						provider: link.provider,
						message: "S3_PUBLIC_URL is required for syncing message attachments",
					})
				}
				const base = providers.attachmentPublicUrlBase.value.replace(/\/+$/, "")
				return rows.map((row) => ({ ...row, publicUrl: `${base}/${row.id}` }))
			})
		const sql = yield* SqlClient
		const context: ChatSyncLinkContext = {
			link,
			saveSettings: (settings) =>
				persistLinkSettings(link, settings).pipe(
					Effect.provideService(SqlClient, sql),
					Effect.provideService(Database.Database, db),
				),
		}

		return yield* Match.value(event).pipe(
			Match.tagsExhaustive({
				MessageCreate: (event) =>
					Effect.gen(function* () {
						// Email has no channel to post in: a top-level message is the team's own note.
						if (definition.threadsOnly && link.parent === undefined)
							return ignored("threads_only")
						const message = yield* findMessage(event.messageId)
						if (Option.isNone(message)) return ignored("missing_message")
						if (
							Option.isSome(
								yield* findMessageLink({ channelLinkId, hazelMessageId: event.messageId }),
							)
						) {
							return ignored("already_linked")
						}
						const reply =
							message.value.replyToMessageId === null
								? Option.none()
								: yield* findMessageLink({
										channelLinkId,
										hazelMessageId: message.value.replyToMessageId,
									})
						const replyToExternalMessageId = Option.getOrUndefined(
							Option.map(reply, (row) => row.externalMessageId as ExternalMessageId),
						)
						const author = (yield* displayNames([message.value.authorId])).get(
							message.value.authorId,
						)
						const externalMessageId = yield* client.postMessage(context, {
							content: yield* outboundContent(definition, message.value.content, accounts),
							attachments: yield* attachmentsOf(event.messageId),
							replyToExternalMessageId,
							author: { name: author?.name ?? "", avatarUrl: author?.avatarUrl ?? null },
						})
						yield* db.run(
							SQLite.insertInto(schema.chatSyncMessageLinksTable).values({
								channelLinkId,
								hazelMessageId: event.messageId,
								externalMessageId,
								source: "hazel",
								rootHazelMessageId: null,
								rootExternalMessageId: null,
								hazelThreadChannelId: message.value.threadChannelId,
								externalThreadId: null,
								deletedAt: null,
							}),
						)
						return synced
					}),
				MessageUpdate: (event) =>
					Effect.gen(function* () {
						const message = yield* findMessage(event.messageId)
						if (Option.isNone(message)) return ignored("missing_message")
						const linked = yield* findMessageLink({
							channelLinkId,
							hazelMessageId: event.messageId,
						})
						if (Option.isNone(linked)) return ignored("missing_link")
						const externalMessageId = linked.value.externalMessageId as ExternalMessageId
						const author = (yield* displayNames([message.value.authorId])).get(
							message.value.authorId,
						)
						yield* client.updateMessage(context, {
							externalMessageId,
							content: yield* outboundContent(definition, message.value.content, accounts),
							attachments: yield* attachmentsOf(event.messageId),
							author: { name: author?.name ?? "", avatarUrl: author?.avatarUrl ?? null },
						})
						yield* touchMessageLink(linked.value.id, {})
						return synced
					}),
				MessageDelete: (event) =>
					Effect.gen(function* () {
						const linked = yield* findMessageLink({
							channelLinkId,
							hazelMessageId: event.messageId,
						})
						if (Option.isNone(linked)) return ignored("missing_link")
						const externalMessageId = linked.value.externalMessageId as ExternalMessageId
						yield* client.deleteMessage(context, { externalMessageId })
						yield* touchMessageLink(linked.value.id, { deletedAt: new Date() })
						return synced
					}),
				ReactionCreate: (event) =>
					Effect.gen(function* () {
						const linked = yield* findMessageLink({
							channelLinkId,
							hazelMessageId: event.messageId,
						})
						if (Option.isNone(linked)) return ignored("missing_link")
						yield* client.addReaction(context, {
							externalMessageId: linked.value.externalMessageId as ExternalMessageId,
							emoji: event.emoji,
						})
						return synced
					}),
				ReactionDelete: (event) =>
					Effect.gen(function* () {
						const linked = yield* findMessageLink({
							channelLinkId,
							hazelMessageId: event.messageId,
						})
						if (Option.isNone(linked)) return ignored("missing_link")
						const remaining = yield* db.first(
							SQLite.from(schema.messageReactionsTable)
								.select("id")
								.where(($) => [$.messageId.eq(event.messageId), $.emoji.eq(event.emoji)])
								.limit(1),
						)
						// The provider shows one bot reaction per emoji for all of Hazel: keep it while Hazel
						// users still react with it.
						if (Option.isSome(remaining)) return ignored("remaining_reactions_for_emoji")
						yield* client.removeReaction(context, {
							externalMessageId: linked.value.externalMessageId as ExternalMessageId,
							emoji: event.emoji,
						})
						return synced
					}),
				ThreadCreate: (event) =>
					Effect.gen(function* () {
						const linked = yield* findMessageLink({
							channelLinkId,
							hazelMessageId: event.messageId,
						})
						if (Option.isNone(linked)) return ignored("missing_link")
						if (linked.value.externalThreadId !== null) return ignored("already_linked")
						const message = yield* findMessage(event.messageId)
						if (Option.isNone(message)) return ignored("missing_message")
						const name = threadNameOf(definition, message.value.content)
						const externalThreadId = yield* client.createThread(context, {
							externalMessageId: linked.value.externalMessageId as ExternalMessageId,
							name,
						})
						yield* db.run(
							SQLite.update(schema.chatSyncMessageLinksTable)
								.set({
									hazelThreadChannelId: event.threadChannelId,
									externalThreadId,
									updatedAt: new Date(),
								})
								.where(($) => [$.id.eq(linked.value.id)]),
						)
						// The org owns channel links: it links the thread like its parent.
						yield* enqueueEffect(
							ChatSyncOrgEffects.chatSyncLinkThread,
							orgTarget(link.organizationId),
							{
								channelLinkId,
								threadChannelId: event.threadChannelId,
								externalThreadId,
								externalThreadName: name,
							},
						)
						return synced
					}),
			}),
		)
	})

/**
 * The channel's copy of its links predates `CHAT_SYNC_LINKS_VERSION` (a thread's could post through
 * its parent's webhook into the parent): retried once the org has projected a fresh copy.
 */
export class ChatSyncLinksOutdatedError extends Schema.TaggedError<
	ChatSyncLinksOutdatedError,
	{ readonly brand: unique symbol }
>()("ChatSyncLinksOutdatedError", { channelLinkId: SyncChannelLinkId }) {}

/** The `chatSync.outbound` receiver: runs in the sending `ChannelObject`'s outbox. */
export const deliverChatSyncOutbound = Effect.fn("ChatSync.deliverOutbound")(function* (
	payload: ChatSyncOutboundPayload,
) {
	const { version, links, accounts } = yield* readChatSyncLinks
	const link = links.find((entry) => entry.channelLinkId === payload.channelLinkId)
	yield* Effect.annotateCurrentSpan({
		"chat_sync.event": payload.event._tag,
		"chat_sync.link_id": payload.channelLinkId,
	})
	// Unlinked since the write: nothing to mirror.
	if (link === undefined) {
		yield* Effect.annotateCurrentSpan({ "chat_sync.outcome": "link_gone" })
		return
	}
	if ((version ?? 1) < CHAT_SYNC_LINKS_VERSION) {
		yield* Effect.annotateCurrentSpan({ "chat_sync.outcome": "links_outdated" })
		yield* enqueueEffect(ChatSyncOrgEffects.chatSyncRepublishLinks, orgTarget(link.organizationId), {
			channelLinkId: link.channelLinkId,
		})
		return yield* new ChatSyncLinksOutdatedError({ channelLinkId: link.channelLinkId })
	}
	// Turned inbound-only since the write: nothing to mirror.
	if (link.direction === "external_to_hazel") {
		yield* Effect.annotateCurrentSpan({ "chat_sync.outcome": "link_gone" })
		return
	}
	yield* Effect.annotateCurrentSpan({ "chat_sync.provider": link.provider })
	const receipt = {
		syncConnectionId: link.syncConnectionId,
		source: "hazel" as const,
		dedupeKey: dedupeKeyOf(payload.event),
	}
	if (!(yield* claimReceipt({ ...receipt, channelLinkId: link.channelLinkId }))) {
		yield* Effect.annotateCurrentSpan({ "chat_sync.outcome": "deduped" })
		return
	}
	const outcome = yield* deliver(link, accounts, payload.event).pipe(
		Effect.catch((error) =>
			isRetryableSyncFailure(error)
				? settleReceipt(receipt, "release").pipe(Effect.andThen(Effect.fail(error)))
				: Effect.gen(function* () {
						// A provider's answer already reads as its own sentence.
						const message =
							error._tag === "ChatSyncProviderApiError" ||
							error._tag === "ChatSyncProviderConfigurationError"
								? error.message
								: summarizeError(error)
						yield* Effect.logWarning("Chat sync delivery failed for good", {
							provider: link.provider,
							event: payload.event._tag,
							channelLinkId: link.channelLinkId,
							error: message,
							status: "status" in error ? error.status : undefined,
						})
						return failed(message.slice(0, 500))
					}),
		),
		// An attempt the outbox times out (an interrupt) or that dies leaves the claim to be retried,
		// not deduped. One evicted mid-flight never gets here: its claim's lease runs out instead.
		Effect.onError((cause) =>
			Cause.hasFails(cause) ? Effect.void : settleReceipt(receipt, "release").pipe(Effect.ignore),
		),
	)
	yield* settleReceipt(
		receipt,
		Match.value(outcome).pipe(
			Match.when({ status: "ignored" }, ({ reason }) => ({ status: "ignored" as const, reason })),
			Match.when({ status: "failed" }, ({ reason }) => ({ status: "failed" as const, reason })),
			Match.when({ status: "synced" }, () => ({ status: "processed" as const })),
			Match.exhaustive,
		),
	)
	yield* Effect.annotateCurrentSpan({
		"chat_sync.outcome": outcome.status === "ignored" ? outcome.reason : outcome.status,
	})
})

/**
 * Pauses the org's links to an external channel that is not in their connection's workspace (a
 * forged channel id): nothing is posted to it, and its channel stops carrying the link.
 */
const pauseForeignLinks = Effect.fn("ChatSync.pauseForeignLinks")(function* (payload: PrepareLinkPayload) {
	const db = yield* Database.Database
	const links = yield* db.run(
		SQLite.from(schema.chatSyncChannelLinksTable, "link")
			.innerJoin(schema.chatSyncConnectionsTable, "connection", (link, connection) =>
				connection.id.eq(link.syncConnectionId),
			)
			.select(($) => ({ id: $.id, hazelChannelId: $.hazelChannelId }))
			.where(($) => [
				$.externalChannelId.eq(payload.externalChannelId),
				$.deletedAt.isNull(),
				$.connection.provider.eq(payload.provider),
				$.connection.externalWorkspaceId.eq(payload.externalWorkspaceId),
			]),
	)
	yield* Effect.forEach(
		links,
		(link) =>
			db
				.run(
					SQLite.update(schema.chatSyncChannelLinksTable)
						.set({ isActive: false })
						.where(($) => [$.id.eq(link.id)]),
				)
				.pipe(Effect.andThen(publishChatSyncLinks(link.hazelChannelId))),
		{ discard: true },
	)
})

/**
 * The `chatSync.prepareLink` receiver, in the org's outbox: retried while the provider may still
 * answer, else logged (the link stays; its first sync reports the same failure). A channel outside
 * the connection's workspace pauses its link.
 */
export const prepareChatSyncLink = Effect.fn("ChatSync.prepareLink")(function* (payload: PrepareLinkPayload) {
	yield* Effect.annotateCurrentSpan({
		"chat_sync.provider": payload.provider,
		"chat_sync.external_channel_id": payload.externalChannelId,
	})
	const { client } = yield* (yield* ChatSyncProviders).get(payload.provider)
	yield* client.prepareLink(payload).pipe(
		Effect.catchIf(
			(error) => !isRetryableSyncFailure(error),
			Effect.fnUntraced(function* (error) {
				if (error instanceof ChatSyncProviderApiError && error.detail === NOT_IN_WORKSPACE) {
					yield* Effect.logWarning("Chat sync link is not in its workspace; paused", {
						provider: payload.provider,
						externalChannelId: payload.externalChannelId,
					})
					return yield* pauseForeignLinks(payload)
				}
				yield* Effect.logWarning("Chat sync link could not be prepared", {
					provider: payload.provider,
					externalChannelId: payload.externalChannelId,
					error: error.message,
				})
			}),
		),
	)
})

export const chatSyncDeliveryReceivers = {
	"chatSync.outbound": deliverChatSyncOutbound,
	"chatSync.prepareLink": prepareChatSyncLink,
} satisfies EffectReceivers<
	typeof ChatSyncDeliveryEffects,
	Database.Database | SqlClient | ChatSyncProviders | Directory
>
