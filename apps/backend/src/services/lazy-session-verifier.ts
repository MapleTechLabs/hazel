/**
 * `SessionVerifier` for a graph that rarely sees a session credential: the auth library is loaded, and
 * its services built (a D1 read to validate the storage), by the first credential to verify, not
 * with the graph. The services are the ones the whole app uses (`HazelAuthServicesLive`).
 */
import { cachedRecoverable } from "@hazel/infra/cached-recoverable"
import { forIsolate, isolateContext } from "@hazel/infra/worker-http"
import { Context, Effect, Layer, Option } from "effect"
import type { HttpClient } from "effect/http"
import type { SqlClient } from "effect/sql"
import { HazelAuthSettings, SessionStoreUnavailable, SessionVerifier } from "./hazel-auth-settings"

export const lazySessionVerifier = Layer.unwrap(
	Effect.map(Effect.service(HazelAuthSettings), (settings) =>
		Option.isNone(settings)
			? Layer.empty
			: Layer.effect(
					SessionVerifier,
					Effect.gen(function* () {
						const context = yield* Effect.context<
							HazelAuthSettings | HttpClient.HttpClient | SqlClient.SqlClient
						>()
						const verifier = yield* cachedRecoverable(
							Effect.tryPromise(() => import("./hazel-auth")).pipe(
								Effect.flatMap(({ HazelAuthInstance, HazelAuthServicesLive }) =>
									// Under the graph's context, never the request's: later requests use it too.
									forIsolate(isolateContext(context))(
										Layer.build(
											HazelAuthServicesLive.pipe(
												Layer.provide(HazelAuthInstance.layerSettings),
												Layer.provide(Layer.succeedContext(context)),
											),
										),
									),
								),
								// Empty only without settings, which this branch has.
								Effect.map((services) =>
									Context.getUnsafe(
										services as Context.Context<SessionVerifier>,
										SessionVerifier,
									),
								),
								// Not the credential's fault; the next one tries again.
								Effect.tapError((error) =>
									Effect.logError("Session store could not be loaded", error),
								),
								Effect.mapError((cause) => new SessionStoreUnavailable({ cause })),
							),
						)
						return {
							verifySession: (credential) =>
								Effect.flatMap(verifier, (auth) => auth.verifySession(credential)),
						}
					}),
				),
	),
)
