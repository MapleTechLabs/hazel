/**
 * A DM call ringing the owner's phones, inside their `UserObject`. The channel's `OrgObject` sees a
 * DM's call start (`../org/call-ring.ts`) and sends `user.ringCall` to each other member; this
 * pushes it to every device at once (`push.sendCall`), with the app's ringtone, as time-sensitive so
 * it shows through Focus. A tap opens the DM.
 *
 * A call is not a notification: nothing is stored, and the badge is left as it is. It rings only
 * while the call can still be answered: past `DM_CALL_RING_MS` from its start a send is dropped and
 * APNs, told the same expiry, stops trying. Do Not Disturb (now, or by the time a retry runs) rings
 * nothing.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { DM_CALL_RING_MS } from "@hazel/domain/rpc"
import { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { Clock, Effect, Option, Schema } from "effect"
import { APNS_CALL_CATEGORY, APNS_RING_SOUND, ApnsClient, type ApnsPayload } from "../../../services/apns"
import type { SqlClient } from "effect/sql/SqlClient"
import type { Directory } from "../../../services/directory"
import { CurrentEffectSender, defineEffect, enqueueEffect, type EffectReceivers } from "../effects/registry"
import { effectiveStatus } from "./presence-model"
import { ownPresence } from "./presence-own"
import { handleApnsResult, pushableDevice } from "./push"

/** What the ringing phone shows, worked out by the org (`../org/call-ring.ts`). */
export const CallRingContent = Schema.Struct({
	/** The caller (or `Ada Lovelace · <group>`). */
	title: Schema.String,
	body: Schema.String,
	/** `/<orgSlug>/chat/<channelId>`; absent when the org has no slug. */
	path: Schema.optional(Schema.String),
	sender: Schema.optional(
		Schema.Struct({ id: UserId, name: Schema.String, avatarUrl: Schema.optional(Schema.String) }),
	),
	/** A named group DM's name; absent for a 1:1 DM. */
	conversation: Schema.optional(Schema.String),
})
export type CallRingContent = typeof CallRingContent.Type

export const RingCallPayload = Schema.Struct({
	organizationId: OrganizationId,
	channelId: ChannelId,
	callerId: UserId,
	/** When the call started (its first participant joined), epoch ms. */
	startedAt: Schema.Finite,
	...CallRingContent.fields,
})
export type RingCallPayload = typeof RingCallPayload.Type

export const SendCallPushPayload = Schema.Struct({
	channelId: ChannelId,
	startedAt: Schema.Finite,
	token: Schema.String,
	...CallRingContent.fields,
})
export type SendCallPushPayload = typeof SendCallPushPayload.Type

export const CallRingUserEffects = {
	ringCall: defineEffect("user.ringCall", "user", RingCallPayload),
}

export const CallPushEffects = {
	sendCall: defineEffect("push.sendCall", "push", SendCallPushPayload),
}

/** Whether a call that started at `startedAt` still rings at `nowMs`. Pure. */
export const isRinging = (startedAt: number, nowMs: number) => nowMs < startedAt + DM_CALL_RING_MS

/** `user.ringCall`: one `push.sendCall` per device, now, unless the owner is on Do Not Disturb. */
const ringCall = Effect.fn("UserObject.ringCall")(function* (payload: RingCallPayload) {
	const apns = yield* ApnsClient
	const db = yield* Database.Database
	const nowMs = yield* Clock.currentTimeMillis
	yield* Effect.annotateCurrentSpan({ "channel.id": payload.channelId, "call.caller": payload.callerId })
	if (!apns.enabled) return yield* Effect.annotateCurrentSpan({ "call.skipped": "disabled" })
	if (!isRinging(payload.startedAt, nowMs)) {
		return yield* Effect.annotateCurrentSpan({ "call.skipped": "expired" })
	}
	const own = yield* ownPresence
	if (own.preferred === "dnd") return yield* Effect.annotateCurrentSpan({ "call.skipped": "dnd" })
	const devices = yield* db.run(SQLite.from(schema.pushDevicesTable).select("token"))
	yield* Effect.annotateCurrentSpan({ "push.devices": devices.length })
	const { organizationId: _org, callerId: _caller, ...content } = payload
	yield* Effect.forEach(
		devices,
		(device, index) =>
			enqueueEffect(
				CallPushEffects.sendCall,
				{ kind: "push", id: `call.${payload.channelId}.${payload.startedAt}.${index}` },
				{ ...content, token: device.token },
			),
		{ discard: true },
	)
})

/** The body APNs delivers for a ringing call. Pure. */
export const callApnsPayloadOf = (payload: SendCallPushPayload): ApnsPayload => ({
	aps: {
		alert: { title: payload.title, body: payload.body },
		sound: APNS_RING_SOUND,
		"interruption-level": "time-sensitive",
		"thread-id": payload.channelId,
		"mutable-content": payload.sender === undefined ? undefined : 1,
		category: APNS_CALL_CATEGORY,
	},
	hazel: {
		kind: "call",
		path: payload.path,
		channelId: payload.channelId,
		sender: payload.sender,
		conversation: payload.conversation,
	},
})

/** `push.sendCall`: one device, while the call still rings and the owner is not on Do Not Disturb. */
const sendCallPush = Effect.fn("UserObject.sendCallPush")(function* (payload: SendCallPushPayload) {
	const db = yield* Database.Database
	const apns = yield* ApnsClient
	const nowMs = yield* Clock.currentTimeMillis
	if (!isRinging(payload.startedAt, nowMs)) {
		return yield* Effect.annotateCurrentSpan({ "push.skipped": "expired" })
	}
	const preference = yield* db.first(SQLite.from(schema.userPresenceSettingsTable).select().limit(1))
	if (effectiveStatus(Option.getOrUndefined(preference), nowMs) === "dnd") {
		return yield* Effect.annotateCurrentSpan({ "push.skipped": "dnd" })
	}
	const device = yield* pushableDevice(payload.token)
	if (Option.isNone(device)) return
	const result = yield* apns.send({
		environment: device.value.environment,
		token: payload.token,
		topic: device.value.bundleId,
		expiration: Math.ceil((payload.startedAt + DM_CALL_RING_MS) / 1000),
		// One ring per call on the phone, a retry included.
		collapseId: `call:${payload.channelId}`,
		payload: callApnsPayloadOf(payload),
	})
	yield* handleApnsResult(result, device.value.environment, payload.token, new Date(nowMs))
})

export const callRingUserReceivers = {
	"user.ringCall": ringCall,
} satisfies EffectReceivers<typeof CallRingUserEffects, Database.Database | SqlClient | ApnsClient>

export const callPushReceivers = {
	"push.sendCall": sendCallPush,
} satisfies EffectReceivers<
	typeof CallPushEffects,
	Database.Database | ApnsClient | Directory | CurrentEffectSender
>
