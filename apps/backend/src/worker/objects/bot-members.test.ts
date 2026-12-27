/** How a bot becomes a member of a channel: a public one by itself, any other by someone in it. */
import { CreateDmChannelRequest } from "@hazel/domain/rpc"
import type { ApiScope } from "@hazel/domain/scopes"
import type { ChannelId, UserId } from "@hazel/schema"
import { Cause, Effect, Exit, Option } from "effect"
import { describe, expect, it } from "vitest"
import type { HazelRpcTag } from "../../rpc/dispatch"
import { accessOf } from "./access-testing"
import {
	call,
	directoryUser,
	makeOrg,
	makeWorld,
	membershipOf,
	ok,
	orgMemberOf,
	rows,
	run,
	uuid,
} from "./thread-testing"

const SCOPES: ReadonlyArray<ApiScope> = ["channels:read", "channel-members:write"]
const ROLES = ["member", "admin", "owner"] as const

const refusal = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined
const unauthorized = expect.objectContaining({ _tag: "UnauthorizedError" })

/** A channel of the people, `other` an admin who left it, and a bot with a role. */
const makeBotWorld = (role: (typeof ROLES)[number], type: "public" | "private" = "private") =>
	Effect.gen(function* () {
		const world = yield* makeWorld(type)
		const { org, owner, other, parentId } = world
		const setRole = (user: UserId, to: (typeof ROLES)[number]) =>
			org.as(owner, "organizationMember.update", { id: orgMemberOf(org.object, user), role: to })
		yield* setRole(other, "admin")
		yield* org.as(other, "channelMember.delete", { id: membershipOf(world, parentId, other) })
		const bot: UserId = (yield* org.as(owner, "bot.create", {
			name: "Helper",
			scopes: [...SCOPES],
			organizationId: org.id,
		})).data.userId
		if (role !== "member") yield* setRole(bot, role)
		const asBot = (tag: HazelRpcTag, payload: unknown) =>
			call(org.object, org.id, tag, payload, bot, SCOPES)
		const as = (user: UserId, tag: HazelRpcTag, payload: unknown) =>
			call(org.object, org.id, tag, payload, user)
		const isMember = (channelId: ChannelId, user: UserId = bot) =>
			rows(
				org.object,
				`SELECT id FROM channel_members WHERE channelId = ? AND userId = ? AND deletedAt IS NULL`,
				channelId,
				user,
			).length === 1
		return { ...world, bot, asBot, as, isMember }
	})

describe("a bot joins", () => {
	it.each(ROLES)("a public channel and its threads (%s)", (role) =>
		run(
			Effect.gen(function* () {
				const { asBot, isMember, parentId, threadId } = yield* makeBotWorld(role, "public")
				for (const channelId of [parentId, threadId]) {
					ok(yield* asBot("channelMember.create", { channelId }))
					expect(isMember(channelId)).toBe(true)
				}
			}),
		),
	)

	it.each(ROLES)("no private channel, direct message or thread of one (%s)", (role) =>
		run(
			Effect.gen(function* () {
				const { org, owner, follower, bot, asBot, isMember, parentId, threadId } =
					yield* makeBotWorld(role)
				const dm = (type: "single" | "direct") =>
					Effect.map(
						org.as(
							owner,
							"channel.createDm",
							new CreateDmChannelRequest({
								participantIds: [follower],
								type,
								organizationId: org.id,
							}),
						),
						({ data }) => data.id as ChannelId,
					)
				for (const channelId of [parentId, threadId, yield* dm("single"), yield* dm("direct")]) {
					const joined = yield* asBot("channelMember.create", { channelId })
					expect(refusal(joined)).toEqual(unauthorized)
					expect(isMember(channelId)).toBe(false)
					expect(accessOf(org.object, channelId)).not.toContain(bot)
				}
			}),
		),
	)

	it("the threads of a private channel it is in", () =>
		run(
			Effect.gen(function* () {
				const { org, owner, asBot, isMember } = yield* makeBotWorld("member")
				const channelId = uuid() as ChannelId
				yield* org.as(owner, "channel.create", {
					id: channelId,
					name: "room",
					icon: null,
					type: "private",
					organizationId: org.id,
					parentChannelId: null,
					sectionId: null,
					addAllMembers: true,
				})
				const threadId = uuid() as ChannelId
				org.object.storage.db
					.prepare(
						`INSERT INTO channels (id, name, type, organizationId, parentChannelId) VALUES (?, 'thread', 'thread', ?, ?)`,
					)
					.run(threadId, org.id, channelId)
				ok(yield* asBot("channelMember.create", { channelId: threadId }))
				expect(isMember(threadId)).toBe(true)
			}),
		))
})

describe("a person", () => {
	it("joins a private channel as an admin", () =>
		run(
			Effect.gen(function* () {
				const { other, as, isMember, parentId } = yield* makeBotWorld("member")
				ok(yield* as(other, "channelMember.create", { channelId: parentId }))
				expect(isMember(parentId, other)).toBe(true)
			}),
		))
})

describe("a shared channel", () => {
	const makeShared = (type: "public" | "private") =>
		Effect.gen(function* () {
			const world = yield* makeBotWorld("admin", type)
			const { objects, org, owner, parentId } = world
			const guest = uuid() as UserId
			yield* directoryUser(objects, guest)
			const beta = yield* makeOrg(objects, "beta", guest, [])
			const invite = yield* org.as(owner, "connectShare.invite.create", {
				channelId: parentId,
				target: { kind: "slug", value: "beta" },
				allowGuestMemberAdds: true,
			})
			yield* beta.as(guest, "connectShare.invite.accept", {
				inviteId: invite.data.id,
				guestOrganizationId: beta.id,
			})
			yield* beta.object.afterCommit
			yield* org.object.afterCommit
			return { ...world, beta, guest }
		})

	it("a private one gets a bot from an admin who is in it", () =>
		run(
			Effect.gen(function* () {
				const { owner, other, bot, asBot, as, isMember, parentId } = yield* makeShared("private")
				const add = { channelId: parentId, userId: bot }
				expect(refusal(yield* asBot("connectShare.member.add", add))).toEqual(unauthorized)
				expect(refusal(yield* as(other, "connectShare.member.add", add))).toEqual(unauthorized)
				expect(isMember(parentId)).toBe(false)
				ok(yield* as(owner, "connectShare.member.add", add))
				expect(isMember(parentId)).toBe(true)
			}),
		))

	it("a private one gets people from any admin", () =>
		run(
			Effect.gen(function* () {
				const { other, as, isMember, parentId } = yield* makeShared("private")
				ok(yield* as(other, "connectShare.member.add", { channelId: parentId, userId: other }))
				expect(isMember(parentId, other)).toBe(true)
			}),
		))

	it("a public one gets a bot from any member", () =>
		run(
			Effect.gen(function* () {
				const { other, bot, as, isMember, parentId } = yield* makeShared("public")
				ok(yield* as(other, "connectShare.member.add", { channelId: parentId, userId: bot }))
				expect(isMember(parentId)).toBe(true)
			}),
		))

	it("is taken into the other organization by one of its people, not by a bot", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, owner, parentId } = yield* makeBotWorld("member")
				const guest = uuid() as UserId
				yield* directoryUser(objects, guest)
				const beta = yield* makeOrg(objects, "beta", guest, [])
				const bot: UserId = (yield* beta.as(guest, "bot.create", {
					name: "Guest",
					scopes: [...SCOPES],
					organizationId: beta.id,
				})).data.userId
				yield* beta.as(guest, "organizationMember.update", {
					id: orgMemberOf(beta.object, bot),
					role: "admin",
				})
				const invite = yield* org.as(owner, "connectShare.invite.create", {
					channelId: parentId,
					target: { kind: "slug", value: "beta" },
					allowGuestMemberAdds: true,
				})
				const copies = () =>
					rows<{ channelId: ChannelId }>(
						beta.object,
						`SELECT channelId FROM connect_conversation_channels WHERE role = 'guest'`,
					)
				const payload = { inviteId: invite.data.id, guestOrganizationId: beta.id }
				const byBot = yield* call(beta.object, beta.id, "connectShare.invite.accept", payload, bot, [
					...SCOPES,
					"organizations:write",
				])
				expect(refusal(byBot)).toEqual(unauthorized)
				expect(copies()).toEqual([])

				// The invite is still open, for a person.
				yield* beta.as(guest, "connectShare.invite.accept", payload)
				const [copy] = copies()
				expect(accessOf(beta.object, copy!.channelId)).toEqual([guest])
			}),
		))

	it("the other organization's bots do not join its copy of a private one", () =>
		run(
			Effect.gen(function* () {
				const { beta, guest } = yield* makeShared("private")
				const bot: UserId = (yield* beta.as(guest, "bot.create", {
					name: "Guest",
					scopes: [...SCOPES],
					organizationId: beta.id,
				})).data.userId
				yield* beta.as(guest, "organizationMember.update", {
					id: orgMemberOf(beta.object, bot),
					role: "admin",
				})
				const [mount] = rows<{ channelId: ChannelId }>(
					beta.object,
					`SELECT channelId FROM connect_conversation_channels WHERE organizationId = ?`,
					beta.id,
				)
				const payload = { channelId: mount?.channelId }
				const joined = yield* call(beta.object, beta.id, "channelMember.create", payload, bot, SCOPES)
				expect(refusal(joined)).toEqual(unauthorized)
			}),
		))
})
