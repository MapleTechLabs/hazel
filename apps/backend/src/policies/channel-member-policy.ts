import { ChannelMemberRepo, ChannelRepo, OrganizationMemberRepo } from "@hazel/backend-core"
import { ErrorUtils, policy } from "@hazel/domain"
import type { Channel } from "@hazel/domain/models"
import { CurrentBotScopes } from "@hazel/domain/scopes"
import type { ChannelId, ChannelMemberId } from "@hazel/schema"
import { Context, Effect, Layer, Option } from "effect"
import { isAdminOrOwner } from "../lib/policy-utils"

/**
 * Its checks read the calling actor (`CurrentUser.Context`), which differs on every request, so
 * each method requires it.
 */
export class ChannelMemberPolicy extends Context.Service<ChannelMemberPolicy>()(
	"ChannelMemberPolicy/Policy",
	{
		make: Effect.gen(function* () {
			const policyEntity = "ChannelMember" as const

			const channelMemberRepo = yield* ChannelMemberRepo
			const channelRepo = yield* ChannelRepo
			const organizationMemberRepo = yield* OrganizationMemberRepo

			/** The channel people join: a thread (Follow) goes by its parent channel. */
			const sourceOf = (channel: Pick<Channel.Type, "id" | "type" | "parentChannelId">) =>
				channel.type === "thread" && channel.parentChannelId !== null
					? Effect.map(
							channelRepo.findById(channel.parentChannelId),
							Option.getOrElse(() => channel),
						)
					: Effect.succeed(channel)

			const canCreate = (channelId: ChannelId) =>
				ErrorUtils.refailUnauthorized(
					policyEntity,
					"create",
				)(
					channelRepo.with(channelId, (channel) =>
						policy(
							policyEntity,
							"create",
							Effect.fn(`${policyEntity}.create`)(function* (actor) {
								const orgMember = yield* organizationMemberRepo.findByOrgAndUser(
									channel.organizationId,
									actor.id,
								)

								if (Option.isNone(orgMember)) return false

								const source = yield* sourceOf(channel)

								// For public channels, any org member can join
								if (source.type === "public") return true

								const isAdmin = isAdminOrOwner(orgMember.value.role)
								const isBot = Option.isSome(
									Option.flatten(yield* Effect.serviceOption(CurrentBotScopes)),
								)
								// Admins join private channels, but a bot is added by someone in it; a
								// direct message is for the people in it.
								if (isAdmin && !isBot && source.type !== "single" && source.type !== "direct")
									return true
								if (!isAdmin && channel.type !== "thread") return false
								const inSource = yield* channelMemberRepo.findByChannelAndUser(
									source.id,
									actor.id,
								)
								return Option.isSome(inSource)
							}),
						),
					),
				)

			/** Adding a bot: to a public channel by any member, to any other by someone in it. */
			const canAddBot = (channelId: ChannelId) =>
				ErrorUtils.refailUnauthorized(
					policyEntity,
					"create",
				)(
					channelRepo.with(channelId, (channel) =>
						policy(
							policyEntity,
							"create",
							Effect.fn(`${policyEntity}.addBot`)(function* (actor) {
								const orgMember = yield* organizationMemberRepo.findByOrgAndUser(
									channel.organizationId,
									actor.id,
								)
								if (Option.isNone(orgMember)) return false
								const source = yield* sourceOf(channel)
								if (source.type === "public") return true
								const inSource = yield* channelMemberRepo.findByChannelAndUser(
									source.id,
									actor.id,
								)
								return Option.isSome(inSource)
							}),
						),
					),
				)

			const canRead = (channelId: ChannelId) =>
				ErrorUtils.refailUnauthorized(
					policyEntity,
					"select",
				)(
					channelRepo.with(channelId, (channel) =>
						policy(
							policyEntity,
							"select",
							Effect.fn(`${policyEntity}.select`)(function* (actor) {
								// Check if user is a member of the channel
								const membership = yield* channelMemberRepo.findByChannelAndUser(
									channelId,
									actor.id,
								)

								if (Option.isSome(membership)) {
									return yield* Effect.succeed(true)
								}

								// Organization admins can read all channel members
								const orgMember = yield* organizationMemberRepo.findByOrgAndUser(
									channel.organizationId,
									actor.id,
								)

								if (Option.isSome(orgMember) && isAdminOrOwner(orgMember.value.role)) {
									return yield* Effect.succeed(true)
								}

								return yield* Effect.succeed(false)
							}),
						),
					),
				)

			const canUpdate = (id: ChannelMemberId) =>
				ErrorUtils.refailUnauthorized(
					policyEntity,
					"update",
				)(
					channelMemberRepo.with(id, (member) =>
						channelRepo.with(member.channelId, (channel) =>
							policy(
								policyEntity,
								"update",
								Effect.fn(`${policyEntity}.update`)(function* (actor) {
									// Self-update always allowed
									if (actor.id === member.userId) {
										return yield* Effect.succeed(true)
									}

									// Organization admins and owners can update any membership
									const orgMember = yield* organizationMemberRepo.findByOrgAndUser(
										channel.organizationId,
										actor.id,
									)

									if (Option.isSome(orgMember) && isAdminOrOwner(orgMember.value.role)) {
										return yield* Effect.succeed(true)
									}

									return yield* Effect.succeed(false)
								}),
							),
						),
					),
				)

			const canDelete = (id: ChannelMemberId) =>
				ErrorUtils.refailUnauthorized(
					policyEntity,
					"delete",
				)(
					channelMemberRepo.with(id, (member) =>
						channelRepo.with(member.channelId, (channel) =>
							policy(
								policyEntity,
								"delete",
								Effect.fn(`${policyEntity}.delete`)(function* (actor) {
									// Self-removal always allowed
									if (actor.id === member.userId) {
										return yield* Effect.succeed(true)
									}

									// Organization admins and owners can remove members
									const orgMember = yield* organizationMemberRepo.findByOrgAndUser(
										channel.organizationId,
										actor.id,
									)

									if (Option.isSome(orgMember) && isAdminOrOwner(orgMember.value.role)) {
										return yield* Effect.succeed(true)
									}

									return yield* Effect.succeed(false)
								}),
							),
						),
					),
				)

			return { canCreate, canAddBot, canRead, canUpdate, canDelete } as const
		}),
	},
) {
	static readonly layer = Layer.effect(this, this.make).pipe(
		Layer.provide(ChannelMemberRepo.layer),
		Layer.provide(ChannelRepo.layer),
		Layer.provide(OrganizationMemberRepo.layer),
	)
}
