/** A thread notifies its followers who can read its parent channel. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import {
	call,
	makeWorld,
	ok,
	orgMemberOf,
	post,
	removeFromParent,
	rows,
	run,
	type World,
} from "./thread-testing"
import { userTarget } from "./kinds"

const TOKENS = { follower: "a1".repeat(32), other: "b2".repeat(32) }

/** The world, with `other` following the thread too, and a device each for the two. */
const makeFollowed = (type: "public" | "private" = "private") =>
	Effect.gen(function* () {
		const world = yield* makeWorld(type)
		yield* world.org.as(world.other, "channelMember.create", { channelId: world.threadId })
		for (const person of ["follower", "other"] as const) {
			const user = world[person]
			const object = yield* world.objects.get(userTarget(user))
			ok(
				yield* call(
					object,
					user,
					"pushDevice.register",
					{ token: TOKENS[person], environment: "production", bundleId: "app.hazel.ios" },
					user,
				),
			)
		}
		return world
	})

/** What `person` got for the thread so far. */
const received = (world: World, person: "follower" | "other") =>
	Effect.gen(function* () {
		const user = world[person]
		const object = yield* world.objects.get(userTarget(user))
		const [member] = rows<{ count: number }>(
			world.org.object,
			`SELECT notificationCount AS count FROM channel_members
			 WHERE channelId = ? AND userId = ? AND deletedAt IS NULL`,
			world.threadId,
			user,
		)
		return {
			notifications: rows(
				object,
				`SELECT id FROM notifications WHERE targetedResourceId = ?`,
				world.threadId,
			).length,
			pushes: world.objects.pushes.filter((push) => push.token === TOKENS[person]).length,
			mentions: member?.count,
		}
	})

const nothing = { notifications: 0, pushes: 0, mentions: 0 }

const messages = {
	"a plain message": (_world: World) => ({ content: "hello", counted: 0 }),
	"a mention": (world: World) => ({
		content: `@[userId:${world.follower}] @[userId:${world.other}] hello`,
		counted: 1,
	}),
	"a channel mention": (_world: World) => ({ content: "@[directive:channel] hello", counted: 1 }),
}

describe("a thread's notifications", () => {
	for (const [name, message] of Object.entries(messages)) {
		it(`${name} reaches the followers who can read the parent channel`, () =>
			run(
				Effect.gen(function* () {
					const world = yield* makeFollowed()
					yield* removeFromParent(world, world.owner)
					const { content, counted } = message(world)
					ok(yield* post(world, world.owner, content))
					expect(yield* received(world, "follower")).toEqual(nothing)
					expect(yield* received(world, "other")).toEqual({
						notifications: 1,
						pushes: 1,
						mentions: counted,
					})
				}),
			))
	}

	it("follow the parent channel's membership", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeFollowed()
				yield* removeFromParent(world, world.owner)
				ok(yield* post(world, world.owner, "first"))
				// An admin may join a private channel.
				yield* world.org.as(world.owner, "organizationMember.update", {
					id: orgMemberOf(world.org.object, world.follower),
					role: "admin",
				})
				ok(yield* post(world, world.owner, "second"))
				expect(yield* received(world, "follower")).toEqual(nothing)
				yield* world.org.as(world.follower, "channelMember.create", { channelId: world.parentId })
				ok(yield* post(world, world.owner, "hello again"))
				expect(yield* received(world, "follower")).toEqual({
					notifications: 1,
					pushes: 1,
					mentions: 0,
				})
			}),
		))

	it("reach followers of a public channel's thread, in the channel or not", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeFollowed("public")
				yield* removeFromParent(world, world.follower)
				ok(yield* post(world, world.owner, "hello"))
				for (const person of ["follower", "other"] as const) {
					expect(yield* received(world, person)).toMatchObject({ notifications: 1, pushes: 1 })
				}
			}),
		))

	it("follow the organization's membership", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeFollowed("public")
				yield* world.org.as(world.follower, "organizationMember.delete", {
					id: orgMemberOf(world.org.object, world.follower),
					organizationId: world.org.id,
				})
				ok(yield* post(world, world.owner, "hello"))
				expect(yield* received(world, "follower")).toEqual(nothing)
				yield* world.org.join(world.follower)
				ok(yield* post(world, world.owner, "hello again"))
				expect(yield* received(world, "follower")).toMatchObject({ notifications: 1, pushes: 1 })
			}),
		))

	it("go by the parent channel's access, whatever is stored for the thread", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeFollowed()
				yield* removeFromParent(world, world.owner)
				world.org.object.storage.db
					.prepare(
						`INSERT OR IGNORE INTO channel_access (userId, channelId, organizationId) VALUES (?, ?, ?)`,
					)
					.run(world.follower, world.threadId, world.org.id)
				ok(yield* post(world, world.owner, "hello"))
				expect(yield* received(world, "follower")).toEqual(nothing)
			}),
		))
})
