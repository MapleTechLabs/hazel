/**
 * A guest organization's mounts over their whole life: shared, ended, shared again. What a mount
 * brought with it (search, readers, the call) goes when it ends, whichever mount it is.
 */
import type { ChannelId, ConnectConversationId, UserId } from "@hazel/schema"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { accessOf, makeSharedWorld, viewersOf } from "./access-testing"
import type { ConversationSnapshotPayload } from "./connect-wire"
import { channelTarget } from "./kinds"
import type { TestObject } from "./testing"
import { call, firstRow, ok, rows, run, uuid } from "./thread-testing"

type Shared = Effect.Success<typeof makeSharedWorld>

/** Every object's deliveries, until none is waiting. */
const settle = (world: Shared) =>
	Effect.gen(function* () {
		const host = yield* world.objects.get(channelTarget(world.parentId))
		const objects = [world.org.object, host, world.beta.object]
		for (let round = 0; round < 20; round++) {
			for (const object of objects) yield* object.afterCommit
			if (objects.every((object) => pending(object) === 0)) return
		}
	})
const pending = (object: TestObject) => rows(object, `SELECT id FROM _outbox WHERE status = 'pending'`).length

const conversationOf = (world: Shared) =>
	firstRow<{ id: ConnectConversationId }>(world.org.object, `SELECT id FROM connect_conversations`).id

const mountsOf = (world: Shared) =>
	rows<{ channelId: ChannelId; isActive: number }>(
		world.beta.object,
		`SELECT channelId, isActive FROM connect_conversation_channels WHERE organizationId = ? ORDER BY rowid`,
		world.beta.id,
	)

/** The guest organization mounts the channel again: its new mounted channel. */
const shareAgain = (world: Shared) =>
	Effect.gen(function* () {
		const invite = yield* world.org.as(world.owner, "connectShare.invite.create", {
			channelId: world.parentId,
			target: { kind: "slug", value: "beta" },
			allowGuestMemberAdds: true,
		})
		yield* world.beta.as(world.guestOwner, "connectShare.invite.accept", {
			inviteId: invite.data.id,
			guestOrganizationId: world.beta.id,
		})
		yield* settle(world)
		return firstRow<{ id: ChannelId }>(
			world.beta.object,
			`SELECT channelId AS id FROM connect_conversation_channels WHERE organizationId = ? AND isActive = 1`,
			world.beta.id,
		).id
	})

const hostEnds = (world: Shared) =>
	Effect.andThen(
		world.org.as(world.owner, "connectShare.organization.disconnect", {
			conversationId: conversationOf(world),
			organizationId: world.beta.id,
		}),
		settle(world),
	)

const write = (world: Shared, content: string) =>
	Effect.gen(function* () {
		const host = yield* world.objects.get(channelTarget(world.parentId))
		const payload = {
			channelId: world.parentId,
			content,
			embeds: null,
			replyToMessageId: null,
			threadChannelId: null,
			authorId: world.owner,
			deletedAt: null,
		}
		ok(yield* call(host, world.parentId, "message.create", payload, world.owner))
		yield* settle(world)
	})

const searched = (world: Shared, user: UserId) =>
	Effect.map(
		world.beta.as(user, "message.search", { organizationId: world.beta.id, query: "agenda" }),
		(response) => response.results.length as number,
	)
const indexed = (world: Shared, channelId: ChannelId) =>
	rows(world.beta.object, `SELECT messageId FROM message_search WHERE channelId = ?`, channelId).length

const inCall = (world: Shared, channelId: ChannelId) =>
	rows(world.beta.object, `SELECT userId FROM voice_participants WHERE channelId = ?`, channelId).length

/** The host's call, as the guest organization is told of it. */
const tellCall = (world: Shared, channelId: ChannelId) =>
	world.beta.object.applyEffect({
		objectId: world.beta.id,
		kind: "org.setConnectVoiceParticipants",
		payload: {
			conversationId: conversationOf(world),
			channelId,
			participants: [{ userId: world.owner, joinedAt: 1 }],
		},
		key: uuid(),
		sender: { kind: "org", id: world.org.id },
	})

/** The host's latest word on the conversation, as the guest organization gets it. */
const snapshotOf = (world: Shared): ConversationSnapshotPayload => {
	const iso = (value: unknown) => new Date(`${String(value).replace(" ", "T")}Z`).toISOString()
	const dates = (row: any) => ({
		createdAt: iso(row.createdAt),
		updatedAt: iso(row.updatedAt),
		deletedAt: row.deletedAt === null ? null : iso(row.deletedAt),
	})
	const [conversation] = rows<any>(world.org.object, `SELECT * FROM connect_conversations`)
	return {
		conversation: { ...conversation, settings: null, ...dates(conversation) },
		mounts: rows<any>(world.org.object, `SELECT * FROM connect_conversation_channels ORDER BY rowid`).map(
			(mount) => ({
				...mount,
				allowGuestMemberAdds: mount.allowGuestMemberAdds === 1,
				isActive: mount.isActive === 1,
				...dates(mount),
			}),
		),
		hostChannel: firstRow(
			world.org.object,
			`SELECT name, icon, type FROM channels WHERE id = ?`,
			world.parentId,
		),
	}
}
const deliver = (world: Shared, payload: ConversationSnapshotPayload) =>
	Effect.gen(function* () {
		const applied = yield* world.beta.object.applyEffect({
			objectId: world.beta.id,
			kind: "org.connectConversationSnapshot",
			payload,
			key: uuid(),
			sender: { kind: "org", id: world.org.id },
		})
		expect(applied._tag).toBe("Applied")
	})

/** Shared, written to, ended by the host, and shared again. */
const makeSharedTwice = Effect.gen(function* () {
	const world = yield* makeSharedWorld
	yield* write(world, "the agenda")
	yield* hostEnds(world)
	const secondId = yield* shareAgain(world)
	expect(secondId).not.toBe(world.mountId)
	return { world, secondId }
})

const expectEnded = (world: Shared, channelId: ChannelId) =>
	Effect.gen(function* () {
		expect(indexed(world, channelId)).toBe(0)
		expect(inCall(world, channelId)).toBe(0)
		// The channel is the guest organization's own again, read by its members.
		const own = yield* world.objects.get(channelTarget(channelId))
		expect(viewersOf(own)).toEqual(accessOf(world.beta.object, channelId))
		expect(viewersOf(own)).toEqual([world.guestOwner])
	})

describe("a mount that ends", () => {
	it("takes its search, its call and its readers with it, the first time and the second", () =>
		run(
			Effect.gen(function* () {
				const { world, secondId } = yield* makeSharedTwice
				yield* expectEnded(world, world.mountId)
				expect(yield* searched(world, world.guestOwner)).toBe(1)
				yield* tellCall(world, secondId)
				expect(inCall(world, secondId)).toBe(1)

				yield* hostEnds(world)
				expect(mountsOf(world).map((mount) => mount.isActive)).toEqual([0, 0])
				expect(yield* searched(world, world.guestOwner)).toBe(0)
				yield* expectEnded(world, secondId)
				yield* expectEnded(world, world.mountId)
			}),
		))

	it("does so when the host ends the conversation for everyone", () =>
		run(
			Effect.gen(function* () {
				const { world, secondId } = yield* makeSharedTwice
				yield* world.org.as(world.owner, "connectShare.organization.disconnect", {
					conversationId: conversationOf(world),
					organizationId: world.org.id,
				})
				yield* settle(world)
				expect(yield* searched(world, world.guestOwner)).toBe(0)
				yield* expectEnded(world, secondId)
			}),
		))

	it("does so when the end is delivered more than once", () =>
		run(
			Effect.gen(function* () {
				const { world, secondId } = yield* makeSharedTwice
				yield* hostEnds(world)
				yield* deliver(world, snapshotOf(world))
				yield* deliver(world, snapshotOf(world))
				yield* settle(world)
				yield* expectEnded(world, secondId)
			}),
		))

	it("stays ended when an earlier word of the host arrives late", () =>
		run(
			Effect.gen(function* () {
				const { world, secondId } = yield* makeSharedTwice
				const earlier = snapshotOf(world)
				// The guest organization leaves by itself; the host had not heard yet.
				yield* world.beta.as(world.guestOwner, "connectShare.organization.disconnect", {
					conversationId: conversationOf(world),
					organizationId: world.beta.id,
				})
				yield* settle(world)
				yield* deliver(world, earlier)
				expect(mountsOf(world).map((mount) => mount.isActive)).toEqual([0, 0])
				yield* expectEnded(world, secondId)

				// Nor does it get in the way of a mount made since.
				const thirdId = yield* shareAgain(world)
				yield* deliver(world, earlier)
				expect(mountsOf(world).map((mount) => mount.isActive)).toEqual([0, 0, 1])
				// The message the thread is on, and the agenda.
				expect(indexed(world, thirdId)).toBe(2)
			}),
		))

	it("takes no more of the host's messages, also when they were on their way", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeSharedWorld
				yield* world.beta.as(world.guestOwner, "connectShare.organization.disconnect", {
					conversationId: conversationOf(world),
					organizationId: world.beta.id,
				})
				const applied = yield* world.beta.object.applyEffect({
					objectId: world.beta.id,
					kind: "org.indexConnectMessages",
					payload: {
						conversationId: conversationOf(world),
						channelId: world.mountId,
						upsert: [
							{
								id: uuid(),
								authorId: world.owner,
								conversationId: conversationOf(world),
								createdAt: 1,
								content: "the agenda",
							},
						],
						remove: [],
						replace: false,
					},
					key: uuid(),
					sender: { kind: "org", id: world.org.id },
				})
				expect(applied._tag).toBe("Applied")
				expect(indexed(world, world.mountId)).toBe(0)
			}),
		))

	it("no longer follows the host channel's name and type; the mount made since does", () =>
		run(
			Effect.gen(function* () {
				const { world, secondId } = yield* makeSharedTwice
				yield* world.org.as(world.owner, "channel.update", { id: world.parentId, name: "renamed" })
				yield* settle(world)
				const nameOf = (id: ChannelId) =>
					firstRow<{ name: string }>(
						world.beta.object,
						`SELECT name FROM channels WHERE id = ?`,
						id,
					).name
				expect(nameOf(secondId)).toBe("renamed")
				expect(nameOf(world.mountId)).toBe("team")
			}),
		))
})
