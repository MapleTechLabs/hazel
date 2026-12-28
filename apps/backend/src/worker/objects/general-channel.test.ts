/** The channel new members start in: the organization's channel named "general". */
import { CreateDmChannelRequest } from "@hazel/domain/rpc"
import type { ChannelId, UserId } from "@hazel/schema"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { accessOf } from "./access-testing"
import { directoryUser, firstRow, makeWorld, rows, run, uuid, type World } from "./thread-testing"

const channelsOf = (world: World, user: UserId) =>
	rows<{ channelId: ChannelId }>(
		world.org.object,
		`SELECT channelId FROM channel_members WHERE userId = ? AND deletedAt IS NULL`,
		user,
	).map((row) => row.channelId)

/** The two ways someone joins an organization. */
const ways = {
	"its public link": (world: World, user: UserId) => world.org.join(user),
	"an invitation": (world: World, user: UserId) =>
		Effect.gen(function* () {
			const now = new Date().toISOString()
			const applied = yield* world.org.object.applyEffect({
				objectId: world.org.id,
				kind: "org.acceptInvitation",
				payload: {
					invitationId: uuid(),
					organizationId: world.org.id,
					role: "member",
					invitedBy: world.owner,
					user: {
						id: user,
						externalId: `ext-${user}`,
						email: "new@example.com",
						firstName: "New",
						lastName: "Member",
						avatarUrl: null,
						userType: "user",
						settings: null,
						isOnboarded: true,
						timezone: null,
						createdAt: now,
						updatedAt: now,
						deletedAt: null,
					},
				},
				key: uuid(),
				sender: { kind: "worker" },
			})
			expect(applied._tag).toBe("Applied")
		}),
}

describe.each(Object.entries(ways))("joining by %s", (_name, join) => {
	const newcomer = (world: World) =>
		Effect.gen(function* () {
			const user = uuid() as UserId
			yield* directoryUser(world.objects, user)
			yield* join(world, user)
			return user
		})

	/** A group message named "general", and no channel of that name. */
	const withGroup = Effect.gen(function* () {
		const world = yield* makeWorld()
		const { org, owner, follower } = world
		const general = firstRow<{ id: ChannelId }>(
			org.object,
			`SELECT id FROM channels WHERE name = 'general'`,
		).id
		yield* org.as(owner, "channel.update", { id: general, name: "lobby" })
		const groupId: ChannelId = (yield* org.as(
			owner,
			"channel.createDm",
			new CreateDmChannelRequest({
				participantIds: [follower],
				type: "direct",
				name: "general",
				organizationId: org.id,
			}),
		)).data.id
		return { world, general, groupId }
	})

	it("a group message of that name stays with its people", () =>
		run(
			Effect.gen(function* () {
				const { world, groupId } = yield* withGroup
				const user = yield* newcomer(world)
				expect(channelsOf(world, user)).toEqual([])
				expect(accessOf(world.org.object, groupId)).toEqual([world.owner, world.follower].sort())
			}),
		))

	for (const type of ["single", "thread"] as const)
		it(`a ${type} channel of that name stays with its people`, () =>
			run(
				Effect.gen(function* () {
					const { world, groupId } = yield* withGroup
					const { org, owner, follower, threadId } = world
					const db = org.object.storage.db
					db.prepare(`UPDATE channels SET name = 'group' WHERE id = ?`).run(groupId)
					const id: ChannelId =
						type === "thread"
							? threadId
							: (yield* org.as(
									owner,
									"channel.createDm",
									new CreateDmChannelRequest({
										participantIds: [follower],
										type,
										organizationId: org.id,
									}),
								)).data.id
					db.prepare(`UPDATE channels SET name = 'general' WHERE id = ?`).run(id)
					expect(rows(org.object, `SELECT id, type FROM channels WHERE name = 'general'`)).toEqual([
						{ id, type },
					])
					const before = accessOf(org.object, id)
					const user = yield* newcomer(world)
					expect(channelsOf(world, user)).toEqual([])
					expect(accessOf(org.object, id)).toEqual(before)
				}),
			))

	for (const type of ["public", "private"] as const)
		it(`a ${type} channel of that name is joined, also beside such a group`, () =>
			run(
				Effect.gen(function* () {
					const { world, general } = yield* withGroup
					yield* world.org.as(world.owner, "channel.update", { id: general, name: "general" })
					world.org.object.storage.db
						.prepare(`UPDATE channels SET type = ? WHERE id = ?`)
						.run(type, general)
					const user = yield* newcomer(world)
					expect(channelsOf(world, user)).toEqual([general])
					expect(accessOf(world.org.object, general)).toContain(user)
				}),
			))
})
