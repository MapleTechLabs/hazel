/**
 * Connect participants follow the memberships of the side they belong to: the host's its own, the
 * guest's those of its mount. Checked in the host's stores and on its sockets, after the channel is
 * edited and shared again too.
 */
import { Database, SQLite, schema } from "@hazel/db"
import type { ChannelId, ConnectConversationId, UserId } from "@hazel/schema"
import { SyncCloseCode } from "@hazel/domain/sync"
import { type FakeSocket, makeFakeSocket } from "@hazel/sync-do/testing"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { accessOf, makeSharedWorld, onTables, open, recomputeAll, viewersOf } from "./access-testing"
import { toMountWire } from "./connect-wire"
import { channelTarget } from "./kinds"
import { toUserProjection } from "./org/projections"
import type { TestObject } from "./testing"
import {
	directoryUser,
	firstRow,
	makeOrg,
	membershipOf,
	orgMemberOf,
	rows,
	run,
	uuid,
} from "./thread-testing"

type Shared = Effect.Success<typeof makeSharedWorld>

/** The shared world, its private channel read by `guest` too. */
const makeWorld = Effect.gen(function* () {
	const world = yield* makeSharedWorld
	yield* world.beta.as(world.guestOwner, "connectShare.member.add", {
		channelId: world.mountId,
		userId: world.guest,
	})
	return world
})

const participantsOf = (world: Shared) =>
	rows<{ userId: UserId }>(
		world.org.object,
		`SELECT userId FROM connect_participants WHERE deletedAt IS NULL`,
	).map((row) => row.userId)

/** Any edit of the host channel recomputes its readers, and its threads'. */
const editChannel = (world: Shared) =>
	world.org.as(world.owner, "channel.update", { id: world.parentId, name: "renamed" })

const makeAdmin = (world: Shared, org: Shared["org"], owner: UserId, user: UserId) =>
	org.as(owner, "organizationMember.update", { id: orgMemberOf(org.object, user), role: "admin" })

const leaveOrg = (org: Shared["org"], by: UserId, user: UserId) =>
	org.as(by, "organizationMember.delete", {
		id: orgMemberOf(org.object, user),
		organizationId: org.id,
	})

/** `guests` mounts the channel. */
const mountAt = (world: Shared, guests: Shared["beta"], owner: UserId) =>
	Effect.gen(function* () {
		const invite = yield* world.org.as(world.owner, "connectShare.invite.create", {
			channelId: world.parentId,
			target: { kind: "slug", value: "gamma" },
			allowGuestMemberAdds: true,
		})
		yield* guests.as(owner, "connectShare.invite.accept", {
			inviteId: invite.data.id,
			guestOrganizationId: guests.id,
		})
	})

/** A second guest organization mounts the channel, which lists the host's members again. */
const shareWithAnother = (world: Shared) =>
	Effect.gen(function* () {
		const gammaOwner = uuid() as UserId
		yield* directoryUser(world.objects, gammaOwner)
		const gamma = yield* makeOrg(world.objects, "gamma", gammaOwner, [])
		yield* mountAt(world, gamma, gammaOwner)
		return gammaOwner
	})

/** The guest organization's reader leaves and joins: its participants are sent to the host twice. */
const changeGuests = (world: Shared) =>
	Effect.gen(function* () {
		const guest = { channelId: world.mountId, userId: world.guest }
		yield* world.beta.as(world.guestOwner, "connectShare.member.remove", guest)
		yield* world.beta.as(world.guestOwner, "connectShare.member.add", guest)
	})

/** The guest organization's mount and participants arrive at the host once more. */
const deliverAgain = (world: Shared) =>
	Effect.gen(function* () {
		const { mount, users } = yield* onTables(
			world.beta.object,
			Effect.gen(function* () {
				const db = yield* Database.Database
				const [mount] = yield* db.run(
					SQLite.from(schema.connectConversationChannelsTable)
						.select()
						.where(($) => [$.channelId.eq(world.mountId)]),
				)
				const users = yield* db.run(
					SQLite.from(schema.usersTable)
						.select()
						.where(($) => [$.id.in_(world.guest, world.guestOwner)]),
				)
				return { mount: mount!, users }
			}),
		)
		const deliver = (kind: string, payload: unknown) =>
			Effect.gen(function* () {
				const applied = yield* world.org.object.applyEffect({
					objectId: world.org.id,
					kind,
					payload,
					key: uuid(),
					sender: { kind: "org", id: world.beta.id },
				})
				expect(applied._tag).toBe("Applied")
			})
		yield* deliver("org.connectMountAdded", { mount: toMountWire(mount) })
		yield* deliver("org.connectSetParticipants", {
			conversationId: mount.conversationId,
			organizationId: world.beta.id,
			channelId: world.mountId,
			users: users.map(toUserProjection),
			addedBy: null,
		})
	})

const expectNoAccess = (world: Shared, user: UserId) =>
	Effect.gen(function* () {
		const channel = yield* world.objects.get(channelTarget(world.parentId))
		expect(accessOf(world.org.object, world.parentId)).not.toContain(user)
		expect(accessOf(world.org.object, world.threadId)).not.toContain(user)
		expect(viewersOf(channel)).not.toContain(user)
		expect(viewersOf(world.thread)).not.toContain(user)
	})

const expectAccess = (world: Shared, users: ReadonlyArray<UserId>) =>
	Effect.gen(function* () {
		const channel = yield* world.objects.get(channelTarget(world.parentId))
		expect(accessOf(world.org.object, world.parentId)).toEqual(expect.arrayContaining([...users]))
		expect(viewersOf(channel)).toEqual(expect.arrayContaining([...users]))
	})

const adopt = (object: TestObject, user: UserId) =>
	object.adopt(makeFakeSocket(), { userId: user, expiresAt: null })

const rowsSentAfter = (socket: FakeSocket, from: number) =>
	(socket.frames().slice(from) as Array<any>).filter(
		(frame) => frame._tag === "Rows" && frame.upserts.length > 0,
	)

describe("a host member of a shared channel", () => {
	const channelExits = {
		"leaves the channel": (world: Shared) =>
			world.org.as(world.follower, "channelMember.delete", {
				id: membershipOf(world, world.parentId, world.follower),
			}),
		"is removed from the channel": (world: Shared) =>
			world.org.as(world.owner, "channelMember.delete", {
				id: membershipOf(world, world.parentId, world.follower),
			}),
		"is removed in the share dialog": (world: Shared) =>
			world.org.as(world.owner, "connectShare.member.remove", {
				channelId: world.parentId,
				userId: world.follower,
			}),
	}
	const orgExits = {
		"leaves the organization": (world: Shared) => leaveOrg(world.org, world.follower, world.follower),
		"is removed from the organization": (world: Shared) =>
			Effect.andThen(
				makeAdmin(world, world.org, world.owner, world.other),
				leaveOrg(world.org, world.other, world.follower),
			),
	}

	for (const [name, exit] of Object.entries({ ...channelExits, ...orgExits })) {
		it(`${name}: no access, also after the channel is edited or shared again`, () =>
			run(
				Effect.gen(function* () {
					const world = yield* makeWorld
					yield* expectAccess(world, [world.follower, world.guest])
					yield* exit(world)
					yield* expectNoAccess(world, world.follower)
					yield* editChannel(world)
					yield* expectNoAccess(world, world.follower)
					const gammaOwner = yield* shareWithAnother(world)
					yield* expectNoAccess(world, world.follower)
					expect(participantsOf(world)).not.toContain(world.follower)
					// Everyone else reads on.
					yield* expectAccess(world, [
						world.owner,
						world.other,
						world.guest,
						world.guestOwner,
						gammaOwner,
					])
				}),
			))
	}

	const recomputes = {
		"the channel is renamed": editChannel,
		"the guest organization's readers change": changeGuests,
		"another organization mounts the channel": shareWithAnother,
		"the guest organization's deliveries are repeated": deliverAgain,
		"all access is recomputed": (world: Shared) => recomputeAll(world.org.object),
	}

	for (const [name, recompute] of Object.entries(recomputes)) {
		for (const [exitName, exit] of Object.entries({ ...channelExits, ...orgExits })) {
			it(`${exitName}: no access to the channel and its threads after ${name}`, () =>
				run(
					Effect.gen(function* () {
						const world = yield* makeWorld
						yield* exit(world)
						yield* recompute(world)
						yield* expectNoAccess(world, world.follower)
						yield* expectAccess(world, [world.owner, world.other, world.guest, world.guestOwner])
					}),
				))
		}
	}

	for (const [name, exit] of Object.entries(orgExits)) {
		it(`${name}: its socket closes, and a new one is refused`, () =>
			run(
				Effect.gen(function* () {
					const world = yield* makeWorld
					const socket = yield* open(world.org.object, world.follower)
					const before = socket.frames().length
					yield* exit(world)
					expect(socket.closed?.code).toBe(SyncCloseCode.Forbidden)
					expect(rowsSentAfter(socket, before).filter((f) => f.table === "users")).toEqual([])
					expect(yield* adopt(world.org.object, world.follower)).toBe("forbidden")
					yield* editChannel(world)
					expect(yield* adopt(world.org.object, world.follower)).toBe("forbidden")
				}),
			))
	}

	it("a participant row of this organization gives no access by itself", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* leaveOrg(world.org, world.follower, world.follower)
				// A participant row without the membership it goes by.
				world.org.object.storage.db
					.prepare(`UPDATE connect_participants SET deletedAt = NULL WHERE userId = ?`)
					.run(world.follower)
				yield* editChannel(world)
				yield* expectNoAccess(world, world.follower)
				expect(yield* adopt(world.org.object, world.follower)).toBe("forbidden")
			}),
		))

	it("reads the channel again after joining it again", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* channelExits["is removed from the channel"](world)
				yield* world.org.as(world.owner, "connectShare.member.add", {
					channelId: world.parentId,
					userId: world.follower,
				})
				yield* editChannel(world)
				yield* expectAccess(world, [world.follower])
			}),
		))

	it("keeps its access through edits while it is a member", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* leaveOrg(world.org, world.other, world.other)
				yield* editChannel(world)
				yield* expectAccess(world, [world.owner, world.follower, world.guest, world.guestOwner])
				expect(participantsOf(world)).toEqual(
					expect.arrayContaining([world.owner, world.follower, world.guest, world.guestOwner]),
				)
			}),
		))
})

describe("a guest member of a shared channel", () => {
	const guestMembership = (world: Shared) =>
		firstRow<{ id: string }>(
			world.beta.object,
			`SELECT id FROM channel_members WHERE channelId = ? AND userId = ? AND deletedAt IS NULL`,
			world.mountId,
			world.guest,
		).id
	const exits = {
		"leaves the channel": (world: Shared) =>
			world.beta.as(world.guest, "channelMember.delete", { id: guestMembership(world) }),
		"is removed from the channel": (world: Shared) =>
			world.beta.as(world.guestOwner, "channelMember.delete", { id: guestMembership(world) }),
		"leaves the guest organization": (world: Shared) => leaveOrg(world.beta, world.guest, world.guest),
		"is removed from the guest organization": (world: Shared) =>
			Effect.gen(function* () {
				const admin = uuid() as UserId
				yield* directoryUser(world.objects, admin)
				yield* world.beta.join(admin)
				yield* makeAdmin(world, world.beta, world.guestOwner, admin)
				yield* leaveOrg(world.beta, admin, world.guest)
			}),
	}

	for (const [name, exit] of Object.entries(exits)) {
		it(`${name}: no access and no socket at the host, also after an edit`, () =>
			run(
				Effect.gen(function* () {
					const world = yield* makeWorld
					const socket = yield* open(world.org.object, world.guest)
					yield* exit(world)
					yield* expectNoAccess(world, world.guest)
					expect(socket.closed?.code).toBe(SyncCloseCode.Forbidden)
					yield* editChannel(world)
					yield* shareWithAnother(world)
					yield* expectNoAccess(world, world.guest)
					expect(participantsOf(world)).not.toContain(world.guest)
					expect(yield* adopt(world.org.object, world.guest)).toBe("forbidden")
					yield* expectAccess(world, [world.owner, world.follower, world.guestOwner])
				}),
			))
	}
})

describe("someone in both organizations", () => {
	it("has an entry for each when another organization mounts the channel", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* world.beta.join(world.follower)
				yield* world.beta.as(world.guestOwner, "connectShare.member.add", {
					channelId: world.mountId,
					userId: world.follower,
				})
				yield* shareWithAnother(world)
				const entries = rows<{ homeOrganizationId: string }>(
					world.org.object,
					`SELECT homeOrganizationId FROM connect_participants WHERE userId = ? AND deletedAt IS NULL`,
					world.follower,
				)
				expect(entries.map((entry) => entry.homeOrganizationId).sort()).toEqual(
					[world.org.id, world.beta.id].sort(),
				)
				// Out of the host organization, the guest organization still reads the channel.
				yield* leaveOrg(world.org, world.follower, world.follower)
				yield* expectAccess(world, [world.follower])
				expect(accessOf(world.org.object, world.threadId)).not.toContain(world.follower)
				yield* editChannel(world)
				yield* expectAccess(world, [world.follower])
				expect(yield* adopt(world.org.object, world.follower)).toBe("accepted")
			}),
		))
})

describe("whom the channel takes a reader for", () => {
	/** Their row in the host channel's own store: the organization they read it for, and their role. */
	const viewerOf = (world: Shared, user: UserId) =>
		Effect.map(world.objects.get(channelTarget(world.parentId)), (channel) =>
			firstRow<{ organizationId: string; role: string }>(
				channel,
				`SELECT organizationId, role FROM channel_viewers WHERE userId = ?`,
				user,
			),
		)

	it("an admin who leaves the host organization reads on as a guest", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* world.beta.join(world.follower)
				yield* world.beta.as(world.guestOwner, "connectShare.member.add", {
					channelId: world.mountId,
					userId: world.follower,
				})
				yield* makeAdmin(world, world.org, world.owner, world.follower)
				expect(yield* viewerOf(world, world.follower)).toEqual({
					organizationId: world.org.id,
					role: "admin",
				})
				yield* leaveOrg(world.org, world.follower, world.follower)
				expect(yield* viewerOf(world, world.follower)).toEqual({
					organizationId: world.beta.id,
					role: "guest",
				})
			}),
		))

	it("a guest who joins the host organization reads on as its member", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				expect(yield* viewerOf(world, world.guest)).toEqual({
					organizationId: world.beta.id,
					role: "guest",
				})
				yield* world.org.join(world.guest)
				expect(yield* viewerOf(world, world.guest)).toEqual({
					organizationId: world.org.id,
					role: "member",
				})
			}),
		))
})

describe("someone in two guest organizations", () => {
	/** `guest` reads the channel through the mounts of `beta` and of `gamma`. */
	const makeTwice = Effect.gen(function* () {
		const world = yield* makeWorld
		const gammaOwner = uuid() as UserId
		yield* directoryUser(world.objects, gammaOwner)
		const gamma = yield* makeOrg(world.objects, "gamma", gammaOwner, [world.guest])
		yield* mountAt(world, gamma, gammaOwner)
		const { id: mountId } = firstRow<{ id: ChannelId }>(
			gamma.object,
			`SELECT channelId AS id FROM connect_conversation_channels WHERE role = 'guest' AND organizationId = ?`,
			gamma.id,
		)
		const inGamma = { channelId: mountId, userId: world.guest }
		yield* gamma.as(gammaOwner, "connectShare.member.add", inGamma)
		const inBeta = { channelId: world.mountId, userId: world.guest }
		return {
			world,
			leaveBeta: world.beta.as(world.guestOwner, "connectShare.member.remove", inBeta),
			leaveGamma: gamma.as(gammaOwner, "connectShare.member.remove", inGamma),
			disconnectBeta: disconnect(world, world.beta.id),
			disconnectGamma: disconnect(world, gamma.id),
		}
	})
	type Twice = Effect.Success<typeof makeTwice>

	const disconnect = (world: Shared, organizationId: Shared["beta"]["id"]) =>
		world.org.as(world.owner, "connectShare.organization.disconnect", {
			conversationId: firstRow<{ id: ConnectConversationId }>(
				world.org.object,
				`SELECT id FROM connect_conversations`,
			).id,
			organizationId,
		})

	const orders = {
		"the first, then the second, takes them out": (twice: Twice) => [twice.leaveBeta, twice.leaveGamma],
		"the second, then the first, takes them out": (twice: Twice) => [twice.leaveGamma, twice.leaveBeta],
		"the first, then the second, is disconnected": (twice: Twice) => [
			twice.disconnectBeta,
			twice.disconnectGamma,
		],
		"the second, then the first, is disconnected": (twice: Twice) => [
			twice.disconnectGamma,
			twice.disconnectBeta,
		],
	}
	for (const [name, order] of Object.entries(orders)) {
		it(`reads the channel until neither lets them: ${name}`, () =>
			run(
				Effect.gen(function* () {
					const twice = yield* makeTwice
					const { world } = twice
					const socket = yield* open(world.org.object, world.guest)
					const [first, second] = order(twice)
					yield* first!
					yield* expectAccess(world, [world.guest])
					yield* editChannel(world)
					yield* expectAccess(world, [world.guest])
					expect(socket.closed).toBeFalsy()
					yield* second!
					yield* expectNoAccess(world, world.guest)
					expect(socket.closed?.code).toBe(SyncCloseCode.Forbidden)
				}),
			))
	}

	it("an ended entry stays the one of its organization when another adds the person", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const entries = () =>
					rows<{ id: string; homeOrganizationId: string; ended: number }>(
						world.org.object,
						`SELECT id, homeOrganizationId, deletedAt IS NOT NULL AS ended FROM connect_participants WHERE userId = ?`,
						world.guest,
					)
				const [first] = entries()
				yield* world.beta.as(world.guestOwner, "connectShare.member.remove", {
					channelId: world.mountId,
					userId: world.guest,
				})
				yield* world.org.join(world.guest)
				yield* world.org.as(world.owner, "connectShare.member.add", {
					channelId: world.parentId,
					userId: world.guest,
				})
				const after = entries()
				expect(after).toHaveLength(2)
				expect(after).toContainEqual({ ...first, ended: 1 })
				expect(after.find((entry) => entry.ended === 0)?.homeOrganizationId).toBe(world.org.id)
				expect(
					rows(
						world.org.object,
						`SELECT addedBy FROM connect_participants WHERE userId = ? AND deletedAt IS NULL`,
						world.guest,
					),
				).toEqual([{ addedBy: world.owner }])
			}),
		))

	it("a host member a guest organization lets in too is still listed after it does not", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* world.beta.join(world.follower)
				const inBeta = { channelId: world.mountId, userId: world.follower }
				yield* world.beta.as(world.guestOwner, "connectShare.member.add", inBeta)
				yield* world.beta.as(world.guestOwner, "connectShare.member.remove", inBeta)
				yield* expectAccess(world, [world.follower])
				expect(participantsOf(world)).toContain(world.follower)
			}),
		))
})

describe("an entry stored under another organization's channel", () => {
	/** `user`'s entry for `organizationId`, moved to `channelId`. */
	const moveEntry = (world: Shared, user: UserId, organizationId: string, channelId: ChannelId) =>
		world.org.object.storage.db
			.prepare(
				`UPDATE connect_participants SET channelId = ? WHERE userId = ? AND homeOrganizationId = ? AND deletedAt IS NULL`,
			)
			.run(channelId, user, organizationId)
	const entriesOf = (world: Shared, user: UserId) =>
		rows<{ homeOrganizationId: string; channelId: string }>(
			world.org.object,
			`SELECT homeOrganizationId, channelId FROM connect_participants WHERE userId = ? AND deletedAt IS NULL`,
			user,
		)
	const both = (world: Shared) => [
		{ homeOrganizationId: world.org.id, channelId: world.parentId },
		{ homeOrganizationId: world.beta.id, channelId: world.mountId },
	]
	const expectBoth = (world: Shared, user: UserId) => {
		const entries = entriesOf(world, user)
		expect(entries).toHaveLength(2)
		expect(entries).toEqual(expect.arrayContaining(both(world)))
	}

	it("a host member's moves to the host channel when the guest organization adds them", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* world.beta.join(world.follower)
				moveEntry(world, world.follower, world.org.id, world.mountId)
				const inBeta = { channelId: world.mountId, userId: world.follower }
				yield* world.beta.as(world.guestOwner, "connectShare.member.add", inBeta)
				expectBoth(world, world.follower)
				yield* expectAccess(world, [world.follower])
				// What the guest organization sends next arrives too.
				yield* world.beta.as(world.guestOwner, "connectShare.member.remove", {
					channelId: world.mountId,
					userId: world.guest,
				})
				yield* expectNoAccess(world, world.guest)
				yield* world.beta.as(world.guestOwner, "connectShare.member.remove", inBeta)
				yield* expectAccess(world, [world.follower])
				yield* world.org.as(world.owner, "connectShare.member.remove", {
					channelId: world.parentId,
					userId: world.follower,
				})
				yield* expectNoAccess(world, world.follower)
			}),
		))

	it("a guest member's moves to the mount when the host organization adds them", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* world.org.join(world.guest)
				moveEntry(world, world.guest, world.beta.id, world.parentId)
				yield* world.org.as(world.owner, "connectShare.member.add", {
					channelId: world.parentId,
					userId: world.guest,
				})
				expectBoth(world, world.guest)
				yield* shareWithAnother(world)
				yield* expectAccess(world, [world.guest])
			}),
		))

	it("two that hold each other's channel are both put right", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* world.beta.join(world.follower)
				yield* world.beta.as(world.guestOwner, "connectShare.member.add", {
					channelId: world.mountId,
					userId: world.follower,
				})
				moveEntry(world, world.follower, world.org.id, uuid() as ChannelId)
				moveEntry(world, world.follower, world.beta.id, world.parentId)
				moveEntry(world, world.follower, world.org.id, world.mountId)
				yield* changeGuests(world)
				expectBoth(world, world.follower)
				yield* expectAccess(world, [world.follower, world.guest])
			}),
		))

	it("one of an organization that no longer mounts the channel ends", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* world.beta.join(world.follower)
				world.org.object.storage.db
					.prepare(
						`UPDATE connect_participants SET channelId = ?, homeOrganizationId = ? WHERE userId = ?`,
					)
					.run(world.mountId, uuid(), world.follower)
				yield* world.beta.as(world.guestOwner, "connectShare.member.add", {
					channelId: world.mountId,
					userId: world.follower,
				})
				expect(entriesOf(world, world.follower)).toEqual([
					{ homeOrganizationId: world.beta.id, channelId: world.mountId },
				])
			}),
		))
})
