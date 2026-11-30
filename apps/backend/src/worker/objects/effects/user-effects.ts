/** Effects a `UserObject` receives from the user's `OrgObject`s. */
import { Database, SQLite, schema } from "@hazel/db"
import { ChannelId, OrganizationId, OrganizationMemberId } from "@hazel/schema"
import { Effect, Schema } from "effect"
import type { SqlClient } from "effect/sql/SqlClient"
import type { ApnsClient } from "../../../services/apns"
import { CallRingUserEffects, callRingUserReceivers } from "../user/call-ring"
import { markOffline, projectPresenceTo } from "../user/presence"
import { PresenceEffects } from "../user/presence-kinds"
import { CustomerNotificationEffects, customerNotificationReceivers } from "../user/customer-notifications"
import { MessageNotificationEffects, messageNotificationReceivers } from "../user/message-notifications"
import { PushOwnershipUserEffects, pushOwnershipUserReceivers } from "../user/push-ownership"
import { defineEffect, type EffectReceivers } from "./registry"

/** The user joined (`deletedAt: null`) or left an organization: which `OrgObject`s the client opens. */
export const SetOrganizationPayload = Schema.Struct({
	organizationId: OrganizationId,
	deletedAt: Schema.NullOr(Schema.String),
})

/** The user read the channel (`channelMember.clearNotifications`): drop its channel notifications. */
export const ClearChannelNotificationsPayload = Schema.Struct({ channelId: ChannelId })

/** The user marked every channel read (`channelMember.markAllRead`): drop the org's channel notifications. */
export const ClearOrganizationNotificationsPayload = Schema.Struct({ memberId: OrganizationMemberId })

export const UserEffects = {
	setOrganization: defineEffect("user.setOrganization", "user", SetOrganizationPayload),
	clearChannelNotifications: defineEffect(
		"user.clearChannelNotifications",
		"user",
		ClearChannelNotificationsPayload,
	),
	clearOrganizationNotifications: defineEffect(
		"user.clearOrganizationNotifications",
		"user",
		ClearOrganizationNotificationsPayload,
	),
	...PresenceEffects,
	...MessageNotificationEffects,
	...CustomerNotificationEffects,
	...PushOwnershipUserEffects,
	...CallRingUserEffects,
}

export const userReceivers = {
	"user.setOrganization": (payload) =>
		Effect.gen(function* () {
			const db = yield* Database.Database
			if (payload.deletedAt !== null) {
				yield* db.run(
					SQLite.deleteFrom(schema.userOrganizationsTable).where(($) => [
						$.organizationId.eq(payload.organizationId),
					]),
				)
				return
			}
			yield* db.run(
				SQLite.insertInto(schema.userOrganizationsTable)
					.values({ organizationId: payload.organizationId })
					.onConflictDoNothing(),
			)
			// The org's copy of the user's presence.
			yield* projectPresenceTo(payload.organizationId)
		}),
	"user.clearChannelNotifications": (payload) =>
		Effect.flatMap(Database.Database, (db) =>
			db.run(
				SQLite.deleteFrom(schema.notificationsTable).where(($) => [
					$.targetedResourceId.eq(payload.channelId),
					$.targetedResourceType.eq("channel"),
				]),
			),
		),
	"user.clearOrganizationNotifications": (payload) =>
		Effect.flatMap(Database.Database, (db) =>
			db.run(
				SQLite.deleteFrom(schema.notificationsTable).where(($) => [
					$.memberId.eq(payload.memberId),
					$.targetedResourceType.eq("channel"),
				]),
			),
		),
	"user.markOffline": (payload) => Effect.asVoid(markOffline(payload.userId)),
	...messageNotificationReceivers,
	...customerNotificationReceivers,
	...pushOwnershipUserReceivers,
	...callRingUserReceivers,
} satisfies EffectReceivers<typeof UserEffects, Database.Database | SqlClient | ApnsClient>
