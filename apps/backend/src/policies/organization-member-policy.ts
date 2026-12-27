import { OrganizationMemberRepo } from "@hazel/backend-core"
import { ErrorUtils, policy, UnauthorizedError } from "@hazel/domain"
import type { OrganizationMember } from "@hazel/domain/models"
import type { OrganizationId, OrganizationMemberId } from "@hazel/schema"
import { Context, Effect, Layer, Option } from "effect"

/**
 * Its checks read the calling actor (`CurrentUser.Context`), which differs on every request, so
 * each method requires it.
 */
export class OrganizationMemberPolicy extends Context.Service<OrganizationMemberPolicy>()(
	"OrganizationMemberPolicy/Policy",
	{
		make: Effect.gen(function* () {
			const policyEntity = "OrganizationMember" as const

			const organizationMemberRepo = yield* OrganizationMemberRepo

			/** An organization keeps an owner: its last one may neither leave nor take another role. */
			const requireOtherOwner = Effect.fn(`${policyEntity}.requireOtherOwner`)(function* (
				member: Pick<OrganizationMember.Type, "organizationId" | "userId">,
			) {
				if (yield* organizationMemberRepo.hasOtherOwner(member.organizationId, member.userId)) return
				return yield* new UnauthorizedError({
					message: "Make someone else an owner first",
					detail: "An organization needs an owner",
				})
			})

			/**
			 * Nobody: a membership begins by accepting an invitation, by a public organization's join
			 * link or by creating the organization, and each of those checks its own conditions.
			 */
			const canCreate = (_organizationId: OrganizationId) =>
				ErrorUtils.refailUnauthorized(
					policyEntity,
					"create",
				)(policy(policyEntity, "create", () => Effect.succeed(false)))

			/**
			 * A member may edit their own membership, admins and owners anyone's. A `role` change is
			 * only for admins and owners: owners may set any role; admins may neither grant `owner`
			 * nor change an owner's role, and the last owner keeps theirs. Pass the requested `role`
			 * (or none for other fields).
			 */
			const canUpdate = (
				id: OrganizationMemberId,
				change?: { readonly role?: OrganizationMember.OrganizationRole },
			) =>
				ErrorUtils.refailUnauthorized(
					policyEntity,
					"update",
				)(
					organizationMemberRepo.with(id, (member) =>
						policy(
							policyEntity,
							"update",
							Effect.fn(`${policyEntity}.update`)(function* (actor) {
								const currentMember = yield* organizationMemberRepo.findByOrgAndUser(
									member.organizationId,
									actor.id,
								)
								const actorRole = Option.map(currentMember, (row) => row.role)
								const isOwner = Option.contains(actorRole, "owner")
								const isAdmin = Option.contains(actorRole, "admin")

								const role = change?.role
								if (role !== undefined && role !== member.role) {
									if (isOwner) {
										if (member.role === "owner") yield* requireOtherOwner(member)
										return true
									}
									if (isAdmin) return role !== "owner" && member.role !== "owner"
									// Members (and outsiders) may not change roles, their own included.
									return false
								}

								if (actor.id === member.userId) return true
								return isOwner || isAdmin
							}),
						),
					),
				)

			/**
			 * A member may leave, owners may remove anyone and admins anyone but an owner. The last
			 * owner stays.
			 */
			const canDelete = (id: OrganizationMemberId) =>
				ErrorUtils.refailUnauthorized(
					policyEntity,
					"delete",
				)(
					organizationMemberRepo.with(id, (member) =>
						policy(
							policyEntity,
							"delete",
							Effect.fn(`${policyEntity}.delete`)(function* (actor) {
								const currentMember = yield* organizationMemberRepo.findByOrgAndUser(
									member.organizationId,
									actor.id,
								)
								const actorRole = Option.map(currentMember, (row) => row.role)
								const allowed =
									actor.id === member.userId ||
									Option.contains(actorRole, "owner") ||
									(Option.contains(actorRole, "admin") && member.role !== "owner")
								if (allowed && member.role === "owner") yield* requireOtherOwner(member)
								return allowed
							}),
						),
					),
				)

			return { canCreate, canUpdate, canDelete } as const
		}),
	},
) {
	static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(OrganizationMemberRepo.layer))
}
