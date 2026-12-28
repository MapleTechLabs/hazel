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
 *
 * A phone that registered a PushKit token (`push_devices.voipToken`) is rung with a VoIP push
 * instead, which the app shows as CallKit's incoming-call screen; a dead VoIP token is forgotten
 * and that send falls back to the alert. CallKit's screen stays up until told otherwise, so when the
 * call ends or is answered on another device while still ringing, the org sends `user.endCallRing`
 * and each such phone gets a second VoIP push that cancels it (`push.sendCallEnded`). Both carry
 * the call's `startedAt`, which is how the phone matches a cancel to its ring.
 */
import { Crypto } from "@hazel/backend-core"
import { Database, SQLite, schema } from "@hazel/db"
import { DM_CALL_RING_MS } from "@hazel/domain/rpc"
import { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { Clock, Effect, Option, Schema } from "effect"
import {
	APNS_CALL_CATEGORY,
	APNS_RING_SOUND,
	ApnsClient,
	type ApnsPayload,
	type ApnsVoipPayload,
} from "../../../services/apns"
import type { SqlClient } from "effect/sql/SqlClient"
import type { Directory } from "../../../services/directory"
import { CurrentEffectSender, defineEffect, enqueueEffect, type EffectReceivers } from "../effects/registry"
import { effectiveStatus } from "./presence-model"
import { ownPresence } from "./presence-own"
import { apnsOutcome, clearVoipToken, handleApnsResult, pushableDevice } from "./push"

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

/** Why a ring stops before it times out: the call ended, or this member answered it elsewhere. */
export const CallRingEndReason = Schema.Literals(["ended", "answered"])
export type CallRingEndReason = typeof CallRingEndReason.Type

export const EndCallRingPayload = Schema.Struct({
	organizationId: OrganizationId,
	channelId: ChannelId,
	/** The ring's `startedAt`: which call. */
	startedAt: Schema.Finite,
	reason: CallRingEndReason,
	originalStart: Schema.optional(Schema.Literal(true)),
})
export type EndCallRingPayload = typeof EndCallRingPayload.Type

export const SendCallEndedPushPayload = Schema.Struct({
	channelId: ChannelId,
	startedAt: Schema.Finite,
	/** The device's (alert) token, its row's key; the push goes to that row's VoIP token. */
	token: Schema.String,
	reason: CallRingEndReason,
	originalStart: Schema.optional(Schema.Literal(true)),
})
export type SendCallEndedPushPayload = typeof SendCallEndedPushPayload.Type

export const CallRingUserEffects = {
	ringCall: defineEffect("user.ringCall", "user", RingCallPayload),
	endCallRing: defineEffect("user.endCallRing", "user", EndCallRingPayload),
}

export const CallPushEffects = {
	sendCall: defineEffect("push.sendCall", "push", SendCallPushPayload),
	sendCallEnded: defineEffect("push.sendCallEnded", "push", SendCallEndedPushPayload),
}

/**
 * The outbox target of one device's pushes about one call: the ring and its cancel share it, so
 * the cancel is delivered after the ring, whatever other devices came or went in between. The
 * device is named by its token's hash: targets are logged, a token is not.
 */
const callPushTarget = (channelId: ChannelId, startedAt: number, token: string) =>
	Effect.map(
		Crypto.use((crypto) => crypto.sha256Hex(token)),
		(device) => ({ kind: "push", id: `call.${channelId}.${startedAt}.${device}` }) as const,
	)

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
	const devices = yield* db.run(
		SQLite.from(schema.pushDevicesTable)
			.select("token")
			.orderBy(($) => [[$.token, "asc"]]),
	)
	yield* Effect.annotateCurrentSpan({ "push.devices": devices.length })
	const { organizationId: _org, callerId: _caller, ...content } = payload
	yield* Effect.forEach(
		devices,
		(device) =>
			Effect.flatMap(callPushTarget(payload.channelId, payload.startedAt, device.token), (target) =>
				enqueueEffect(CallPushEffects.sendCall, target, { ...content, token: device.token }),
			),
		{ discard: true },
	)
})

/**
 * `user.endCallRing`: one `push.sendCallEnded` per device with a VoIP token (the phones CallKit is
 * ringing on). An alert ring needs no cancel: it is a notification, and it expires on its own. On
 * Do Not Disturb nothing was rung, so nothing is cancelled.
 */
const endCallRing = Effect.fn("UserObject.endCallRing")(function* (payload: EndCallRingPayload) {
	const apns = yield* ApnsClient
	const db = yield* Database.Database
	const nowMs = yield* Clock.currentTimeMillis
	yield* Effect.annotateCurrentSpan({ "channel.id": payload.channelId, "call.end_reason": payload.reason })
	if (!apns.enabled) return yield* Effect.annotateCurrentSpan({ "call.skipped": "disabled" })
	if (!isRinging(payload.startedAt, nowMs)) {
		return yield* Effect.annotateCurrentSpan({ "call.skipped": "expired" })
	}
	const own = yield* ownPresence
	if (own.preferred === "dnd") return yield* Effect.annotateCurrentSpan({ "call.skipped": "dnd" })
	const devices = yield* db.run(
		SQLite.from(schema.pushDevicesTable)
			.select("token", "voipToken")
			.orderBy(($) => [[$.token, "asc"]]),
	)
	const voip = devices.filter((device) => device.voipToken !== null)
	yield* Effect.annotateCurrentSpan({ "push.devices": voip.length })
	yield* Effect.forEach(
		voip,
		(device) =>
			Effect.flatMap(callPushTarget(payload.channelId, payload.startedAt, device.token), (target) =>
				enqueueEffect(CallPushEffects.sendCallEnded, target, {
					channelId: payload.channelId,
					startedAt: payload.startedAt,
					token: device.token,
					reason: payload.reason,
					originalStart: payload.originalStart,
				}),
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

/** The VoIP body that rings CallKit for a call. Pure. */
export const callVoipPayloadOf = (payload: SendCallPushPayload): ApnsVoipPayload => ({
	aps: {},
	hazel: {
		kind: "call",
		channelId: payload.channelId,
		startedAt: payload.startedAt,
		title: payload.title,
		body: payload.body,
		path: payload.path,
		conversation: payload.conversation,
		sender: payload.sender,
	},
})

/** The VoIP body that cancels a call's ring. Pure. */
export const callEndedVoipPayloadOf = (payload: SendCallEndedPushPayload): ApnsVoipPayload => ({
	aps: {},
	hazel: {
		kind: "callEnded",
		channelId: payload.channelId,
		startedAt: payload.startedAt,
		reason: payload.reason,
		originalStart: payload.originalStart,
	},
})

/** The topic of a VoIP push to the app `bundleId`. Pure. */
export const voipTopicOf = (bundleId: string) => `${bundleId}.voip`

/** APNs stops trying a call's pushes once it no longer rings (epoch seconds). Pure. */
const ringExpiration = (startedAt: number) => Math.ceil((startedAt + DM_CALL_RING_MS) / 1000)

/**
 * `push.sendCall`: one device, while the call still rings and the owner is not on Do Not Disturb.
 * A VoIP push when the device has a VoIP token; when APNs calls that token dead, it is forgotten
 * and the alert goes instead.
 */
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
	const sentAt = new Date(nowMs)
	// One ring per call on the phone, a retry included.
	const collapseId = `call:${payload.channelId}`
	const voipToken = device.value.voipToken
	if (voipToken !== null) {
		const voip = yield* apns.send({
			environment: device.value.environment,
			token: voipToken,
			pushType: "voip",
			topic: voipTopicOf(device.value.bundleId),
			expiration: ringExpiration(payload.startedAt),
			collapseId,
			payload: callVoipPayloadOf(payload),
		})
		yield* Effect.annotateCurrentSpan({ "push.type": "voip" })
		// Any other outcome is the device's as a whole (its retries included).
		if (apnsOutcome(voip) !== "Unregistered") {
			return yield* handleApnsResult(voip, device.value.environment, payload.token, sentAt)
		}
		yield* clearVoipToken(payload.token, sentAt)
		yield* Effect.annotateCurrentSpan({ "push.voip_fallback": true })
	}
	const result = yield* apns.send({
		environment: device.value.environment,
		token: payload.token,
		pushType: "alert",
		topic: device.value.bundleId,
		expiration: ringExpiration(payload.startedAt),
		collapseId,
		payload: callApnsPayloadOf(payload),
	})
	yield* handleApnsResult(result, device.value.environment, payload.token, sentAt)
})

/** `push.sendCallEnded`: cancel one phone's CallKit ring, while the call would still ring there. */
const sendCallEndedPush = Effect.fn("UserObject.sendCallEndedPush")(function* (
	payload: SendCallEndedPushPayload,
) {
	const apns = yield* ApnsClient
	const nowMs = yield* Clock.currentTimeMillis
	yield* Effect.annotateCurrentSpan({ "call.end_reason": payload.reason })
	if (!isRinging(payload.startedAt, nowMs)) {
		return yield* Effect.annotateCurrentSpan({ "push.skipped": "expired" })
	}
	const device = yield* pushableDevice(payload.token)
	if (Option.isNone(device)) return
	const voipToken = device.value.voipToken
	if (voipToken === null) return yield* Effect.annotateCurrentSpan({ "push.skipped": "no-voip" })
	const sentAt = new Date(nowMs)
	const result = yield* apns.send({
		environment: device.value.environment,
		token: voipToken,
		pushType: "voip",
		topic: voipTopicOf(device.value.bundleId),
		expiration: ringExpiration(payload.startedAt),
		collapseId: `call-ended:${payload.channelId}`,
		payload: callEndedVoipPayloadOf(payload),
	})
	if (apnsOutcome(result) === "Unregistered") return yield* clearVoipToken(payload.token, sentAt)
	yield* handleApnsResult(result, device.value.environment, payload.token, sentAt)
})

export const callRingUserReceivers = {
	"user.ringCall": ringCall,
	"user.endCallRing": endCallRing,
} satisfies EffectReceivers<typeof CallRingUserEffects, Database.Database | SqlClient | ApnsClient>

export const callPushReceivers = {
	"push.sendCall": sendCallPush,
	"push.sendCallEnded": sendCallEndedPush,
} satisfies EffectReceivers<
	typeof CallPushEffects,
	Database.Database | ApnsClient | Directory | CurrentEffectSender
>
