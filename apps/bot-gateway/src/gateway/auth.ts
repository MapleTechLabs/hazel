/**
 * Bot token authentication for the gateway Worker: a lookup of the token's SHA-256 hash in the
 * directory D1 database (where `bots` lives).
 */
import type { D1Database } from "@cloudflare/workers-types"
import { Crypto } from "@hazel/backend-core/crypto"
import { BotRepo } from "@hazel/backend-core/repositories"
import { Database } from "@hazel/db"
import { Effect, Layer, Option } from "effect"
import type { AuthResult } from "./relay.ts"

/** Look a bot up by token in the directory database. */
export const authenticateBotToken = (token: string, directory: D1Database): Effect.Effect<AuthResult> =>
	Effect.gen(function* () {
		const tokenHash = yield* (yield* Crypto).sha256Hex(token)
		const repo = yield* BotRepo
		const bot = yield* repo.findByTokenHash(tokenHash)
		return Option.match(bot, {
			onNone: (): AuthResult => ({ _tag: "Rejected", reason: "Invalid bot token" }),
			onSome: (found): AuthResult => ({
				_tag: "Authenticated",
				botId: found.id,
				botUserId: found.userId,
				botName: found.name,
			}),
		})
	}).pipe(
		Effect.catchTag("DatabaseError", (error) =>
			Effect.succeed<AuthResult>({ _tag: "Unavailable", reason: `bot lookup failed: ${error.type}` }),
		),
		Effect.provide(BotRepo.layer.pipe(Layer.provide(Database.layerD1(directory)))),
		Effect.withSpan("BotGateway.authenticate"),
	)
