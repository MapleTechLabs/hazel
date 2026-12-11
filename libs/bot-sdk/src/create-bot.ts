/** Building a bot: the config, the client layer with its services, and a ready runtime. */

import { Config, Effect, Layer, type LogLevel, ManagedRuntime } from "effect"
import { BotAuth, createAuthContextFromToken } from "./auth.ts"
import { HazelBotRuntimeConfigTag } from "./bot-types.ts"
import { EmptyCommandGroup, type CommandGroup, type EmptyCommands } from "./command.ts"
import {
	BotStateStoreTag,
	GatewaySessionStoreTag,
	InMemoryBotStateStoreLive,
	InMemoryGatewaySessionStoreLive,
	type BotStateStore,
	type GatewaySessionStore,
} from "./gateway.ts"
import { HazelBotClient } from "./hazel-bot-sdk.ts"
import { createLoggerLayer, logLevelFromString, type BotLogConfig, type LogFormat } from "./log-config.ts"
import { BotRpcClientConfigTag, BotRpcClientLive } from "./rpc/client.ts"
import { BotHealthServerLive } from "./services/health-server.ts"
import { createTracingLayer } from "./telemetry.ts"

/**
 * Configuration for creating a Hazel bot
 */
export interface HazelBotConfig<Commands extends CommandGroup<any> = EmptyCommands> {
	/**
	 * Backend URL for RPC API calls
	 * @default "https://api.hazel.sh"
	 * @example "http://localhost:3003" // For local development
	 */
	readonly backendUrl?: string

	/**
	 * Gateway URL for durable bot event delivery.
	 * @default "https://bot-gateway.hazel.sh"
	 */
	readonly gatewayUrl?: string

	/**
	 * Bot authentication token (required)
	 */
	readonly botToken: string

	/**
	 * Slash commands this bot supports (optional)
	 * Commands are synced to the backend on start and appear in the / autocomplete
	 *
	 * @example
	 * ```typescript
	 * const EchoCommand = Command.make("echo", {
	 *   description: "Echo text back",
	 *   args: { text: Schema.String },
	 * })
	 *
	 * const commands = CommandGroup.make(EchoCommand)
	 * ```
	 */
	readonly commands?: Commands

	/**
	 * Enable @mention handling. When true, the bot registers as mentionable
	 * and triggers onMention handlers when users @ the bot in messages.
	 * @default false
	 */
	readonly mentionable?: boolean

	/**
	 * Offset to start from when no saved session offset exists.
	 * Use `"now"` to tail only new events or `"-1"` to replay from the beginning.
	 * @default "now"
	 */
	readonly resumeOffset?: string

	/**
	 * Optional session store for persisting the last acknowledged durable-stream offset.
	 * Defaults to an in-memory store.
	 */
	readonly sessionStore?: GatewaySessionStore

	/**
	 * Optional bot-local state store for durable bot state like tracked thread mappings.
	 * Defaults to an in-memory store.
	 */
	readonly stateStore?: BotStateStore

	/**
	 * Maximum number of gateway partitions to process concurrently.
	 * Ordering is still preserved within each partition.
	 * @default 8
	 */
	readonly maxConcurrentPartitions?: number

	/**
	 * Override websocket heartbeat cadence when the gateway HELLO frame should be ignored.
	 */
	readonly heartbeatIntervalMs?: number

	/**
	 * How long a closed connection waits for its in-flight batch before reconnecting anyway.
	 * @default 30000
	 */
	readonly dispatchDrainTimeoutMs?: number

	/**
	 * Service name for tracing (optional)
	 * @default "hazel-bot"
	 */
	readonly serviceName?: string

	/**
	 * Health check server port. Set to `false` to disable.
	 * @default 0 (OS-assigned)
	 */
	readonly healthPort?: number | false

	/**
	 * Logging configuration (optional)
	 *
	 * @example
	 * ```typescript
	 * const runtime = createHazelBot({
	 *   botToken: process.env.BOT_TOKEN!,
	 *   logging: {
	 *     level: LogLevel.Debug,  // Enable DEBUG logs
	 *     format: "pretty",       // Human-readable output
	 *   },
	 * })
	 * ```
	 */
	readonly logging?: {
		/**
		 * Minimum log level to output
		 * @default LogLevel.Info
		 */
		readonly level?: LogLevel.LogLevel
		/**
		 * Output format: "pretty" for development, "structured" for production
		 * @default Automatic based on NODE_ENV
		 */
		readonly format?: LogFormat
	}
}

/**
 * Create a Hazel bot runtime with pre-configured Hazel gateway events
 *
 * This is the simplest way to create a bot for Hazel integrations.
 * All inbound Hazel events are delivered over the gateway websocket.
 *
 * @example
 * ```typescript
 * import { createHazelBot, HazelBotClient, Command, CommandGroup } from "@hazel-chat/bot-sdk"
 * import { Context, Schema } from "effect"
 *
 * // Define typesafe commands
 * const EchoCommand = Command.make("echo", {
 *   description: "Echo text back",
 *   args: { text: Schema.String },
 * })
 *
 * const commands = CommandGroup.make(EchoCommand)
 *
 * const runtime = createHazelBot({
 *   botToken: process.env.BOT_TOKEN!,
 *   commands,
 * })
 *
 * const program = Effect.gen(function* () {
 *   const bot = yield* HazelBotClient
 *
 *   // Typesafe command handler - ctx.args.text is typed as string
 *   yield* bot.onCommand(EchoCommand, (ctx) =>
 *     Effect.gen(function* () {
 *       yield* bot.message.send(ctx.channelId, `Echo: ${ctx.args.text}`)
 *     })
 *   )
 *
 *   yield* bot.start
 * })
 *
 * runtime.runPromise(program.pipe(Effect.scoped))
 * ```
 */
export const createHazelBot = <Commands extends CommandGroup<any> = EmptyCommands>(
	config: HazelBotConfig<Commands>,
): ManagedRuntime.ManagedRuntime<HazelBotClient, unknown> => {
	// LOG_LEVEL overrides `logging.level`; the format follows NODE_ENV unless set.
	const LoggerLayer = Layer.unwrap(
		Effect.gen(function* () {
			const nodeEnv = yield* Config.String("NODE_ENV").pipe(Config.withDefault("development"))
			const envLogLevel = yield* Config.String("LOG_LEVEL").pipe(Config.withDefault(""))
			const defaultFormat: LogFormat = nodeEnv === "production" ? "structured" : "pretty"

			const resolvedLevel = envLogLevel
				? logLevelFromString(envLogLevel)
				: (config.logging?.level ?? "Info")

			const logConfig: BotLogConfig = {
				level: resolvedLevel,
				format: config.logging?.format ?? defaultFormat,
			}

			return createLoggerLayer(logConfig)
		}),
	)

	const TracingLayer = createTracingLayer(config.serviceName ?? "hazel-bot")

	const healthPort = config.healthPort ?? 0
	const HealthServerLayer =
		config.healthPort === false ? Layer.empty : BotHealthServerLive(healthPort as number)

	const AllLayers = Layer.mergeAll(makeHazelBotLayer(config), HealthServerLayer).pipe(
		Layer.provide(LoggerLayer),
		Layer.provide(TracingLayer),
	)

	return ManagedRuntime.make(AllLayers as Layer.Layer<HazelBotClient, any>)
}

/**
 * The bot client and the services it needs, without logging, tracing or a health server: for a
 * host that brings its own (a Durable Object, see `@hazel-chat/bot-sdk/cloudflare`), where the
 * layer picks up the host's logger, tracer and `ConfigProvider`. {@link createHazelBot} adds them.
 */
export const makeHazelBotLayer = <Commands extends CommandGroup<any> = EmptyCommands>(
	config: HazelBotConfig<Commands>,
): Layer.Layer<HazelBotClient, unknown> => {
	const backendUrl = config.backendUrl ?? "https://api.hazel.sh"
	const gatewayUrl = config.gatewayUrl ?? "https://bot-gateway.hazel.sh"
	const AuthLayer = Layer.unwrap(
		createAuthContextFromToken(config.botToken, backendUrl).pipe(
			Effect.map((context) => BotAuth.layer(context)),
		),
	)

	const RpcClientConfigLayer = Layer.succeed(BotRpcClientConfigTag, {
		backendUrl,
		botToken: config.botToken,
	})

	const RpcClientLayer = BotRpcClientLive.pipe(Layer.provide(RpcClientConfigLayer))

	const RuntimeConfigLayer = Layer.succeed(HazelBotRuntimeConfigTag, {
		backendUrl,
		gatewayUrl,
		botToken: config.botToken,
		commands: config.commands ?? EmptyCommandGroup,
		mentionable: config.mentionable ?? false,
		resumeOffset: config.resumeOffset ?? "now",
		maxConcurrentPartitions: config.maxConcurrentPartitions ?? 8,
		heartbeatIntervalMs: config.heartbeatIntervalMs,
		dispatchDrainTimeoutMs: config.dispatchDrainTimeoutMs,
	})

	const GatewaySessionStoreLayer = config.sessionStore
		? Layer.succeed(GatewaySessionStoreTag, config.sessionStore)
		: InMemoryGatewaySessionStoreLive

	const BotStateStoreLayer = config.stateStore
		? Layer.succeed(BotStateStoreTag, config.stateStore)
		: InMemoryBotStateStoreLive

	return HazelBotClient.layer.pipe(
		Layer.provide(RpcClientLayer),
		Layer.provide(RpcClientConfigLayer),
		Layer.provide(BotStateStoreLayer),
		Layer.provide(GatewaySessionStoreLayer),
		Layer.provide(RuntimeConfigLayer),
		Layer.provide(AuthLayer),
	) as Layer.Layer<HazelBotClient, unknown>
}
