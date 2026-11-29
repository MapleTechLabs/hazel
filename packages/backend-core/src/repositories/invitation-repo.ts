import { Database, SQLite, schema } from "@hazel/db"
import type { InvitationId, OrganizationId, UserId } from "@hazel/schema"
import { Context, Effect, Layer, Option } from "effect"

const table = schema.organizationInvitationsTable
/** How a failed join's claim was given back: retryable again, or superseded by a newer invite. */
export type ReleaseOutcome = "released" | "superseded"
export interface NewInvitation {
	readonly organizationId: OrganizationId
	readonly email: string
	readonly role: "admin" | "member"
	readonly tokenHash: string
	readonly invitedBy: UserId
	readonly expiresAt: Date
}

export class InvitationRepo extends Context.Service<InvitationRepo>()("InvitationRepo", {
	make: Effect.gen(function* () {
		const db = yield* Database.Database
		const upsertPending = (data: NewInvitation) =>
			db
				.run(
					SQLite.insertInto(table)
						.values({ ...data, status: "pending" })
						.onConflictDoUpdate({
							target: ["organizationId", "email"],
							targetWhere: ($) => $.status.eq("pending"),
							set: {
								role: data.role,
								tokenHash: data.tokenHash,
								invitedBy: data.invitedBy,
								expiresAt: data.expiresAt,
								updatedAt: new Date(),
							},
						})
						.returning(),
				)
				.pipe(Effect.map((rows) => rows[0]!))
		const listPending = (organizationId: OrganizationId, now: Date) =>
			db.run(
				SQLite.from(table)
					.select()
					.where(($) => [
						$.organizationId.eq(organizationId),
						$.status.eq("pending"),
						$.expiresAt.gt(now),
					])
					.orderBy(["createdAt", "desc"]),
			)
		const findById = (id: InvitationId) =>
			db.first(
				SQLite.from(table)
					.select()
					.where(($) => [$.id.eq(id)])
					.limit(1),
			)
		const findByTokenHash = (hash: string) =>
			db.first(
				SQLite.from(table)
					.select()
					.where(($) => [$.tokenHash.eq(hash)])
					.limit(1),
			)
		const revoke = (id: InvitationId, expectedTokenHash?: string) =>
			db.first(
				SQLite.update(table)
					.set({ status: "revoked", updatedAt: new Date() })
					.where(($) => [
						$.id.eq(id),
						$.status.eq("pending"),
						expectedTokenHash === undefined ? undefined : $.tokenHash.eq(expectedTokenHash),
					])
					.returning(),
			)
		/**
		 * `pending` → `accepting` for `userId`, one statement: a revoke (only from `pending`) can no
		 * longer land while they join. Idempotent: their own unsettled claim is theirs again.
		 */
		const claimAcceptance = (id: InvitationId, userId: UserId, expectedTokenHash: string, now: Date) =>
			db.first(
				SQLite.update(table)
					.set({ status: "accepting", acceptedBy: userId, updatedAt: now })
					.where(($) => [
						$.id.eq(id),
						$.tokenHash.eq(expectedTokenHash),
						SQLite.or(
							SQLite.and($.status.eq("pending"), $.expiresAt.gt(now)),
							SQLite.and($.status.eq("accepting"), $.acceptedBy.eq(userId)),
						),
					])
					.returning(),
			)
		/** `userId`'s claim → `accepted`, once they joined. */
		const markAccepted = (id: InvitationId, userId: UserId) =>
			db.first(
				SQLite.update(table)
					.set({ status: "accepted", acceptedAt: new Date(), updatedAt: new Date() })
					.where(($) => [$.id.eq(id), $.status.eq("accepting"), $.acceptedBy.eq(userId)])
					.returning(),
			)
		/**
		 * `userId`'s claim → `pending` again: the join failed, so the invitation can be retried. An
		 * `accepting` row is outside the pending-email unique index, so an admin may have re-invited
		 * the address meanwhile; then this one is superseded (`revoked`) instead, never left claimed.
		 */
		const releaseAcceptance = (id: InvitationId, userId: UserId) =>
			db
				.first(
					SQLite.update(table)
						.set({ status: "pending", acceptedBy: null, updatedAt: new Date() })
						.where(($) => [$.id.eq(id), $.status.eq("accepting"), $.acceptedBy.eq(userId)])
						.returning(),
				)
				.pipe(
					Effect.map(Option.as<ReleaseOutcome>("released")),
					Effect.catchTag("DatabaseError", (error) =>
						error.type === "unique_violation"
							? db
									.first(
										SQLite.update(table)
											.set({
												status: "revoked",
												acceptedBy: null,
												updatedAt: new Date(),
											})
											.where(($) => [
												$.id.eq(id),
												$.status.eq("accepting"),
												$.acceptedBy.eq(userId),
											])
											.returning(),
									)
									.pipe(Effect.map(Option.as<ReleaseOutcome>("superseded")))
							: Effect.fail(error),
					),
				)
		const findMemberEmails = (organizationId: OrganizationId, emails: ReadonlyArray<string>) =>
			db
				.run(
					SQLite.from(schema.organizationMembersTable, "members")
						.innerJoin(schema.usersTable, "users", (members, users) =>
							users.id.eq(members.userId),
						)
						.select(($) => ({ email: SQLite.lower($.users.email) }))
						.where(($) => [
							$.organizationId.eq(organizationId),
							$.deletedAt.isNull(),
							SQLite.inList(SQLite.lower($.users.email) as SQLite.Expr<string>, [...emails]),
						]),
				)
				.pipe(Effect.map((rows) => new Set(rows.map((row) => row.email))))
		return {
			upsertPending,
			listPending,
			findById,
			findByTokenHash,
			revoke,
			claimAcceptance,
			markAccepted,
			releaseAcceptance,
			findMemberEmails,
		}
	}),
}) {
	static readonly layer = Layer.effect(this, this.make)
}
