/**
 * The api Worker (alchemy two-step form): the backend's HTTP API and RPC, and the Durable Objects
 * that hold the data (`worker/objects/`, infra/durable-object-sync-plan.md). Removed classes
 * (`OutboxDispatcher`) need no code: alchemy emits their `deleted_classes` migration from the
 * class tags of the previous deploy.
 */
import { bindBotGateways } from "@hazel/bot-gateway/object"
import {
	HazelStack,
	type HazelStackContext,
	hazelWorkerProps,
	isProductionStage,
	resolveWorkerName,
	stageProps,
} from "@hazel/infra/cloudflare"
import { cachedRecoverable } from "@hazel/infra/cached-recoverable"
import { hazelTelemetry } from "@hazel/infra/maple"
import { isolateContext } from "@hazel/infra/worker-http"
import * as Cloudflare from "@alchemy.run/cloudflare"
import { Effect, Layer } from "effect"
import {
	DISCORD_GATEWAY_NAME,
	DiscordGatewayObject,
	DiscordGatewayObjectLive,
} from "./worker/discord-gateway-object"
import { HTML_RENDER_PENDING_MAX_AGE_SECONDS, HTML_RENDER_PENDING_PREFIX } from "./services/html-renders"
import { ORG_EXPORT_PREFIX, ORG_EXPORT_RETENTION_DAYS } from "./services/org-exports"
import { takeIsolateCold } from "./worker/cold-start"
import { UPLOADS_S3_BINDING } from "./services/object-storage"
import { apiEnv } from "./worker/env"
import { makeFetch } from "./worker/fetch"
import { MessageLiveObject, MessageLiveObjectLive } from "./worker/live/message-live-object"
import { ChannelObject, ChannelObjectLive } from "./worker/objects/channel-object"
import { CustomersObject, CustomersObjectLive } from "./worker/objects/customers-object"
import { OrgObject, OrgObjectLive } from "./worker/objects/org-object"
import { UserObject, UserObjectLive } from "./worker/objects/user-object"
import {
	CACHE_BINDING,
	DIRECTORY_DB_BINDING,
	EMAIL_BINDING,
	HTML_RENDERS_BINDING,
	ORG_EXPORTS_BINDING,
} from "./worker/platform"
import { RateLimiterObject, RateLimiterObjectLive } from "./worker/rate-limiter-object"
import { MESSAGE_RATE_LIMIT } from "./services/rate-limit-helpers"

const MESSAGE_RATE_LIMIT_BINDING = "MESSAGE_RATE_LIMIT"
/**
 * The account-wide id of the message limit's counters. Shared by every stage: keys carry the user
 * id, so stages only share a count for the same user, which never spans environments.
 */
const MESSAGE_RATE_LIMIT_NAMESPACE_ID = 1001

/** Session and user-lookup caches. */
export const ApiCache = Cloudflare.KV.Namespace(
	"api-cache",
	stageProps("api-cache", (title) => ({ title })),
)

/**
 * HTML render pages (`services/html-renders.ts`). Private, with no public domain: a page is only
 * served by the api's signed `GET /html-renders/...`, with the sandbox CSP.
 */
export const HtmlRendersBucket = Cloudflare.R2.Bucket(
	"html-renders",
	stageProps("html-renders", (name) => ({
		name,
		// Pages no message claimed (`services/html-renders.ts`).
		lifecycleRules: [
			{
				id: "expire-unclaimed-pages",
				prefix: HTML_RENDER_PENDING_PREFIX,
				deleteObjectsTransition: {
					condition: { type: "Age" as const, maxAge: HTML_RENDER_PENDING_MAX_AGE_SECONDS },
				},
			},
		],
	})),
)

/**
 * Organization data exports (`services/org-exports.ts`). Private, with no public domain: a file is
 * only served by the api's signed `GET /exports/...`. Files go a day after their download window.
 */
export const OrgExportsBucket = Cloudflare.R2.Bucket(
	"org-exports",
	stageProps("org-exports", (name) => ({
		name,
		lifecycleRules: [
			{
				id: "expire-exports",
				prefix: ORG_EXPORT_PREFIX,
				deleteObjectsTransition: {
					condition: {
						type: "Age" as const,
						maxAge: (ORG_EXPORT_RETENTION_DAYS + 1) * 24 * 60 * 60,
					},
				},
			},
		],
	})),
)

/**
 * A customer install's uploads bucket (`docs/self-hosting.md`): served from `cdn.<zone>`, written
 * by browsers through URLs the api presigns with S3 credentials alchemy mints for it (a token scoped
 * to this bucket, bound as `UPLOADS_S3`, read by `services/object-storage.ts`). Hazel's own stages
 * bring their bucket through the `S3_*` keys instead.
 */
const customerUploads = (stack: HazelStackContext) =>
	Cloudflare.R2.Bucket("uploads", {
		name: resolveWorkerName("uploads", stack.stage),
		domains: stack.domains.cdn ? [{ name: stack.domains.cdn }] : [],
		cors: [
			{
				id: "browser-uploads",
				allowedMethods: ["GET", "HEAD", "PUT"],
				allowedOrigins: [stack.urls.web, "tauri://localhost", "http://tauri.localhost"],
				allowedHeaders: ["content-type", "if-none-match"],
				exposeHeaders: ["etag"],
				maxAgeSeconds: 3600,
			},
		],
	})

/** The api's uploads credentials binding: present on a customer install only. */
interface UploadsBinding {
	[UPLOADS_S3_BINDING]?: Cloudflare.R2.S3Credentials
}

/** `__ALCHEMY_RUNTIME__` folds to `true` in the bundle, so the stack-side branch is tree-shaken. */
const props = Effect.gen(function* () {
	if (globalThis.__ALCHEMY_RUNTIME__) return { main: import.meta.url }
	const stack = yield* HazelStack
	const cache = yield* ApiCache
	const htmlRenders = yield* HtmlRendersBucket
	const orgExports = yield* OrgExportsBucket
	const email = yield* Cloudflare.Email.SendEmail(EMAIL_BINDING)
	const uploadsBinding: UploadsBinding = {}
	if (stack.stage.kind === "customer") {
		const uploads = yield* customerUploads(stack)
		uploadsBinding[UPLOADS_S3_BINDING] = Cloudflare.R2.S3Credentials(uploads, { access: "read-write" })
	}
	return {
		main: import.meta.url,
		...hazelWorkerProps("api", stack),
		workersDev: !isProductionStage(stack.stage),
		domain: stack.domains.api,
		observability: {
			enabled: true,
			logs: { enabled: true, invocationLogs: true, destinations: ["maple-logs"] },
			// Traces come from the SDK (`hazelTelemetry`); a second set from the platform is not needed.
			traces: { enabled: false },
		},
		env: {
			[DIRECTORY_DB_BINDING]: stack.directoryDb,
			[CACHE_BINDING]: cache,
			[HTML_RENDERS_BINDING]: htmlRenders,
			[ORG_EXPORTS_BINDING]: orgExports,
			[EMAIL_BINDING]: email,
			...uploadsBinding,
			...(yield* apiEnv(stack)),
		},
	}
})

export class Api extends Cloudflare.Worker<
	Api,
	Cloudflare.WorkerShape,
	| RateLimiterObject
	| DiscordGatewayObject
	| OrgObject
	| ChannelObject
	| UserObject
	| CustomersObject
	| MessageLiveObject
>()("api") {}

export default Api.make(
	props,
	Effect.gen(function* () {
		// Yielding a hosted class binds, registers and exports it.
		const rateLimiters = yield* RateLimiterObject
		// Messages are rate limited in the colo, without a Durable Object round trip.
		const messageRateLimit = yield* Cloudflare.RateLimit(MESSAGE_RATE_LIMIT_BINDING, {
			namespaceId: MESSAGE_RATE_LIMIT_NAMESPACE_ID,
			simple: { limit: MESSAGE_RATE_LIMIT.limit, period: MESSAGE_RATE_LIMIT.periodSeconds },
		})
		const discordGateway = yield* DiscordGatewayObject
		// The sync objects (`worker/objects/`): bound here, reached through the env (`stubs.ts`).
		yield* OrgObject
		yield* ChannelObject
		yield* UserObject
		yield* CustomersObject
		// Live state of streamed replies (`worker/live/`), one per message.
		yield* MessageLiveObject
		// Hosted by the bot-gateway Worker; BotGatewayService publishes bot events into it.
		const botGateways = yield* bindBotGateways
		const env = yield* Cloudflare.WorkerEnvironment

		// The graph builds on the first request, not here: init also runs at plan time, where
		// alchemy would auto-bind every `Config` read. Its module is imported by that request too
		// (a chunk of its own): it reaches the whole HTTP app (routes, sign-in, Clerk), which every
		// cold isolate would otherwise evaluate at start, the objects' included, which never serve it.
		const isolate = isolateContext(yield* Effect.context())
		const app = yield* cachedRecoverable(
			Effect.promise(() => import("./worker/http")).pipe(
				Effect.flatMap(({ buildApp }) =>
					buildApp(isolate, env, rateLimiters, messageRateLimit, botGateways),
				),
			),
		)

		// `/sync/*` on an isolate without that graph: a small one of its own (`./worker/fetch.ts`).
		const syncApp = yield* cachedRecoverable(
			Effect.tryPromise(() => import("./worker/sync-http")).pipe(
				Effect.flatMap(({ buildSyncApp }) => buildSyncApp(isolate, env)),
			),
		)

		// Backstop: keep the Discord gateway session up across deploys and evictions.
		yield* Cloudflare.Workers.cron("* * * * *", () =>
			// The cron is an event too: a request after it is not the isolate's first.
			Effect.andThen(
				Effect.sync(takeIsolateCold),
				discordGateway.getByName(DISCORD_GATEWAY_NAME).ensureRunning(),
			),
		)

		// Support mailboxes (`docs/customers/email.md`): Email Routing on the inbound domain sends
		// every message here. Routing is set up once in the dashboard, so no `zone` here.
		yield* Cloudflare.Workers.email().subscribe((message) =>
			Effect.promise(() => import("./services/email/inbound-entry")).pipe(
				Effect.flatMap(({ readStream, receiveWorkerEmail }) =>
					receiveWorkerEmail(
						{
							to: message.to,
							rawSize: message.bodySize,
							raw: () => readStream(message.body),
							setReject: (reason) => message.raw.setReject(reason),
						},
						env as Record<string, unknown>,
					),
				),
				Effect.asVoid,
			),
		)

		return { fetch: makeFetch(app, env, syncApp) }
	}).pipe(
		Effect.provide(
			Layer.mergeAll(
				RateLimiterObjectLive,
				DiscordGatewayObjectLive,
				OrgObjectLive,
				ChannelObjectLive,
				UserObjectLive,
				CustomersObjectLive,
				MessageLiveObjectLive,
				Cloudflare.Workers.CronEventSourceLive,
				Cloudflare.Workers.EmailEventSourceLive,
				Cloudflare.Workers.RateLimitBinding,
				hazelTelemetry("api"),
			),
		),
	),
)
