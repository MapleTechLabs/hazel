import { ChannelMemberRepo, ChannelRepo } from "@hazel/backend-core"
import { CurrentUser, ErrorUtils, PermissionError } from "@hazel/domain"
import type { Channel } from "@hazel/domain/models"
import type { ChannelId, OrganizationId } from "@hazel/schema"
import { Context, Effect, Layer, Option } from "effect"
import { withAnnotatedScope } from "../lib/policy-utils"
import { OrgResolver } from "../services/org-resolver"

/**
 * Its checks read the calling actor (`CurrentUser.Context`) and the RPC's declared scopes
 * (`CurrentRpcScopes`): both differ on every request, so each method requires them.
 */
export class ChannelPolicy extends Context.Service<ChannelPolicy>()("ChannelPolicy/Policy", {
	make: Effect.gen(function* () {
		const policyEntity = "Channel" as const

		const orgResolver = yield* OrgResolver
		const channelRepo = yield* ChannelRepo
		const channelMemberRepo = yield* ChannelMemberRepo

		/** A direct message, and a thread of one, is changed by someone in it. */
		const requireInDirectMessage = Effect.fn("ChannelPolicy.requireInDirectMessage")(function* (
			channel: Pick<Channel.Type, "id" | "type" | "parentChannelId">,
		) {
			const parent =
				channel.type === "thread" && channel.parentChannelId !== null
					? yield* channelRepo.findById(channel.parentChannelId)
					: Option.none()
			const source = Option.getOrElse(parent, () => channel)
			if (source.type !== "single" && source.type !== "direct") return
			const actor = yield* CurrentUser.Context
			const membership = yield* channelMemberRepo.findByChannelAndUser(source.id, actor.id)
			if (Option.isNone(membership)) {
				return yield* new PermissionError({ message: "You are not in this direct message" })
			}
		})

		const canCreate = (organizationId: OrganizationId) =>
			ErrorUtils.refailUnauthorized(
				policyEntity,
				"create",
			)(
				withAnnotatedScope((scope) =>
					orgResolver.requireScope(organizationId, scope, policyEntity, "create"),
				),
			)

		const canUpdate = (id: ChannelId) =>
			ErrorUtils.refailUnauthorized(
				policyEntity,
				"update",
			)(
				channelRepo.with(id, (channel) =>
					withAnnotatedScope((scope) =>
						orgResolver.requireAdminOrOwner(
							channel.organizationId,
							scope,
							policyEntity,
							"update",
						),
					).pipe(Effect.andThen(requireInDirectMessage(channel))),
				),
			)

		const canDelete = (id: ChannelId) =>
			ErrorUtils.refailUnauthorized(
				policyEntity,
				"delete",
			)(
				channelRepo.with(id, (channel) =>
					withAnnotatedScope((scope) =>
						orgResolver.requireAdminOrOwner(
							channel.organizationId,
							scope,
							policyEntity,
							"delete",
						),
					).pipe(Effect.andThen(requireInDirectMessage(channel))),
				),
			)

		return { canUpdate, canDelete, canCreate } as const
	}),
}) {
	static readonly layer = Layer.effect(this, this.make).pipe(
		Layer.provide(ChannelRepo.layer),
		Layer.provide(ChannelMemberRepo.layer),
		Layer.provide(OrgResolver.layer),
	)
}
