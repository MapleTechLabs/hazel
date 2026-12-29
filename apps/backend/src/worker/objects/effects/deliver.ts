/**
 * Outbox delivery and receipt. `deliverOutboxRow` is every object's `deliver`: object targets get
 * a DO RPC `applyEffect`; directory, bot-gateway, ai, chat-sync, storage, voice and push effects run
 * right here, in the sender.
 * `applyReceivedEffect` is the receiving object's side: decode, run once per key, report.
 */
import { Database } from "@hazel/db"
import { OutboxDeliveryError, type OutboxRow, withInbox } from "@hazel/sync-do"
import { Cause, Effect, Option, Schema } from "effect"
import type { SqlClient } from "effect/sql/SqlClient"
import type { InstallationTurn } from "../org/installation-index"
import type { ApnsClient } from "../../../services/apns"
import type { BotGatewayTransport } from "../../../services/bot-gateway-transport"
import type { Directory } from "../../../services/directory"
import type { ObjectKind } from "../kinds"
import { DeliveryCallDepth } from "../call-depth"
import { ObjectStubs } from "../protocol"
import type { HtmlRenders } from "../../../services/html-renders"
import type { ObjectStorage } from "../../../services/object-storage"
import type { LiveKitRooms } from "../../../services/livekit"
import type { ThreadNamer } from "../../../services/thread-namer"
import type { Decisions } from "../../../services/decisions"
import { summarizeCause } from "../../../lib/failure-summary"
import { chatSyncAttachmentReceivers } from "../../../services/chat-sync/chat-sync-attachment-rehost"
import { chatSyncDeliveryReceivers } from "../../../services/chat-sync/chat-sync-outbound"
import {
	ChatSyncAttachmentEffects,
	ChatSyncDeliveryEffects,
	ChatSyncHistoryEffects,
} from "../../../services/chat-sync/chat-sync-effects"
import { chatSyncHistoryReceivers } from "../../../services/chat-sync/chat-sync-history"
import type { ChatSyncProviders } from "../../../services/chat-sync/chat-sync-providers"
import { aiReceivers, AiEffects } from "./ai-effects"
import { botGatewayReceivers, BotGatewayEffects, withRowDeliveryIds } from "./bot-gateway-effects"
import { channelReceivers, ChannelEffects, channelSenderRefusal } from "./channel-effects"
import { customersReceivers, CustomersEffects, customersSenderRefusal } from "./customers-effects"
import { directoryReceivers, DirectoryEffects } from "./directory-effects"
import { channelCustomersSenderRefusal } from "../org/channel-customers"
import { chatAuthorsSenderRefusal } from "../org/customer-chat"
import { connectSenderRefusal } from "../org/connect"
import { searchSenderRefusal } from "../org/message-search"
import { voiceSenderRefusal } from "../org/voice"
import { notificationCountSenderRefusal } from "../org/notification-count"
import { customerNotificationSenderRefusal } from "../user/customer-notifications"
import { orgReceivers, OrgEffects } from "./org-effects"
import {
	type AnyEffectKind,
	type ApplyEffectRequest,
	type ApplyEffectResult,
	CurrentEffectSender,
	type EffectSender,
	EffectSenderRefusedError,
	parseEffectTarget,
} from "./registry"
import { CallPushEffects, callPushReceivers, CallRingUserEffects } from "../user/call-ring"
import { pushReceivers, PushEffects } from "../user/push"
import { PushOwnershipUserEffects } from "../user/push-ownership"
import { storageReceivers, StorageEffects } from "./storage-effects"
import { userReceivers, UserEffects } from "./user-effects"
import { voiceReceivers, VoiceEffects } from "./voice-effects"

type Receiver<R> = (payload: any) => Effect.Effect<void, unknown, R>

interface Side<R> {
	readonly kinds: Record<string, AnyEffectKind>
	readonly receivers: Record<string, Receiver<R>>
}

const side = <R>(kinds: Record<string, AnyEffectKind>, receivers: Record<string, Receiver<R>>): Side<R> => ({
	kinds: Object.fromEntries(Object.values(kinds).map((kind) => [kind.name, kind])),
	receivers,
})

/** What each object kind receives. */
export const objectReceivers: Record<ObjectKind, Side<Database.Database | SqlClient | ApnsClient>> = {
	org: side(OrgEffects, orgReceivers),
	channel: side(ChannelEffects, channelReceivers),
	user: side(UserEffects, userReceivers),
	customers: side(CustomersEffects, customersReceivers),
}

// SqlClient: the sender's own outbox, for a directory step that passes work on (`push-ownership.ts`);
// Database: its own rows, for one that decides by them, in its turn (`installation-index.ts`).
const directorySide = side<
	Directory | CurrentEffectSender | SqlClient | Database.Database | InstallationTurn
>(DirectoryEffects, directoryReceivers)
const botGatewaySide = side<
	Database.Database | BotGatewayTransport | Directory | ObjectStubs | CurrentEffectSender
>(BotGatewayEffects, botGatewayReceivers)
const aiSide = side<
	Database.Database | SqlClient | ThreadNamer | Decisions | Directory | ObjectStubs | CurrentEffectSender
>(AiEffects, aiReceivers)
const chatSyncSide = side<Database.Database | SqlClient | ChatSyncProviders | Directory | ObjectStorage>(
	{ ...ChatSyncDeliveryEffects, ...ChatSyncHistoryEffects, ...ChatSyncAttachmentEffects },
	{ ...chatSyncDeliveryReceivers, ...chatSyncHistoryReceivers, ...chatSyncAttachmentReceivers },
)

const storageSide = side<Database.Database | HtmlRenders>(StorageEffects, storageReceivers)

const voiceSide = side<Database.Database | LiveKitRooms | CurrentEffectSender>(VoiceEffects, voiceReceivers)

const pushSide = side<Database.Database | ApnsClient | Directory | CurrentEffectSender>(
	{ ...PushEffects, ...CallPushEffects },
	{ ...pushReceivers, ...callPushReceivers },
)

const failure = (message: string, retryable = true) => new OutboxDeliveryError({ message, retryable })

const decode = (kind: AnyEffectKind, payload: unknown) =>
	Schema.decodeUnknownEffect(kind.payload)(payload).pipe(
		Effect.mapError((error) => failure(`Bad ${kind.name} payload: ${error.message}`, false)),
	)

/**
 * Refuses an effect its sender may not send here: `Some(reason)`, checked in the receiving
 * transaction before the receiver runs. Kinds without one accept every sender.
 */
type SenderGuard = (
	kind: string,
	payload: unknown,
	sender: EffectSender,
) => Effect.Effect<Option.Option<string>, unknown, Database.Database | SqlClient>

const senderGuards: Partial<Record<ObjectKind, SenderGuard>> = {
	channel: channelSenderRefusal,
	customers: customersSenderRefusal,
	// Only a `UserObject`'s claim of a device token makes another user's object forget it, and only
	// an org (the DM's) rings a call or stops its ring.
	user: (kind, payload, sender) =>
		Effect.succeed(
			kind === PushOwnershipUserEffects.forgetPushDevice.name && sender.kind !== "user"
				? Option.some(`${kind} sent by ${sender.kind}`)
				: (kind === CallRingUserEffects.ringCall.name ||
							kind === CallRingUserEffects.endCallRing.name) &&
					  sender.kind !== "org"
					? Option.some(`${kind} sent by ${sender.kind}`)
					: customerNotificationSenderRefusal(kind, payload, sender),
		),
	// Each check refuses only the kinds it owns; the first refusal wins.
	org: (kind, payload, sender) =>
		connectSenderRefusal(kind, payload, sender).pipe(
			Effect.filterOrElse(Option.isSome, () => searchSenderRefusal(kind, payload, sender)),
			Effect.map((refusal) =>
				Option.isSome(refusal) ? refusal : notificationCountSenderRefusal(kind, payload, sender),
			),
			Effect.filterOrElse(Option.isSome, () => channelCustomersSenderRefusal(kind, payload, sender)),
			Effect.filterOrElse(Option.isSome, () => chatAuthorsSenderRefusal(kind, payload, sender)),
			Effect.filterOrElse(Option.isSome, () => voiceSenderRefusal(kind, payload, sender)),
		),
}

/** Run a sender-side effect (directory, bot gateway). */
const runLocal = <R>(sideOf: Side<R>, row: OutboxRow, sender: EffectSender) =>
	Effect.gen(function* () {
		const kind = sideOf.kinds[row.kind]
		const receiver = sideOf.receivers[row.kind]
		if (kind === undefined || receiver === undefined) {
			return yield* failure(`No receiver for ${row.kind} at ${row.target}`, false)
		}
		const payload = yield* decode(kind, row.payload)
		yield* receiver(payload).pipe(
			Effect.provideService(CurrentEffectSender, sender),
			Effect.catchCause((cause) => {
				if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt
				const error = Option.getOrUndefined(Cause.findErrorOption(cause))
				// A refused sender stays refused: no retry.
				if (error instanceof EffectSenderRefusedError)
					return Effect.fail(failure(error.message, false))
				return Effect.fail(failure(`${row.kind} failed: ${summarizeCause(cause)}`))
			}),
		)
	})

/**
 * Every object's outbox `deliver`, as the object `kind` whose stored id `currentId` returns: the
 * sender identity receivers check (`ApplyEffectRequest.sender`). `currentDepth`: `../call-depth.ts`.
 */
export const deliverOutboxRowFrom =
	(kind: ObjectKind, currentId: () => string | undefined, currentDepth: () => number) => (row: OutboxRow) =>
		Effect.suspend(() => {
			const id = currentId()
			// Rows are only written after an entry point carried the id; retry if not yet known.
			if (id === undefined) return Effect.fail(failure(`Sender ${kind} has no id yet`))
			return deliverOutboxRow(row, { kind, id }, currentDepth)
		})

/** Deliver one outbox row as `sender`. */
export const deliverOutboxRow = (
	row: OutboxRow,
	sender: EffectSender,
	currentDepth: () => number,
): Effect.Effect<
	void,
	OutboxDeliveryError,
	| ObjectStubs
	| Directory
	| BotGatewayTransport
	| Database.Database
	| SqlClient
	| ThreadNamer
	| Decisions
	| ChatSyncProviders
	| ObjectStorage
	| HtmlRenders
	| LiveKitRooms
	| ApnsClient
	| InstallationTurn
> =>
	Effect.gen(function* () {
		const target = parseEffectTarget(row.target)
		if (target === undefined) return yield* failure(`Unknown outbox target ${row.target}`, false)
		if (target.kind === "directory") return yield* runLocal(directorySide, row, sender)
		if (target.kind === "bot-gateway")
			return yield* runLocal(botGatewaySide, row, sender).pipe(
				Effect.provide(withRowDeliveryIds(row.id)),
				Effect.provideService(DeliveryCallDepth, currentDepth() + 1),
			)
		if (target.kind === "ai") return yield* runLocal(aiSide, row, sender)
		if (target.kind === "chat-sync") return yield* runLocal(chatSyncSide, row, sender)
		if (target.kind === "storage") return yield* runLocal(storageSide, row, sender)
		if (target.kind === "voice") return yield* runLocal(voiceSide, row, sender)
		if (target.kind === "push") return yield* runLocal(pushSide, row, sender)
		const stubs = yield* ObjectStubs
		const result = yield* stubs
			.get({ kind: target.kind, id: target.id! })
			.applyEffect({
				objectId: target.id!,
				kind: row.kind,
				payload: row.payload,
				key: row.id,
				sender,
				depth: currentDepth() + 1,
			})
			.pipe(Effect.mapError((cause) => failure(`${row.target} unreachable: ${String(cause)}`)))
		if (result._tag === "Rejected") return yield* failure(result.message, result.retryable)
	}).pipe(
		Effect.withSpan("ObjectEffects.deliver", {
			attributes: {
				"effect.kind": row.kind,
				"effect.target": row.target,
				"effect.attempts": row.attempts,
			},
		}),
	)

/**
 * The receiving object's `applyEffect`: decode, then run once per `key` in one transaction with
 * its inbox row. The caller flushes afterwards.
 */
export const applyReceivedEffect = (
	objectKind: ObjectKind,
	request: ApplyEffectRequest,
): Effect.Effect<ApplyEffectResult, never, Database.Database | SqlClient | ApnsClient> =>
	Effect.gen(function* () {
		const { kinds, receivers } = objectReceivers[objectKind]
		const kind = kinds[request.kind]
		const receiver = receivers[request.kind]
		if (kind === undefined || receiver === undefined) {
			return {
				_tag: "Rejected",
				message: `${objectKind} objects do not receive ${request.kind}`,
				retryable: false,
			} as const
		}
		const decoded = yield* Effect.option(Schema.decodeUnknownEffect(kind.payload)(request.payload))
		if (Option.isNone(decoded)) {
			return { _tag: "Rejected", message: `Bad ${request.kind} payload`, retryable: false } as const
		}
		const db = yield* Database.Database
		const guard = senderGuards[objectKind]
		const applied = yield* db.transaction(
			Effect.gen(function* () {
				// In the transaction: a guard that pins (the channel's org) cannot race its write.
				const refusal =
					guard === undefined
						? Option.none<string>()
						: yield* guard(request.kind, decoded.value, request.sender)
				if (Option.isSome(refusal)) return { _tag: "Refused", message: refusal.value } as const
				const result = yield* withInbox(
					request.key,
					receiver(decoded.value).pipe(Effect.provideService(CurrentEffectSender, request.sender)),
				)
				return { _tag: "Ran", applied: Option.isSome(result) } as const
			}),
		)
		if (applied._tag === "Refused") {
			yield* Effect.logWarning("Effect refused: sender not allowed", {
				kind: request.kind,
				sender: request.sender,
				message: applied.message,
			})
			return { _tag: "Rejected", message: applied.message, retryable: false } as const
		}
		return applied.applied ? ({ _tag: "Applied" } as const) : ({ _tag: "Duplicate" } as const)
	}).pipe(
		Effect.catchCause((cause) =>
			Cause.hasInterruptsOnly(cause)
				? Effect.interrupt
				: Effect.succeed({
						_tag: "Rejected",
						message: `${request.kind} failed: ${summarizeCause(cause)}`,
						retryable: true,
					} as const),
		),
		Effect.withSpan("ObjectEffects.apply", {
			attributes: {
				"effect.kind": request.kind,
				"object.kind": objectKind,
				"effect.sender": request.sender?.kind ?? "unknown",
			},
		}),
	)
