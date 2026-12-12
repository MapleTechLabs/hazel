/**
 * Hazel Bot SDK - Convenience layer for Hazel chat app integrations
 *
 * This module provides a simplified, Hazel-specific API on top of the websocket gateway runtime.
 * Hazel message, channel, membership, and command events are pre-configured.
 */

import { HttpApiClient } from "effect/http-api"
import { FetchHttpClient } from "effect/http"
import type {
	BotId,
	ChannelId,
	ChannelMemberId,
	MessageId,
	OrganizationId,
	TypingIndicatorId,
} from "@hazel/schema"
import {
	ACTOR_SERVICE_ERROR_BOT_MESSAGE,
	BotGatewayEnvelope,
	isTemporaryActorServiceError,
} from "@hazel/domain"
import type { IntegrationConnection } from "@hazel/domain/models"
import {
	CreateMessageRequest,
	DeleteMessageQuery,
	HazelApi,
	ListMessagesQuery,
	PublishHtmlRenderRequest,
	SyncBotCommandsRequest,
	ToggleReactionRequest,
	UpdateBotSettingsRequest,
	UpdateMessageRequest,
} from "@hazel/domain/http"
import { HTML_RENDER_MAX_HEIGHT, HTML_RENDER_MIN_HEIGHT } from "@hazel/domain/html-render"
import { Cache, Cause, Context, Duration, Effect, Layer, Option, Ref, Schema, Semaphore } from "effect"
import { BotAuth } from "./auth.ts"
import {
	HazelBotRuntimeConfigTag,
	type ChannelHandler,
	type ChannelMemberHandler,
	type ChannelMemberType,
	type ChannelType,
	type CommandHandler,
	type HazelBotRuntimeConfig,
	type HtmlRenderInput,
	type MentionHandler,
	type MessageHandler,
	type MessageType,
	type SendMessageOptions,
	type UpdateMessageOptions,
} from "./bot-types.ts"
import type { CommandDef, TypedCommandContext } from "./command.ts"
import {
	CommandArgsDecodeError,
	CommandHandlerError,
	CommandSyncError,
	EventHandlerError,
	GatewayDecodeError,
	HtmlRenderPublishError,
	MentionableSyncError,
	MessageDeleteError,
	MessageListError,
	MessageReactError,
	MessageReplyError,
	MessageSendError,
	MessageUpdateError,
} from "./errors.ts"
import { BotStateStoreTag, GatewaySessionStoreTag } from "./gateway.ts"
import { runGatewayLoop, type GatewayCursor } from "./gateway-connection.ts"
import { createCommandLogContext, withLogContext, type BotIdentity } from "./log-context.ts"
import { BotRpcClient, BotRpcClientConfigTag } from "./rpc/client.ts"
import {
	createAIStreamSessionInternal,
	createStreamSessionInternal,
	makeLiveStateClient,
	type AIStreamOptions,
	type AIStreamSession,
	type CreateStreamOptions,
	type MessageCreateFn,
} from "./streaming/index.ts"

export * from "./bot-types.ts"

const GENERIC_COMMAND_ERROR_MESSAGE = "An unexpected error occurred. Please try again."
const GATEWAY_SESSION_ID_STATE_KEY = "gateway_session_id"

const decodeEnvelope = Schema.decodeUnknownOption(BotGatewayEnvelope)
const decodeEventType = Schema.decodeUnknownOption(Schema.Struct({ eventType: Schema.String }))
const eventTypeOf = (event: unknown): string =>
	Option.match(decodeEventType(event), { onNone: () => "unknown", onSome: (decoded) => decoded.eventType })

const DEFAULT_HTML_RENDER_HEIGHT = 240

type MessageEmbeds = import("@hazel/domain/models").MessageEmbed.MessageEmbeds

/** API errors that mean the write was refused before anything was stored. */
const REFUSALS = new Set([
	"UnauthorizedError",
	"RateLimitExceededError",
	"ChannelNotFoundError",
	"MessageNotFoundError",
	"HttpApiSchemaError",
])

/** The message write failed with a refusal (the SDK's error wraps the API's as `cause`). */
const refusedByServer = (cause: Cause.Cause<unknown>): boolean =>
	Option.match(Cause.findErrorOption(cause), {
		onNone: () => false,
		onSome: (error) => {
			const apiError = (error as { readonly cause?: { readonly _tag?: unknown } }).cause
			return typeof apiError?._tag === "string" && REFUSALS.has(apiError._tag)
		},
	})

/**
 * Hazel Bot Client - Effect Service with typed convenience methods
 * Uses scoped: since it manages scoped resources (RateLimiter)
 */
export class HazelBotClient extends Context.Service<HazelBotClient>()("HazelBotClient", {
	make: Effect.gen(function* () {
		const auth = yield* BotAuth
		const rpc = yield* BotRpcClient
		const rpcClientConfig = yield* BotRpcClientConfigTag
		const httpApiClient = yield* HttpApiClient.make(HazelApi, {
			baseUrl: rpcClientConfig.backendUrl,
		}).pipe(
			Effect.provide(
				FetchHttpClient.layer.pipe(
					Layer.provide(
						Layer.succeed(FetchHttpClient.RequestInit, {
							headers: { Authorization: `Bearer ${rpcClientConfig.botToken}` },
						}),
					),
				),
			),
		)
		const authContext = yield* auth.getContext.pipe(Effect.orDie)

		const botIdentity: BotIdentity = {
			botId: authContext.botId,
			botName: authContext.botName,
		}

		// At most 10 outbound message requests at once, under the API's rate limit.
		const messageSemaphore = Semaphore.makeUnsafe(10)
		const messageLimiter = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
			Semaphore.withPermit(messageSemaphore)(effect)

		const publishHtmlRender = (channelId: ChannelId, input: HtmlRenderInput) => {
			const failed = (cause: unknown, message = "Failed to publish HTML render") =>
				new HtmlRenderPublishError({ message, channelId, cause })
			// The request validates as it is built (an empty or long title): a typed error, not a throw.
			return Effect.try({
				try: () =>
					new PublishHtmlRenderRequest({
						channelId,
						title: input.title,
						html: input.html,
						height: Math.min(
							HTML_RENDER_MAX_HEIGHT,
							Math.max(
								HTML_RENDER_MIN_HEIGHT,
								Math.round(input.height ?? DEFAULT_HTML_RENDER_HEIGHT),
							),
						),
					}),
				catch: (cause) =>
					failed(cause, "Invalid HTML render (title 1-200 characters, html up to 512 KB)"),
			}).pipe(
				Effect.flatMap((payload) =>
					messageLimiter(
						httpApiClient["api-v1-messages"].publishHtmlRender({ payload }).pipe(
							Effect.map((r) => r.data),
							Effect.mapError((cause) =>
								failed(
									cause,
									cause._tag === "HtmlRenderRejectedError" ? cause.message : undefined,
								),
							),
						),
					),
				),
				Effect.withSpan("bot.htmlRender.publish", { attributes: { channelId } }),
			)
		}

		/**
		 * Run `write` with `embeds`, plus an embed showing `html` once it is published (outside the
		 * message's permit). A write the server refused deletes the page it would have shown; after an
		 * ambiguous failure (network, timeout, 5xx) the message may exist, so the page stays.
		 */
		const writeWithHtml = <A, E, R>(
			channelId: ChannelId,
			embeds: MessageEmbeds | null | undefined,
			html: HtmlRenderInput | undefined,
			write: (embeds: MessageEmbeds | null | undefined) => Effect.Effect<A, E, R>,
		): Effect.Effect<A, E | HtmlRenderPublishError, R> =>
			html === undefined
				? write(embeds)
				: publishHtmlRender(channelId, html).pipe(
						Effect.flatMap((reference) =>
							write([...(embeds ?? []), { html: reference }]).pipe(
								Effect.onError((cause) =>
									refusedByServer(cause)
										? httpApiClient["api-v1-messages"]
												.deleteHtmlRender({
													params: { renderId: reference.renderId },
													query: { channel_id: channelId },
												})
												.pipe(Effect.ignore)
										: Effect.void,
								),
							),
						),
					)

		const runtimeConfigOption = yield* Effect.serviceOption(HazelBotRuntimeConfigTag)
		const gatewaySessionStore = yield* GatewaySessionStoreTag
		const botStateStore = yield* BotStateStoreTag

		// biome-ignore lint/suspicious/noExplicitAny: handlers are typed at registration, stored loosely
		const commandHandlers = new Map<
			string,
			(ctx: TypedCommandContext<any>) => Effect.Effect<void, any, any>
		>()

		// biome-ignore lint/suspicious/noExplicitAny: handlers are typed at registration, stored loosely
		type MentionHandlerFn = (message: MessageType) => Effect.Effect<void, any, any>
		const mentionHandlersRef = yield* Ref.make<Array<MentionHandlerFn>>([])
		// biome-ignore lint/suspicious/noExplicitAny: event handlers are typed at registration, stored loosely
		type MessageHandlerFn = (message: MessageType) => Effect.Effect<void, any, any>
		type ChannelHandlerFn = (channel: ChannelType) => Effect.Effect<void, any, any>
		type ChannelMemberHandlerFn = (member: ChannelMemberType) => Effect.Effect<void, any, any>
		const messageHandlersRef = yield* Ref.make<Array<MessageHandlerFn>>([])
		const messageUpdateHandlersRef = yield* Ref.make<Array<MessageHandlerFn>>([])
		const messageDeleteHandlersRef = yield* Ref.make<Array<MessageHandlerFn>>([])
		const channelCreatedHandlersRef = yield* Ref.make<Array<ChannelHandlerFn>>([])
		const channelUpdatedHandlersRef = yield* Ref.make<Array<ChannelHandlerFn>>([])
		const channelDeletedHandlersRef = yield* Ref.make<Array<ChannelHandlerFn>>([])
		const channelMemberAddedHandlersRef = yield* Ref.make<Array<ChannelMemberHandlerFn>>([])
		const channelMemberRemovedHandlersRef = yield* Ref.make<Array<ChannelMemberHandlerFn>>([])

		// A mention is `@[userId:USER_ID]`.
		const MENTION_PATTERN = /@\[userId:([^\]]+)\]/g
		const extractUserMentions = (content: string): string[] =>
			[...content.matchAll(MENTION_PATTERN)].map((m) => m[1]).filter(Boolean)

		const mentionableEnabled = Option.match(runtimeConfigOption, {
			onNone: () => false,
			onSome: (c) => c.mentionable ?? false,
		})

		const enabledIntegrationsCache = yield* Cache.make({
			capacity: 100,
			timeToLive: Duration.seconds(30),
			lookup: (orgId: OrganizationId) =>
				httpApiClient["bot-commands"].getEnabledIntegrations({ params: { orgId } }).pipe(
					Effect.map((r) => new Set(r.providers)),
					Effect.withSpan("bot.integration.getEnabled", { attributes: { orgId } }),
				),
		})

		const getGatewayRuntimeConfig = () =>
			Option.match(runtimeConfigOption, {
				onNone: () => null,
				onSome: (config) => config,
			})

		const getBotState = <A>(key: string, schema: Schema.Schema<A>) =>
			botStateStore.get(authContext.botId as BotId, key).pipe(
				Effect.flatMap((value) =>
					value === null
						? Effect.succeed(null)
						: Effect.try({
								try: () => JSON.parse(value) as unknown,
								catch: (cause) =>
									new GatewayDecodeError({
										message: `Failed to parse bot state for key ${key}`,
										payload: value,
										cause,
									}),
							}).pipe(
								Effect.flatMap((parsed) =>
									Schema.decodeUnknownEffect(schema)(parsed).pipe(
										Effect.mapError(
											(cause) =>
												new GatewayDecodeError({
													message: `Failed to decode bot state for key ${key}`,
													payload: value,
													cause,
												}),
										),
									),
								),
								Effect.map((decoded) => decoded as A | null),
							),
				),
			)

		const setBotState = <A>(key: string, schema: Schema.Schema<A>, value: A) =>
			Schema.encodeEffect(schema)(value).pipe(
				Effect.flatMap((encoded) =>
					botStateStore.set(authContext.botId as BotId, key, JSON.stringify(encoded)),
				),
			)

		const deleteBotState = (key: string) => botStateStore.delete(authContext.botId as BotId, key)

		const mapCommandHandlerError = (commandName: string, cause: unknown): CommandHandlerError =>
			new CommandHandlerError({
				message: `Command handler failed for /${commandName}`,
				commandName,
				cause,
			})

		const mapEventHandlerError = (eventType: string, cause: unknown): EventHandlerError =>
			new EventHandlerError({
				message: `Gateway handler failed for ${eventType}`,
				eventType,
				cause,
			})

		const runGatewayHandlers = <A>(
			handlers: ReadonlyArray<(value: A) => Effect.Effect<void, any, any>>,
			value: A,
			eventType: string,
		) =>
			Effect.forEach(
				handlers,
				(handler) =>
					handler(value).pipe(Effect.mapError((cause) => mapEventHandlerError(eventType, cause))),
				{ discard: true },
			)

		const runMentionHandlers = (message: MessageType) =>
			Effect.gen(function* () {
				if (!mentionableEnabled) {
					return
				}

				const handlers = yield* Ref.get(mentionHandlersRef)
				if (handlers.length === 0) {
					return
				}

				if (message.authorId === authContext.userId) {
					return
				}

				const mentions = extractUserMentions(message.content)
				if (!mentions.includes(authContext.userId)) {
					return
				}

				yield* runGatewayHandlers(handlers, message, "message.create")
			})

		const decodeCommandArgs = (event: Extract<BotGatewayEnvelope, { eventType: "command.invoke" }>) =>
			Option.match(
				Option.flatMap(commandGroup, (group) =>
					Option.fromNullishOr(
						group.commands.find((c: CommandDef) => c.name === event.payload.commandName),
					),
				),
				{
					onNone: () => Effect.succeed(event.payload.arguments),
					onSome: (def) =>
						Schema.decodeUnknownEffect(def.argsSchema)(event.payload.arguments).pipe(
							Effect.mapError(
								(cause) =>
									new CommandArgsDecodeError({
										message: `Failed to decode args for /${event.payload.commandName}`,
										commandName: event.payload.commandName,
										cause,
									}),
							),
							Effect.catchTag("CommandArgsDecodeError", (error) =>
								Effect.logWarning(
									`Failed to decode args for /${event.payload.commandName}, using raw arguments`,
									{ error, rawArgs: event.payload.arguments },
								).pipe(Effect.as(event.payload.arguments)),
							),
						),
				},
			)

		const dispatchGatewayEvent = (envelope: Schema.Schema.Type<typeof BotGatewayEnvelope>) =>
			Effect.gen(function* () {
				switch (envelope.eventType) {
					case "command.invoke": {
						const handler = commandHandlers.get(envelope.payload.commandName)
						if (!handler) {
							yield* Effect.logWarning(
								`No handler for command: ${envelope.payload.commandName}`,
							)
							return
						}

						const decodedArgs = yield* decodeCommandArgs(envelope)
						const ctx: TypedCommandContext<unknown> = {
							commandName: envelope.payload.commandName,
							channelId: envelope.payload.channelId,
							userId: envelope.payload.userId,
							orgId: envelope.payload.orgId,
							args: decodedArgs,
							timestamp: envelope.payload.timestamp,
						}
						const logCtx = createCommandLogContext({
							...botIdentity,
							commandName: envelope.payload.commandName,
							channelId: envelope.payload.channelId,
							userId: envelope.payload.userId,
							orgId: envelope.payload.orgId,
						})

						yield* withLogContext(
							logCtx,
							"bot.command.handle",
							handler(ctx).pipe(
								Effect.mapError((cause) =>
									mapCommandHandlerError(envelope.payload.commandName, cause),
								),
							),
						)
						return
					}
					case "message.create": {
						const handlers = yield* Ref.get(messageHandlersRef)
						yield* runGatewayHandlers(handlers, envelope.payload, envelope.eventType)
						yield* runMentionHandlers(envelope.payload)
						return
					}
					case "message.update": {
						const handlers = yield* Ref.get(messageUpdateHandlersRef)
						yield* runGatewayHandlers(handlers, envelope.payload, envelope.eventType)
						return
					}
					case "message.delete": {
						const handlers = yield* Ref.get(messageDeleteHandlersRef)
						yield* runGatewayHandlers(handlers, envelope.payload, envelope.eventType)
						return
					}
					case "channel.create": {
						const handlers = yield* Ref.get(channelCreatedHandlersRef)
						yield* runGatewayHandlers(handlers, envelope.payload, envelope.eventType)
						return
					}
					case "channel.update": {
						const handlers = yield* Ref.get(channelUpdatedHandlersRef)
						yield* runGatewayHandlers(handlers, envelope.payload, envelope.eventType)
						return
					}
					case "channel.delete": {
						const handlers = yield* Ref.get(channelDeletedHandlersRef)
						yield* runGatewayHandlers(handlers, envelope.payload, envelope.eventType)
						return
					}
					case "channel_member.add": {
						const handlers = yield* Ref.get(channelMemberAddedHandlersRef)
						yield* runGatewayHandlers(handlers, envelope.payload, envelope.eventType)
						return
					}
					case "channel_member.remove": {
						const handlers = yield* Ref.get(channelMemberRemovedHandlersRef)
						yield* runGatewayHandlers(handlers, envelope.payload, envelope.eventType)
						return
					}
				}
			})

		/**
		 * The batch's envelopes this SDK can read. One it cannot — an event type added to Hazel after
		 * this version, a field it does not know how to decode — is logged and skipped, and the batch
		 * is still acknowledged: failing the whole frame would redeliver the same batch on every
		 * reconnect and stall the bot for good.
		 */
		const readableEnvelopes = (events: ReadonlyArray<unknown>) =>
			Effect.forEach(events, (event) =>
				Option.match(decodeEnvelope(event), {
					onSome: (envelope) => Effect.succeed([envelope]),
					onNone: () =>
						Effect.logWarning("Skipping a gateway event this SDK cannot read", {
							eventType: eventTypeOf(event),
						}).pipe(Effect.as([])),
				}),
			).pipe(Effect.map((batches) => batches.flat()))

		const processGatewayBatch = (
			envelopes: ReadonlyArray<Schema.Schema.Type<typeof BotGatewayEnvelope>>,
		) =>
			Effect.gen(function* () {
				const partitions = new Map<string, Array<Schema.Schema.Type<typeof BotGatewayEnvelope>>>()
				for (const envelope of envelopes) {
					const existing = partitions.get(envelope.partitionKey)
					if (existing) {
						existing.push(envelope)
					} else {
						partitions.set(envelope.partitionKey, [envelope])
					}
				}

				yield* Effect.forEach(
					Array.from(partitions.values()),
					(partitionEvents) =>
						Effect.forEach(
							partitionEvents,
							(envelope) =>
								dispatchGatewayEvent(envelope).pipe(
									Effect.tapCause((cause) =>
										Effect.logError("Gateway event handler failed", {
											eventType: envelope.eventType,
											partitionKey: envelope.partitionKey,
											cause,
										}),
									),
								),
							{
								discard: true,
							},
						),
					{
						concurrency: getGatewayRuntimeConfig()?.maxConcurrentPartitions ?? 8,
						discard: true,
					},
				)
			})

		const loadResumeOffset = (runtimeConfig: HazelBotRuntimeConfig) =>
			gatewaySessionStore.load(authContext.botId as BotId).pipe(
				Effect.catchTag("GatewaySessionStoreError", (error) =>
					Effect.logWarning("Failed to load saved gateway offset, using configured default", {
						error,
						botId: authContext.botId,
					}).pipe(Effect.as(null)),
				),
				Effect.map((storedOffset) => storedOffset ?? runtimeConfig.resumeOffset),
			)

		const loadGatewaySessionId = () =>
			getBotState(GATEWAY_SESSION_ID_STATE_KEY, Schema.String).pipe(
				Effect.catchTags({
					GatewayDecodeError: (error) =>
						Effect.logWarning("Failed to decode saved gateway session id, reconnecting fresh", {
							error,
							botId: authContext.botId,
						}).pipe(Effect.as(null)),
					GatewaySessionStoreError: (error) =>
						Effect.logWarning("Failed to load saved gateway session id, reconnecting fresh", {
							error,
							botId: authContext.botId,
						}).pipe(Effect.as(null)),
				}),
			)

		const startGatewayLoop = Effect.gen(function* () {
			const runtimeConfig = getGatewayRuntimeConfig()
			if (!runtimeConfig) {
				return
			}
			const cursor = yield* Ref.make<GatewayCursor>({
				resumeOffset: yield* loadResumeOffset(runtimeConfig),
				sessionId: yield* loadGatewaySessionId(),
			})
			const hasConnected = yield* Ref.make(false)
			const botId = authContext.botId as BotId

			yield* runGatewayLoop({
				gatewayUrl: runtimeConfig.gatewayUrl,
				botToken: runtimeConfig.botToken,
				botId,
				heartbeatIntervalMs: runtimeConfig.heartbeatIntervalMs,
				dispatchDrainTimeoutMs: runtimeConfig.dispatchDrainTimeoutMs,
				defaultResumeOffset: runtimeConfig.resumeOffset,
				cursor,
				processBatch: (events) => readableEnvelopes(events).pipe(Effect.flatMap(processGatewayBatch)),
				saveOffset: (offset) => gatewaySessionStore.save(botId, offset),
				onReady: (frame) =>
					setBotState(GATEWAY_SESSION_ID_STATE_KEY, Schema.String, frame.sessionId).pipe(
						Effect.catchTags({
							GatewaySessionStoreError: (error) =>
								Effect.logWarning("Failed to persist gateway session id", {
									error,
									botId,
									sessionId: frame.sessionId,
								}),
							SchemaError: (error) =>
								Effect.logWarning("Failed to encode gateway session id", { error, botId }),
						}),
						Effect.andThen(Ref.getAndSet(hasConnected, true)),
						Effect.flatMap((reconnected) =>
							Effect.logInfo(
								reconnected || frame.resumed
									? "Bot gateway websocket reconnected"
									: "Bot gateway websocket connected",
								{ botId, sessionId: frame.sessionId, resumed: frame.resumed },
							),
						),
					),
				resetSession: Effect.gen(function* () {
					yield* gatewaySessionStore.save(botId, runtimeConfig.resumeOffset)
					yield* deleteBotState(GATEWAY_SESSION_ID_STATE_KEY)
				}).pipe(
					Effect.catchTag("GatewaySessionStoreError", (error) =>
						Effect.logWarning("Failed to clear saved gateway session after invalidation", {
							error,
							botId,
						}),
					),
				),
			}).pipe(Effect.forkScoped)
		})

		const commandGroup = Option.map(runtimeConfigOption, (c) => c.commands)

		/**
		 * Convert Schema.Struct fields to backend argument format
		 */
		const schemaFieldsToArgs = (fields: Schema.Struct.Fields) => {
			return Object.entries(fields).map(([name, fieldSchema]) => {
				const isOptional =
					"isOptional" in fieldSchema && typeof fieldSchema.isOptional === "boolean"
						? fieldSchema.isOptional
						: false
				return {
					name,
					required: !isOptional,
					type: "string" as const, // For now, all args are strings from the frontend
					description: undefined,
					placeholder: undefined,
				}
			})
		}

		/**
		 * Sync commands with the backend via HTTP (type-safe HttpApiClient)
		 * Uses Option.match for cleaner handling
		 */
		const syncCommands = Option.match(runtimeConfigOption, {
			onNone: () => Effect.void,
			onSome: (config) =>
				Effect.gen(function* () {
					const cmds = config.commands.commands
					if (cmds.length === 0) {
						return
					}

					yield* Effect.logDebug(`Syncing ${cmds.length} commands with backend...`)

					const response = yield* httpApiClient["bot-commands"].syncCommands({
						payload: new SyncBotCommandsRequest({
							commands: cmds.map((cmd: CommandDef) => ({
								name: cmd.name,
								description: cmd.description,
								arguments: schemaFieldsToArgs(cmd.args),
								usageExample: cmd.usageExample ?? null,
							})),
						}),
					})

					yield* Effect.logDebug(`Synced ${response.syncedCount} commands successfully`)
				}).pipe(
					Effect.mapError(
						(cause) =>
							new CommandSyncError({
								message: "Failed to sync commands with backend",
								cause,
							}),
					),
				),
		})

		/**
		 * Sync mentionable flag with the backend
		 * Updates the bot's mentionable setting in the database
		 */
		const syncMentionable = Option.match(runtimeConfigOption, {
			onNone: () => Effect.void,
			onSome: (config) =>
				Effect.gen(function* () {
					yield* Effect.logDebug(`Syncing mentionable=${config.mentionable} with backend...`)

					yield* httpApiClient["bot-commands"].updateBotSettings({
						payload: new UpdateBotSettingsRequest({ mentionable: config.mentionable }),
					})

					yield* Effect.logDebug("Mentionable flag synced successfully")
				}).pipe(
					Effect.mapError(
						(cause) =>
							new MentionableSyncError({
								message: "Failed to sync mentionable flag with backend",
								cause,
							}),
					),
				),
		})

		/** Live state of streamed messages, over the same API client (`/api/v1/messages/:id/live`). */
		const liveState = makeLiveStateClient(httpApiClient["api-v1-messages"])

		/**
		 * Helper to create the message creation function.
		 * Shared between stream.create and ai.stream to avoid code duplication.
		 */
		const createMessageFnHelper: MessageCreateFn = (
			chId: ChannelId,
			content: string,
			opts?: {
				readonly replyToMessageId?: MessageId | null
				readonly threadChannelId?: ChannelId | null
				readonly embeds?:
					| readonly {
							readonly liveState?: {
								readonly enabled: true
								readonly loading?: {
									readonly text?: string
									readonly icon?: "sparkle" | "brain"
									readonly showSpinner?: boolean
									readonly throbbing?: boolean
								}
							}
					  }[]
					| null
			},
		) =>
			messageLimiter(
				httpApiClient["api-v1-messages"]
					.createMessage({
						payload: new CreateMessageRequest({
							channelId: chId,
							content,
							replyToMessageId: opts?.replyToMessageId ?? null,
							threadChannelId: opts?.threadChannelId ?? null,
							embeds: opts?.embeds ?? null,
						}),
					})
					.pipe(
						Effect.map((r) => r.data),
						Effect.mapError(
							(cause) =>
								new MessageSendError({
									message: "Failed to create message",
									channelId: chId,
									cause,
								}),
						),
					),
			)

		const getUserFacingCommandErrorMessage = (cause: unknown) =>
			isTemporaryActorServiceError(cause)
				? ACTOR_SERVICE_ERROR_BOT_MESSAGE
				: GENERIC_COMMAND_ERROR_MESSAGE

		const sendCommandErrorMessage = (ctx: TypedCommandContext<any>, content: string) =>
			createMessageFnHelper(ctx.channelId, content, {
				replyToMessageId: null,
				threadChannelId: null,
				embeds: null,
			}).pipe(
				Effect.mapError(
					(cause) =>
						new MessageSendError({
							message: "Failed to notify user about command failure",
							channelId: ctx.channelId,
							cause,
						}),
				),
			)

		return {
			/**
			 * Register a handler for new messages
			 */
			onMessage: <E = EventHandlerError, R = never>(handler: MessageHandler<E, R>) =>
				Ref.update(messageHandlersRef, (handlers) => [...handlers, handler as MessageHandlerFn]),

			/**
			 * Register a handler for message updates
			 */
			onMessageUpdate: <E = EventHandlerError, R = never>(handler: MessageHandler<E, R>) =>
				Ref.update(messageUpdateHandlersRef, (handlers) => [
					...handlers,
					handler as MessageHandlerFn,
				]),

			/**
			 * Register a handler for message deletes
			 */
			onMessageDelete: <E = EventHandlerError, R = never>(handler: MessageHandler<E, R>) =>
				Ref.update(messageDeleteHandlersRef, (handlers) => [
					...handlers,
					handler as MessageHandlerFn,
				]),

			/**
			 * Register a handler for new channels
			 */
			onChannelCreated: <E = EventHandlerError, R = never>(handler: ChannelHandler<E, R>) =>
				Ref.update(channelCreatedHandlersRef, (handlers) => [
					...handlers,
					handler as ChannelHandlerFn,
				]),

			/**
			 * Register a handler for channel updates
			 */
			onChannelUpdated: <E = EventHandlerError, R = never>(handler: ChannelHandler<E, R>) =>
				Ref.update(channelUpdatedHandlersRef, (handlers) => [
					...handlers,
					handler as ChannelHandlerFn,
				]),

			/**
			 * Register a handler for channel deletes
			 */
			onChannelDeleted: <E = EventHandlerError, R = never>(handler: ChannelHandler<E, R>) =>
				Ref.update(channelDeletedHandlersRef, (handlers) => [
					...handlers,
					handler as ChannelHandlerFn,
				]),

			/**
			 * Register a handler for new channel members
			 */
			onChannelMemberAdded: <E = EventHandlerError, R = never>(handler: ChannelMemberHandler<E, R>) =>
				Ref.update(channelMemberAddedHandlersRef, (handlers) => [
					...handlers,
					handler as ChannelMemberHandlerFn,
				]),

			/**
			 * Register a handler for removed channel members
			 */
			onChannelMemberRemoved: <E = EventHandlerError, R = never>(handler: ChannelMemberHandler<E, R>) =>
				Ref.update(channelMemberRemovedHandlersRef, (handlers) => [
					...handlers,
					handler as ChannelMemberHandlerFn,
				]),

			/**
			 * Register a handler for when the bot is @mentioned in a message.
			 * Requires `mentionable: true` in bot config.
			 *
			 * @example
			 * ```typescript
			 * yield* bot.onMention((message) =>
			 *   Effect.gen(function* () {
			 *     yield* bot.message.reply(message, "You mentioned me! How can I help?")
			 *   })
			 * )
			 * ```
			 */
			onMention: <E = EventHandlerError, R = never>(handler: MentionHandler<E, R>) =>
				Ref.update(mentionHandlersRef, (handlers) => [...handlers, handler as MentionHandlerFn]),

			/**
			 * Message operations - send, reply, update, delete, react
			 * Uses the public HTTP API at /api/v1/messages with type-safe HttpApiClient
			 * All operations are rate-limited to prevent API throttling
			 */
			htmlRender: {
				/**
				 * Publish an HTML page for messages in `channelId`; put the result in an embed's
				 * `html`. `message.send({ html })` does both. See `HtmlRenderInput` for the rules.
				 */
				publish: publishHtmlRender,
			},

			message: {
				/**
				 * Send a message to a channel
				 * @param channelId - The channel to send the message to
				 * @param content - Message content
				 * @param options - Optional settings (reply, thread, attachments, embeds)
				 */
				send: (channelId: ChannelId, content: string, options?: SendMessageOptions) =>
					writeWithHtml(channelId, options?.embeds, options?.html, (embeds) =>
						messageLimiter(
							httpApiClient["api-v1-messages"]
								.createMessage({
									payload: new CreateMessageRequest({
										channelId,
										content,
										replyToMessageId: options?.replyToMessageId ?? null,
										threadChannelId: options?.threadChannelId ?? null,
										attachmentIds: options?.attachmentIds
											? [...options.attachmentIds]
											: undefined,
										embeds: embeds ?? null,
									}),
								})
								.pipe(
									Effect.map((r) => r.data),
									Effect.mapError(
										(cause) =>
											new MessageSendError({
												message: "Failed to send message",
												channelId,
												cause,
											}),
									),
								),
						),
					).pipe(Effect.withSpan("bot.message.send", { attributes: { channelId } })),

				/**
				 * Reply to a message
				 * @param message - The message to reply to
				 * @param content - Reply content
				 * @param options - Optional settings (thread, attachments)
				 */
				reply: (
					message: MessageType,
					content: string,
					options?: Omit<SendMessageOptions, "replyToMessageId">,
				) =>
					writeWithHtml(message.channelId, options?.embeds, options?.html, (embeds) =>
						messageLimiter(
							httpApiClient["api-v1-messages"]
								.createMessage({
									payload: new CreateMessageRequest({
										channelId: message.channelId,
										content,
										replyToMessageId: message.id,
										threadChannelId: options?.threadChannelId ?? null,
										attachmentIds: options?.attachmentIds
											? [...options.attachmentIds]
											: undefined,
										embeds: embeds ?? null,
									}),
								})
								.pipe(
									Effect.map((r) => r.data),
									Effect.mapError(
										(cause) =>
											new MessageReplyError({
												message: "Failed to reply to message",
												channelId: message.channelId,
												replyToMessageId: message.id,
												cause,
											}),
									),
								),
						),
					).pipe(
						Effect.withSpan("bot.message.reply", {
							attributes: { channelId: message.channelId, replyToMessageId: message.id },
						}),
					),

				/**
				 * Update a message
				 * @param message - The message to update (requires id)
				 * @param content - New content
				 * @param options - Replace its embeds; `html` publishes a page shown after them (the
				 *   message's current embeds when `embeds` is not given). A replaced page is deleted.
				 */
				update: (message: MessageType, content: string, options?: UpdateMessageOptions) =>
					writeWithHtml(
						message.channelId,
						// A new page replaces the current one (`html`), unless `embeds` are given.
						options?.html !== undefined && options.embeds === undefined
							? (message.embeds ?? []).filter((embed) => embed.html === undefined)
							: options?.embeds,
						options?.html,
						(embeds) =>
							messageLimiter(
								httpApiClient["api-v1-messages"]
									.updateMessage({
										params: { id: message.id },
										payload: new UpdateMessageRequest({
											channelId: message.channelId,
											content,
											...(embeds === undefined ? {} : { embeds }),
										}),
									})
									.pipe(
										Effect.map((r) => r.data),
										Effect.mapError(
											(cause) =>
												new MessageUpdateError({
													message: "Failed to update message",
													messageId: message.id,
													cause,
												}),
										),
									),
							),
					).pipe(Effect.withSpan("bot.message.update", { attributes: { messageId: message.id } })),

				/**
				 * Delete a message
				 * @param id - Message ID to delete
				 * @param channelId - The message's channel (the API routes the delete by it)
				 */
				delete: (id: MessageId, channelId?: ChannelId) =>
					messageLimiter(
						httpApiClient["api-v1-messages"]
							.deleteMessage({
								params: { id },
								query: new DeleteMessageQuery({ channel_id: channelId }),
							})
							.pipe(
								Effect.mapError(
									(cause) =>
										new MessageDeleteError({
											message: "Failed to delete message",
											messageId: id,
											cause,
										}),
								),
								Effect.withSpan("bot.message.delete", { attributes: { messageId: id } }),
							),
					),

				/**
				 * Toggle a reaction on a message
				 * @param message - The message to react to
				 * @param emoji - Emoji to toggle
				 */
				react: (message: MessageType, emoji: string) =>
					messageLimiter(
						httpApiClient["api-v1-messages"]
							.toggleReaction({
								params: { id: message.id },
								payload: new ToggleReactionRequest({
									emoji,
									channelId: message.channelId,
								}),
							})
							.pipe(
								Effect.mapError(
									(cause) =>
										new MessageReactError({
											message: "Failed to toggle reaction",
											messageId: message.id,
											emoji,
											cause,
										}),
								),
								Effect.withSpan("bot.message.react", {
									attributes: { messageId: message.id, emoji },
								}),
							),
					),

				/**
				 * List messages in a channel with cursor-based pagination (Stripe-style)
				 * @param channelId - The channel to list messages from
				 * @param options - Pagination options (startingAfter, endingBefore, limit)
				 * @returns Messages in reverse chronological order (newest first) with has_more indicator
				 *
				 * @example
				 * ```typescript
				 * // Get first page (newest 25 messages)
				 * const page1 = yield* bot.message.list(channelId)
				 *
				 * // Get older messages (next page)
				 * if (page1.has_more) {
				 *   const lastMsg = page1.data[page1.data.length - 1]
				 *   const page2 = yield* bot.message.list(channelId, { startingAfter: lastMsg.id })
				 * }
				 * ```
				 */
				list: (
					channelId: ChannelId,
					options?: {
						/** Cursor for older messages (fetch messages before this message) */
						readonly startingAfter?: MessageId
						/** Cursor for newer messages (fetch messages after this message) */
						readonly endingBefore?: MessageId
						/** Maximum number of messages to return (1-100, default 25) */
						readonly limit?: number
					},
				) =>
					// The query validates as it is built (`limit` 1-100): a typed error, not a throw.
					Effect.try(
						() =>
							new ListMessagesQuery({
								channel_id: channelId,
								starting_after: options?.startingAfter,
								ending_before: options?.endingBefore,
								limit: options?.limit,
							}),
					).pipe(
						Effect.flatMap((query) => httpApiClient["api-v1-messages"].listMessages({ query })),
						Effect.mapError(
							(cause) =>
								new MessageListError({
									message: "Failed to list messages",
									channelId,
									cause,
								}),
						),
						Effect.withSpan("bot.message.list", { attributes: { channelId } }),
					),
			},

			/**
			 * Channel operations - update, createThread
			 */
			channel: {
				/**
				 * Update a channel
				 * @param channel - The channel to update (requires full channel object)
				 * @param updates - Fields to update
				 */
				update: (
					channel: ChannelType,
					updates: {
						name?: string
						description?: string | null
					},
				) =>
					rpc["channel.update"]({
						id: channel.id,
						name: updates.name ?? channel.name,
						...updates,
					}).pipe(
						Effect.map((r: any) => r.data),
						Effect.withSpan("bot.channel.update", { attributes: { channelId: channel.id } }),
					),

				/**
				 * Ensure a thread exists on a message and return it.
				 *
				 * Idempotent: asking again for the same message answers with the same thread.
				 *
				 * @param messageId - The message to create a thread on
				 * @param channelId - The message's channel (the thread's parent). Required: the thread
				 *   is linked to the message in that channel.
				 * @param organizationId - The channel's organization, when the bot knows it (a message
				 *   event's `partitionKey` names it). Optional: Hazel resolves it from the channel.
				 * @returns The thread channel data (use `.id` as the thread's ChannelId)
				 *
				 * @throws MessageNotFoundError if the message doesn't exist
				 */
				createThread: (messageId: MessageId, channelId: ChannelId, organizationId?: OrganizationId) =>
					rpc["channel.createThread"]({
						messageId,
						// The message lives in the parent's ChannelObject; the handler needs it.
						channelId,
						...(organizationId === undefined ? {} : { organizationId }),
					}).pipe(
						Effect.timeout(Duration.seconds(15)),
						Effect.tapCause((cause) =>
							Effect.logError("[bot.channel.createThread] Failed to ensure thread", {
								messageId,
								channelId,
								cause,
							}),
						),
						Effect.map((r: any) => r.data),
						Effect.withSpan("bot.channel.createThread", {
							attributes: { messageId, channelId },
						}),
					),
			},

			/**
			 * Typing indicator operations
			 */
			typing: {
				/**
				 * Start showing typing indicator
				 * @param channelId - Channel ID
				 * @param memberId - Channel member ID
				 */
				start: (channelId: ChannelId, memberId: ChannelMemberId) =>
					rpc["typingIndicator.create"]({
						channelId,
						memberId,
						lastTyped: Date.now(),
					}).pipe(
						Effect.map((r: any) => r.data),
						Effect.withSpan("bot.typing.start", { attributes: { channelId, memberId } }),
					),

				/**
				 * Stop showing typing indicator
				 * @param id - Typing indicator ID
				 */
				stop: (id: TypingIndicatorId) =>
					rpc["typingIndicator.delete"]({
						id,
					}).pipe(
						Effect.map((r: any) => r.data),
						Effect.withSpan("bot.typing.stop", { attributes: { typingIndicatorId: id } }),
					),
			},

			/**
			 * Integration operations - get OAuth tokens for connected integrations
			 * Requires the provider to be listed in the bot's `allowedIntegrations`
			 */
			integration: {
				/**
				 * Get a valid OAuth access token for an integration provider.
				 * The token is auto-refreshed if expired.
				 *
				 * @param orgId - The organization ID to get the token for
				 * @param provider - The integration provider ("linear" | "github" | "figma" | "notion")
				 * @returns The access token, provider, and expiry info
				 *
				 * @example
				 * ```typescript
				 * const { accessToken } = yield* bot.integration.getToken(orgId, "linear")
				 * // Use accessToken to call Linear API directly
				 * ```
				 */
				getToken: (orgId: OrganizationId, provider: IntegrationConnection.IntegrationProvider) =>
					httpApiClient["bot-commands"].getIntegrationToken({ params: { orgId, provider } }).pipe(
						Effect.withSpan("bot.integration.getToken", {
							attributes: { orgId, provider },
						}),
					),

				/**
				 * Get the set of enabled integration providers for an organization.
				 * Returns the intersection of bot's allowedIntegrations and org's active connections.
				 * Results are cached for 30 seconds to reduce API calls.
				 *
				 * @param orgId - The organization ID to check
				 * @returns A Set of enabled integration providers
				 *
				 * @example
				 * ```typescript
				 * const enabled = yield* bot.integration.getEnabled(orgId)
				 * if (enabled.has("linear")) {
				 *   // Linear tools are available
				 * }
				 * ```
				 */
				getEnabled: (orgId: OrganizationId) => Cache.get(enabledIntegrationsCache, orgId),

				/**
				 * Invalidate the enabled integrations cache for an organization.
				 * Call this when you know the integration status has changed.
				 *
				 * @param orgId - The organization ID to invalidate cache for
				 */
				invalidateCache: (orgId: OrganizationId) => Cache.invalidate(enabledIntegrationsCache, orgId),
			},

			/**
			 * Register a handler for a slash command (typesafe version)
			 * @param command - The command definition created with Command.make
			 * @param handler - Handler function that receives typed CommandContext
			 *
			 * @example
			 * ```typescript
			 * const EchoCommand = Command.make("echo", {
			 *   description: "Echo text back",
			 *   args: { text: Schema.String },
			 * })
			 *
			 * yield* bot.onCommand(EchoCommand, (ctx) =>
			 *   Effect.gen(function* () {
			 *     yield* bot.message.send(ctx.channelId, `Echo: ${ctx.args.text}`)
			 *   })
			 * )
			 * ```
			 */
			onCommand: <
				Name extends string,
				Args extends Schema.Struct.Fields,
				E = CommandHandlerError,
				R = never,
			>(
				command: CommandDef<Name, Args>,
				handler: CommandHandler<Schema.Schema.Type<Schema.Struct<Args>>, E, R>,
			) =>
				Effect.sync(() => {
					commandHandlers.set(
						command.name,
						handler as (ctx: TypedCommandContext<any>) => Effect.Effect<void, any, any>,
					)
				}),

			/**
			 * Create an error handler wrapper for command handlers.
			 * Logs errors and sends a user-friendly message to the channel.
			 *
			 * @param ctx - The command context (for channelId and commandName)
			 * @returns A function that wraps an effect with error handling
			 *
			 * @example
			 * ```typescript
			 * yield* bot.onCommand(MyCommand, (ctx) =>
			 *   Effect.gen(function* () {
			 *     // ... command logic
			 *   }).pipe(bot.withErrorHandler(ctx))
			 * )
			 * ```
			 */
			withErrorHandler:
				<Args>(ctx: TypedCommandContext<Args>) =>
				<A, E, R>(effect: Effect.Effect<A, E, R>) =>
					effect.pipe(
						Effect.mapError(
							(cause) =>
								new CommandHandlerError({
									message: `Error in /${ctx.commandName} command`,
									commandName: ctx.commandName,
									cause,
								}),
						),
						Effect.catchTag("CommandHandlerError", (error) =>
							Effect.gen(function* () {
								yield* Effect.logError(`Error in /${ctx.commandName} command`, { error })
								yield* sendCommandErrorMessage(
									ctx,
									getUserFacingCommandErrorMessage(error.cause),
								)
								return yield* error
							}),
						),
					),

			/**
			 * Start the bot client
			 * Syncs commands and mentionable flag with backend and begins consuming the durable bot gateway
			 */
			start: Effect.gen(function* () {
				yield* Effect.logDebug("Starting bot client...")

				yield* syncCommands

				yield* syncMentionable

				yield* startGatewayLoop

				yield* Effect.logDebug("Bot client started successfully")
			}),

			/**
			 * Get bot authentication context
			 */
			getAuthContext: auth.getContext.pipe(Effect.orDie),

			state: {
				get: (key: string) => botStateStore.get(authContext.botId as BotId, key),
				set: (key: string, value: string) =>
					botStateStore.set(authContext.botId as BotId, key, value),
				delete: (key: string) => botStateStore.delete(authContext.botId as BotId, key),
				getJson: <A>(key: string, schema: Schema.Schema<A>) => getBotState(key, schema),
				setJson: <A>(key: string, schema: Schema.Schema<A>, value: A) =>
					setBotState(key, schema, value),
			},

			/**
			 * The live state of streamed messages (what `stream` and `ai.stream` write through).
			 */
			liveState,

			/**
			 * Helper to create the message creation function.
			 * Shared between stream.create and ai.stream.
			 */
			createMessageFn: createMessageFnHelper,

			/**
			 * Low-level streaming API for real-time message updates.
			 * Creates messages with live state and provides direct control over it.
			 *
			 * @example
			 * ```typescript
			 * yield* Effect.scoped(
			 *   Effect.gen(function* () {
			 *     const stream = yield* bot.stream.create(channelId)
			 *     yield* stream.appendText("Hello ")
			 *     yield* stream.startThinking()
			 *     yield* stream.complete()
			 *   })
			 * )
			 * ```
			 */
			stream: {
				/**
				 * Create a new stream session for real-time message updates.
				 * @param channelId - The channel to create the message in
				 * @param options - Optional configuration (initialData, replyToMessageId, threadChannelId)
				 */
				create: (channelId: ChannelId, options?: CreateStreamOptions) =>
					createStreamSessionInternal(createMessageFnHelper, liveState, channelId, options),
			},

			/**
			 * High-level AI streaming API with helpers for processing AI model output.
			 * Automatically handles thinking steps, tool calls, and text streaming.
			 *
			 * @example
			 * ```typescript
			 * yield* Effect.scoped(
			 *   Effect.gen(function* () {
			 *     const stream = yield* bot.ai.stream(channelId, { model: "claude-3.5-sonnet" })
			 *     yield* stream.processChunk({ type: "text", text: "Hello" })
			 *     yield* stream.complete()
			 *   })
			 * )
			 * ```
			 */
			ai: {
				/**
				 * Create an AI stream session with helpers for processing AI model output.
				 * @param channelId - The channel to create the message in
				 * @param options - Optional configuration including model info
				 */
				stream: (channelId: ChannelId, options?: AIStreamOptions) =>
					createAIStreamSessionInternal(createMessageFnHelper, liveState, channelId, options),

				/**
				 * Error handler for AI streaming sessions.
				 * Unlike the generic `withErrorHandler`, this one:
				 * 1. Marks the AI session as failed (calls `session.fail()`)
				 * 2. Does NOT create a separate error message (the ErrorCard displays it inline)
				 *
				 * @param ctx - The command context
				 * @param session - The AI stream session to mark as failed on error
				 * @returns A function that wraps an effect with AI-aware error handling
				 *
				 * @example
				 * ```typescript
				 * yield* bot.onCommand(AskCommand, (ctx) =>
				 *   Effect.gen(function* () {
				 *     const session = yield* bot.ai.stream(ctx.channelId, {...})
				 *
				 *     yield* model.streamText({...}).pipe(
				 *       Stream.runForEach((part) => session.processChunk(mapPart(part))),
				 *     ).pipe(bot.ai.withErrorHandler(ctx, session))
				 *
				 *     yield* session.complete()
				 *   })
				 * )
				 * ```
				 */
				withErrorHandler:
					<Args>(ctx: TypedCommandContext<Args>, session: AIStreamSession) =>
					<A, E, R>(effect: Effect.Effect<A, E, R>) =>
						effect.pipe(
							Effect.mapError(
								(cause) =>
									new CommandHandlerError({
										message: `Error in AI streaming for /${ctx.commandName}`,
										commandName: ctx.commandName,
										cause,
									}),
							),
							Effect.catchTag("CommandHandlerError", (error) =>
								Effect.gen(function* () {
									yield* Effect.logError(`Error in AI streaming for /${ctx.commandName}`, {
										error,
									})
									const userMessage = getUserFacingCommandErrorMessage(error.cause)

									// Mark the session as failed - this updates the existing message
									yield* session.fail(userMessage).pipe(
										Effect.catchCause((cause) =>
											Effect.gen(function* () {
												yield* Effect.logError("Failed to mark AI stream as failed", {
													cause,
												})
												yield* sendCommandErrorMessage(ctx, userMessage).pipe(
													Effect.catchCause((messageCause) =>
														Effect.logError(
															"Failed to send AI fallback error message",
															{
																cause: messageCause,
															},
														),
													),
												)
											}),
										),
									)
									// Do NOT create a new message - the ErrorCard will show the error
									return yield* error
								}),
							),
						),
			},
		}
	}),
}) {
	static readonly layer = Layer.effect(this, this.make)
}
