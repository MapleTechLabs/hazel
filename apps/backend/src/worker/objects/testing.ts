/**
 * Objects on node SQLite, for tests: every object an in-memory `ObjectRuntime` over
 * `@hazel/sync-do/testing`'s fake storage, wired to each other through `ObjectStubs` (so outbox
 * deliveries really cross objects), one shared directory database, a bot gateway that records
 * what it was sent, and a LiveKit server API that records what it was asked.
 */
import { ViewerGrantWaitMs } from "../../services/channel-viewers"
import type { BotGatewayEnvelope } from "@hazel/domain"
import type { StoreMigration } from "@hazel/db"
import { layerChecked, layerMemory } from "@hazel/db/node"
import type { BotId } from "@hazel/schema"
import { type FakeStorage, makeFakeState, makeFakeStorage, sqliteClientLayer } from "@hazel/sync-do/testing"
import {
	ConfigProvider,
	Context,
	Data,
	Deferred,
	Effect,
	type Exit,
	Layer,
	Option,
	Schema,
	Scope,
} from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { SqlClient } from "effect/sql/SqlClient"
import { Persistence } from "effect/persistence"
import { ApnsClient, type ApnsNotification, type ApnsResult } from "../../services/apns"
import { BotGatewayTransport } from "../../services/bot-gateway-transport"
import { Directory } from "../../services/directory"
import { ObjectStorage } from "../../services/object-storage"
import { HtmlRenderStore, HtmlRenders } from "../../services/html-renders"
import { InviteMailer } from "../../services/invite-mailer"
import { LiveKitRooms } from "../../services/livekit"
import { OrgExportStore } from "../../services/org-exports"
import { ThreadNamer, type ThreadNamingContext } from "../../services/thread-namer"
import {
	Decisions,
	type DecisionsError,
	type DecisionsRequest,
	type NoulAnswers,
} from "../../services/decisions"
import type { ChatSyncInbound } from "../../services/chat-sync/chat-sync-inbound"
import { type ChatSyncCall, makeRecordingChatSyncProviders } from "../../services/chat-sync/testing"
import { makeRpcDispatcher, type RpcDispatcherShape } from "../../rpc/dispatch"
import { objectHandlersLive } from "./handlers"
import type { InvokePrincipal } from "./principal"
import { formatTarget, type ObjectTarget } from "./kinds"
import { type ApplyEffectResult, CurrentEffectSender } from "./effects/registry"
import { ObjectStubs } from "./protocol"
import { makeObjectRuntime, type ObjectRuntime } from "./runtime"

/** A test object made unreachable: what its stub's transport fails with. */
export class ObjectUnreachableError extends Data.TaggedError("ObjectUnreachableError")<{
	readonly target: string
}> {}

/** What workerd answers a call past its depth limit (`TestObjectsOptions.subrequestDepthLimit`). */
export class SubrequestDepthError extends Data.TaggedError("SubrequestDepthError")<{
	readonly message: string
}> {}

/**
 * How workerd counts call depth. An object has one I/O context, and a call it makes is booked on
 * the newest request still open there, whichever request's code makes it (`IoContext::
 * getCurrentIncomingRequest`). So two objects delivering to each other at once push each other's
 * depth up, though no delivery waits on another.
 */
const makeDepthModel = (limit: number) => {
	interface Incoming {
		readonly depth: number
		handled: boolean
	}
	/** Each object's open requests, newest first. */
	const open = new Map<string, Array<Incoming>>()
	const refused: Array<string> = []
	return {
		refused,
		/** The depth a call `from` makes now arrives with. */
		callFrom: (from: string, label: string) =>
			Effect.suspend(() => {
				const depth = (open.get(from)?.[0]?.depth ?? 0) + 1
				if (depth <= limit) return Effect.succeed(depth)
				refused.push(label)
				return Effect.fail(new SubrequestDepthError({ message: "Subrequest depth limit exceeded." }))
			}),
		/** Run an object's handler as a request that arrived at `depth`. */
		incoming: <A, E>(object: string, depth: number, handler: Effect.Effect<A, E>) =>
			Effect.suspend(() => {
				const request: Incoming = { depth, handled: false }
				// A newer request takes over the background work of those already answered.
				open.set(object, [request, ...(open.get(object) ?? []).filter((other) => !other.handled)])
				return Effect.ensuring(
					handler,
					Effect.sync(() => {
						request.handled = true
						// Answered while a newer one is open: gone. Otherwise it stays for its background work.
						const requests = open.get(object) ?? []
						if (requests[0] !== request) {
							open.set(
								object,
								requests.filter((other) => other !== request),
							)
						}
					}),
				)
			}),
	}
}

/** Config the app services read while they build; values are inert placeholders. */
const TEST_CONFIG = {
	S3_BUCKET: "test",
	S3_ENDPOINT: "http://localhost:9000",
	S3_ACCESS_KEY_ID: "test",
	S3_SECRET_ACCESS_KEY: "test",
	// 32 bytes, base64 (AES-256).
	INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
	API_BASE_URL: "http://localhost:3003",
	FRONTEND_URL: "http://localhost:3100",
	IS_DEV: "true",
	// LiveKit's keys (`voice.join`, and removing someone from a call).
	LIVEKIT_URL: "wss://livekit.test",
	LIVEKIT_API_KEY: "lk-key",
	LIVEKIT_API_SECRET: "lk-secret",
	GITHUB_APP_PRIVATE_KEY: "test",
	GITHUB_APP_SLUG: "test",
	GITHUB_APP_ID: "test",
}

/** A request the objects sent LiveKit's server API. */
const decodeJsonRecord = Schema.decodeSync(
	Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
)

export interface LiveKitRequest {
	readonly url: string
	/** The `Authorization` header: `Bearer <server token>`. */
	readonly authorization: string
	readonly body: Record<string, unknown>
}

export type TestObject = ObjectRuntime & {
	readonly storage: FakeStorage
	readonly state: ReturnType<typeof makeFakeState>
}

export interface TestObjects {
	/** The object for `target`, created (and migrated) on first use. */
	readonly get: (target: ObjectTarget) => Effect.Effect<TestObject>
	/**
	 * Evicts `target` and wakes it: a new in-memory instance over the storage it already has, as
	 * workerd builds one for the first request after an eviction.
	 */
	readonly reactivate: (target: ObjectTarget) => Effect.Effect<TestObject>
	readonly directory: Context.Context<Directory>
	/** The directory database's own client, for a test's setup and checks in raw SQL. */
	readonly directorySql: SqlClient
	/** Envelopes appended to each bot's gateway. */
	readonly published: Array<{
		readonly botId: BotId
		readonly envelope: BotGatewayEnvelope
		/** The region session it was published to; `null` for the default. */
		readonly region: string | null
	}>
	/** `applyEffect` calls that crossed objects, as `target kind key`. */
	readonly deliveries: Array<string>
	/** Make deliveries to `target` fail (outbox retry), or succeed again. */
	readonly setUnreachable: (target: ObjectTarget, unreachable: boolean) => void
	/** Deliveries refused for their depth (`subrequestDepthLimit`), as `target kind`. */
	readonly depthRefused: ReadonlyArray<string>
	/**
	 * Hold deliveries to `target` until `release`; `reached` completes when one is waiting (a
	 * drain that can't finish, as a slow object would make it).
	 */
	readonly hold: (target: ObjectTarget) => {
		readonly reached: Effect.Effect<void>
		readonly release: Effect.Effect<void>
	}
	/** The stubs the objects reach each other through (for callers outside the objects). */
	readonly stubs: Context.Service.Shape<typeof ObjectStubs>
	/** Provider calls chat-sync deliveries made (`chatSync.outbound`), in order. */
	readonly chatSyncCalls: Array<ChatSyncCall>
	/** External channels new chat-sync links prepared (`chatSync.prepareLink`). */
	readonly chatSyncPrepared: Array<string>
	/** Each external channel's past messages, oldest first, for `chatSync.importHistory`. */
	readonly chatSyncHistory: Map<string, ReadonlyArray<ChatSyncInbound>>
	/** External channels outside their connection's workspace (`prepareLink` refuses them). */
	readonly chatSyncForeign: Set<string>
	/** What a chat-sync provider's `downloadAttachment` answers per URL (a status fails it). */
	readonly chatSyncAttachmentFiles: Map<
		string,
		{ readonly bytes: Uint8Array<ArrayBuffer>; readonly contentType: string } | number
	>
	/** Make provider calls fail with `status` (retryable for 429/5xx), or succeed again (undefined). */
	readonly setChatSyncFailure: (status: number | undefined) => void
	/** Make every provider call die (a defect, not a typed failure) until cleared. */
	readonly setChatSyncDefect: (value: boolean) => void
	/** What `ThreadNamer` was asked to name, in order. */
	readonly namingRequests: Array<ThreadNamingContext>
	/** The name `ThreadNamer` answers (default `"Generated name"`). */
	readonly setThreadName: (name: string) => void
	/** What the decision model (`Decisions`) was asked, in order. */
	readonly decisionRequests: Array<DecisionsRequest>
	/** The decision model's answers; unset (the default), it is not configured and answers nothing. */
	readonly setDecisions: (
		answer: ((request: DecisionsRequest) => Effect.Effect<NoulAnswers, DecisionsError>) | undefined,
	) => void
	/** The HTML render pages (`HtmlRenderStore`), by key. */
	readonly bucket: Map<string, string>
	/** The organization export files (`OrgExportStore`), by key. */
	readonly exportFiles: Map<string, string>
	/** The uploads bucket (`ObjectStorage`), by key. */
	readonly uploadFiles: Map<string, { readonly bytes: Uint8Array; readonly contentType: string }>
	/** What the objects sent APNs, in order. */
	readonly pushes: Array<ApnsNotification>
	/** APNs's answer to the next pushes (default 200), or one per push. */
	readonly setApnsResult: (result: ApnsResult | ((notification: ApnsNotification) => ApnsResult)) => void
	/** What the objects asked LiveKit's server API, in order. */
	readonly liveKitRequests: Array<LiveKitRequest>
	/** LiveKit's answer to the next requests (default: 200 `{}`). */
	readonly setLiveKitAnswer: (answer: (request: LiveKitRequest) => Response) => void

	/** Run `tag` (decoded payload) on the directory path, as the api Worker does for D1 methods. */
	readonly invokeDirectory: (
		tag: string,
		payload: unknown,
		principal: InvokePrincipal,
	) => Effect.Effect<Exit.Exit<unknown, unknown>>
}

export interface TestObjectsOptions {
	/** `ViewerGrantWaitMs` in every object (default 0: a non-viewer is refused at once). */
	readonly viewerGrantWaitMs?: number
	/** Each kind's migrations, in place of its store's (`storeMigrations`). */
	readonly migrations?: Partial<Record<ObjectTarget["kind"], ReadonlyArray<StoreMigration>>>
	/** APNs configured (default true): the fake records pushes. */
	readonly apns?: boolean
	/** LiveKit configured (default true): its server API calls are recorded. */
	readonly liveKit?: boolean
	/** Refuse deliveries deeper than this, counted as workerd does (its limit is 16; default: none). */
	readonly subrequestDepthLimit?: number
}

export const makeTestObjectsWith = (options: TestObjectsOptions = {}) =>
	Effect.gen(function* () {
		const scope = yield* Scope.Scope
		const directoryDatabase = yield* Layer.build(layerMemory)
		const directory = yield* Layer.build(
			Directory.layerDatabase.pipe(Layer.provide(Layer.succeedContext(directoryDatabase))),
		)
		const published: TestObjects["published"] = []
		const deliveries: Array<string> = []
		const unreachable = new Set<string>()
		const depths = makeDepthModel(options.subrequestDepthLimit ?? Number.POSITIVE_INFINITY)
		const held = new Map<string, { reached: Deferred.Deferred<void>; gate: Deferred.Deferred<void> }>()
		const objects = new Map<string, TestObject>()
		const namingRequests: Array<ThreadNamingContext> = []
		let threadName = "Generated name"
		const decisionRequests: Array<DecisionsRequest> = []
		let decide: ((request: DecisionsRequest) => Effect.Effect<NoulAnswers, DecisionsError>) | undefined

		const transport = Layer.succeed(
			BotGatewayTransport,
			BotGatewayTransport.of({
				append: (botId, envelope, region) =>
					Effect.sync(() => void published.push({ botId, envelope, region: region ?? null })),
			}),
		)

		/**
		 * Wait until no object has deliveries running that it started after answering (`answer` in
		 * `./runtime.ts`), so a test sees a call's whole outcome. Skipped while a target is held:
		 * those tests watch what happens before the held delivery lands.
		 */
		const settle: Effect.Effect<void> = Effect.suspend(() => {
			if (held.size > 0) return Effect.void
			const all = [...objects.values()]
			return Effect.forEach(all, (object) => object.deliveriesInFlight).pipe(
				Effect.flatMap((counts) =>
					// An object a delivery created meanwhile is not in `all`: look again.
					counts.some((count) => count > 0) || objects.size !== all.length
						? Effect.andThen(Effect.yieldNow, settle)
						: Effect.void,
				),
			)
		})
		const settled = <A, E>(effect: Effect.Effect<A, E>) => Effect.tap(effect, () => settle)

		/** A DO call starts from a clean context, as a real one (another isolate) would. */
		const isolated = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> =>
			effect.pipe(Effect.updateContext(() => Context.empty())) as Effect.Effect<A, E>

		const stubs: Context.Service.Shape<typeof ObjectStubs> = {
			get: (target) => ({
				invoke: (request) =>
					settled(isolated(Effect.flatMap(get(target), (object) => object.invoke(request)))),
				call: (request) =>
					Effect.gen(function* () {
						const made = isolated(
							Effect.flatMap(get(target), (object) => object.call(structuredClone(request))),
						)
						const sender = Option.getOrUndefined(yield* Effect.serviceOption(CurrentEffectSender))
						if (request.depth === undefined || sender === undefined || sender.kind === "worker")
							return yield* settled(made)
						if (unreachable.has(formatTarget(target)))
							return yield* new ObjectUnreachableError({ target: formatTarget(target) })
						const arrivedAt = yield* depths.callFrom(
							formatTarget(sender),
							`${formatTarget(target)} ${request.name}`,
						)
						return yield* depths.incoming(formatTarget(target), arrivedAt, made)
					}).pipe(Effect.map((response) => structuredClone(response))),
				// Point-in-time recovery is workerd's (`ctx.storage`): the fake storage has none.
				bookmark: () => Effect.die("Point-in-time recovery is not available on test objects"),
				reset: () => Effect.die("Test objects cannot be reset"),
				applyEffect: (request) =>
					Effect.suspend(
						(): Effect.Effect<
							ApplyEffectResult,
							ObjectUnreachableError | SubrequestDepthError
						> => {
							if (unreachable.has(formatTarget(target))) {
								return Effect.fail(
									new ObjectUnreachableError({ target: formatTarget(target) }),
								)
							}
							const hold = held.get(formatTarget(target))
							const wait =
								hold === undefined
									? Effect.void
									: Effect.andThen(
											Deferred.succeed(hold.reached, undefined),
											Deferred.await(hold.gate),
										)
							const { sender } = request
							const depth =
								sender.kind === "worker"
									? Effect.succeed(1)
									: depths.callFrom(
											formatTarget(sender),
											`${formatTarget(target)} ${request.kind}`,
										)
							return wait.pipe(
								Effect.andThen(depth),
								Effect.tap(() =>
									Effect.sync(() =>
										deliveries.push(
											`${formatTarget(target)} ${request.kind} ${request.key}`,
										),
									),
								),
								Effect.flatMap((arrivedAt) =>
									isolated(
										Effect.flatMap(get(target), (object) =>
											depths.incoming(
												formatTarget(target),
												arrivedAt,
												object.applyEffect(request),
											),
										),
									),
								),
								// From the Worker (a route, the directory path) it is a test's own call;
								// between objects it runs inside a delivery that must not wait on itself.
								(applied) => (request.sender.kind === "worker" ? settled(applied) : applied),
							)
						},
					),
			}),
		}

		const threadNamer = Layer.succeed(
			ThreadNamer,
			ThreadNamer.of({
				name: (context) =>
					Effect.sync(() => {
						namingRequests.push(context)
						return Option.some(threadName)
					}),
			}),
		)

		const decisions = Layer.succeed(
			Decisions,
			Decisions.of({
				ask: (request) =>
					Effect.suspend(() => {
						if (decide === undefined) return Effect.succeed(Option.none<NoulAnswers>())
						decisionRequests.push(request)
						return Effect.asSome(decide(request))
					}),
			}),
		)

		const chatSync = makeRecordingChatSyncProviders({ attachmentPublicUrlBase: "https://files.test" })
		// The real service over an in-memory bucket.
		const bucket = new Map<string, string>()
		const htmlRenderStore = Layer.succeed(HtmlRenderStore, {
			put: (key, html) => Effect.sync(() => void bucket.set(key, html)),
			getText: (key) => Effect.sync(() => Option.fromNullishOr(bucket.get(key))),
			remove: (key) => Effect.sync(() => void bucket.delete(key)),
		})
		const htmlRenders = HtmlRenders.layer.pipe(
			Layer.provide(htmlRenderStore),
			Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(TEST_CONFIG))),
			Layer.orDie,
		)
		const exportFiles = new Map<string, string>()
		const uploadFiles = new Map<string, { readonly bytes: Uint8Array; readonly contentType: string }>()
		const pushes: Array<ApnsNotification> = []
		let apnsResult: ApnsResult | ((notification: ApnsNotification) => ApnsResult) = {
			status: 200,
			reason: null,
		}
		const apns = Layer.succeed(ApnsClient, {
			enabled: options.apns ?? true,
			send: (notification) =>
				Effect.sync(() => {
					pushes.push(structuredClone(notification))
					return typeof apnsResult === "function" ? apnsResult(notification) : apnsResult
				}),
		})
		// The real service, signing with the test keys, over an HTTP client that records.
		const liveKitRequests: Array<LiveKitRequest> = []
		let liveKitAnswer: (request: LiveKitRequest) => Response = () => Response.json({})
		const {
			LIVEKIT_URL: _url,
			LIVEKIT_API_KEY: _key,
			LIVEKIT_API_SECRET: _secret,
			...noLiveKit
		} = TEST_CONFIG
		const liveKitRooms = LiveKitRooms.layer.pipe(
			Layer.provide(
				Layer.succeed(
					HttpClient.HttpClient,
					HttpClient.make((sent, url) =>
						Effect.sync(() => {
							const request: LiveKitRequest = {
								url: url.toString(),
								authorization: sent.headers["authorization"] ?? "",
								body:
									sent.body._tag === "Uint8Array"
										? decodeJsonRecord(new TextDecoder().decode(sent.body.body))
										: {},
							}
							liveKitRequests.push(request)
							return HttpClientResponse.fromWeb(sent, liveKitAnswer(request))
						}),
					),
				),
			),
			Layer.provide(
				ConfigProvider.layer(
					ConfigProvider.fromUnknown((options.liveKit ?? true) ? TEST_CONFIG : noLiveKit),
				),
			),
		)
		const platform = Layer.mergeAll(
			apns,
			liveKitRooms,
			Layer.succeedContext(directory),
			Layer.succeed(ObjectStubs, stubs),
			transport,
			threadNamer,
			decisions,
			chatSync.layer,
			htmlRenders,
			ObjectStorage.layerMemory(uploadFiles),
			Layer.succeed(ViewerGrantWaitMs, options.viewerGrantWaitMs ?? 0),
		)

		const appPlatform = Layer.mergeAll(
			Persistence.layerMemory,
			htmlRenderStore,
			OrgExportStore.layerMemory(exportFiles),
			// Logs links (IS_DEV) instead of sending.
			InviteMailer.layerLog.pipe(
				Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(TEST_CONFIG))),
			),
			ConfigProvider.layer(ConfigProvider.fromUnknown(TEST_CONFIG)),
		)

		const create = (
			target: ObjectTarget,
			storage: FakeStorage = makeFakeStorage(),
			state: ReturnType<typeof makeFakeState> = makeFakeState(),
		) => {
			return makeObjectRuntime({
				kind: target.kind,
				storage,
				state,
				sql: layerChecked(sqliteClientLayer(storage)),
				handlers: objectHandlersLive.pipe(Layer.provide(appPlatform), Layer.orDie),
				platform,
				...(options.migrations?.[target.kind] === undefined
					? {}
					: { migrations: options.migrations[target.kind] }),
			}).pipe(
				Effect.map((object): TestObject => ({
					...object,
					invoke: (request) =>
						settled(depths.incoming(formatTarget(target), 1, object.invoke(request))),
					// One with a depth is made inside a delivery, which must not wait on itself.
					call: (request) =>
						request.depth === undefined
							? settled(depths.incoming(formatTarget(target), 1, object.call(request)))
							: object.call(request),
					// An alarm is an event of its own: nothing called it.
					alarm: depths.incoming(formatTarget(target), 0, object.alarm),
					storage,
					state,
				})),
				Effect.provideService(Scope.Scope, scope),
			)
		}

		// One creation per target: concurrent first deliveries (a commit's drain and the alarm) must
		// share an instance, or one of them writes to a copy that is then dropped.
		const creating = new Map<string, Deferred.Deferred<TestObject>>()
		const get = (target: ObjectTarget): Effect.Effect<TestObject> =>
			Effect.suspend(() => {
				const key = formatTarget(target)
				const existing = objects.get(key)
				if (existing !== undefined) return Effect.succeed(existing)
				const pending = creating.get(key)
				if (pending !== undefined) return Deferred.await(pending)
				const created = Deferred.makeUnsafe<TestObject>()
				creating.set(key, created)
				return create(target).pipe(
					Effect.tap((object) => Effect.sync(() => objects.set(key, object))),
					Effect.onExit((exit) =>
						Effect.andThen(
							Effect.sync(() => creating.delete(key)),
							Deferred.done(created, exit),
						),
					),
				)
			})

		const reactivate = (target: ObjectTarget): Effect.Effect<TestObject> =>
			Effect.flatMap(get(target), (evicted) =>
				create(target, evicted.storage, evicted.state).pipe(
					Effect.tap((object) => Effect.sync(() => objects.set(formatTarget(target), object))),
				),
			)

		/** The api Worker's directory path: the handlers in process over the directory database. */
		let directoryDispatcher: RpcDispatcherShape | undefined
		const directoryPath = Effect.suspend(() =>
			directoryDispatcher !== undefined
				? Effect.succeed(directoryDispatcher)
				: Layer.build(
						objectHandlersLive.pipe(
							Layer.provide(appPlatform),
							Layer.provide(platform),
							Layer.provide(Layer.succeedContext(directoryDatabase)),
							Layer.orDie,
						),
					).pipe(
						Effect.flatMap((handlers) => makeRpcDispatcher.pipe(Effect.provideContext(handlers))),
						Effect.tap((dispatcher) =>
							Effect.sync(() => void (directoryDispatcher = dispatcher)),
						),
						Effect.provideService(Scope.Scope, scope),
					),
		)

		return {
			get,
			reactivate,
			bucket,
			exportFiles,
			uploadFiles,
			pushes,
			setApnsResult: (result) => {
				apnsResult = result
			},
			liveKitRequests,
			setLiveKitAnswer: (answer) => {
				liveKitAnswer = answer
			},
			invokeDirectory: (tag, payload, principal) =>
				isolated(
					Effect.flatMap(directoryPath, (dispatcher) =>
						dispatcher.dispatch(tag, payload, principal),
					),
				),
			directory,
			directorySql: Context.get(directoryDatabase, SqlClient),
			published,
			deliveries,
			depthRefused: depths.refused,
			setUnreachable: (target, value) => {
				if (value) unreachable.add(formatTarget(target))
				else unreachable.delete(formatTarget(target))
			},
			hold: (target) => {
				const entry = { reached: Deferred.makeUnsafe<void>(), gate: Deferred.makeUnsafe<void>() }
				held.set(formatTarget(target), entry)
				return {
					reached: Deferred.await(entry.reached),
					release: Effect.andThen(
						Effect.sync(() => held.delete(formatTarget(target))),
						Deferred.succeed(entry.gate, undefined),
					).pipe(Effect.asVoid),
				}
			},
			stubs,
			chatSyncCalls: chatSync.calls,
			chatSyncPrepared: chatSync.prepared,
			chatSyncHistory: chatSync.history,
			chatSyncForeign: chatSync.foreign,
			chatSyncAttachmentFiles: chatSync.attachmentFiles,
			setChatSyncFailure: (status) => {
				chatSync.control.fail = status
			},
			setChatSyncDefect: (value) => {
				chatSync.control.defect = value
			},
			namingRequests,
			setThreadName: (name) => {
				threadName = name
			},
			decisionRequests,
			setDecisions: (answer) => {
				decide = answer
			},
		} satisfies TestObjects
	})

/** Objects over the stores' own migrations. */
export const makeTestObjects = makeTestObjectsWith()
