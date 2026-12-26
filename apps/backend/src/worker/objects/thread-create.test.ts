/** `channel.createThread`: who opens a thread in a channel, and on which messages. */
import { CreateDmChannelRequest, CreateThreadRequest } from "@hazel/domain/rpc"
import type { ApiScope } from "@hazel/domain/scopes"
import { derivedThreadChannelId } from "@hazel/domain/thread-id"
import type { ChannelId, MessageId, UserId } from "@hazel/schema"
import { Cause, Context, Effect, Exit, Option } from "effect"
import { describe, expect, it, vi } from "vitest"
import { Directory } from "../../services/directory"
import { accessOf, makeSharedWorld } from "./access-testing"
import { channelTarget } from "./kinds"
import type { TestObject } from "./testing"
import {
	call,
	makeWorld,
	messageIn,
	ok,
	orgMemberOf,
	removeFromParent,
	rows,
	run,
	uuid,
	type World,
} from "./thread-testing"

interface ThreadOn {
	readonly id?: ChannelId
	readonly messageId: MessageId
	readonly channelId: ChannelId
}

type Org = World["org"]

const start = (org: Org, user: UserId, on: ThreadOn, botScopes: ReadonlyArray<ApiScope> | null = null) =>
	call(
		org.object,
		org.id,
		"channel.createThread",
		new CreateThreadRequest({ ...on, organizationId: org.id }),
		user,
		botScopes,
	)

const makeAdmin = (org: Org, by: UserId, user: UserId) =>
	org.as(by, "organizationMember.update", { id: orgMemberOf(org.object, user), role: "admin" })

/** The world with everyone an admin: the role that starts threads (`channels:write`). */
const makeAdminWorld = (type?: "public" | "private") =>
	Effect.gen(function* () {
		const world = yield* makeWorld(type)
		yield* makeAdmin(world.org, world.owner, world.follower)
		yield* makeAdmin(world.org, world.owner, world.other)
		return world
	})

const refusal = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined

const refusedAs = (tag: string) => expect.objectContaining({ _tag: tag })

const threadsIn = (org: Org, parentId: ChannelId) =>
	rows<{ id: ChannelId }>(org.object, `SELECT id FROM channels WHERE parentChannelId = ?`, parentId).map(
		(row) => row.id,
	)

const linkOf = (world: World, messageId: MessageId) =>
	rows<{ threadChannelId: ChannelId | null }>(
		world.parent,
		`SELECT threadChannelId FROM messages WHERE id = ?`,
		messageId,
	)

describe("channel.createThread is for the channel's readers", () => {
	it("a private channel: admins in it start threads, admins outside it do not", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeAdminWorld()
				const { org, owner, follower, other, parent, parentId, threadId } = world
				const messageId = yield* messageIn(parent, parentId, other)
				yield* removeFromParent(world, owner)

				const refused = yield* start(org, follower, { messageId, channelId: parentId })
				expect(refusal(refused)).toEqual(refusedAs("UnauthorizedError"))
				expect(threadsIn(org, parentId)).toEqual([threadId])
				expect(linkOf(world, messageId)).toEqual([{ threadChannelId: null }])

				const created = ok(yield* start(org, other, { messageId, channelId: parentId }))
				expect(linkOf(world, messageId)).toEqual([{ threadChannelId: created.data.id }])
			}),
		))

	it("a thread that is there already is returned to the channel's readers only", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeAdminWorld()
				const { org, owner, follower, other, parentId, threadId, messageId } = world
				yield* removeFromParent(world, owner)
				for (const on of [
					// The same thread again, by its id and by its message.
					{ id: threadId, messageId, channelId: parentId },
					{ messageId, channelId: parentId },
					// A message inside the thread.
					{ messageId, channelId: threadId },
				]) {
					expect(refusal(yield* start(org, follower, on))).toEqual(refusedAs("UnauthorizedError"))
					expect(ok(yield* start(org, other, on)).data.id).toBe(threadId)
				}
			}),
		))

	it("a public channel: any admin, in the channel or not", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeAdminWorld("public")
				const { org, follower, owner, parent, parentId } = world
				yield* removeFromParent(world, follower)
				const messageId = yield* messageIn(parent, parentId, owner)
				const created = ok(yield* start(org, follower, { messageId, channelId: parentId }))
				expect(linkOf(world, messageId)).toEqual([{ threadChannelId: created.data.id }])
				const outside = yield* start(org, uuid() as UserId, { messageId, channelId: parentId })
				expect(refusal(outside)).toEqual(refusedAs("UnauthorizedError"))
			}),
		))

	it("a direct message: the people in it", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, owner, follower, other } = yield* makeAdminWorld()
				const channelId: ChannelId = (yield* org.as(
					follower,
					"channel.createDm",
					new CreateDmChannelRequest({
						participantIds: [other],
						type: "single",
						organizationId: org.id,
					}),
				)).data.id
				const dm = yield* objects.get(channelTarget(channelId))
				const messageId = yield* messageIn(dm, channelId, follower)
				expect(refusal(yield* start(org, owner, { messageId, channelId }))).toEqual(
					refusedAs("UnauthorizedError"),
				)
				const created = ok(yield* start(org, other, { messageId, channelId }))
				expect(accessOf(org.object, created.data.id)).toEqual([follower, other].sort())
			}),
		))

	it("a bot: with the scope, in the channels it reads", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeAdminWorld()
				const { org, owner, follower: bot, parent, parentId } = world
				const first = { messageId: yield* messageIn(parent, parentId, owner), channelId: parentId }
				expect(refusal(yield* start(org, bot, first, ["messages:write"]))).toEqual(
					refusedAs("UnauthorizedError"),
				)
				const created = ok(yield* start(org, bot, first, ["channels:write"]))
				expect(created.data.id).toBe(yield* derivedThreadChannelId(first.messageId))
				expect(ok(yield* start(org, bot, first, ["channels:write"])).data.id).toBe(created.data.id)

				yield* removeFromParent(world, owner)
				expect(refusal(yield* start(org, bot, first, ["channels:write"]))).toEqual(
					refusedAs("UnauthorizedError"),
				)
			}),
		))

	it("a shared channel: the host's readers there, a guest organization's in its own mount", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeSharedWorld
				const { org, beta, owner, guestOwner, guest, parent, parentId, mountId } = world
				const messageId = yield* messageIn(parent, parentId, owner)
				yield* makeAdmin(beta, guestOwner, guest)
				expect(refusal(yield* start(org, guestOwner, { messageId, channelId: parentId }))).toEqual(
					refusedAs("UnauthorizedError"),
				)
				expect(refusal(yield* start(beta, guest, { messageId, channelId: mountId }))).toEqual(
					refusedAs("UnauthorizedError"),
				)
				const inMount = { id: uuid() as ChannelId, messageId, channelId: mountId }
				expect(ok(yield* start(beta, guestOwner, inMount)).data.parentChannelId).toBe(mountId)
				ok(yield* start(org, owner, { messageId, channelId: parentId }))
			}),
		))
})

describe("channel.createThread starts on a message of the channel", () => {
	it("a message of another channel, a deleted one and an unknown one are not found", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeAdminWorld()
				const { objects, org, owner, parent, parentId, threadId } = world
				const secondId = uuid() as ChannelId
				yield* org.as(owner, "channel.create", {
					id: secondId,
					name: "second",
					icon: null,
					type: "public",
					organizationId: org.id,
					parentChannelId: null,
					sectionId: null,
				})
				const second = yield* objects.get(channelTarget(secondId))
				const elsewhere = yield* messageIn(second, secondId, owner)
				const deleted = yield* messageIn(parent, parentId, owner)
				ok(
					yield* call(
						parent,
						parentId,
						"message.delete",
						{ id: deleted, channelId: parentId },
						owner,
					),
				)
				for (const messageId of [elsewhere, deleted, uuid() as MessageId])
					expect(refusal(yield* start(org, owner, { messageId, channelId: parentId }))).toEqual(
						refusedAs("MessageNotFoundError"),
					)
				expect(threadsIn(org, parentId)).toEqual([threadId])
				// Its own channel still gets the thread whose id follows from the message.
				const created = ok(yield* start(org, owner, { messageId: elsewhere, channelId: secondId }))
				expect(created.data.id).toBe(yield* derivedThreadChannelId(elsewhere))
			}),
		))

	it("a message marked as deleted is not found", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeAdminWorld()
				const { org, owner, parent, parentId, threadId } = world
				const messageId = yield* messageIn(parent, parentId, owner)
				// As chat sync leaves a message deleted at the provider: the row stays.
				parent.storage.db
					.prepare(`UPDATE messages SET deletedAt = ? WHERE id = ?`)
					.run(Date.now(), messageId)
				expect(refusal(yield* start(org, owner, { messageId, channelId: parentId }))).toEqual(
					refusedAs("MessageNotFoundError"),
				)
				expect(threadsIn(org, parentId)).toEqual([threadId])
				expect(linkOf(world, messageId)).toEqual([{ threadChannelId: null }])
			}),
		))

	it("a thread id names a thread of the same channel, or a new one", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeAdminWorld()
				const { objects, org, owner, follower, threadId, parentId } = world
				const openId = uuid() as ChannelId
				yield* org.as(owner, "channel.create", {
					id: openId,
					name: "open",
					icon: null,
					type: "public",
					organizationId: org.id,
					parentChannelId: null,
					sectionId: null,
				})
				const open = yield* objects.get(channelTarget(openId))
				const messageId = yield* messageIn(open, openId, owner)
				yield* removeFromParent(world, owner)
				const channels = () => rows(org.object, `SELECT * FROM channels ORDER BY id`)
				const before = channels()

				// A thread of a channel the caller is not in, and that channel itself.
				for (const id of [threadId, parentId])
					expect(
						refusal(yield* start(org, follower, { id, messageId, channelId: openId })),
					).toEqual(refusedAs("InvalidChannelRequestError"))
				expect(channels()).toEqual(before)
				expect(accessOf(org.object, threadId)).not.toContain(follower)
				expect(rows(open, `SELECT threadChannelId FROM messages WHERE id = ?`, messageId)).toEqual([
					{ threadChannelId: null },
				])
			}),
		))

	it("a thread id is new in every organization", () =>
		run(
			Effect.gen(function* () {
				const { org, beta, owner, guestOwner, parent, parentId, mountId } = yield* makeSharedWorld
				const channelId = uuid() as ChannelId
				yield* beta.as(guestOwner, "channel.create", {
					id: channelId,
					name: "theirs",
					icon: null,
					type: "public",
					organizationId: beta.id,
					parentChannelId: null,
					sectionId: null,
				})
				const messageId = yield* messageIn(parent, parentId, owner)
				const before = threadsIn(org, parentId)
				for (const id of [channelId, mountId])
					expect(refusal(yield* start(org, owner, { id, messageId, channelId: parentId }))).toEqual(
						refusedAs("InvalidChannelRequestError"),
					)
				expect(threadsIn(org, parentId)).toEqual(before)
			}),
		))

	/** Runs `between` while the next request waits for the channel's answer about its message. */
	const whileAsking = <A, E>(channel: TestObject, between: Effect.Effect<A, E>) => {
		const answer = channel.call
		vi.spyOn(channel, "call").mockImplementationOnce((request) =>
			Effect.andThen(Effect.orDie(between), answer(request)),
		)
	}

	it("two requests at once open one thread", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeAdminWorld()
				const { org, owner, other, parent, parentId, threadId } = world
				const on = { messageId: yield* messageIn(parent, parentId, owner), channelId: parentId }
				const seen: Array<ChannelId> = []
				whileAsking(
					parent,
					Effect.map(start(org, other, on), (exit) => seen.push(ok(exit).data.id)),
				)
				const created: ChannelId = ok(yield* start(org, owner, on)).data.id
				expect(seen).toEqual([created])
				expect(threadsIn(org, parentId).sort()).toEqual([threadId, created].sort())
			}),
		))

	it("a request whose thread was opened while its id was looked up returns that thread", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeAdminWorld()
				const { objects, org, owner, other, parent, parentId, threadId } = world
				const messageId = yield* messageIn(parent, parentId, owner)
				const on = { messageId, channelId: parentId }
				const id = yield* derivedThreadChannelId(messageId)
				const directory = Context.get(objects.directory, Directory)
				const lookup = directory.channel
				let first: ChannelId | undefined
				vi.spyOn(directory, "channel").mockImplementation((channelId) =>
					Effect.gen(function* () {
						if (channelId === id && first === undefined) {
							first = id
							first = ok(yield* Effect.orDie(start(org, other, on))).data.id
						}
						return yield* lookup(channelId)
					}),
				)
				expect(ok(yield* start(org, owner, on)).data.id).toBe(id)
				expect(first).toBe(id)
				expect(threadsIn(org, parentId).sort()).toEqual([threadId, id].sort())
			}),
		))

	it("access that ended before the thread was made counts", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeAdminWorld()
				const { org, owner, follower, parent, parentId, threadId } = world
				const on = { messageId: yield* messageIn(parent, parentId, owner), channelId: parentId }
				whileAsking(parent, removeFromParent(world, owner))
				expect(refusal(yield* start(org, follower, on))).toEqual(refusedAs("UnauthorizedError"))
				expect(threadsIn(org, parentId)).toEqual([threadId])
			}),
		))
})
