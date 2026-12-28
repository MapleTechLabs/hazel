/** The public bot API over the test objects, for the tests of a bot that runs outside Hazel. */
import { NodeHttpPlatform, NodeServices } from "@effect/platform-node"
import { BotRepo } from "@hazel/backend-core"
import { Database } from "@hazel/db"
import { CurrentUser } from "@hazel/domain"
import { BotCommandsApiGroup, BotsApiGroup, MessagesApiGroup } from "@hazel/domain/http"
import { Context, Effect, Layer } from "effect"
import { Etag, HttpRouter } from "effect/http"
import { HttpApi, HttpApiBuilder } from "effect/http-api"
import { BotGatewayService } from "../services/bot-gateway-service"
import { Directory } from "../services/directory"
import { RateLimiterAllowAll } from "../services/rate-limiter"
import { ObjectStubs } from "../worker/objects/protocol"
import type { TestObjects } from "../worker/objects/testing"
import { HttpApiV1BotsLive } from "./api-v1/bots.http"
import { HttpMessagesApiLive } from "./api-v1/messages.http"
import { HttpBotCommandsLive } from "./bot-commands.http"

/** The API over `objects`, authenticated as the bot holding `token`. */
export const botHttp = (objects: Pick<TestObjects, "directory" | "stubs">, token: string) =>
	Effect.gen(function* () {
		const directory = Context.get(objects.directory, Directory)
		const routes = Layer.mergeAll(HttpMessagesApiLive, HttpApiV1BotsLive, HttpBotCommandsLive).pipe(
			Layer.provideMerge(BotRepo.layer),
			Layer.provideMerge(Layer.succeed(Database.Database, directory.db)),
			Layer.provideMerge(Layer.succeedContext(objects.directory)),
			Layer.provideMerge(Layer.succeed(ObjectStubs, objects.stubs)),
			Layer.provideMerge(RateLimiterAllowAll),
			// Only a user's own requests (running a command) reach these two.
			Layer.provideMerge(Layer.succeed(BotGatewayService, {} as never)),
			Layer.provideMerge(Layer.succeed(CurrentUser.Authorization, {} as never)),
		)
		const app = HttpApiBuilder.layer(
			HttpApi.make("HazelApp").add(MessagesApiGroup).add(BotsApiGroup).add(BotCommandsApiGroup),
		).pipe(
			Layer.provideMerge(routes),
			Layer.provideMerge(HttpRouter.layer),
			Layer.provideMerge(Etag.layer),
			Layer.provideMerge(NodeServices.layer),
			Layer.provideMerge(NodeHttpPlatform.layer),
		)
		const { handler, dispose } = HttpRouter.toWebHandler(app as never, { disableLogger: true })
		yield* Effect.addFinalizer(() => Effect.promise(() => dispose()))
		const request = (path: string, init: RequestInit = {}) =>
			Effect.promise(() =>
				handler(
					new Request(`http://localhost${path}`, {
						...init,
						headers: {
							authorization: `Bearer ${token}`,
							"content-type": "application/json",
						},
					}),
					Context.empty() as Context.Context<any>,
				),
			)
		const json = (response: Response) =>
			Effect.promise(async () => {
				if (response.status !== 200) {
					throw new Error(`${response.status} ${response.url}: ${await response.text()}`)
				}
				return (await response.json()) as any
			})
		return { request, json }
	})
