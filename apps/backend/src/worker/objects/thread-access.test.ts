/**
 * A thread's access is its parent channel's, whichever path recomputed it. A thread's own
 * `channel_members` rows are for notifications. Checked where access is used: the org's
 * `channel_access`, the thread's `channel_viewers`, and the sockets open on both objects.
 */
import { SQLite, schema } from "@hazel/db"
import { CurrentUser } from "@hazel/domain"
import { CreateThreadRequest } from "@hazel/domain/rpc"
import { SyncCloseCode } from "@hazel/domain/sync"
import type { ChannelId, MessageId, OrganizationId, UserId } from "@hazel/schema"
import { type FakeSocket, makeFakeSocket } from "@hazel/sync-do/testing"
import { Cause, Effect, Exit, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { decodeExit, encodePayload, type HazelRpcTag, rpcFor } from "../../rpc/dispatch"
import { Directory } from "../../services/directory"
import { channelTarget, orgTarget } from "./kinds"
import { encodeInvokePrincipal } from "./principal"
import { makeTestObjects, type TestObject, type TestObjects } from "./testing"

const uuid = () => crypto.randomUUID()

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, E>)

const call = (object: TestObject, objectId: string, tag: HazelRpcTag, payload: unknown, user: UserId) =>
	Effect.gen(function* () {
		const rpc = yield* rpcFor(tag)
		const response = yield* object.invoke({
			objectId,
			tag,
			payload: yield* encodePayload(rpc, payload),
			principal: yield* encodeInvokePrincipal({
				user: new CurrentUser.Schema({
					id: user,
					role: "member",
					email: `${user}@example.com`,
					isOnboarded: true,
					timezone: null,
					settings: null,
				}),
				botScopes: null,
			}),
		})
		return yield* decodeExit(rpc, structuredClone(response).exit)
	})

const ok = <A>(exit: Exit.Exit<A, unknown>) => {
	if (Exit.isFailure(exit)) throw new Error(Cause.pretty(exit.cause))
	return exit.value as any
}

const rows = <T>(object: TestObject, query: string, ...params: Array<string>) =>
	object.storage.db.prepare(query).all(...params) as Array<T>

const directoryUser = (objects: TestObjects, id: UserId) =>
	Effect.flatMap(Directory, (directory) =>
		directory.db.run(
			SQLite.insertInto(schema.usersTable).values({
				id,
				externalId: `ext-${id}`,
				email: `${id}@example.com`,
				firstName: "First",
				lastName: "Last",
			}),
		),
	).pipe(Effect.provideContext(objects.directory), Effect.orDie)

/** An org of `owner` and the others, joined by its public link. */
const makeOrg = (objects: TestObjects, slug: string, owner: UserId, others: ReadonlyArray<UserId>) =>
	Effect.gen(function* () {
		const id = uuid() as OrganizationId
		const object = yield* objects.get(orgTarget(id))
		const as = (user: UserId, tag: HazelRpcTag, payload: unknown) =>
			Effect.map(call(object, id, tag, payload, user), ok)
		yield* as(owner, "organization.create", {
			name: slug,
			slug,
			logoUrl: null,
			settings: null,
			isPublic: false,
		})
		yield* as(owner, "organization.setPublicMode", { id, isPublic: true })
		const join = (user: UserId) => as(user, "organization.joinViaPublicInvite", { slug })
		yield* Effect.forEach(others, join, { discard: true })
		return { id, object, as, join }
	})

/** A channel of everyone in the org, with a thread that `follower` follows. */
const makeWorld = (type: "public" | "private" = "private") =>
	Effect.gen(function* () {
		const objects = yield* makeTestObjects
		const [owner, follower, other] = [uuid(), uuid(), uuid()] as [UserId, UserId, UserId]
		yield* Effect.forEach([owner, follower, other], (id) => directoryUser(objects, id))
		const org = yield* makeOrg(objects, "acme", owner, [follower, other])
		const parentId = uuid() as ChannelId
		yield* org.as(owner, "channel.create", {
			id: parentId,
			name: "secret",
			icon: null,
			type,
			organizationId: org.id,
			parentChannelId: null,
			sectionId: null,
			addAllMembers: true,
		})
		const threadId = (yield* org.as(
			owner,
			"channel.createThread",
			new CreateThreadRequest({
				messageId: uuid() as MessageId,
				channelId: parentId,
				organizationId: org.id,
			}),
		)).data.id as ChannelId
		yield* org.as(follower, "channelMember.create", { channelId: threadId })
		const thread = yield* objects.get(channelTarget(threadId))
		return { objects, org, owner, follower, other, parentId, threadId, thread }
	})

type World = Effect.Success<ReturnType<typeof makeWorld>>

const membershipOf = (world: World, channelId: ChannelId, user: UserId) =>
	rows<{ id: string }>(
		world.org.object,
		`SELECT id FROM channel_members WHERE channelId = ? AND userId = ? AND deletedAt IS NULL`,
		channelId,
		user,
	)[0]!.id

const orgMemberOf = (org: TestObject, user: UserId) =>
	rows<{ id: string }>(org, `SELECT id FROM organization_members WHERE userId = ?`, user)[0]!.id

const accessOf = (org: TestObject, channelId: ChannelId) =>
	rows<{ userId: UserId }>(org, `SELECT userId FROM channel_access WHERE channelId = ?`, channelId)
		.map((row) => row.userId)
		.sort()

const viewersOf = (object: TestObject) =>
	rows<{ userId: UserId }>(object, `SELECT userId FROM channel_viewers`)
		.map((row) => row.userId)
		.sort()

/** The thread's readers, the same in the org and in the thread's own object. */
const expectReaders = (world: World, users: ReadonlyArray<UserId>) => {
	expect(accessOf(world.org.object, world.threadId)).toEqual([...users].sort())
	expect(viewersOf(world.thread)).toEqual([...users].sort())
}

const open = (object: TestObject, userId: UserId) =>
	Effect.gen(function* () {
		const socket = makeFakeSocket()
		expect(yield* object.adopt(socket, { userId, expiresAt: null })).toBe("accepted")
		yield* object.onMessage(socket, JSON.stringify({ _tag: "Hello", since: null }))
		return socket
	})

/** The channels a client holds after applying every frame it was sent. */
const channelsShown = (socket: FakeSocket) => {
	const shown = new Set<string>()
	for (const frame of socket.frames() as Array<any>) {
		if (frame._tag === "Begin" && frame.reset === true) shown.clear()
		if (frame._tag !== "Rows" || frame.table !== "channels") continue
		for (const row of frame.upserts) shown.add(row.id)
		for (const key of frame.deletes) shown.delete(key)
	}
	return shown
}

const messagesSent = (socket: FakeSocket) =>
	(socket.frames() as Array<any>)
		.filter((frame) => frame._tag === "Rows" && frame.table === "messages")
		.flatMap((frame) => frame.upserts.map((row: { content: string }) => row.content) as Array<string>)

const post = (world: World, author: UserId, content: string) =>
	call(
		world.thread,
		world.threadId,
		"message.create",
		{
			channelId: world.threadId,
			content,
			embeds: null,
			replyToMessageId: null,
			threadChannelId: null,
			authorId: author,
			deletedAt: null,
		},
		author,
	)

const removeFromParent = (world: World, by: UserId) =>
	world.org.as(by, "channelMember.delete", {
		id: membershipOf(world, world.parentId, world.follower),
	})

describe("a thread's access is its parent channel's", () => {
	for (const how of ["removed by an admin", "leaving"] as const)
		it(`${how}: the channel's threads follow, on open sockets too`, () =>
			run(
				Effect.gen(function* () {
					const world = yield* makeWorld()
					const { org, owner, follower, other, parentId, threadId, thread } = world
					expectReaders(world, [owner, follower, other])
					const list = yield* open(org.object, follower)
					const reading = yield* open(thread, follower)
					const staying = yield* open(thread, other)
					expect(channelsShown(list)).toContain(threadId)
					ok(yield* post(world, owner, "before"))
					expect(messagesSent(reading)).toEqual(["before"])

					yield* removeFromParent(world, how === "leaving" ? follower : owner)
					ok(yield* post(world, owner, "after"))

					expect(channelsShown(list)).not.toContain(parentId)
					expect(channelsShown(list)).not.toContain(threadId)
					expect(messagesSent(reading)).toEqual(["before"])
					expect(reading.closed).toMatchObject({ code: SyncCloseCode.Forbidden })
					expectReaders(world, [owner, other])
					expect(yield* thread.adopt(makeFakeSocket(), { userId: follower, expiresAt: null })).toBe(
						"forbidden",
					)
					expect(Exit.isFailure(yield* post(world, follower, "still here"))).toBe(true)

					// Everyone else keeps the thread and its messages.
					expect(messagesSent(staying)).toEqual(["before", "after"])
					expect(staying.closed).toBeFalsy()
				}),
			))

	it("joining the channel gives its threads", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { org, owner, follower, other, parentId } = world
				yield* org.as(owner, "organizationMember.update", {
					id: orgMemberOf(org.object, follower),
					role: "admin",
				})
				yield* removeFromParent(world, owner)
				expectReaders(world, [owner, other])
				yield* org.as(follower, "channelMember.create", { channelId: parentId })
				expectReaders(world, [owner, follower, other])
			}),
		))

	it("the channel's readers read a thread whether they follow it or not", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { org, owner, follower, other, threadId } = world
				yield* org.as(follower, "channelMember.delete", {
					id: membershipOf(world, threadId, follower),
				})
				expectReaders(world, [owner, follower, other])
			}),
		))

	it("a public channel made private: its threads follow", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld("public")
				const { org, owner, follower, other, parentId } = world
				yield* removeFromParent(world, follower)
				// Public: not being a member of the channel hides nothing.
				expectReaders(world, [owner, follower, other])
				// No RPC changes a channel's type today (`Channel.type` is immutable), but
				// `channel.update` recomputes the channel and its threads as if one could.
				org.object.storage.db
					.prepare(`UPDATE channels SET type = 'private' WHERE id = ?`)
					.run(parentId)
				yield* org.as(owner, "channel.update", { id: parentId, name: "now private" })
				expectReaders(world, [owner, other])
				// The same after a recompute of the person's own access.
				yield* org.as(owner, "organizationMember.update", {
					id: orgMemberOf(org.object, follower),
					role: "admin",
				})
				expectReaders(world, [owner, other])
			}),
		))

	it("a deleted channel: its threads follow", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { org, owner, follower, parentId } = world
				yield* org.as(owner, "channel.delete", { id: parentId })
				expectReaders(world, [])
				yield* org.as(owner, "organizationMember.update", {
					id: orgMemberOf(org.object, follower),
					role: "admin",
				})
				expectReaders(world, [])
			}),
		))

	it("joining the organization gives only the threads of the channels it gives", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { org, owner, follower, other } = world
				yield* removeFromParent(world, owner)
				yield* org.as(follower, "organizationMember.delete", {
					id: orgMemberOf(org.object, follower),
					organizationId: org.id,
				})
				expectReaders(world, [owner, other])
				yield* org.join(follower)
				expectReaders(world, [owner, other])
			}),
		))
})

describe("threads of Connect channels", () => {
	/** The world's channel shared with a second org; `guestThread` hangs off that org's mount. */
	const shared = Effect.gen(function* () {
		const world = yield* makeWorld()
		const { objects, org, owner, parentId } = world
		const [guestOwner, guest] = [uuid(), uuid()] as [UserId, UserId]
		yield* Effect.forEach([guestOwner, guest], (id) => directoryUser(objects, id))
		const beta = yield* makeOrg(objects, "beta", guestOwner, [guest])
		const invite = yield* org.as(owner, "connectShare.invite.create", {
			channelId: parentId,
			target: { kind: "slug", value: "beta" },
			allowGuestMemberAdds: true,
		})
		yield* beta.as(guestOwner, "connectShare.invite.accept", {
			inviteId: invite.data.id,
			guestOrganizationId: beta.id,
		})
		const mountId = rows<{ id: ChannelId }>(
			beta.object,
			`SELECT channelId AS id FROM connect_conversation_channels WHERE role = 'guest'`,
		)[0]!.id
		return { ...world, beta, guestOwner, guest, mountId }
	})

	it("the host's threads follow its member.remove and member.add", () =>
		run(
			Effect.gen(function* () {
				const world = yield* shared
				const { org, owner, follower, other, parentId, thread } = world
				// Sharing changed nothing for the thread: guests have none of the host's threads.
				expectReaders(world, [owner, follower, other])
				const reading = yield* open(thread, follower)
				yield* org.as(owner, "connectShare.member.remove", { channelId: parentId, userId: follower })
				expect(accessOf(org.object, parentId)).not.toContain(follower)
				expectReaders(world, [owner, other])
				expect(reading.closed).toMatchObject({ code: SyncCloseCode.Forbidden })

				yield* org.as(owner, "connectShare.member.add", { channelId: parentId, userId: follower })
				expectReaders(world, [owner, follower, other])
			}),
		))

	it("the threads of a guest's mount follow its member.remove", () =>
		run(
			Effect.gen(function* () {
				const { objects, beta, guestOwner, guest, mountId } = yield* shared
				yield* beta.as(guestOwner, "connectShare.member.add", { channelId: mountId, userId: guest })
				const threadId = (yield* beta.as(
					guestOwner,
					"channel.createThread",
					new CreateThreadRequest({
						messageId: uuid() as MessageId,
						channelId: mountId,
						organizationId: beta.id,
					}),
				)).data.id as ChannelId
				yield* beta.as(guest, "channelMember.create", { channelId: threadId })
				const thread = yield* objects.get(channelTarget(threadId))
				expect(viewersOf(thread)).toEqual([guestOwner, guest].sort())
				const list = yield* open(beta.object, guest)
				expect(channelsShown(list)).toContain(threadId)

				yield* beta.as(guestOwner, "connectShare.member.remove", {
					channelId: mountId,
					userId: guest,
				})
				expect(accessOf(beta.object, mountId)).toEqual([guestOwner])
				expect(accessOf(beta.object, threadId)).toEqual([guestOwner])
				expect(viewersOf(thread)).toEqual([guestOwner])
				expect(channelsShown(list)).not.toContain(threadId)
			}),
		))

	/** `other`, in both organizations, reads the host channel through the guest's mount only. */
	const inBoth = Effect.gen(function* () {
		const world = yield* shared
		const { org, beta, owner, follower, other, guestOwner, parentId, mountId } = world
		yield* org.as(owner, "channelMember.delete", { id: membershipOf(world, parentId, other) })
		expectReaders(world, [owner, follower])
		yield* beta.join(other)
		yield* beta.as(guestOwner, "connectShare.member.add", { channelId: mountId, userId: other })
		expect(accessOf(org.object, parentId)).toContain(other)
		const [conversation] = rows<{ id: string }>(
			org.object,
			`SELECT conversationId AS id FROM connect_conversation_channels WHERE channelId = ?`,
			parentId,
		)
		return { ...world, conversationId: conversation!.id }
	})
	type Both = Effect.Success<typeof inBoth>

	const ends = {
		"the guest removes them": ({ beta, guestOwner, mountId, other }: Both) =>
			beta.as(guestOwner, "connectShare.member.remove", { channelId: mountId, userId: other }),
		"they leave the guest organization": ({ beta, other }: Both) =>
			beta.as(other, "organizationMember.delete", {
				id: orgMemberOf(beta.object, other),
				organizationId: beta.id,
			}),
		"the host disconnects the guest organization": ({ org, beta, owner, conversationId }: Both) =>
			org.as(owner, "connectShare.organization.disconnect", {
				conversationId,
				organizationId: beta.id,
			}),
		"the guest organization disconnects": ({ beta, guestOwner, conversationId }: Both) =>
			beta.as(guestOwner, "connectShare.organization.disconnect", {
				conversationId,
				organizationId: beta.id,
			}),
		"the host ends the share": ({ org, owner, conversationId }: Both) =>
			org.as(owner, "connectShare.organization.disconnect", {
				conversationId,
				organizationId: org.id,
			}),
	}

	it("a guest who is in the host's organization too reads the channel's threads", () =>
		run(
			Effect.gen(function* () {
				const world = yield* inBoth
				expectReaders(world, [world.owner, world.follower, world.other])
				// Guests from outside the organization read the channel, not its threads.
				expect(accessOf(world.org.object, world.parentId)).toContain(world.guestOwner)
			}),
		))

	for (const [name, end] of Object.entries(ends))
		it(`${name}: the host's threads follow the channel`, () =>
			run(
				Effect.gen(function* () {
					const world = yield* inBoth
					const { org, owner, follower, other, parentId, thread } = world
					yield* org.as(owner, "channel.update", { id: parentId, name: "renamed" })
					expectReaders(world, [owner, follower, other])
					const reading = yield* open(thread, other)
					const staying = yield* open(thread, follower)
					yield* end(world)
					expect(accessOf(org.object, parentId)).not.toContain(other)
					expectReaders(world, [owner, follower])
					expect(reading.closed).toMatchObject({ code: SyncCloseCode.Forbidden })
					expect(staying.closed).toBeFalsy()
				}),
			))

	it("a recompute of a guest's own access keeps the shared channel and its threads", () =>
		run(
			Effect.gen(function* () {
				const world = yield* inBoth
				const { org, owner, follower, other, parentId, thread } = world
				const reading = yield* open(thread, other)
				yield* org.as(owner, "organizationMember.update", {
					id: orgMemberOf(org.object, other),
					role: "admin",
				})
				expect(accessOf(org.object, parentId)).toContain(other)
				expectReaders(world, [owner, follower, other])
				expect(reading.closed).toBeFalsy()
			}),
		))

	it("a change of readers writes the rows of those who changed, on the threads", () =>
		run(
			Effect.gen(function* () {
				const { org, owner, follower, parentId, threadId } = yield* shared
				const changes = () =>
					rows<{ pk: string; op: string }>(
						org.object,
						`SELECT pk, op FROM _changes WHERE tbl = 'channel_access' AND pk LIKE ?`,
						`%:${threadId}`,
					)
				const before = changes().length
				yield* org.as(owner, "connectShare.member.remove", { channelId: parentId, userId: follower })
				yield* org.as(owner, "connectShare.member.add", { channelId: parentId, userId: follower })
				expect(changes().slice(before)).toEqual([
					{ pk: `${follower}:${threadId}`, op: "delete" },
					{ pk: `${follower}:${threadId}`, op: "insert" },
				])
			}),
		))

	it("a guest is sent the people added to the shared channel", () =>
		run(
			Effect.gen(function* () {
				const { org, owner, follower, guestOwner, parentId } = yield* shared
				yield* org.as(owner, "connectShare.member.remove", { channelId: parentId, userId: follower })
				const socket = yield* open(org.object, guestOwner)
				const people = () =>
					(socket.frames() as Array<any>)
						.filter((frame) => frame._tag === "Rows" && frame.table === "users")
						.flatMap((frame) => frame.upserts.map((row: { id: string }) => row.id))
				expect(people()).toContain(owner)
				expect(people()).not.toContain(follower)
				yield* org.as(owner, "connectShare.member.add", { channelId: parentId, userId: follower })
				expect(people()).toContain(follower)
			}),
		))
})
