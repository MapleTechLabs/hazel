/**
 * The JSON body APNs delivers to the iOS app for an alert push: a notification (`worker/objects/user/push.ts`)
 * or a DM call ringing (`user/call-ring.ts`). The api builds it; the app reads it in Swift (the tap and
 * the actions in `apps/ios/Shared/PushNotifications.swift`, the notification service, the widget) through
 * types generated from these schemas (`apps/ios/scripts/swift-contracts.ts`).
 */
import { Schema } from "effect"

/** The notification category of a push about a message: the app's Reply and Mark as read. */
export const APNS_MESSAGE_CATEGORY = "MESSAGE"

/** The category of a push that rings for a DM call: the app's ringtone, shown over Focus. */
export const APNS_CALL_CATEGORY = "CALL"

/** The ringtone the iOS app bundles (`apps/ios/Hazel/Sounds/ring.caf`); a missing file plays the default. */
export const APNS_RING_SOUND = "ring.caf"

export const ApnsCategory = Schema.Literals([APNS_MESSAGE_CATEGORY, APNS_CALL_CATEGORY])
export type ApnsCategory = typeof ApnsCategory.Type

/** Who sent the message the push is about. */
export const PushSender = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	avatarUrl: Schema.optional(Schema.String),
})

/** What APNs itself reads. */
export const ApnsAps = Schema.Struct({
	alert: Schema.Struct({ title: Schema.String, body: Schema.String }),
	/** `default`, or a sound file the app bundles (`APNS_RING_SOUND`). */
	sound: Schema.Literals(["default", APNS_RING_SOUND]),
	/** Absent leaves the app's badge as it is (a call is not unread). */
	badge: Schema.optional(Schema.Int),
	/** A call shows through Focus; other pushes are `active`, the default. */
	"interruption-level": Schema.optional(Schema.Literal("time-sensitive")),
	"thread-id": Schema.String,
	/** Set when the app's notification service changes the push before it shows (the sender). */
	"mutable-content": Schema.optional(Schema.Literal(1)),
	/** The actions the push offers (a message's Reply and Mark as read). */
	category: Schema.optional(ApnsCategory),
})

/** What the app reads: where a tap goes, and what the actions act on. */
export const PushHazel = Schema.Struct({
	path: Schema.optional(Schema.String),
	channelId: Schema.String,
	/** The notification the push is about; absent for a call, which has none. */
	notificationId: Schema.optional(Schema.String),
	/** What the push is: absent is a notification, `call` a DM call ringing. */
	kind: Schema.optional(Schema.Literal("call")),
	/** The message the push is about, and its organization: what the push's actions act on. */
	messageId: Schema.optional(Schema.String),
	organizationId: Schema.optional(Schema.String),
	sender: Schema.optional(PushSender),
	/** The group conversation's name; absent for a 1:1 DM. */
	conversation: Schema.optional(Schema.String),
})

/** The whole alert push body. */
export const ApnsPayload = Schema.Struct({ aps: ApnsAps, hazel: PushHazel })
export type ApnsPayload = typeof ApnsPayload.Type
