/** The bot client's public types: runtime config, event and command handlers, message options. */

import type { AttachmentId, ChannelId, MessageId } from "@hazel/schema"
import { Channel, ChannelMember, Message } from "@hazel/domain/models"
import { Context, type Effect, Schema } from "effect"
import type { CommandGroup, TypedCommandContext } from "./command.ts"
import type { CommandHandlerError, EventHandlerError } from "./errors.ts"

export interface HazelBotRuntimeConfig<Commands extends CommandGroup<any> = CommandGroup<any>> {
	readonly backendUrl: string
	readonly gatewayUrl: string
	readonly botToken: string
	readonly commands: Commands
	readonly mentionable: boolean
	readonly resumeOffset: string
	readonly maxConcurrentPartitions: number
	readonly heartbeatIntervalMs?: number
	/**
	 * How long a closed connection waits for its in-flight batch before reconnecting anyway
	 * (default 30s). An abandoned batch is not ACKed, so the server redelivers it.
	 */
	readonly dispatchDrainTimeoutMs?: number
}

export class HazelBotRuntimeConfigTag extends Context.Service<
	HazelBotRuntimeConfigTag,
	HazelBotRuntimeConfig
>()("@hazel/bot-sdk/HazelBotRuntimeConfig") {}

/**
 * Hazel-specific type aliases for convenience
 */
export type MessageType = Schema.Schema.Type<typeof Message.Schema>
export type ChannelType = Schema.Schema.Type<typeof Channel.Schema>
export type ChannelMemberType = Schema.Schema.Type<typeof ChannelMember.Schema>

/**
 * Hazel-specific event handlers
 */
export type MessageHandler<E = EventHandlerError, R = never> = (
	message: MessageType,
) => Effect.Effect<void, E, R>
export type ChannelHandler<E = EventHandlerError, R = never> = (
	channel: ChannelType,
) => Effect.Effect<void, E, R>
export type ChannelMemberHandler<E = EventHandlerError, R = never> = (
	member: ChannelMemberType,
) => Effect.Effect<void, E, R>

/**
 * Typed command handler - receives CommandContext with typed args
 */
export type CommandHandler<Args, E = CommandHandlerError, R = never> = (
	ctx: TypedCommandContext<Args>,
) => Effect.Effect<void, E, R>

/**
 * Handler for when the bot is @mentioned in a message
 */
export type MentionHandler<E = EventHandlerError, R = never> = (
	message: MessageType,
) => Effect.Effect<void, E, R>

// Re-export command types for convenience
export {
	Command,
	CommandGroup,
	type CommandDef,
	type CommandNames,
	type TypedCommandContext,
} from "./command.ts"

/**
 * Options for sending a message
 */
export interface SendMessageOptions {
	/** Reply to a specific message */
	readonly replyToMessageId?: MessageId | null
	/** Send message in a thread */
	readonly threadChannelId?: ChannelId | null
	/** Attachment IDs to include */
	readonly attachmentIds?: readonly AttachmentId[]
	/** Embeds to include (rich content, live state, etc.) */
	readonly embeds?: import("@hazel/domain/models").MessageEmbed.MessageEmbeds | null
	/** An HTML page to publish and show in an embed after `embeds` (see `HtmlRenderInput`) */
	readonly html?: HtmlRenderInput
}

/**
 * A self-contained HTML page shown sandboxed in a message (`client.htmlRender.publish`). Inline
 * its CSS and JS; https assets load, but the page cannot fetch or open sockets. Use the theme CSS
 * variables (`--background`, `--foreground`, `--primary`, `--border`, `--chart-1`...) instead of
 * fixed colors, leave html and body without a background, and avoid vh units (rejected).
 */
export interface HtmlRenderInput {
	readonly title: string
	readonly html: string
	/** The frame's height until the page reports its own, in CSS pixels (80-2000, default 240) */
	readonly height?: number
}

/**
 * Options for updating a message
 */
export interface UpdateMessageOptions {
	/** Replace the message's embeds (`null` removes them) */
	readonly embeds?: import("@hazel/domain/models").MessageEmbed.MessageEmbeds | null
	/** An HTML page to publish and show in an embed after `embeds` */
	readonly html?: HtmlRenderInput
}
