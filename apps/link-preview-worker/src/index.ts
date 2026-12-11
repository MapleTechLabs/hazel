import { HttpApiBuilder } from "effect/http-api"
import { HttpRouter, HttpServer } from "effect/http"
import { Layer, Logger } from "effect"
import { LinkPreviewApi } from "./api"
import { makeKVCacheLayer } from "./cache"
import { HttpAppLive, HttpLinkPreviewLive, HttpTweetLive } from "./handle"
import { TwitterApi } from "./services/twitter"

/** The Worker's bindings, as `alchemy.run.ts` declares them. */
interface Env {
	readonly LINK_CACHE: KVNamespace
}

const makeAppLayer = (env: Env) => {
	const ServiceLayers = Layer.mergeAll(makeKVCacheLayer(env.LINK_CACHE), TwitterApi.layer)

	const HandlerLayers = Layer.mergeAll(HttpAppLive, HttpLinkPreviewLive, HttpTweetLive)

	return HttpApiBuilder.layer(LinkPreviewApi).pipe(
		Layer.provide(HandlerLayers),
		// The web app fetches previews straight from the browser; public and cookieless, so any origin.
		Layer.provide(HttpRouter.cors({ allowedMethods: ["GET"], maxAge: 7200 })),
		HttpRouter.provideRequest(ServiceLayers),
		Layer.provide(HttpServer.layerServices),
		Layer.provide(Logger.layer([Logger.consolePretty()])),
	)
}

/**
 * The web handler, built once per isolate: workerd hands every request the same `env`, so the
 * layers (the KV cache, the Twitter client, the router) are shared across requests instead of built
 * and disposed for each one.
 */
let built: { readonly env: Env; readonly handler: (request: Request) => Promise<Response> } | undefined

const handlerFor = (env: Env) => {
	if (built?.env !== env) built = { env, handler: HttpRouter.toWebHandler(makeAppLayer(env)).handler }
	return built.handler
}

export default {
	fetch: (request, env) => handlerFor(env)(request),
} satisfies ExportedHandler<Env>
