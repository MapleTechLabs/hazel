/**
 * The signed-in user and organization the root last mounted with, per install, so a cold start
 * mounts the shell straight from the local cache instead of waiting on `user.me` and the sync
 * (`./entry.ts`). The server still confirms it right after; a sign-out forgets it.
 */
import { KeyValue } from "@hazel/client-data/platform"
import { CurrentUser } from "@hazel/domain"
import { OrganizationId } from "@hazel/schema"
import { Effect, Option, Schema } from "effect"
import { appShell } from "./shell"

const LastSession = Schema.Struct({ me: CurrentUser.Schema, organizationId: OrganizationId })
export type LastSession = typeof LastSession.Type

const Json = Schema.fromJsonString(LastSession)
const decode = Schema.decodeUnknownOption(Json)
const encode = Schema.encodeSync(Json)

/** One record per install: another install's user never starts this one. */
const keyOf = () => `hazel.lastSession.v1:${appShell().server.api}`

/** The remembered session, if one was stored and still decodes. */
export const readLastSession: Effect.Effect<Option.Option<LastSession>, never, KeyValue> = Effect.map(
	Effect.service(KeyValue),
	(kv) => Option.flatMap(Option.fromNullishOr(kv.get(keyOf())), (json) => decode(json)),
)

/** Saves `session` right away, for a caller that must do it in the same synchronous step as a check. */
export const saveLastSession = (kv: KeyValue["Service"], session: LastSession): void =>
	kv.set(keyOf(), encode(session))

export const forgetLastSession: Effect.Effect<void, never, KeyValue> = Effect.map(
	Effect.service(KeyValue),
	(kv) => kv.remove(keyOf()),
)
