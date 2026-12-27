/**
 * One object instance, independent of workerd: its SQLite (migrated to its store's schema), the
 * sync runtime over it, the outbox, and the HazelRpc handlers running in process. The Durable
 * Object classes (`./org-object.ts` and friends) adapt this to alchemy; tests build it over
 * `@hazel/sync-do/testing`'s fake storage.
 *
 * Entry points, each carrying the object's id (stored on first sight, `./meta.ts`):
 *
 * - `invoke`: one RPC forwarded by the api Worker. The real handler runs with `Database` = this
 *   object's SQLite and `CurrentUser` = the principal; the object flushes (`commit`) before it
 *   answers, so the returned `transactionId` is already broadcast, and delivers the rest of its
 *   outbox after answering. The answer is the encoded exit.
 * - `applyEffect`: an outbox delivery from another object, once per key.
 * - `call`: a route's typed call (`./calls.ts`), flushed before it answers like `invoke`.
 * - `connect` / `onMessage` / `onClose`: the sync sockets.
 * - `alarm`: socket expiry, outbox retries, pruning, and the kind's own timers.
 * - `warm`: a wake-up ahead of a load's sockets.
 *
 * Each entry's span carries `object.cold` and `isolate.cold` (`../cold-start.ts`).
 */
import { Database, type StoreMigration, type StoreName, applyMigrations } from "@hazel/db"
import { makeSyncedObject, type SyncObjectState, type SyncSocket, type SyncSource } from "@hazel/sync-do"
import type { AlarmStorageLike, SqlStorageLike } from "@hazel/sync-do"
import {
	Cause,
	Clock,
	Context,
	Effect,
	Exit,
	FiberSet,
	Layer,
	Option,
	Result,
	Schema,
	Semaphore,
} from "effect"
import { SqlClient } from "effect/sql/SqlClient"
import { CurrentObject } from "../../lib/current-object"
import { takeIsolateCold } from "../cold-start"
import {
	decodePayload,
	encodeExit,
	type HazelRpcHandlers,
	makeRpcDispatcher,
	rpcFor,
} from "../../rpc/dispatch"
import type { ApnsClient } from "../../services/apns"
import type { UserId } from "@hazel/schema"
import { ChannelViewers } from "../../services/channel-viewers"
import type { BotGatewayTransport } from "../../services/bot-gateway-transport"
import type { Directory } from "../../services/directory"
import type { HtmlRenders } from "../../services/html-renders"
import type { LiveKitRooms } from "../../services/livekit"
import type { ThreadNamer } from "../../services/thread-namer"
import type { Decisions } from "../../services/decisions"
import type { ChatSyncProviders } from "../../services/chat-sync/chat-sync-providers"
import { scheduleAttachmentRehostBackfill } from "../../services/chat-sync/chat-sync-attachment-rehost"
import type { ObjectStorage } from "../../services/object-storage"
import { ObjectCalls } from "./call-receivers"
import { type AnyObjectCall, type CallRequest, type CallResponse, exitCodec, payloadCodec } from "./calls"
import { CustomersBootstrapCall, CustomersTickCall, CustomersWebhookCall } from "./customers/jobs"
import { customersDeadlines } from "./customers/schedule"
import { ChannelEffects } from "./effects/channel-effects"
import { CustomersEffects } from "./effects/customers-effects"
import { applyReceivedEffect, deliverOutboxRowFrom } from "./effects/deliver"
import type { ApplyEffectRequest, ApplyEffectResult } from "./effects/registry"
import { EVENT_DEPTH, makeCallDepth, MAX_DELIVERY_DEPTH, WORKER_CALL_DEPTH } from "./call-depth"
import type { ObjectKind } from "./kinds"
import { deleteObjectMeta, installObjectMeta, makeObjectIdentity, writeObjectMeta } from "./meta"
import {
	decodeInvokePrincipal,
	decodeSyncPrincipal,
	OBJECT_ID_HEADER,
	PRINCIPAL_HEADER,
	type SyncPrincipal,
} from "./principal"
import type { InvokeRequest, InvokeResponse, ObjectStubs } from "./protocol"
import { makeChannelSource } from "./sources/channel-source"
import { makeOrgSource } from "./sources/org-source"
import { makeUserSource } from "./sources/user-source"
import { makeCustomersSource } from "./sources/customers-source"
import { pollDueRssFeeds, rssDeadlines } from "./org/rss"
import { InstallationTurn } from "./org/installation-index"
import { assistantDeadlines, AssistantTickCall } from "./org/assistant"
import { exportDeadlines, OrgExportTickCall } from "./org/exports"
import { accessCheck } from "./org/access-check"
import { botPermissionCheck } from "./org/bot-permission-check"
import { discordServerCheck, DiscordServerCheckCall } from "./org/discord-servers"
import { installationCheck } from "./org/installation-check"
import { memberCheck } from "./org/member-check"
import { readerCheck } from "./org/reader-check"
import { shareCheck } from "./org/share-check"
import { fillChannelActivity } from "./org/channel-activity"
import { fillDmLastMessages } from "./org/dm-last-message"
import { prepareMessageSearch, SEARCH_MIGRATION_ID } from "./org/message-search"
import { channelDeadlines, runChannelTimers } from "./channel/timers"
import { makePresenceHooks } from "./user/presence"
import { expirePresenceLeases, presenceLeaseDeadlines } from "./org/projections"
import {
	directoryUserActive,
	reauthenticateWith,
	refuseAllTokens,
	type SocketTokenVerifier,
} from "./socket-token"

/** What every object reaches beyond its own storage. */
export type ObjectPlatform =
	| ObjectStubs
	| Directory
	| BotGatewayTransport
	| ThreadNamer
	| Decisions
	| ChatSyncProviders
	| ObjectStorage
	| HtmlRenders
	| LiveKitRooms
	| ApnsClient

export interface ObjectRuntimeOptions {
	readonly kind: ObjectKind
	/** `ctx.storage`: its synchronous `sql` (the sync runtime), alarm calls, and the wait for its writes. */
	readonly storage: AlarmStorageLike & { readonly sql: SqlStorageLike; sync?(): Promise<void> }
	readonly state: SyncObjectState
	/** The object's effect `SqlClient` over the same storage (`@effect/sql-sqlite-do`). */
	readonly sql: Layer.Layer<SqlClient>
	/** The handlers and the app services under them; `Database` and `SqlClient` are the object's. */
	readonly handlers: Layer.Layer<
		HazelRpcHandlers | ObjectCalls,
		never,
		Database.Database | SqlClient | ObjectPlatform
	>
	readonly platform: Layer.Layer<ObjectPlatform>
	/** Verifies `Reauth` tokens (lazily built); omitted: every `Reauth` is refused (4001). */
	readonly socketTokens?: Effect.Effect<SocketTokenVerifier>
	/** The store's migrations (tests); default `storeMigrations[store]`. */
	readonly migrations?: ReadonlyArray<StoreMigration>
}

const storeOf: Record<ObjectKind, StoreName> = {
	org: "org",
	channel: "channel",
	user: "user",
	customers: "customers",
}

const sourceOf = (
	kind: ObjectKind,
	sql: SqlStorageLike,
	ownerId: () => string | undefined,
): SyncSource<SyncPrincipal, never, Database.Database> => {
	switch (kind) {
		case "org":
			return makeOrgSource(sql)
		case "channel":
			return makeChannelSource()
		case "user":
			return makeUserSource(ownerId)
		case "customers":
			return makeCustomersSource()
	}
}

/** The timers that share an object's alarm (`makeObjectRuntime`'s `alarm`). */
type AlarmTimer =
	| "channelTimers"
	| "presence"
	| "rss"
	| "presenceLeases"
	| "customers"
	| "assistant"
	| "exports"
	| "accessCheck"
	| "discordServerCheck"
	| "shareCheck"
	| "memberCheck"
	| "installationCheck"
	| "botPermissionCheck"
	| "readerCheck"

/** How long a failing alarm timer waits before its next run: 5 s doubling, capped at 10 min. */
export const timerBackoffMs = (failures: number) =>
	Math.min(10 * 60_000, 5_000 * 2 ** Math.min(failures - 1, 20))

export const makeObjectRuntime = (options: ObjectRuntimeOptions) =>
	Effect.gen(function* () {
		const { kind } = options
		// Made here, so with the instance: one that is aborted never leaves its permit taken.
		const installationTurn = yield* Semaphore.make(1)
		const base = Context.add(
			yield* Layer.build(
				Database.layerSqlite.pipe(
					Layer.provideMerge(options.sql),
					Layer.provideMerge(options.platform),
				),
			),
			InstallationTurn,
			installationTurn,
		)
		const run = <A, E, R extends Database.Database | SqlClient | ObjectPlatform | InstallationTurn>(
			effect: Effect.Effect<A, E, R>,
		) => Effect.provideContext(effect, base as Context.Context<R>)

		const sql = Context.get(base, SqlClient)
		// A required migration failing is fatal (the object cannot serve its tables); an optional
		// one (`0002_message_search`) is logged and retried on the next activation.
		const migrated = yield* run(
			applyMigrations(sql, storeOf[kind], options.migrations).pipe(
				Effect.tap(() => installObjectMeta),
				Effect.orDie,
			),
		)
		// Recorded in the object's meta (`migrationFailed.<id>`) until a later activation applies it.
		for (const failure of migrated.failed) {
			const { reason } = failure.error
			const error =
				reason.cause instanceof Error ? `${reason._tag}: ${reason.cause.message}` : reason._tag
			yield* Effect.logError("Optional migration failed; serving without it", {
				store: storeOf[kind],
				migration: failure.id,
				error,
			})
			yield* run(writeObjectMeta(`migrationFailed.${failure.id}`, error.slice(0, 500))).pipe(
				Effect.orDie,
			)
		}
		for (const id of migrated.applied) {
			yield* run(deleteObjectMeta(`migrationFailed.${id}`)).pipe(Effect.orDie)
		}
		const identity = yield* run(makeObjectIdentity.pipe(Effect.orDie))
		// OrgObject: start the search backfill if its index predates the current version. A failure
		// only delays it to the next activation; without the index (its migration failed) it waits
		// for the activation that applies it.
		if (kind === "org" && !migrated.failed.some((failure) => failure.id === SEARCH_MIGRATION_ID)) {
			yield* run(
				prepareMessageSearch({
					fresh: migrated.applied.includes("0001_initial"),
					objectId: identity.current(),
				}).pipe(
					Effect.catchTags({
						DatabaseError: (error) =>
							Effect.logError("Message search backfill not started", error),
						SchemaError: (error) => Effect.logError("Message search backfill not started", error),
					}),
				),
			)
			// DMs that predate their last-message columns, filled once from the index.
			yield* run(
				fillDmLastMessages().pipe(
					Effect.catchTag("DatabaseError", (error) =>
						Effect.logError("DM last messages not filled", error),
					),
				),
			)
			// Unread state for objects older than `channel_activity`, filled once.
			yield* run(
				fillChannelActivity.pipe(
					Effect.catchTag("DatabaseError", (error) =>
						Effect.logError("Channel activity not filled", error),
					),
				),
			)
		}

		// ChannelObject: queue the copy of Discord attachments ingested before they were copied on
		// arrival, once (the alarm is armed for them below, once the outbox exists). A failure only
		// delays it to the next activation.
		const rehostBackfillQueued =
			kind === "channel"
				? yield* run(
						scheduleAttachmentRehostBackfill().pipe(
							Effect.catchTags({
								DatabaseError: (error) =>
									Effect.as(
										Effect.logError("Attachment rehost backfill not queued", error),
										0,
									),
								SchemaError: (error) =>
									Effect.as(
										Effect.logError("Attachment rehost backfill not queued", error),
										0,
									),
							}),
						),
					)
				: 0

		/**
		 * The alarm's timers fail alone: a timer whose run failed (or died) is logged and backed off
		 * here, and its deadlines are held until `retryAt`, so a deadline that only advances when the
		 * timer succeeds cannot rearm the alarm every second. In memory: a new instance retries at once.
		 */
		const timerFailures = new Map<AlarmTimer, { readonly failures: number; readonly retryAt: number }>()
		const withTimerBackoff = <E, R>(
			timer: AlarmTimer,
			deadlines: Effect.Effect<ReadonlyArray<number | null | undefined>, E, R>,
		) =>
			Effect.map(deadlines, (list) => {
				const failed = timerFailures.get(timer)
				return failed === undefined
					? list
					: list.map((deadline) =>
							deadline === null || deadline === undefined
								? deadline
								: Math.max(deadline, failed.retryAt),
						)
			})
		/**
		 * Run one timer of the alarm; a failure or defect is logged, backed off, and answers
		 * `fallback`. While backing off the timer is skipped (and answers `fallback`).
		 */
		const runTimer = <A, E>(timer: AlarmTimer, effect: Effect.Effect<A, E>, fallback: A) =>
			Effect.flatMap(Clock.currentTimeMillis, (now) => {
				const failed = timerFailures.get(timer)
				return failed !== undefined && now < failed.retryAt
					? Effect.succeed(fallback)
					: Effect.tap(effect, () => Effect.sync(() => timerFailures.delete(timer)))
			}).pipe(
				Effect.catchCauseIf(
					(cause) => !Cause.hasInterruptsOnly(cause),
					(cause) =>
						Effect.gen(function* () {
							const now = yield* Clock.currentTimeMillis
							const failures = (timerFailures.get(timer)?.failures ?? 0) + 1
							const delayMs = timerBackoffMs(failures)
							timerFailures.set(timer, { failures, retryAt: now + delayMs })
							yield* Effect.logError("Object alarm timer failed; backing off", {
								kind,
								timer,
								failures,
								delayMs,
								cause: Cause.pretty(cause).slice(0, 2_000),
							})
							return fallback
						}),
				),
			)

		// OrgObject: RSS polls, the presence copies' leases, the AI panel's followers and data exports
		// share the alarm.
		const orgDeadlines = Effect.map(
			Effect.all([
				withTimerBackoff("rss", rssDeadlines),
				withTimerBackoff("presenceLeases", presenceLeaseDeadlines),
				withTimerBackoff("assistant", assistantDeadlines),
				withTimerBackoff("exports", exportDeadlines),
				withTimerBackoff("accessCheck", accessCheck.deadlines),
				withTimerBackoff("discordServerCheck", discordServerCheck.deadlines),
				withTimerBackoff("shareCheck", shareCheck.deadlines),
				withTimerBackoff("memberCheck", memberCheck.deadlines),
				withTimerBackoff("installationCheck", installationCheck.deadlines),
				withTimerBackoff("botPermissionCheck", botPermissionCheck.deadlines),
				withTimerBackoff("readerCheck", readerCheck.deadlines),
			]),
			(lists) => lists.flat(),
		)

		// UserObject presence: one session per sync socket, expiry on the alarm.
		const presence = kind === "user" ? makePresenceHooks(options.state, identity.current) : undefined

		const callDepth = makeCallDepth()
		const synced = makeSyncedObject({
			storage: options.storage,
			state: options.state,
			source: {
				...sourceOf(kind, options.storage.sql, identity.current),
				reauthenticate: reauthenticateWith(
					options.socketTokens ?? Effect.succeed(refuseAllTokens),
					(userId) => run(directoryUserActive(userId)),
				),
			},
			deliver: deliverOutboxRowFrom(kind, identity.current, callDepth.current),
			// Deep in a chain of calls, leave the rest to the alarm rather than have it refused.
			drain: { paused: () => callDepth.current() >= MAX_DELIVERY_DEPTH },
			...(kind === "channel" ? { deadlines: withTimerBackoff("channelTimers", channelDeadlines) } : {}),
			...(kind === "org" ? { deadlines: orgDeadlines } : {}),
			...(presence === undefined
				? {}
				: { deadlines: withTimerBackoff("presence", presence.deadlines) }),
			...(kind === "customers" ? { deadlines: withTimerBackoff("customers", customersDeadlines) } : {}),
			// Revocations land before the org answers (versioned, so out of order is safe).
			...(kind === "org"
				? { urgentKinds: [ChannelEffects.setViewers.name, CustomersEffects.setMembers.name] }
				: {}),
		})

		// Rows queued before the outbox existed: no commit arms the alarm for them, so arm it here.
		if (rehostBackfillQueued > 0) yield* run(synced.schedule)

		// OrgObject: the checks that run once, on the alarm (`./org/one-time-count.ts`, `./org/discord-servers.ts`).
		if (kind === "org") {
			const start = migrated.applied.includes("0001_initial")
				? Effect.all(
						[
							accessCheck.skip,
							discordServerCheck.skip,
							shareCheck.skip,
							memberCheck.skip,
							installationCheck.skip,
							botPermissionCheck.skip,
							readerCheck.skip,
						],
						{
							discard: true,
						},
					)
				: synced.schedule
			yield* run(start).pipe(
				Effect.catch((error) => Effect.logError("One-time checks not started", error)),
			)
		}

		const handlers = yield* Layer.build(options.handlers.pipe(Layer.provide(Layer.succeedContext(base))))
		const dispatcher = yield* makeRpcDispatcher.pipe(Effect.provideContext(handlers))
		const calls = Context.get(handlers, ObjectCalls)

		let served = false
		/** Marks the entry's span: the first call this instance serves, and the isolate's first event. */
		const markEntry = Effect.suspend(() => {
			const objectCold = !served
			served = true
			return Effect.annotateCurrentSpan({
				"object.cold": objectCold,
				"isolate.cold": takeIsolateCold(),
			})
		})

		const remember = (id: string) => run(identity.remember(id).pipe(Effect.orDie))
		const afterCommit = run(synced.afterCommit)
		// Outbox deliveries started after answering; they live as long as the instance.
		const deliveries = yield* FiberSet.make<void, never>()
		/**
		 * Broadcast (and deliver the urgent kinds) before answering: the client's transactionId must
		 * not name a seq its socket has not seen pass. The rest of the outbox (bots, notifications,
		 * search, projections) goes out right after, so a write never waits on another object.
		 */
		const answer = Effect.gen(function* () {
			const seq = yield* run(synced.commit)
			yield* FiberSet.run(deliveries, run(synced.deliverSoon))
			return seq
		})
		/** The deliveries started after answering that are still running (tests). */
		const deliveriesInFlight = FiberSet.size(deliveries)

		/** One of the object's own calls (`./customers/jobs.ts`), run in process; `None` before it knows its id. */
		const ownCall = <C extends AnyObjectCall>(call: C, payload: C["payload"]["Type"]) =>
			Effect.gen(function* () {
				const id = identity.current()
				if (id === undefined) return Option.none<Exit.Exit<C["success"]["Type"], unknown>>()
				const encoded = yield* Schema.encodeEffect(payloadCodec(call))(payload).pipe(Effect.orDie)
				const response = yield* calls
					.run(kind, { objectId: id, name: call.name, payload: encoded })
					.pipe(
						Effect.provideService(CurrentObject, { kind, id }),
						Effect.provideService(InstallationTurn, installationTurn),
					)
				const exit = yield* Schema.decodeUnknownEffect(exitCodec(call))(response.exit).pipe(
					Effect.orDie,
				)
				return Option.some(exit as Exit.Exit<C["success"]["Type"], unknown>)
			})

		/**
		 * CustomersObject: before its first request, install its defaults and pull its members from
		 * the org (once per instance; retried while the org is unreachable). Answers whether it ran:
		 * what it wrote is the caller's to commit.
		 */
		let customersReady = kind !== "customers"
		const bootstrap = Effect.suspend(() =>
			customersReady
				? Effect.succeed(false)
				: Effect.gen(function* () {
						const exit = yield* ownCall(CustomersBootstrapCall, {
							organizationId: identity.current() as never,
						})
						if (Option.isSome(exit) && Exit.isSuccess(exit.value) && exit.value.value.ready) {
							customersReady = true
						}
						return true
					}),
		)
		const prepare = Effect.flatMap(bootstrap, (ran) => (ran ? Effect.asVoid(afterCommit) : Effect.void))

		/**
		 * A reader the org just granted may reach a channel before the grant does
		 * (`channel.grantViewers` lands after the org answered): wait for it (`ViewerGrantWaitMs`)
		 * rather than refuse, before the socket is admitted or the handler runs, so never inside a
		 * handler's transaction (the grant is a write here). Revocations still apply at once: an
		 * open socket's re-check does not wait.
		 */
		const awaitGrantedReader = (userId: UserId | undefined) =>
			kind !== "channel" || userId === undefined
				? Effect.void
				: run(Effect.flatMap(ChannelViewers.make, (viewers) => viewers.awaitViewer(userId))).pipe(
						Effect.orDie,
						Effect.asVoid,
					)

		const invoke = (request: InvokeRequest): Effect.Effect<InvokeResponse> =>
			Effect.gen(function* () {
				yield* markEntry
				const id = yield* remember(request.objectId)
				yield* prepare
				const rpc = yield* rpcFor(request.tag).pipe(Effect.orDie)
				const decoded = yield* Effect.all([
					decodeInvokePrincipal(request.principal),
					decodePayload(rpc, request.payload),
				]).pipe(
					Effect.map(Result.succeed),
					// The schema message quotes the request's values, so it stays out of logs and spans.
					Effect.catchTag("SchemaError", () => Effect.succeed(Result.fail("undecodable"))),
				)
				if (Result.isFailure(decoded)) {
					yield* Effect.annotateCurrentSpan({ "rpc.decode_error": true })
					return { exit: yield* encodeExit(rpc, Exit.die(`Undecodable ${request.tag} request`)) }
				}
				const [principal, payload] = decoded.success
				yield* awaitGrantedReader(principal.user?.id)
				const exit = yield* dispatcher
					.dispatch(rpc._tag, payload, principal)
					.pipe(Effect.provideService(CurrentObject, { kind, id }))
				const seq = yield* answer
				yield* Effect.annotateCurrentSpan({ "sync.seq": seq, "rpc.success": Exit.isSuccess(exit) })
				return { exit: yield* encodeExit(rpc, exit) }
			}).pipe(
				callDepth.during(WORKER_CALL_DEPTH),
				Effect.withSpan("ObjectRpc.invoke", {
					kind: "server",
					attributes: {
						"rpc.method": request.tag,
						"object.kind": kind,
						"object.id": request.objectId,
					},
				}),
			)

		const call = (request: CallRequest): Effect.Effect<CallResponse> =>
			Effect.gen(function* () {
				yield* markEntry
				const id = yield* remember(request.objectId)
				// A webhook is unauthenticated until its signature checks out: it never sets Customers up
				// (no connection on an object that is not set up, so it answers 404).
				if (request.name !== CustomersWebhookCall.name) yield* prepare
				const response = yield* calls
					.run(kind, request)
					.pipe(
						Effect.provideService(CurrentObject, { kind, id }),
						Effect.provideService(InstallationTurn, installationTurn),
					)
				yield* Effect.annotateCurrentSpan({ "sync.seq": yield* answer })
				return response
			}).pipe(
				callDepth.during(request.depth ?? WORKER_CALL_DEPTH),
				Effect.withSpan("ObjectCall.invoke", {
					kind: "server",
					attributes: {
						"call.name": request.name,
						"object.kind": kind,
						"object.id": request.objectId,
					},
				}),
			)

		const applyEffect = (request: ApplyEffectRequest): Effect.Effect<ApplyEffectResult> =>
			Effect.gen(function* () {
				yield* markEntry
				yield* remember(request.objectId)
				const result = yield* run(applyReceivedEffect(kind, request))
				if (result._tag === "Applied") return { ...result, seq: yield* answer }
				if (result._tag === "Duplicate") return { ...result, seq: synced.sync.flushedSeq() }
				return result
			}).pipe(
				callDepth.during(request.depth ?? WORKER_CALL_DEPTH),
				Effect.withSpan("ObjectEffects.receive", {
					attributes: {
						"effect.kind": request.kind,
						"object.kind": kind,
						"object.id": request.objectId,
					},
				}),
			)

		/**
		 * A socket opened: mark the user online and broadcast it. The projections go to every org
		 * the user is in, one cross-object call each, so they are delivered in the background
		 * rather than holding the upgrade (the alarm is the backstop).
		 */
		const presenceOpened = (principal: SyncPrincipal, socket: SyncSocket) =>
			presence === undefined
				? Effect.void
				: Effect.flatMap(run(presence.opened(principal.userId, socket)), (changed) =>
						changed ? Effect.asVoid(answer) : Effect.void,
					)

		/** Adopt a sync socket (tests, and `connect` below). */
		const adopt = (socket: SyncSocket, principal: SyncPrincipal) =>
			prepare.pipe(
				Effect.andThen(run(synced.sync.adoptSocket(socket, principal))),
				Effect.tap((decision) =>
					decision === "accepted" ? presenceOpened(principal, socket) : Effect.void,
				),
			)

		/**
		 * A forwarded sync upgrade (workerd): the api Worker verified the token and set the
		 * principal and object id headers.
		 */
		const connect = Effect.fn("SyncDO.connect", { attributes: { "object.kind": kind } })(function* (
			request: Request,
		) {
			yield* markEntry
			const objectId = request.headers.get(OBJECT_ID_HEADER)
			const principal = decodeSyncPrincipal(request.headers.get(PRINCIPAL_HEADER) ?? "")
			if (objectId === null || Option.isNone(principal)) {
				return new Response("Missing sync principal", { status: 400 })
			}
			yield* remember(objectId)
			yield* prepare
			yield* awaitGrantedReader(principal.value.userId)
			return yield* run(synced.sync.upgradeSocket(request, principal.value)).pipe(
				// A refused socket (closed with 4003/4004) must not mark the user online.
				Effect.tap(({ result, socket }) =>
					result === "accepted" ? presenceOpened(principal.value, socket) : Effect.void,
				),
				Effect.map(({ response }) => response),
				Effect.catchTag("SyncAttachmentTooLargeError", () =>
					Effect.succeed(new Response("Principal too large", { status: 400 })),
				),
			)
		}, callDepth.during(WORKER_CALL_DEPTH))

		/** A wake-up (`POST /sync/warm`): the instance being built is all it asks for. */
		const warm = markEntry.pipe(Effect.withSpan("SyncDO.warm", { attributes: { "object.kind": kind } }))

		// A hibernated socket's event wakes the instance too: the next entry is not its first.
		const onMessage = (socket: SyncSocket, message: string | ArrayBuffer) =>
			markEntry.pipe(
				Effect.andThen(run(synced.sync.onMessage(socket, message))),
				// UserObject: a ping keeps the socket's presence session alive, `Presence` updates it.
				Effect.andThen(
					presence === undefined
						? Effect.void
						: Effect.flatMap(run(presence.message(socket, message)), (changed) =>
								changed ? Effect.asVoid(afterCommit) : Effect.void,
							),
				),
				callDepth.during(EVENT_DEPTH),
			)
		const onClose = (socket: SyncSocket) =>
			markEntry.pipe(
				Effect.andThen(synced.sync.onClose(socket)),
				Effect.andThen(
					presence === undefined
						? Effect.void
						: Effect.flatMap(run(presence.closed(socket)), (changed) =>
								changed ? Effect.asVoid(afterCommit) : Effect.void,
							),
				),
				callDepth.during(EVENT_DEPTH),
			)

		/** A tick call's failed exit fails the timer too (so it is logged and backed off). */
		const tickExit = <A>(tick: Effect.Effect<Option.Option<Exit.Exit<A, unknown>>>) =>
			Effect.flatMap(tick, (exit) =>
				Option.isSome(exit) && Exit.isFailure(exit.value)
					? Effect.failCause(exit.value.cause)
					: Effect.succeed(
							Option.flatMap(exit, (value) =>
								Exit.isSuccess(value) ? Option.some(value.value) : Option.none(),
							),
						),
			)

		/**
		 * Each timer runs alone (`runTimer`): one failing never skips the others nor the rearm. The
		 * alarm is rearmed by `synced.alarm`, or by the finalizer when the run stopped before it.
		 */
		const alarm = Effect.gen(function* () {
			yield* markEntry
			let rearmed = false
			yield* Effect.gen(function* () {
				if (kind === "channel") {
					const changed = yield* runTimer("channelTimers", run(runChannelTimers), 0)
					if (changed > 0) yield* afterCommit
				}
				if (presence !== undefined && (yield* runTimer("presence", run(presence.alarm), false))) {
					yield* afterCommit
				}
				// OrgObject: poll the RSS feeds that are due (posts go out through the outbox). The
				// fallback flushes too: a run that failed partway still committed its other feeds' posts.
				if (kind === "org" && (yield* runTimer("rss", run(pollDueRssFeeds), 1)) > 0)
					yield* afterCommit
				// OrgObject: presence copies nobody renewed in time go offline.
				if (kind === "org" && (yield* runTimer("presenceLeases", run(expirePresenceLeases), 0)) > 0) {
					yield* afterCommit
				}
				// CustomersObject: compute, snooze wake-ups and pulls that are due. The bootstrap only
				// flushes: rearming before the tick, with its work still overdue, would arm an alarm a
				// second away that the tick leaves nothing for (an earlier alarm is never pushed back).
				if (kind === "customers") {
					yield* runTimer(
						"customers",
						Effect.flatMap(bootstrap, (ran) => (ran ? run(synced.sync.flush) : Effect.void)).pipe(
							Effect.andThen(tickExit(ownCall(CustomersTickCall, {}))),
						),
						Option.none(),
					)
					yield* afterCommit
				}
				yield* run(synced.alarm)
				rearmed = true
				// OrgObject: the AI panel's steps last, so their waits never hold back the timers above;
				// the commit rearms the alarm for the next step.
				if (kind === "org") {
					const stepped = yield* runTimer(
						"assistant",
						tickExit(ownCall(AssistantTickCall, {})),
						Option.none(),
					)
					if (Option.isSome(stepped) && stepped.value.stepped > 0) yield* afterCommit
					// A data export's next step (`./org/exports.ts`); its commit rearms the alarm for the next.
					const exported = yield* runTimer(
						"exports",
						tickExit(ownCall(OrgExportTickCall, {})),
						Option.none(),
					)
					if (Option.isSome(exported) && exported.value.stepped) yield* afterCommit
					// Last: the outbox and the timers above never wait for it (`synced.alarm` armed the next one).
					const persisted = Effect.tryPromise(async () => options.storage.sync?.())
					yield* runTimer("accessCheck", run(accessCheck.step(persisted)), undefined)
					yield* runTimer(
						"discordServerCheck",
						run(
							discordServerCheck.step(persisted, (payload) =>
								tickExit(ownCall(DiscordServerCheckCall, payload)),
							),
						),
						undefined,
					)
					yield* runTimer("shareCheck", run(shareCheck.step(persisted)), undefined)
					yield* runTimer("memberCheck", run(memberCheck.step(persisted)), undefined)
					yield* runTimer("installationCheck", run(installationCheck.step(persisted)), undefined)
					yield* runTimer("botPermissionCheck", run(botPermissionCheck.step(persisted)), undefined)
					yield* runTimer("readerCheck", run(readerCheck.step(persisted)), undefined)
					// A timer that failed after the rearm keeps the alarm `synced.alarm` armed (an
					// earlier alarm is never pushed back); that wake skips it and arms for its retry.
				}
			}).pipe(Effect.ensuring(Effect.suspend(() => (rearmed ? Effect.void : run(synced.schedule)))))
		}).pipe(
			callDepth.during(EVENT_DEPTH),
			Effect.withSpan("ObjectRpc.alarm", { attributes: { "object.kind": kind } }),
		)

		return {
			kind,
			identity,
			synced,
			run,
			invoke,
			applyEffect,
			call,
			adopt,
			connect,
			warm,
			onMessage,
			onClose,
			alarm,
			afterCommit,
			deliveriesInFlight,
		}
	})

export type ObjectRuntime = Effect.Success<ReturnType<typeof makeObjectRuntime>>
