/**
 * Cross-object side effects (`infra/durable-object-sync-plan.md` §4), typed.
 *
 * An effect kind names what happens at the target and the schema of its payload. A handler
 * `enqueueEffect`s one inside its transaction; the outbox row commits (or rolls back) with the
 * write, the object delivers it right after the commit, and the alarm retries with backoff. The
 * receiver runs it once per outbox row id (`withInbox`).
 *
 * Kinds live one module per receiving side (`channel-effects.ts`, `org-effects.ts`,
 * `user-effects.ts`, `directory-effects.ts`, `bot-gateway-effects.ts`, `voice-effects.ts`). To add one:
 *
 *   1. `defineEffect("channel.somethingHappened", "channel", PayloadSchema)` in the receiver's module.
 *   2. Add a receiver for it to that module's handler map (`satisfies EffectReceivers<...>`).
 *   3. `yield* enqueueEffect(ChannelEffects.somethingHappened, channelTarget(id), payload)` in the
 *      sending handler, inside its `db.transaction`.
 */
import { Database, type DatabaseError } from "@hazel/db"
import type { OrganizationId } from "@hazel/schema"
import { enqueue } from "@hazel/sync-do"
import { Clock, Context, Effect, Schema } from "effect"
import type { SqlClient } from "effect/sql/SqlClient"
import type { ObjectKind } from "../kinds"

/**
 * Where an effect is applied: an object, the directory (D1), the bot gateway, `ai` (a model
 * call made by the sending object itself, `ai-effects.ts`), `chat-sync` (a provider API call
 * made by the sending `ChannelObject`, `services/chat-sync/chat-sync-outbound.ts`), `storage`
 * (HTML render bucket cleanup by the sender, `storage-effects.ts`), `voice` (a LiveKit server
 * API call made by the sending `ChannelObject`, `voice-effects.ts`), or `push` (an APNs request
 * made by the sending `UserObject`, `../user/push.ts`; its id only names its own outbox queue).
 */
export type EffectTargetKind =
	| ObjectKind
	| "directory"
	| "bot-gateway"
	| "ai"
	| "chat-sync"
	| "storage"
	| "voice"
	| "push"

export interface EffectKind<Name extends string, Target extends EffectTargetKind, S extends Schema.Top> {
	readonly name: Name
	readonly target: Target
	readonly payload: S
}

export type AnyEffectKind = EffectKind<string, EffectTargetKind, Schema.Codec<any, any, never, never>>

export const defineEffect = <
	const Name extends string,
	const Target extends EffectTargetKind,
	S extends Schema.Codec<any, any, never, never>,
>(
	name: Name,
	target: Target,
	payload: S,
): EffectKind<Name, Target, S> => ({ name, target, payload })

/** An effect's target as the outbox row stores it: `channel:<id>`, `directory`, `bot-gateway`. */
export type EffectTarget<Target extends EffectTargetKind> = Target extends ObjectKind | "push"
	? { readonly kind: Target; readonly id: string }
	: { readonly kind: Target }

export const formatEffectTarget = (target: { readonly kind: EffectTargetKind; readonly id?: string }) =>
	target.id === undefined ? target.kind : `${target.kind}:${target.id}`

export const parseEffectTarget = (
	value: string,
): { readonly kind: EffectTargetKind; readonly id?: string } | undefined => {
	if (
		value === "directory" ||
		value === "bot-gateway" ||
		value === "ai" ||
		value === "chat-sync" ||
		value === "storage" ||
		value === "voice"
	) {
		return { kind: value }
	}
	const separator = value.indexOf(":")
	if (separator === -1) return undefined
	const kind = value.slice(0, separator)
	const id = value.slice(separator + 1)
	if (kind !== "org" && kind !== "channel" && kind !== "user" && kind !== "customers" && kind !== "push") {
		return undefined
	}
	return id.length > 0 ? { kind, id } : undefined
}

/**
 * Write the effect to the outbox; joins the caller's transaction. Returns the row id, which is
 * also the receiver's inbox key. Pass `id` for an idempotency key of your own, `delayMs` to leave
 * it to the alarm (the write's own drain, which the RPC answer waits for, skips it).
 */
export const enqueueEffect = <Name extends string, Target extends EffectTargetKind, S extends Schema.Top>(
	kind: EffectKind<Name, Target, S & Schema.Codec<S["Type"], S["Encoded"], never, never>>,
	target: EffectTarget<Target>,
	payload: S["Type"],
	options?: { readonly id?: string; readonly delayMs?: number },
): Effect.Effect<string, DatabaseError | Schema.SchemaError, SqlClient> =>
	Effect.gen(function* () {
		const encoded = yield* Schema.encodeEffect(kind.payload)(payload)
		const delayMs = options?.delayMs
		return yield* enqueue({
			...(options?.id === undefined ? {} : { id: options.id }),
			...(delayMs === undefined ? {} : { notBefore: (yield* Clock.currentTimeMillis) + delayMs }),
			target: formatEffectTarget(target as { kind: EffectTargetKind; id?: string }),
			kind: kind.name,
			payload: encoded,
		}).pipe(Effect.mapError(Database.toDatabaseError))
	}).pipe(Effect.withSpan("ObjectEffects.enqueue", { attributes: { "effect.kind": kind.name } }))

/** A receiver: applies one decoded payload inside the receiving object's transaction. */
export type EffectReceiver<K extends AnyEffectKind, R> = (
	payload: K["payload"]["Type"],
) => Effect.Effect<void, unknown, R>

/** A module's receivers, keyed by effect name. */
export type EffectReceivers<Kinds extends Record<string, AnyEffectKind>, R> = {
	readonly [K in keyof Kinds as Kinds[K]["name"]]: EffectReceiver<Kinds[K], R>
}

/**
 * Who sent an effect: the delivering object (its own kind and stored id, never anything from the
 * payload), or the api Worker itself (`worker`: routes and the directory path). DO RPC is only
 * reachable from this Worker's own code, so receivers may trust it.
 */
export type EffectSender = { readonly kind: ObjectKind; readonly id: string } | { readonly kind: "worker" }

export const WORKER_SENDER: EffectSender = { kind: "worker" }

/** The sender of the effect being applied: provided to receivers (and to sender-side effects). */
export class CurrentEffectSender extends Context.Service<CurrentEffectSender, EffectSender>()(
	"@hazel/backend/CurrentEffectSender",
) {}

/** A receiver refused the effect's sender: never retried (the outbox marks the row dead). */
export class EffectSenderRefusedError extends Schema.TaggedError<
	EffectSenderRefusedError,
	{ readonly brand: unique symbol }
>()("EffectSenderRefusedError", { kind: Schema.String, message: Schema.String }) {}

/** Fail unless the current sender is the `OrgObject` of `organizationId`. */
export const requireOrgSender = (kind: string, organizationId: OrganizationId) =>
	Effect.flatMap(CurrentEffectSender, (sender) =>
		isOrgSender(sender, organizationId)
			? Effect.void
			: Effect.fail(
					new EffectSenderRefusedError({
						kind,
						message: `${kind} for org ${organizationId} sent by ${sender.kind}${"id" in sender ? `:${sender.id}` : ""}`,
					}),
				),
	)

/** True when `sender` is the `OrgObject` of `organizationId`. */
export const isOrgSender = (sender: EffectSender, organizationId: OrganizationId) =>
	sender.kind === "org" && sender.id === organizationId

/** What `applyEffect` sends to the receiving object. */
export interface ApplyEffectRequest {
	/** The receiving object's id (its DO name), so a fresh object learns it. */
	readonly objectId: string
	readonly kind: string
	readonly payload: unknown
	/** The outbox row id: the inbox key. */
	readonly key: string
	/** Set by the delivering side from its own identity (`deliverOutboxRow`, `applyNow`). */
	readonly sender: EffectSender
	/** How deep in a chain of calls it arrives (`../call-depth.ts`); absent: from the api Worker. */
	readonly depth?: number
}

export type ApplyEffectResult =
	/** `seq`: the receiver's flushed write position, for a caller that hands out a transactionId. */
	| { readonly _tag: "Applied"; readonly seq?: number }
	| { readonly _tag: "Duplicate"; readonly seq?: number }
	/** The receiver refused it; `retryable: false` marks the outbox row dead. */
	| { readonly _tag: "Rejected"; readonly message: string; readonly retryable: boolean }
