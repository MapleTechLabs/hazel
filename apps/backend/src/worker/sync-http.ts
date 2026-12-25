/**
 * The api Worker's `/sync/*` routes as a graph of their own, for a cold isolate: a sync socket needs
 * the session lookup, the directory and agent access, not the whole HTTP app (`./http.ts`), whose
 * build it would otherwise wait for. The route, the session lookup, the CORS policy and the failure
 * reporting are the ones the whole graph mounts. The web app's sockets carry an access token, so the
 * auth library, which only a session credential needs, loads with the first of those. `worker.ts` imports this module dynamically.
 */
import { bridgeHandler, forIsolate } from "@hazel/infra/worker-http"
import { workerEnvLayer } from "@hazel/infra/worker-runtime"
import { type Context, Effect, Layer } from "effect"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { CorsLive } from "../lib/cors"
import { ServerFailureReporterLive } from "../lib/error-reporter"
import { AgentAccess } from "../services/agent-access"
import { Directory } from "../services/directory"
import { HazelAuthSettings } from "../services/hazel-auth-settings"
import { HazelSession } from "../services/hazel-session"
import { lazySessionVerifier } from "../services/lazy-session-verifier"
import { directoryBinding, directoryDatabaseLive } from "./platform"
import { makeSyncRoute } from "./sync-route"

/** The sync routes as one request handler, built under the isolate's context (never a request's). */
export const buildSyncApp = (isolate: Context.Context<never>, env: Record<string, unknown>) =>
	forIsolate(isolate)(
		HttpRouter.toHttpEffect(
			makeSyncRoute(env).pipe(
				Layer.provide(CorsLive),
				Layer.provide(ServerFailureReporterLive),
				Layer.provide(HazelSession.layer),
				Layer.provide(lazySessionVerifier),
				Layer.provide(HazelAuthSettings.layer),
				Layer.provide(FetchHttpClient.layer),
				Layer.provide(AgentAccess.layer),
				Layer.provide(Layer.suspend(() => Directory.layerD1(directoryBinding(env)))),
				Layer.provide(directoryDatabaseLive(env)),
				Layer.provide(workerEnvLayer(env)),
			),
		),
	).pipe(Effect.map(bridgeHandler))
