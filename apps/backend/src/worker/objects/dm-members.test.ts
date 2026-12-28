/** A direct message is for the people in it: who is added to one, by which calls. */
import { CreateDmChannelRequest, CreateThreadRequest } from "@hazel/domain/rpc"
import type { ChannelId, MessageId, UserId } from "@hazel/schema"
import { Cause, Effect, Exit, Option } from "effect"
import { describe, expect, it } from "vitest"
import type { HazelRpcTag } from "../../rpc/dispatch"
import { encodeInvokePrincipal } from "./principal"
import { accessOf, viewersOf } from "./access-testing"
import { channelTarget } from "./kinds"
import {
	call,
	directoryUser,
	firstRow,
	makeOrg,
	makeWorld,
	membershipOf,
	ok,
	orgMemberOf,
	rows,
	run,
	userOf,
	uuid,
} from "./thread-testing"

const refusal = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined

const unauthorized = expect.objectContaining({ _tag: "UnauthorizedError" })

/** The world, `other` an admin, `follower` too, and a direct message of `owner` and `follower`. */
const makeDmWorld = (type: "single" | "direct" = "single") =>
	Effect.gen(function* () {
		const world = yield* makeWorld()
		const { objects, org, owner, follower, other } = world
		for (const user of [follower, other])
			yield* org.as(owner, "organizationMember.update", {
				id: orgMemberOf(org.object, user),
				role: "admin",
			})
		const dmId: ChannelId = (yield* org.as(
			owner,
			"channel.createDm",
			new CreateDmChannelRequest({ participantIds: [follower], type, organizationId: org.id }),
		)).data.id
		const dm = yield* objects.get(channelTarget(dmId))
		const people = [owner, follower].sort()
		const expectPeople = (expected: ReadonlyArray<UserId> = people) => {
			expect(accessOf(org.object, dmId)).toEqual([...expected].sort())
			expect(viewersOf(dm)).toEqual([...expected].sort())
		}
		expectPeople()
		const ask = (user: UserId, tag: HazelRpcTag, payload: unknown) =>
			call(org.object, org.id, tag, payload, user)
		return { ...world, dmId, dm, expectPeople, ask }
	})

/** A thread on a message in the direct message. */
const threadIn = ({ org, owner, dm, dmId }: Effect.Success<ReturnType<typeof makeDmWorld>>) =>
	Effect.gen(function* () {
		const messageId: MessageId = ok(
			yield* call(
				dm,
				dmId,
				"message.create",
				{
					channelId: dmId,
					content: "a message",
					embeds: null,
					replyToMessageId: null,
					threadChannelId: null,
					authorId: owner,
					deletedAt: null,
				},
				owner,
			),
		).data.id
		const thread = yield* org.as(
			owner,
			"channel.createThread",
			new CreateThreadRequest({ messageId, channelId: dmId, organizationId: org.id }),
		)
		return thread.data.id as ChannelId
	})

describe("who is added to a direct message", () => {
	for (const type of ["single", "direct"] as const)
		it(`goes by who is in it, whatever their role (${type})`, () =>
			run(
				Effect.gen(function* () {
					const { other, dmId, expectPeople, ask } = yield* makeDmWorld(type)
					const joined = yield* ask(other, "channelMember.create", { channelId: dmId })
					expect(refusal(joined)).toEqual(unauthorized)
					expectPeople()
				}),
			))

	it("someone in it asks again and keeps the one membership", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeDmWorld()
				const { follower, dmId, expectPeople, ask } = world
				const again = ok(yield* ask(follower, "channelMember.create", { channelId: dmId }))
				expect(again.data.id).toBe(membershipOf(world, dmId, follower))
				expectPeople()
			}),
		))

	it("leaving ends the membership, whatever the role", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeDmWorld("direct")
				const { org, owner, follower, dmId, expectPeople, ask } = world
				const id = membershipOf(world, dmId, follower)
				yield* org.as(follower, "channelMember.delete", { id })
				expectPeople([owner])
				const joined = yield* ask(follower, "channelMember.create", { channelId: dmId })
				expect(refusal(joined)).toEqual(unauthorized)
				yield* ask(follower, "channelMember.update", { id, isHidden: false, deletedAt: null })
				expectPeople([owner])
				expect(
					rows(
						org.object,
						`SELECT id FROM channel_members WHERE channelId = ? AND userId = ? AND deletedAt IS NULL`,
						dmId,
						follower,
					),
				).toEqual([])
			}),
		))

	it("its type stays, and with it its people", () =>
		run(
			Effect.gen(function* () {
				const { org, owner, dmId, expectPeople } = yield* makeDmWorld()
				// Past the client's schema: the object decodes what it is sent.
				yield* org.object.invoke({
					objectId: org.id,
					tag: "channel.update",
					payload: { id: dmId, name: "renamed", type: "public" },
					principal: yield* encodeInvokePrincipal({ user: userOf(owner), botScopes: null }),
				})
				expect(firstRow(org.object, `SELECT name, type FROM channels WHERE id = ?`, dmId)).toEqual({
					name: "renamed",
					type: "single",
				})
				expectPeople()
			}),
		))

	it("its threads are followed by the people in it, whatever their role", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeDmWorld()
				const { org, owner, follower, other, ask } = world
				const threadId = yield* threadIn(world)
				const followed = yield* ask(other, "channelMember.create", { channelId: threadId })
				expect(refusal(followed)).toEqual(unauthorized)
				yield* org.as(owner, "organizationMember.update", {
					id: orgMemberOf(org.object, follower),
					role: "member",
				})
				ok(yield* ask(follower, "channelMember.create", { channelId: threadId }))
				expect(membershipOf(world, threadId, follower)).toBeDefined()
			}),
		))

	it("a private channel is joined by any admin", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeDmWorld()
				const { org, other, parentId, threadId, ask } = world
				yield* org.as(other, "channelMember.delete", { id: membershipOf(world, parentId, other) })
				ok(yield* ask(other, "channelMember.create", { channelId: threadId }))
				ok(yield* ask(other, "channelMember.create", { channelId: parentId }))
				expect(accessOf(org.object, parentId)).toContain(other)
			}),
		))

	it("goes for a bot with the scope too", () =>
		run(
			Effect.gen(function* () {
				const { org, other: bot, dmId, expectPeople } = yield* makeDmWorld()
				const joined = yield* call(
					org.object,
					org.id,
					"channelMember.create",
					{ channelId: dmId },
					bot,
					["channel-members:write"],
				)
				expect(refusal(joined)).toEqual(unauthorized)
				expectPeople()
			}),
		))
})

describe("a direct message shared with another organization", () => {
	const share = (channelId: ChannelId) => ({
		channelId,
		target: { kind: "slug", value: "elsewhere" },
		allowGuestMemberAdds: true,
	})

	it("is shared, and given more people, by an admin who is in it", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, owner, follower, other, dmId, expectPeople, ask } =
					yield* makeDmWorld("direct")
				const outsider = uuid() as UserId
				yield* directoryUser(objects, outsider)
				yield* makeOrg(objects, "elsewhere", outsider, [])

				expect(refusal(yield* ask(other, "connectShare.invite.create", share(dmId)))).toEqual(
					unauthorized,
				)
				expect(rows(org.object, `SELECT id FROM connect_conversations`)).toEqual([])
				ok(yield* ask(owner, "connectShare.invite.create", share(dmId)))

				const add = { channelId: dmId, userId: other }
				expect(refusal(yield* ask(other, "connectShare.member.add", add))).toEqual(unauthorized)
				expectPeople()
				ok(yield* ask(follower, "connectShare.member.add", add))
				expectPeople([owner, follower, other])
			}),
		))

	it("an ordinary member in it leaves adding people to the admins in it", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, owner, follower, other, dmId, expectPeople, ask } =
					yield* makeDmWorld("direct")
				const outsider = uuid() as UserId
				yield* directoryUser(objects, outsider)
				yield* makeOrg(objects, "elsewhere", outsider, [])
				ok(yield* ask(owner, "connectShare.invite.create", share(dmId)))
				yield* org.as(owner, "organizationMember.update", {
					id: orgMemberOf(org.object, follower),
					role: "member",
				})
				const add = { channelId: dmId, userId: other }
				expect(refusal(yield* ask(follower, "connectShare.member.add", add))).toEqual(unauthorized)
				expectPeople()
			}),
		))

	it("an admin bot in it, with the scope, does what an admin in it does", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeDmWorld("direct")
				const { objects, org, owner, follower: bot, other, dmId, expectPeople, ask } = world
				const outsider = uuid() as UserId
				yield* directoryUser(objects, outsider)
				yield* makeOrg(objects, "elsewhere", outsider, [])
				ok(yield* ask(owner, "connectShare.invite.create", share(dmId)))
				const threadId = yield* threadIn(world)
				const askAsBot = (tag: HazelRpcTag, payload: unknown) =>
					call(org.object, org.id, tag, payload, bot, ["channel-members:write"])

				const again = ok(yield* askAsBot("channelMember.create", { channelId: dmId }))
				expect(again.data.id).toBe(membershipOf(world, dmId, bot))
				ok(yield* askAsBot("channelMember.create", { channelId: threadId }))
				ok(yield* askAsBot("connectShare.member.add", { channelId: dmId, userId: other }))
				expectPeople([owner, bot, other])
			}),
		))
})
