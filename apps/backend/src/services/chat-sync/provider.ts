/**
 * The chat-sync provider contract. A provider is two halves:
 *
 * - `ChatSyncProviderDefinition`: pure facts and formatting (limits, how threads work, mention and
 *   emoji syntax, own-echo detection). Read anywhere, no IO.
 * - `ChatSyncClient`: the provider's API, as an outbound delivery calls it from a `ChannelObject`.
 *   It owns how a message is attributed (Discord: a webhook per channel; Slack: a custom username
 *   and icon), and saves any identity it provisions through the link context.
 *
 * The core (`chat-sync-org.ts`, `chat-sync-channel.ts`, `chat-sync-outbound.ts`) knows only this
 * contract; each provider lives in `providers/<id>/`.
 */
import { Database } from "@hazel/db"
import type { ExternalChannelId, ExternalMessageId, ExternalThreadId, ExternalWebhookId } from "@hazel/schema"
import { type Effect, Schema } from "effect"
import type { SqlError } from "effect/sql/SqlError"
import type { ChatSyncOutboundAttachment } from "./chat-sync-attachment-content"
import type { ChatSyncChannelTarget } from "./chat-sync-effects"
import type { ChatSyncInbound } from "./chat-sync-inbound"

export type { ChatSyncOutboundAttachment }

export const ChatSyncProviderId = Schema.Literals(["discord", "slack", "email"])
export type ChatSyncProviderId = typeof ChatSyncProviderId.Type

export const isChatSyncProviderId = Schema.is(ChatSyncProviderId)

export class ChatSyncProviderNotSupportedError extends Schema.TaggedError<
	ChatSyncProviderNotSupportedError,
	{ readonly brand: unique symbol }
>()("ChatSyncProviderNotSupportedError", { provider: Schema.String }) {}

/** The provider is not set up here (a missing token or setting); retrying will not help. */
export class ChatSyncProviderConfigurationError extends Schema.TaggedError<
	ChatSyncProviderConfigurationError,
	{ readonly brand: unique symbol }
>()("ChatSyncProviderConfigurationError", { provider: Schema.String, message: Schema.String }) {}

/** The provider answered with an error, or could not be reached (no `status`: retryable). */
export class ChatSyncProviderApiError extends Schema.TaggedError<
	ChatSyncProviderApiError,
	{ readonly brand: unique symbol }
>()("ChatSyncProviderApiError", {
	provider: Schema.String,
	message: Schema.String,
	status: Schema.optional(Schema.Finite),
	detail: Schema.optional(Schema.String),
}) {}

export type ChatSyncClientError = ChatSyncProviderConfigurationError | ChatSyncProviderApiError

/**
 * `ChatSyncProviderApiError.detail` when a linked channel is not in the connection's workspace
 * (`prepareLink`): the link is paused and nothing is read from or posted to that channel.
 */
export const NOT_IN_WORKSPACE = "not_in_workspace"

export const notInWorkspaceError = (provider: string) =>
	new ChatSyncProviderApiError({
		provider,
		message: "The channel is not in the connected workspace",
		status: 404,
		detail: NOT_IN_WORKSPACE,
	})

/** Whether another attempt at a provider call may succeed: transport failures, 408, 429, 5xx. */
export const isRetryableStatus = (status: number | undefined) =>
	status === undefined || status === 408 || status === 429 || status >= 500

export interface ChatSyncProviderDefinition {
	readonly id: ChatSyncProviderId
	/** Shown to people: the integration bot's name, "Connect Discord". */
	readonly displayName: string
	/**
	 * The provider installs Hazel per workspace (Slack), and an org's connection names the one it
	 * installed in: a sync connection may only be to that workspace.
	 */
	readonly workspaceIsInstall: boolean
	/**
	 * The provider has no channel to post in, only conversations (email): a Hazel message at the top
	 * level of a linked channel stays in Hazel; only replies in a linked thread go out.
	 */
	readonly threadsOnly: boolean
	readonly maxMessageLength: number
	readonly maxThreadNameLength: number
	/**
	 * The external channel id a provider thread's channel link is keyed by. Discord threads are
	 * channels of their own (the thread id); a Slack thread is replies in its parent channel
	 * (`<channel>/<thread ts>`), which only its client and source take apart.
	 */
	readonly threadChannelId: (parentExternalChannelId: string, externalThreadId: string) => string
	/** Renders a mention of a provider user (`<@123>`). */
	readonly mention: (externalUserId: string) => string
	/** Matches the provider's user mentions in inbound text; group 1 is the external user id. */
	readonly mentionPattern: RegExp
	/** A Hazel reaction emoji as the provider names it, and back. */
	readonly emojiToProvider: (emoji: string) => string
	readonly emojiFromProvider: (emoji: string) => string
	/**
	 * Whether an inbound event is Hazel's own outbound message coming back (posted through an
	 * identity the link provisioned, which the source could not tell from a person).
	 */
	readonly isOwnEcho: (
		settings: Record<string, unknown> | null,
		externalWebhookId: ExternalWebhookId | null,
	) => boolean
	/**
	 * How a new link imports the channel's past messages (`chatSync.importHistory`), paced for the
	 * provider's rate limits: at most `maxMessages`, `pageSize` per call, `pageDelayMs` between calls.
	 */
	readonly history: {
		readonly maxMessages: number
		readonly pageSize: number
		readonly pageDelayMs: number
	}
}

/** One page of a channel's past messages, oldest first, and where the next (older) page starts. */
export interface ChatSyncHistoryPage {
	/** `MessageCreate`s with `sentAt`, ready to ingest like live events. */
	readonly messages: ReadonlyArray<ChatSyncInbound>
	/** `null`: the channel has no older messages. */
	readonly cursor: string | null
}

/** Who wrote a Hazel message, for providers that can post under a person's name. */
export interface ChatSyncAuthor {
	readonly name: string
	readonly avatarUrl: string | null
}

/** Saving link settings failed (`DatabaseError` is retried, the rest settle the delivery). */
export type ChatSyncSaveSettingsError = Database.DatabaseError | SqlError | Schema.SchemaError

/** The link a client call is for, and how to persist link settings the client changed. */
export interface ChatSyncLinkContext {
	readonly link: ChatSyncChannelTarget
	readonly saveSettings: (
		settings: Record<string, unknown>,
	) => Effect.Effect<void, ChatSyncSaveSettingsError>
}

export interface ChatSyncClient {
	/**
	 * Make a newly linked external channel ready to sync (Slack: the bot joins it, or it gets no
	 * events), after checking it is the connection's workspace's own channel (else
	 * `notInWorkspaceError`). Idempotent; run by the org's outbox after the link is saved, and before
	 * a history import reads it.
	 */
	readonly prepareLink: (link: {
		readonly externalWorkspaceId: string
		readonly externalChannelId: ExternalChannelId
	}) => Effect.Effect<void, ChatSyncClientError>
	readonly postMessage: (
		context: ChatSyncLinkContext,
		message: {
			readonly content: string
			readonly attachments: ReadonlyArray<ChatSyncOutboundAttachment>
			readonly replyToExternalMessageId: ExternalMessageId | undefined
			readonly author: ChatSyncAuthor
		},
	) => Effect.Effect<ExternalMessageId, ChatSyncClientError | ChatSyncSaveSettingsError>
	readonly updateMessage: (
		context: ChatSyncLinkContext,
		message: {
			readonly externalMessageId: ExternalMessageId
			readonly content: string
			readonly attachments: ReadonlyArray<ChatSyncOutboundAttachment>
			readonly author: ChatSyncAuthor
		},
	) => Effect.Effect<void, ChatSyncClientError | ChatSyncSaveSettingsError>
	readonly deleteMessage: (
		context: ChatSyncLinkContext,
		message: { readonly externalMessageId: ExternalMessageId },
	) => Effect.Effect<void, ChatSyncClientError | ChatSyncSaveSettingsError>
	readonly addReaction: (
		context: ChatSyncLinkContext,
		reaction: { readonly externalMessageId: ExternalMessageId; readonly emoji: string },
	) => Effect.Effect<void, ChatSyncClientError>
	readonly removeReaction: (
		context: ChatSyncLinkContext,
		reaction: { readonly externalMessageId: ExternalMessageId; readonly emoji: string },
	) => Effect.Effect<void, ChatSyncClientError>
	/**
	 * Start a provider thread on a synced message. The id it answers is the thread's external
	 * channel id: where its replies are posted, and what its channel link is keyed by.
	 */
	/**
	 * One page of the channel's top-level messages, newest page first (`cursor` from the previous
	 * page), each page oldest first. A provider whose threads are replies in the channel (Slack)
	 * puts each thread's replies right after their parent, naming the thread (`inExternalThreadId`).
	 */
	readonly fetchHistory: (params: {
		readonly externalWorkspaceId: string
		readonly externalChannelId: ExternalChannelId
		readonly cursor: string | null
		readonly limit: number
	}) => Effect.Effect<ChatSyncHistoryPage, ChatSyncClientError>
	readonly createThread: (
		context: ChatSyncLinkContext,
		thread: { readonly externalMessageId: ExternalMessageId; readonly name: string },
	) => Effect.Effect<ExternalThreadId, ChatSyncClientError>
	/**
	 * The bytes of an inbound attachment's provider URL, so Hazel can serve its own copy: set by a
	 * provider whose attachment links stop working (Discord's signed CDN links expire after about a
	 * day). Fails with status 404 when the provider no longer has the file.
	 */
	readonly downloadAttachment?: (params: {
		readonly url: string
		readonly maxBytes: number
	}) => Effect.Effect<ChatSyncDownloadedAttachment, ChatSyncClientError>
}

export interface ChatSyncDownloadedAttachment {
	readonly bytes: Uint8Array<ArrayBuffer>
	readonly contentType: string
}
