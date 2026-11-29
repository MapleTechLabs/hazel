// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The signed-in user's own row and its `user.update` (today's `page/my-settings/user.ts`): what the
 * profile page edits. A failed update is `UserNotFound` or a common reason; the copy never shows
 * server text.
 */
import { HazelRpc } from "@hazel/client-data"
import type { UserId } from "@hazel/schema"
import { eq } from "@tanstack/db"
import { Effect, Predicate, Schema } from "effect"
import { liveQuery } from "../app/live"
import { CommonReason, copyOf, type ErrorCopy, reasonOf } from "../modals/feedback"

export const UpdateUserFailure = Schema.Union([Schema.Literal("UserNotFound"), CommonReason])
export type UpdateUserFailure = typeof UpdateUserFailure.Type

export const updateUserCopy = (reason: UpdateUserFailure): ErrorCopy =>
	copyOf(reason, { UserNotFound: { title: "Account not found", description: "Please sign in again." } })

/** `user.update` (fields left out are not sent), its failure as an `UpdateUserFailure`. */
export const updateUser = (payload: {
	readonly id: UserId
	readonly firstName?: string
	readonly lastName?: string
	readonly avatarUrl?: string | null
	readonly timezone?: string | null
}): Effect.Effect<void, UpdateUserFailure, HazelRpc> =>
	Effect.flatMap(Effect.service(HazelRpc), (rpc) => rpc("user.update", payload)).pipe(
		Effect.asVoid,
		// BOUNDARY: the RPC's own error by tag, anything else as its common reason.
		Effect.mapError((error): UpdateUserFailure =>
			Predicate.isTagged(error, "UserNotFoundError") ? "UserNotFound" : reasonOf(error),
		),
	)

/** The user's stored timezone, `null` until the row syncs or when none is set. */
export const userTimezoneOf = <M>(userId: UserId, toMessage: (timezone: string | null) => M) =>
	liveQuery<{ readonly timezone: string | null }, M>(
		(data) => (q) =>
			q
				.from({ u: data.collections.userCollection })
				.where(({ u }) => eq(u.id, userId))
				.findOne(),
		(rows) => toMessage(rows[0]?.timezone || null),
	)
