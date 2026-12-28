/**
 * Who is in a channel's voice call, on the objects (node SQLite): the clients' heartbeats keep
 * sessions in the channel's `ChannelObject`, its alarm drops the stale ones, and the org's copy
 * (`voice_participants`) reaches the members who see the channel, a Connect guest org included.
 *
 * And who is in LiveKit's room: someone who loses the channel is removed from it by LiveKit's
 * server API, from the channel's outbox (`effects/voice-effects.ts`).
 */
import { SQLite, schema } from "@hazel/db"
import { CurrentUser, UnauthorizedError } from "@hazel/domain"
import { CreateDmChannelRequest, DM_CALL_RING_MS, VOICE_PRESENCE_TTL_MS } from "@hazel/domain/rpc"
import type { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { makeFakeSocket, type FakeSocket } from "@hazel/sync-do/testing"
import { Cause, Effect, Exit, Option, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { decodeExit, encodePayload, type HazelRpcTag, rpcFor } from "../../rpc/dispatch"
import { Directory } from "../../services/directory"
import { channelTarget, orgTarget, userTarget } from "./kinds"
import { encodeInvokePrincipal } from "./principal"
import {
	type LiveKitRequest,
	makeTestObjects,
	makeTestObjectsWith,
	type TestObject,
	type TestObjects,
	type TestObjectsOptions,
} from "./testing"

const uuid = () => crypto.randomUUID()

const userOf = (id: string) =>
	new CurrentUser.Schema({
		id: id as UserId,
		role: "member",
		email: `${id}@example.com`,
		isOnboarded: true,
		timezone: null,
		settings: null,
	})

const call = (object: TestObject, objectId: string, tag: HazelRpcTag, payload: unknown, user: string) =>
	Effect.gen(function* () {
		const rpc = yield* rpcFor(tag)
		const response = yield* object.invoke({
			objectId,
			tag,
			payload: yield* encodePayload(rpc, payload),
			principal: yield* encodeInvokePrincipal({ user: userOf(user), botScopes: null }),
		})
		return yield* decodeExit(rpc, structuredClone(response).exit)
	})

const ok = <A>(exit: Exit.Exit<A, unknown>) => {
	if (Exit.isFailure(exit)) throw new Error(Cause.pretty(exit.cause))
	return exit.value as any
}

const unauthorized = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) &&
	Option.match(Cause.findErrorOption(exit.cause), {
		onNone: () => false,
		onSome: (error) => error instanceof UnauthorizedError,
	})

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, E>)

const rows = <T>(object: TestObject, query: string, ...params: Array<string>) =>
	object.storage.db.prepare(query).all(...params) as Array<T>

const directoryUser = (objects: TestObjects, id: UserId, firstName: string) =>
	Effect.flatMap(Directory, (directory) =>
		directory.db.run(
			SQLite.insertInto(schema.usersTable).values({
				id,
				externalId: `ext-${id}`,
				email: `${id}@example.com`,
				firstName,
				lastName: "Last",
			}),
		),
	).pipe(Effect.provideContext(objects.directory), Effect.orDie)

/** An org created by `owner`, public, joined by `member`. */
const makeOrg = (objects: TestObjects, name: string, slug: string, owner: UserId, member: UserId) =>
	Effect.gen(function* () {
		const id = uuid() as OrganizationId
		const object = yield* objects.get(orgTarget(id))
		ok(
			yield* call(
				object,
				id,
				"organization.create",
				{ name, slug, logoUrl: null, settings: null, isPublic: false },
				owner,
			),
		)
		ok(yield* call(object, id, "organization.setPublicMode", { id, isPublic: true }, owner))
		ok(yield* call(object, id, "organization.joinViaPublicInvite", { slug }, member))
		return { id, object }
	})

type Org = Effect.Success<ReturnType<typeof makeOrg>>

/** A channel made by `as` (its only member when private). */
const makeChannel = (objects: TestObjects, org: Org, type: "public" | "private", name: string, as: UserId) =>
	Effect.gen(function* () {
		const id = uuid() as ChannelId
		ok(
			yield* call(
				org.object,
				org.id,
				"channel.create",
				{
					id,
					name,
					icon: null,
					type,
					organizationId: org.id,
					parentChannelId: null,
					sectionId: null,
				},
				as,
			),
		)
		return { id, object: yield* objects.get(channelTarget(id)) }
	})

type Channel = Effect.Success<ReturnType<typeof makeChannel>>

/** Acme: Ada (owner) and Abe (member); `private` is Ada's alone. */
const makeWorldWith = (options?: TestObjectsOptions) =>
	Effect.gen(function* () {
		const objects = yield* options === undefined ? makeTestObjects : makeTestObjectsWith(options)
		return yield* worldOf(objects)
	})

const worldOf = Effect.fnUntraced(function* (objects: TestObjects) {
	const [ada, abe, outsider] = [uuid(), uuid(), uuid()] as Array<UserId>
	yield* directoryUser(objects, ada!, "Ada")
	yield* directoryUser(objects, abe!, "Abe")
	const org = yield* makeOrg(objects, "Acme", "acme", ada!, abe!)
	const channel = yield* makeChannel(objects, org, "private", "standup", ada!)
	return { objects, org, channel, ada: ada!, abe: abe!, outsider: outsider! }
})

const makeWorld = makeWorldWith()

const beat = (channel: Channel, as: UserId, options: { clientId?: string; channelId?: ChannelId } = {}) =>
	call(
		channel.object,
		channel.id,
		"voice.heartbeat",
		{ channelId: options.channelId ?? channel.id, clientId: options.clientId ?? "tab-1" },
		as,
	)

const leave = (channel: Channel, as: UserId, clientId = "tab-1", channelId: ChannelId = channel.id) =>
	call(channel.object, channel.id, "voice.leave", { channelId, clientId }, as)

const sessionsOf = (channel: Channel) =>
	rows<{ userId: string; clientId: string }>(
		channel.object,
		`SELECT userId, clientId FROM voice_sessions ORDER BY joinedAt, userId`,
	)

const participantsOf = (org: Org, channelId: ChannelId) =>
	rows<{ userId: string }>(
		org.object,
		`SELECT userId FROM voice_participants WHERE channelId = ? ORDER BY joinedAt, userId`,
		channelId,
	)

/** Deliveries of the list to an org, so far. */
const publishedTo = (objects: TestObjects, org: Org) =>
	objects.deliveries.filter((delivery) => delivery.startsWith(`org:${org.id} org.setVoiceParticipants`))
		.length

/** `userId` leaves `org`, or `by` removes them: every channel they read there loses them. */
const leaveOrg = (org: Org, userId: UserId, by: UserId = userId) =>
	Effect.gen(function* () {
		const [membership] = rows<{ id: string }>(
			org.object,
			`SELECT id FROM organization_members WHERE userId = ? AND deletedAt IS NULL`,
			userId,
		)
		ok(
			yield* call(
				org.object,
				org.id,
				"organizationMember.delete",
				{ id: membership!.id, organizationId: org.id },
				by,
			),
		)
	})

/** Who LiveKit was asked to remove from `channelId`'s room, in order. */
const removedFrom = (objects: TestObjects, channelId: ChannelId) =>
	objects.liveKitRequests
		.filter((request) => request.body["room"] === `hazel-${channelId}`)
		.map((request) => request.body["identity"])

/** The claims of the server token a request was authorized with. */
const claimsOf = (request: LiveKitRequest) =>
	JSON.parse(Buffer.from(request.authorization.split(".")[1]!, "base64url").toString())

/** The removals `object` has not delivered yet (or gave up on). */
const pendingRemovals = (object: TestObject) =>
	rows<{ status: string; attempts: number }>(
		object,
		`SELECT status, attempts FROM _outbox WHERE kind = 'voice.removeParticipants'`,
	)

/** The alarm, with every pending outbox row due now (as after its backoff). */
const retryOutbox = (object: TestObject) =>
	Effect.suspend(() => {
		object.storage.db.exec(`UPDATE _outbox SET next_at = 0 WHERE status = 'pending'`)
		return object.alarm
	})

const twirpNotFound = () =>
	Response.json({ code: "not_found", msg: "participant does not exist" }, { status: 404 })

const connected = (object: TestObject, userId: UserId) =>
	Effect.gen(function* () {
		const socket = makeFakeSocket()
		expect(yield* object.adopt(socket, { userId, expiresAt: null })).toBe("accepted")
		yield* object.onMessage(socket, JSON.stringify({ _tag: "Hello", since: null }))
		socket.clear()
		return socket
	})

const voiceFrames = (socket: FakeSocket) =>
	socket.frames().filter((frame) => frame._tag === "Rows" && frame.table === "voice_participants")

/** The participants `socket` was sent, and the row keys it was told are gone. */
const sentTo = (socket: FakeSocket) => ({
	upserts: voiceFrames(socket).flatMap((frame) => frame.upserts as Array<Record<string, unknown>>),
	deletes: voiceFrames(socket).flatMap((frame) => frame.deletes as Array<string>),
})

/** Rings delivered to `userId`'s object, so far. */
const ringsTo = (objects: TestObjects, userId: UserId) =>
	objects.deliveries.filter((delivery) => delivery.startsWith(`user:${userId} user.ringCall`)).length

/** A 1:1 DM between `as` and `with_`. */
const makeDm = (objects: TestObjects, org: Org, as: UserId, with_: UserId) =>
	Effect.gen(function* () {
		const id = ok(
			yield* call(
				org.object,
				org.id,
				"channel.createDm",
				new CreateDmChannelRequest({
					participantIds: [with_],
					type: "single",
					organizationId: org.id,
				}),
				as,
			),
		).data.id as ChannelId
		return { id, object: yield* objects.get(channelTarget(id)) }
	})

/** A group DM of `as` and `others`. */
const makeGroupDm = (objects: TestObjects, org: Org, as: UserId, others: ReadonlyArray<UserId>) =>
	Effect.gen(function* () {
		const id = ok(
			yield* call(
				org.object,
				org.id,
				"channel.createDm",
				new CreateDmChannelRequest({
					participantIds: [...others],
					type: "direct",
					organizationId: org.id,
				}),
				as,
			),
		).data.id as ChannelId
		return { id, object: yield* objects.get(channelTarget(id)) }
	})

/** `userId`, new to the directory, joins Acme. */
const joinAcme = (objects: TestObjects, org: Org, userId: UserId, firstName: string) =>
	Effect.gen(function* () {
		yield* directoryUser(objects, userId, firstName)
		ok(yield* call(org.object, org.id, "organization.joinViaPublicInvite", { slug: "acme" }, userId))
	})

/** `as` shares `channelId` with `beta`, whose `admin` accepts; returns Beta's mount of it. */
const shareWithBeta = (org: Org, channelId: ChannelId, as: UserId, beta: Org, admin: UserId) =>
	Effect.gen(function* () {
		const invite = ok(
			yield* call(
				org.object,
				org.id,
				"connectShare.invite.create",
				{ channelId, target: { kind: "slug", value: "beta" }, allowGuestMemberAdds: true },
				as,
			),
		)
		ok(
			yield* call(
				beta.object,
				beta.id,
				"connectShare.invite.accept",
				{ inviteId: invite.data.id, guestOrganizationId: beta.id },
				admin,
			),
		)
		const [mount] = rows<{ id: ChannelId }>(
			beta.object,
			`SELECT channelId AS id FROM connect_conversation_channels WHERE role = 'guest'`,
		)
		return mount!.id
	})

/** `userId` leaves the channel, staying in `org`. */
const leaveChannel = (org: Org, channelId: ChannelId, userId: UserId) =>
	Effect.gen(function* () {
		const [membership] = rows<{ id: string }>(
			org.object,
			`SELECT id FROM channel_members WHERE channelId = ? AND userId = ? AND deletedAt IS NULL`,
			channelId,
			userId,
		)
		ok(
			yield* call(
				org.object,
				org.id,
				"channelMember.delete",
				{ id: membership!.id, organizationId: org.id },
				userId,
			),
		)
	})

const setRole = (org: Org, userId: UserId, role: "admin" | "member", by: UserId) =>
	Effect.gen(function* () {
		const [member] = rows<{ id: string }>(
			org.object,
			`SELECT id FROM organization_members WHERE userId = ? AND deletedAt IS NULL`,
			userId,
		)
		ok(
			yield* call(
				org.object,
				org.id,
				"organizationMember.update",
				{ id: member!.id, organizationId: org.id, role },
				by,
			),
		)
	})

/** The calls the phone with `token` was told of, in order. */
const phoneCalls = (objects: TestObjects, token: string = VOIP_TOKEN) =>
	objects.pushes
		.filter((push) => push.token === token)
		.map((push) => push.payload.hazel as { kind: string; startedAt: number; reason?: string })

describe("DM call ringing", () => {
	it("a DM's call that starts rings the other member once; a channel's never does", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, channel, ada, abe } = yield* makeWorld
				const dm = yield* makeDm(objects, org, ada, abe)

				ok(yield* beat(dm, ada))
				expect(ringsTo(objects, abe)).toBe(1)
				expect(ringsTo(objects, ada)).toBe(0)

				// Abe answers: the call was already going, nobody is rung again.
				ok(yield* beat(dm, abe))
				ok(yield* leave(dm, abe))
				expect(ringsTo(objects, abe)).toBe(1)

				// Everyone leaves, then Abe calls back: a new call rings Ada.
				ok(yield* leave(dm, ada))
				ok(yield* beat(dm, abe))
				expect(ringsTo(objects, ada)).toBe(1)

				// A channel's call is joined, not answered.
				ok(yield* beat(channel, ada))
				expect(ringsTo(objects, abe)).toBe(1)
			}),
		))

	it("rings only those who are still in the DM and the organization", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe, outsider: amy } = yield* makeWorld
				yield* joinAcme(objects, org, amy, "Amy")
				const single = yield* makeDm(objects, org, ada, abe)
				const group = yield* makeGroupDm(objects, org, ada, [abe, amy])

				yield* leaveChannel(org, group.id, amy)
				ok(yield* beat(group, ada))
				expect([ringsTo(objects, abe), ringsTo(objects, amy)]).toEqual([1, 0])
				ok(yield* leave(group, ada))

				yield* leaveOrg(org, abe)
				ok(yield* beat(single, ada))
				ok(yield* beat(group, ada))
				expect([ringsTo(objects, abe), ringsTo(objects, amy)]).toEqual([1, 0])

				// Back in the organization, and rung again.
				ok(yield* leave(single, ada))
				ok(yield* call(org.object, org.id, "organization.joinViaPublicInvite", { slug: "acme" }, abe))
				ok(yield* beat(single, ada))
				expect(ringsTo(objects, abe)).toBe(2)
			}),
		))

	it("someone who left the DM or the organization cannot join its call", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe, outsider: amy } = yield* makeWorld
				yield* joinAcme(objects, org, amy, "Amy")
				const dm = yield* makeGroupDm(objects, org, ada, [abe, amy])
				const join = (as: UserId) => call(dm.object, dm.id, "voice.join", { channelId: dm.id }, as)
				ok(yield* beat(dm, ada))
				for (const user of [abe, amy]) {
					ok(yield* join(user))
					ok(yield* beat(dm, user, { clientId: user }))
				}
				yield* leaveChannel(org, dm.id, amy)
				yield* leaveOrg(org, abe)
				for (const user of [abe, amy]) {
					expect(unauthorized(yield* join(user))).toBe(true)
					expect(unauthorized(yield* beat(dm, user))).toBe(true)
				}
				expect(participantsOf(org, dm.id)).toEqual([{ userId: ada }])
				// Out of the room, the tokens they hold refused.
				expect(removedFrom(objects, dm.id)).toEqual([amy, abe])
			}),
		))

	it("a guest organization's people are not rung, nor can they join once its access ended", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorld
				const [bea, bob] = [uuid(), uuid()] as [UserId, UserId]
				yield* directoryUser(objects, bea, "Bea")
				yield* directoryUser(objects, bob, "Bob")
				const beta = yield* makeOrg(objects, "Beta", "beta", bea, bob)
				// Bea is in Acme's DM herself, and reads it for Beta too.
				ok(yield* call(org.object, org.id, "organization.joinViaPublicInvite", { slug: "acme" }, bea))
				const dm = yield* makeGroupDm(objects, org, ada, [abe, bea])
				const invite = ok(
					yield* call(
						org.object,
						org.id,
						"connectShare.invite.create",
						{
							channelId: dm.id,
							target: { kind: "slug", value: "beta" },
							allowGuestMemberAdds: true,
						},
						ada,
					),
				)
				ok(
					yield* call(
						beta.object,
						beta.id,
						"connectShare.invite.accept",
						{ inviteId: invite.data.id, guestOrganizationId: beta.id },
						bea,
					),
				)
				const [conversation] = rows<{ id: string }>(
					org.object,
					`SELECT id FROM connect_conversations`,
				)
				const joins = () => call(dm.object, dm.id, "voice.join", { channelId: dm.id }, bea)
				yield* leaveOrg(org, bea)
				ok(yield* joins())
				ok(yield* beat(dm, ada))
				expect([ringsTo(objects, abe), ringsTo(objects, bea)]).toEqual([1, 0])
				ok(yield* leave(dm, ada))

				ok(
					yield* call(
						beta.object,
						beta.id,
						"connectShare.organization.disconnect",
						{ conversationId: conversation!.id, organizationId: beta.id },
						bea,
					),
				)
				expect(unauthorized(yield* joins())).toBe(true)
				ok(yield* beat(dm, ada))
				expect([ringsTo(objects, abe), ringsTo(objects, bea)]).toEqual([2, 0])
			}),
		))

	it("a member who muted the DM is not rung", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorld
				const dm = yield* makeDm(objects, org, ada, abe)
				org.object.storage.db
					.prepare(`UPDATE channel_members SET isMuted = 1 WHERE channelId = ? AND userId = ?`)
					.run(dm.id, abe)

				ok(yield* beat(dm, ada))
				expect(ringsTo(objects, abe)).toBe(0)
			}),
		))
})

const ALERT_TOKEN = "a1".repeat(32)
const VOIP_TOKEN = "b2".repeat(32)
const BUNDLE = "app.hazel.ios"

/** `userId` registers a phone, with a VoIP token or without. */
const registerPhone = (
	objects: TestObjects,
	userId: UserId,
	voipToken?: string,
	token: string = ALERT_TOKEN,
) =>
	Effect.gen(function* () {
		const object = yield* objects.get(userTarget(userId))
		ok(
			yield* call(
				object,
				userId,
				"pushDevice.register",
				{ token, environment: "production", bundleId: BUNDLE, voipToken },
				userId,
			),
		)
		return object
	})

const voipTokenOf = (object: TestObject) =>
	rows<{ voipToken: string | null }>(object, `SELECT voipToken FROM push_devices`).map(
		(row) => row.voipToken,
	)

describe("DM call ringing on phones", () => {
	it.each([false, true])("preserves ring provenance after the group starter leaves (legacy %s)", (legacy) =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe, outsider } = yield* makeWorld
				yield* directoryUser(objects, outsider, "Amy")
				ok(
					yield* call(
						org.object,
						org.id,
						"organization.joinViaPublicInvite",
						{ slug: "acme" },
						outsider,
					),
				)
				const id = ok(
					yield* call(
						org.object,
						org.id,
						"channel.createDm",
						new CreateDmChannelRequest({
							participantIds: [abe, outsider],
							type: "direct",
							organizationId: org.id,
						}),
						ada,
					),
				).data.id as ChannelId
				const dm = { id, object: yield* objects.get(channelTarget(id)) }
				yield* registerPhone(objects, outsider, VOIP_TOKEN)
				const socket = yield* connected(org.object, outsider)
				ok(yield* beat(dm, ada))
				const startedAt = (objects.pushes[0]!.payload.hazel as { startedAt: number }).startedAt
				yield* Effect.sleep("10 millis")
				ok(yield* beat(dm, abe))
				ok(yield* leave(dm, ada))
				const remaining = sentTo(socket).upserts.find((item) => item["userId"] === abe)
				if (legacy) {
					// The migration ran after Ada had left. Only Abe's later join is visible.
					org.object.storage.db.exec("UPDATE voice_participants SET callOrigin = NULL")
					ok(yield* beat(dm, ada))
					ok(yield* leave(dm, ada))
				}
				expect(objects.pushes).toHaveLength(1)
				ok(yield* leave(dm, abe))
				const end = objects.pushes[1]?.payload.hazel
				expect(end).toMatchObject({ kind: "callEnded", channelId: id })
				if (legacy) {
					expect(end).not.toHaveProperty("originalStart", true)
					expect(end).toMatchObject({ startedAt: expect.any(Number) })
					expect((end as { startedAt: number }).startedAt).toBeGreaterThan(startedAt)
				} else {
					expect(end).toMatchObject({ originalStart: true, startedAt })
				}
				expect(remaining).toMatchObject({ callOrigin: { userId: ada, joinedAt: startedAt } })
				ok(yield* beat(dm, abe))
				expect(
					(objects.pushes.at(-1)?.payload.hazel as { startedAt: number }).startedAt,
				).toBeGreaterThan(startedAt)
			}),
		),
	)

	it("rings a phone with a VoIP token through PushKit, and cancels the ring when the call ends", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorld
				const dm = yield* makeDm(objects, org, ada, abe)
				yield* registerPhone(objects, abe, VOIP_TOKEN)

				ok(yield* beat(dm, ada))
				const [ring] = objects.pushes
				expect(objects.pushes.length).toBe(1)
				expect(ring).toMatchObject({
					environment: "production",
					token: VOIP_TOKEN,
					pushType: "voip",
					topic: `${BUNDLE}.voip`,
					collapseId: `call:${dm.id}`,
				})
				const hazel = ring!.payload.hazel as { startedAt: number }
				expect(ring!.payload).toEqual({
					aps: {},
					hazel: {
						kind: "call",
						channelId: dm.id,
						startedAt: expect.any(Number),
						title: "Ada Last",
						body: "Incoming call",
						path: `/acme/chat/${dm.id}`,
						sender: { id: ada, name: "Ada Last" },
					},
				})
				// APNs stops trying once the call no longer rings.
				expect(ring!.expiration).toBe(Math.ceil((hazel.startedAt + DM_CALL_RING_MS) / 1000))

				ok(yield* leave(dm, ada))
				expect(objects.pushes.length).toBe(2)
				expect(objects.pushes[1]).toMatchObject({
					token: VOIP_TOKEN,
					pushType: "voip",
					topic: `${BUNDLE}.voip`,
					payload: {
						aps: {},
						hazel: {
							kind: "callEnded",
							channelId: dm.id,
							startedAt: hazel.startedAt,
							reason: "ended",
						},
					},
				})
			}),
		))

	it("cancels a member's ring once they answer, and not again when the call ends", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorld
				const dm = yield* makeDm(objects, org, ada, abe)
				yield* registerPhone(objects, abe, VOIP_TOKEN)

				ok(yield* beat(dm, ada))
				ok(yield* beat(dm, abe))
				expect(objects.pushes.map((push) => push.payload.hazel)).toMatchObject([
					{ kind: "call" },
					{ kind: "callEnded", reason: "answered" },
				])
				const [ring, answered] = objects.pushes.map(
					(push) => push.payload.hazel as { startedAt: number },
				)
				expect(answered!.startedAt).toBe(ring!.startedAt)

				ok(yield* leave(dm, abe))
				ok(yield* leave(dm, ada))
				expect(objects.pushes.length).toBe(2)
			}),
		))

	it.each([
		["leaves the DM", (org: Org, dm: ChannelId, user: UserId) => leaveChannel(org, dm, user)],
		["leaves the organization", (org: Org, _dm: ChannelId, user: UserId) => leaveOrg(org, user)],
		[
			"is removed from the organization",
			(org: Org, _dm: ChannelId, user: UserId, admin: UserId) => leaveOrg(org, user, admin),
		],
	])("cancels the ring of a member who %s while it rings, once and theirs alone", (_, goes) =>
		run(
			Effect.gen(function* () {
				const { objects, org, channel, ada, abe, outsider: amy } = yield* makeWorld
				yield* joinAcme(objects, org, amy, "Amy")
				const dm = yield* makeGroupDm(objects, org, ada, [abe, amy])
				const amyVoip = "d4".repeat(32)
				yield* registerPhone(objects, abe, VOIP_TOKEN)
				yield* registerPhone(objects, amy, amyVoip, "c3".repeat(32))
				// A channel's call rings nobody, and stops nothing.
				ok(yield* beat(channel, ada))

				yield* setRole(org, amy, "admin", ada)
				ok(yield* beat(dm, ada))
				yield* goes(org, dm.id, abe, amy)
				const [ring, end, ...more] = phoneCalls(objects)
				expect(ring).toMatchObject({ kind: "call" })
				expect(end).toMatchObject({
					kind: "callEnded",
					channelId: dm.id,
					startedAt: ring!.startedAt,
					reason: "ended",
				})
				expect(more).toEqual([])
				expect(phoneCalls(objects, amyVoip)).toMatchObject([{ kind: "call" }])

				// The call ends: Amy's ring stops, Abe's did already.
				ok(yield* leave(dm, ada))
				expect(phoneCalls(objects)).toHaveLength(2)
				expect(phoneCalls(objects, amyVoip)).toMatchObject([{ kind: "call" }, { kind: "callEnded" }])
			}),
		),
	)

	it("cancels the ring of a member removed from a shared DM; its guest organization rings nobody", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorld
				const [bea, bob] = [uuid(), uuid()] as [UserId, UserId]
				yield* directoryUser(objects, bea, "Bea")
				yield* directoryUser(objects, bob, "Bob")
				const beta = yield* makeOrg(objects, "Beta", "beta", bea, bob)
				const dm = yield* makeDm(objects, org, ada, abe)
				const mountId = yield* shareWithBeta(org, dm.id, ada, beta, bea)
				const member = { channelId: mountId, userId: bob }
				ok(yield* call(beta.object, beta.id, "connectShare.member.add", member, bea))
				const bobVoip = "d4".repeat(32)
				yield* registerPhone(objects, abe, VOIP_TOKEN)
				yield* registerPhone(objects, bob, bobVoip, "c3".repeat(32))

				ok(yield* beat(dm, ada))
				ok(
					yield* call(
						org.object,
						org.id,
						"connectShare.member.remove",
						{ channelId: dm.id, userId: abe },
						abe,
					),
				)
				expect
					.soft(phoneCalls(objects))
					.toMatchObject([{ kind: "call" }, { kind: "callEnded", reason: "ended" }])

				// Beta lists the call, and never rang Bob for it: nothing to stop, either way he goes.
				expect(participantsOf(beta, mountId)).toEqual([{ userId: ada }])
				ok(yield* call(beta.object, beta.id, "connectShare.member.remove", member, bob))
				ok(yield* call(beta.object, beta.id, "connectShare.member.add", member, bea))
				yield* leaveOrg(beta, bob)
				expect(phoneCalls(objects, bobVoip)).toEqual([])
			}),
		))

	it("cancels nothing when the DM was deleted before its call could ring", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorld
				const dm = yield* makeDm(objects, org, ada, abe)
				yield* registerPhone(objects, abe, VOIP_TOKEN)
				ok(
					yield* call(
						org.object,
						org.id,
						"channel.delete",
						{ id: dm.id, organizationId: org.id },
						ada,
					),
				)
				// The channel's lists, sent before it lost its readers, arrive only now.
				for (const participants of [[{ userId: ada, joinedAt: Date.now() }], []]) {
					const applied = yield* org.object.applyEffect({
						objectId: org.id,
						kind: "org.setVoiceParticipants",
						payload: { participants },
						key: uuid(),
						sender: { kind: "channel", id: dm.id },
					})
					expect(applied._tag).toBe("Applied")
				}
				yield* org.object.alarm
				expect(phoneCalls(objects)).toEqual([])
				expect(participantsOf(org, dm.id)).toEqual([])
			}),
		))

	it("cancels nothing for a member who was not rung, answered already, or only changed role", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe, outsider: amy } = yield* makeWorld
				yield* joinAcme(objects, org, amy, "Amy")
				const dm = yield* makeGroupDm(objects, org, ada, [abe, amy])
				const amyVoip = "d4".repeat(32)
				yield* registerPhone(objects, abe, VOIP_TOKEN)
				yield* registerPhone(objects, amy, amyVoip, "c3".repeat(32))
				org.object.storage.db
					.prepare(`UPDATE channel_members SET isMuted = 1 WHERE channelId = ? AND userId = ?`)
					.run(dm.id, amy)
				ok(yield* beat(dm, ada))

				yield* setRole(org, abe, "admin", ada)
				expect(phoneCalls(objects)).toMatchObject([{ kind: "call" }])

				ok(yield* beat(dm, abe))
				yield* leaveOrg(org, abe)
				yield* leaveChannel(org, dm.id, amy)
				yield* leaveOrg(org, amy)
				expect(phoneCalls(objects)).toMatchObject([
					{ kind: "call" },
					{ kind: "callEnded", reason: "answered" },
				])
				expect(phoneCalls(objects, amyVoip)).toEqual([])
			}),
		))

	it("cancels the ring of everyone when the caller leaves, or the DM or the organization is deleted", () =>
		run(
			Effect.gen(function* () {
				for (const how of ["caller", "dm", "organization"] as const) {
					const { objects, org, ada, abe } = yield* makeWorld
					const dm = yield* makeDm(objects, org, ada, abe)
					yield* registerPhone(objects, abe, VOIP_TOKEN)
					ok(yield* beat(dm, ada))
					if (how === "caller") yield* leaveChannel(org, dm.id, ada)
					else if (how === "dm")
						ok(
							yield* call(
								org.object,
								org.id,
								"channel.delete",
								{ id: dm.id, organizationId: org.id },
								ada,
							),
						)
					else ok(yield* call(org.object, org.id, "organization.delete", { id: org.id }, ada))
					expect(phoneCalls(objects), how).toMatchObject([{ kind: "call" }, { kind: "callEnded" }])
				}
			}),
		))

	it("cancels a phone only after its ring, though another phone signed out in between", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorld
				const dm = yield* makeDm(objects, org, ada, abe)
				const otherVoip = "d4".repeat(32)
				const phone = yield* registerPhone(objects, abe, VOIP_TOKEN)
				yield* registerPhone(objects, abe, otherVoip, "c3".repeat(32))
				// APNs is busy for the second phone: its ring waits for a retry.
				objects.setApnsResult((push) =>
					push.token === otherVoip
						? { status: 503, reason: "ServiceUnavailable" }
						: { status: 200, reason: null },
				)
				ok(yield* beat(dm, ada))
				ok(yield* call(phone, abe, "pushDevice.unregister", { token: ALERT_TOKEN }, abe))
				objects.setApnsResult({ status: 200, reason: null })
				objects.pushes.length = 0

				ok(yield* leave(dm, ada))
				yield* retryOutbox(phone)
				expect(objects.pushes.map((push) => [push.token, push.payload.hazel])).toMatchObject([
					[otherVoip, { kind: "call" }],
					[otherVoip, { kind: "callEnded" }],
				])
			}),
		))

	it("rings a phone without a VoIP token with today's alert, and never cancels it", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorld
				const dm = yield* makeDm(objects, org, ada, abe)
				yield* registerPhone(objects, abe)

				ok(yield* beat(dm, ada))
				expect(objects.pushes).toMatchObject([
					{
						token: ALERT_TOKEN,
						pushType: "alert",
						topic: BUNDLE,
						payload: { aps: { category: "CALL", sound: "ring.caf" }, hazel: { kind: "call" } },
					},
				])
				ok(yield* leave(dm, ada))
				expect(objects.pushes.length).toBe(1)
			}),
		))

	it("forgets a dead VoIP token and rings with the alert in its place", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorld
				const dm = yield* makeDm(objects, org, ada, abe)
				const phone = yield* registerPhone(objects, abe, VOIP_TOKEN)
				objects.setApnsResult((push) =>
					push.pushType === "voip"
						? { status: 410, reason: "Unregistered" }
						: { status: 200, reason: null },
				)

				ok(yield* beat(dm, ada))
				expect(objects.pushes.map((push) => [push.pushType, push.token])).toEqual([
					["voip", VOIP_TOKEN],
					["alert", ALERT_TOKEN],
				])
				// The phone stays, its alert token too; only the VoIP token goes.
				expect(voipTokenOf(phone)).toEqual([null])

				// Nothing to cancel on a phone rung by alert.
				ok(yield* leave(dm, ada))
				expect(objects.pushes.length).toBe(2)
			}),
		))

	it("registering again without a VoIP token clears it", () =>
		run(
			Effect.gen(function* () {
				const { objects, abe } = yield* makeWorld
				const phone = yield* registerPhone(objects, abe, VOIP_TOKEN)
				expect(voipTokenOf(phone)).toEqual([VOIP_TOKEN])
				yield* registerPhone(objects, abe)
				expect(voipTokenOf(phone)).toEqual([null])
			}),
		))
})

describe("voice call presence", () => {
	it("a heartbeat lists the caller, and only a change is told to the org", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, channel, ada } = yield* makeWorld

				ok(yield* beat(channel, ada))
				expect(sessionsOf(channel)).toEqual([{ userId: ada, clientId: "tab-1" }])
				expect(participantsOf(org, channel.id)).toEqual([{ userId: ada }])
				expect(publishedTo(objects, org)).toBe(1)
				// Its expiry is armed.
				expect(channel.object.storage.alarm()).not.toBeNull()

				// Kept alive: `lastSeenAt` moves, the org hears nothing.
				channel.object.storage.db.exec(
					`UPDATE voice_sessions SET lastSeenAt = '2000-01-01 00:00:00.000'`,
				)
				ok(yield* beat(channel, ada))
				const [session] = rows<{ lastSeenAt: string; joinedAt: string }>(
					channel.object,
					`SELECT lastSeenAt, joinedAt FROM voice_sessions`,
				)
				expect(session!.lastSeenAt > "2000-01-02").toBe(true)
				expect(publishedTo(objects, org)).toBe(1)

				// Another tab of theirs: the same row and `joinedAt`, now that client's, and no news for the org.
				ok(yield* beat(channel, ada, { clientId: "tab-2" }))
				expect(sessionsOf(channel)).toEqual([{ userId: ada, clientId: "tab-2" }])
				expect(
					rows<{ joinedAt: string }>(channel.object, `SELECT joinedAt FROM voice_sessions`),
				).toEqual([{ joinedAt: session!.joinedAt }])
				expect(publishedTo(objects, org)).toBe(1)
			}),
		))

	it("leave removes the caller, from the client it is in the call on", () =>
		run(
			Effect.gen(function* () {
				const { org, channel, ada } = yield* makeWorld
				ok(yield* beat(channel, ada, { clientId: "tab-1" }))
				// A second tab took the call over; the first one's goodbye leaves it listed.
				ok(yield* beat(channel, ada, { clientId: "tab-2" }))
				ok(yield* leave(channel, ada, "tab-1"))
				expect(participantsOf(org, channel.id)).toEqual([{ userId: ada }])

				ok(yield* leave(channel, ada, "tab-2"))
				expect(sessionsOf(channel)).toEqual([])
				expect(participantsOf(org, channel.id)).toEqual([])
				// Leaving twice is fine.
				ok(yield* leave(channel, ada, "tab-2"))
			}),
		))

	it("the alarm drops sessions nobody refreshed, and tells the org", () =>
		run(
			Effect.gen(function* () {
				const { org, channel, ada } = yield* makeWorld
				ok(yield* beat(channel, ada))

				// Not due yet: the alarm leaves a live session alone.
				yield* channel.object.alarm
				expect(sessionsOf(channel)).toHaveLength(1)

				const stale = new Date(Date.now() - VOICE_PRESENCE_TTL_MS - 1_000)
					.toISOString()
					.replace("T", " ")
					.slice(0, 23)
				channel.object.storage.db.prepare(`UPDATE voice_sessions SET lastSeenAt = ?`).run(stale)
				yield* channel.object.alarm
				expect(sessionsOf(channel)).toEqual([])
				expect(participantsOf(org, channel.id)).toEqual([])
			}),
		))

	it("refuses someone who cannot read the channel", () =>
		run(
			Effect.gen(function* () {
				const { org, channel, ada, abe, outsider } = yield* makeWorld
				// Abe is in the org, not in the private channel; the outsider is in neither.
				for (const user of [abe, outsider]) {
					expect(unauthorized(yield* beat(channel, user))).toBe(true)
					expect(unauthorized(yield* leave(channel, user))).toBe(true)
				}
				// Nor a channel this object does not serve.
				expect(unauthorized(yield* beat(channel, ada, { channelId: uuid() as ChannelId }))).toBe(true)
				expect(sessionsOf(channel)).toEqual([])
				expect(participantsOf(org, channel.id)).toEqual([])
			}),
		))

	it("streams the call to the org's members who see the channel, and to nobody else", () =>
		run(
			Effect.gen(function* () {
				const { org, channel, ada, abe } = yield* makeWorld
				const adaSocket = yield* connected(org.object, ada)
				const abeSocket = yield* connected(org.object, abe)

				ok(yield* beat(channel, ada))
				const joined = sentTo(adaSocket)
				expect(joined.upserts).toMatchObject([{ channelId: channel.id, userId: ada }])
				expect(joined.deletes).toEqual([])
				// Abe does not see the channel. A socket is told a changed row it may not see is gone
				// (it cannot be told apart from one it held), by key: the row's own id, which names
				// neither the channel nor who is in its call.
				const rowId = joined.upserts[0]!.id as string
				expect(sentTo(abeSocket)).toEqual({ upserts: [], deletes: [rowId] })
				expect(rowId).not.toContain(channel.id)
				expect(rowId).not.toContain(ada)

				adaSocket.clear()
				abeSocket.clear()
				ok(yield* leave(channel, ada))
				expect(sentTo(adaSocket)).toEqual({ upserts: [], deletes: [rowId] })
				expect(sentTo(abeSocket)).toEqual({ upserts: [], deletes: [rowId] })

				// A fresh snapshot carries a call already running.
				ok(yield* beat(channel, ada))
				const late = makeFakeSocket()
				expect(yield* org.object.adopt(late, { userId: ada, expiresAt: null })).toBe("accepted")
				yield* org.object.onMessage(late, JSON.stringify({ _tag: "Hello", since: null }))
				expect(voiceFrames(late).flatMap((frame) => frame.upserts)).toMatchObject([
					{ channelId: channel.id, userId: ada },
				])
			}),
		))

	it("someone who loses the channel leaves its call's list at once", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorld
				// A public channel: every member of the org reads it.
				const channel = yield* makeChannel(objects, org, "public", "lobby", ada)
				ok(yield* beat(channel, ada))
				ok(yield* beat(channel, abe, { clientId: "abe-tab" }))
				expect(participantsOf(org, channel.id).map((row) => row.userId)).toEqual(
					expect.arrayContaining([ada, abe]),
				)

				// Abe leaves the org: the channel's viewers lose him, and so does its call.
				const [membership] = rows<{ id: string }>(
					org.object,
					`SELECT id FROM organization_members WHERE userId = ?`,
					abe,
				)
				ok(
					yield* call(
						org.object,
						org.id,
						"organizationMember.delete",
						{ id: membership!.id, organizationId: org.id },
						abe,
					),
				)
				expect(sessionsOf(channel).map((row) => row.userId)).toEqual([ada])
				expect(participantsOf(org, channel.id)).toEqual([{ userId: ada }])
			}),
		))

	it("someone who loses the channel is removed from its LiveKit room", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, channel: standup, ada, abe } = yield* makeWorld
				const lobby = yield* makeChannel(objects, org, "public", "lobby", ada)
				ok(yield* beat(lobby, ada))
				ok(yield* beat(lobby, abe, { clientId: "abe-tab" }))
				// Nobody lost anything yet: LiveKit's server API was not called.
				expect(objects.liveKitRequests).toEqual([])

				yield* leaveOrg(org, abe)

				// Abe, by his identity (the user id `voice.join` signed), from the room it named.
				expect(removedFrom(objects, lobby.id)).toEqual([abe])
				const request = objects.liveKitRequests.find(
					(sent) => sent.body["room"] === `hazel-${lobby.id}`,
				)!
				expect(request.url).toBe("https://livekit.test/twirp/livekit.RoomService/RemoveParticipant")
				expect(request.authorization).toMatch(/^Bearer /)
				expect(claimsOf(request)).toMatchObject({
					iss: "lk-key",
					video: { roomAdmin: true, room: `hazel-${lobby.id}` },
				})
				// Ada stays, and nobody is removed from a channel Abe never read.
				expect(objects.liveKitRequests.map((sent) => sent.body["identity"])).not.toContain(ada)
				expect(removedFrom(objects, standup.id)).toEqual([])
				expect(pendingRemovals(lobby.object)).toEqual([])
			}),
		))

	it("removes someone the call's list never held: the list is the clients' word", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorld
				const lobby = yield* makeChannel(objects, org, "public", "lobby", ada)
				// Abe takes a token and connects to LiveKit without ever saying so (no heartbeat).
				ok(yield* call(lobby.object, lobby.id, "voice.join", { channelId: lobby.id }, abe))
				expect(sessionsOf(lobby)).toEqual([])

				yield* leaveOrg(org, abe)
				expect(removedFrom(objects, lobby.id)).toEqual([abe])
			}),
		))

	it("someone who had already left the room counts as removed", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorld
				const lobby = yield* makeChannel(objects, org, "public", "lobby", ada)
				objects.setLiveKitAnswer(twirpNotFound)

				yield* leaveOrg(org, abe)
				// Asked once, answered "not found", and done: nothing is left to retry.
				expect(removedFrom(objects, lobby.id)).toEqual([abe])
				expect(pendingRemovals(lobby.object)).toEqual([])
				yield* retryOutbox(lobby.object)
				expect(removedFrom(objects, lobby.id)).toEqual([abe])
			}),
		))

	it("a removal LiveKit did not take is retried from the outbox", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorld
				const lobby = yield* makeChannel(objects, org, "public", "lobby", ada)
				ok(yield* beat(lobby, abe, { clientId: "abe-tab" }))
				objects.setLiveKitAnswer(() =>
					Response.json({ code: "unavailable", msg: "try again" }, { status: 503 }),
				)

				yield* leaveOrg(org, abe)
				// The channel's own write went through: Abe is out of its viewers and its list.
				expect(sessionsOf(lobby)).toEqual([])
				expect(removedFrom(objects, lobby.id)).toEqual([abe])
				expect(pendingRemovals(lobby.object)).toEqual([{ status: "pending", attempts: 1 }])

				// Still failing: it stays pending, never dead.
				yield* retryOutbox(lobby.object)
				expect(pendingRemovals(lobby.object)).toEqual([{ status: "pending", attempts: 2 }])

				objects.setLiveKitAnswer(() => Response.json({}))
				yield* retryOutbox(lobby.object)
				expect(removedFrom(objects, lobby.id)).toEqual([abe, abe, abe])
				expect(pendingRemovals(lobby.object)).toEqual([])
			}),
		))

	it("a retry leaves someone who was given the channel back in the call", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorld
				const lobby = yield* makeChannel(objects, org, "public", "lobby", ada)
				objects.setLiveKitAnswer(() => new Response("bad gateway", { status: 502 }))
				yield* leaveOrg(org, abe)
				expect(removedFrom(objects, lobby.id)).toEqual([abe])
				expect(pendingRemovals(lobby.object)).toHaveLength(1)

				// Abe joins the org again, and the call, before LiveKit took the removal.
				ok(yield* call(org.object, org.id, "organization.joinViaPublicInvite", { slug: "acme" }, abe))
				ok(yield* beat(lobby, abe, { clientId: "abe-tab" }))

				objects.setLiveKitAnswer(() => Response.json({}))
				yield* retryOutbox(lobby.object)
				// The retry found him a reader: no second request, and the removal is done with.
				expect(removedFrom(objects, lobby.id)).toEqual([abe])
				expect(pendingRemovals(lobby.object)).toEqual([])
				expect(sessionsOf(lobby)).toEqual([{ userId: abe, clientId: "abe-tab" }])
			}),
		))

	it("removes everyone when the channel loses all its viewers, a few per outbox row", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, channel, ada } = yield* makeWorld
				const crowd = Array.from({ length: 19 }, () => uuid() as UserId)
				const setViewers = (viewers: ReadonlyArray<UserId>, version: number) =>
					channel.object.applyEffect({
						objectId: channel.id,
						kind: "channel.setViewers",
						payload: {
							organizationId: org.id,
							conversationId: null,
							viewers: viewers.map((userId) => ({
								userId,
								organizationId: org.id,
								role: "member",
							})),
							bots: [],
							version,
						},
						key: uuid(),
						sender: { kind: "org", id: org.id },
					})
				// Newer than the org's own (`viewersVersion`): an older one is dropped.
				const [applied] = rows<{ value: string }>(
					channel.object,
					`SELECT value FROM _object_meta WHERE key = 'viewersVersion'`,
				)
				const version = Number(applied!.value)
				expect((yield* setViewers([ada, ...crowd], version + 1))._tag).toBe("Applied")
				objects.setLiveKitAnswer(() => new Response("bad gateway", { status: 502 }))
				// Deleted (or nobody may read it): no viewers at all.
				expect((yield* setViewers([], version + 2))._tag).toBe("Applied")
				// Whatever the write's own delivery has not sent yet, the alarm does.
				yield* channel.object.alarm
				// 20 people, 8 to a row: each row's requests fit one delivery.
				expect(pendingRemovals(channel.object)).toHaveLength(3)
				// One refusal does not stop the row's other requests.
				expect(removedFrom(objects, channel.id)).toHaveLength(8)

				objects.setLiveKitAnswer(() => Response.json({}))
				yield* retryOutbox(channel.object)
				expect(pendingRemovals(channel.object)).toEqual([])
				const asked = removedFrom(objects, channel.id).slice(8)
				expect([...asked].sort()).toEqual([ada, ...crowd].sort())
			}),
		))

	it("does nothing when LiveKit is not configured", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, ada, abe } = yield* makeWorldWith({ liveKit: false })
				const lobby = yield* makeChannel(objects, org, "public", "lobby", ada)
				ok(yield* beat(lobby, abe, { clientId: "abe-tab" }))

				yield* leaveOrg(org, abe)
				expect(sessionsOf(lobby)).toEqual([])
				expect(objects.liveKitRequests).toEqual([])
				// Delivered as a no-op: nothing waits for keys that may never come.
				expect(pendingRemovals(lobby.object)).toEqual([])
			}),
		))

	it("a Connect guest mount shows its host channel's call, until the guest leaves", () =>
		run(
			Effect.gen(function* () {
				const { objects, org: a, channel: host, ada } = yield* makeWorld
				const [bea, bob] = [uuid(), uuid()] as Array<UserId>
				yield* directoryUser(objects, bea!, "Bea")
				yield* directoryUser(objects, bob!, "Bob")
				const b = yield* makeOrg(objects, "Beta", "beta", bea!, bob!)

				const invite = ok(
					yield* call(
						a.object,
						a.id,
						"connectShare.invite.create",
						{
							channelId: host.id,
							target: { kind: "slug", value: "beta" },
							allowGuestMemberAdds: true,
						},
						ada,
					),
				)
				ok(
					yield* call(
						b.object,
						b.id,
						"connectShare.invite.accept",
						{ inviteId: invite.data.id, guestOrganizationId: b.id },
						bea!,
					),
				)
				const [mount] = rows<{ id: ChannelId }>(
					b.object,
					`SELECT channelId AS id FROM connect_conversation_channels WHERE role = 'guest'`,
				)
				const guestChannelId = mount!.id

				// Bea joins naming her org's mount: the api routes it to the host channel's object.
				ok(yield* beat(host, bea!, { channelId: guestChannelId, clientId: "bea-tab" }))

				// Bea sees Ada join on her org's socket; Bob (in Beta, not in the mount) does not.
				const beaSocket = yield* connected(b.object, bea!)
				const bobSocket = yield* connected(b.object, bob!)
				ok(yield* beat(host, ada))
				expect(sentTo(beaSocket).upserts).toMatchObject([{ channelId: guestChannelId, userId: ada }])
				expect(sentTo(bobSocket).upserts).toEqual([])

				const everyone = [{ userId: bea }, { userId: ada }]
				// One call: the host org lists it under the host channel, the guest org under its mount.
				expect(participantsOf(a, host.id)).toEqual(everyone)
				expect(participantsOf(b, guestChannelId)).toEqual(everyone)
				expect(participantsOf(b, host.id)).toEqual([])
				ok(yield* leave(host, ada))
				expect(participantsOf(b, guestChannelId)).toEqual([{ userId: bea }])

				// Beta leaves the conversation: its copy of the call goes with the mount.
				const [conversation] = rows<{ id: string }>(a.object, `SELECT id FROM connect_conversations`)
				ok(
					yield* call(
						b.object,
						b.id,
						"connectShare.organization.disconnect",
						{ conversationId: conversation!.id, organizationId: b.id },
						bea!,
					),
				)
				expect(participantsOf(b, guestChannelId)).toEqual([])
				// And Bea, no longer a reader of the host channel, is out of its call.
				expect(participantsOf(a, host.id)).toEqual([])
				// Out of its room too: the host's, which she joined through her org's mount. The
				// mount has no room of its own.
				expect(removedFrom(objects, host.id)).toEqual([bea])
				expect(removedFrom(objects, guestChannelId)).toEqual([])
				// Nothing the host sent on the way out was refused: no delivery is left dead.
				for (const object of [a.object, b.object, host.object]) {
					expect(
						rows(object, `SELECT kind, last_error FROM _outbox WHERE status = 'dead'`),
					).toEqual([])
				}
			}),
		))

	it("a guest org takes its host's list for an active mount only, and only from the host", () =>
		run(
			Effect.gen(function* () {
				const { objects, org: a, channel: host, ada } = yield* makeWorld
				const [bea, bob] = [uuid(), uuid()] as Array<UserId>
				yield* directoryUser(objects, bea!, "Bea")
				yield* directoryUser(objects, bob!, "Bob")
				const b = yield* makeOrg(objects, "Beta", "beta", bea!, bob!)
				const invite = ok(
					yield* call(
						a.object,
						a.id,
						"connectShare.invite.create",
						{
							channelId: host.id,
							target: { kind: "slug", value: "beta" },
							allowGuestMemberAdds: true,
						},
						ada,
					),
				)
				ok(
					yield* call(
						b.object,
						b.id,
						"connectShare.invite.accept",
						{ inviteId: invite.data.id, guestOrganizationId: b.id },
						bea!,
					),
				)
				const [mount] = rows<{ channelId: ChannelId; conversationId: string }>(
					b.object,
					`SELECT channelId, conversationId FROM connect_conversation_channels WHERE role = 'guest'`,
				)
				const from = (sender: { kind: "org"; id: string }, key: string) =>
					b.object.applyEffect({
						objectId: b.id,
						kind: "org.setConnectVoiceParticipants",
						payload: {
							conversationId: mount!.conversationId,
							channelId: mount!.channelId,
							participants: [{ userId: ada, joinedAt: 1 }],
						},
						key,
						sender,
					})

				// Not the conversation's host: refused for good.
				expect(yield* from({ kind: "org", id: b.id }, "k1")).toMatchObject({
					_tag: "Rejected",
					retryable: false,
				})
				expect(participantsOf(b, mount!.channelId)).toEqual([])
				expect((yield* from({ kind: "org", id: a.id }, "k2"))._tag).toBe("Applied")
				expect(participantsOf(b, mount!.channelId)).toEqual([{ userId: ada }])

				// The mount ends; a list the host sent before it heard is taken and changes nothing.
				ok(
					yield* call(
						b.object,
						b.id,
						"connectShare.organization.disconnect",
						{ conversationId: mount!.conversationId, organizationId: b.id },
						bea!,
					),
				)
				expect(participantsOf(b, mount!.channelId)).toEqual([])
				expect((yield* from({ kind: "org", id: a.id }, "k3"))._tag).toBe("Applied")
				expect(participantsOf(b, mount!.channelId)).toEqual([])
			}),
		))

	it("the org takes the list only from its own channels", () =>
		run(
			Effect.gen(function* () {
				const { org, channel, ada } = yield* makeWorld
				const payload = { participants: [{ userId: ada, joinedAt: 1 }] }
				const from = (sender: { kind: "channel" | "org"; id: string }, key: string) =>
					org.object.applyEffect({
						objectId: org.id,
						kind: "org.setVoiceParticipants",
						payload,
						key,
						sender,
					})
				// Another org's channel, and an org, are refused for good.
				expect(yield* from({ kind: "channel", id: uuid() }, "k1")).toMatchObject({
					_tag: "Rejected",
					retryable: false,
				})
				expect(yield* from({ kind: "org", id: org.id }, "k2")).toMatchObject({
					_tag: "Rejected",
					retryable: false,
				})
				expect(participantsOf(org, channel.id)).toEqual([])
				expect((yield* from({ kind: "channel", id: channel.id }, "k3"))._tag).toBe("Applied")
				expect(participantsOf(org, channel.id)).toEqual([{ userId: ada }])
			}),
		))
})

/** A JSON array of ids, as `voice_calls` stores its lists. */
const idsOf = (json: string): Array<string> => {
	const value: unknown = JSON.parse(json)
	return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []
}

/** The channel's call records, oldest first, with their lists decoded. */
const callsOf = (channel: Channel) =>
	rows<{ id: string; startedBy: string; endedAt: string | null; presentIds: string; joinedIds: string }>(
		channel.object,
		`SELECT id, startedBy, endedAt, presentIds, joinedIds FROM voice_calls ORDER BY startedAt, rowid`,
	).map((row) => ({
		...row,
		presentIds: idsOf(row.presentIds),
		joinedIds: idsOf(row.joinedIds),
	}))

const messageOf = (channel: Channel, id: string) =>
	rows<{ authorId: string; content: string; channelId: string }>(
		channel.object,
		`SELECT authorId, content, channelId FROM messages WHERE id = ?`,
		id,
	)[0]

/** A public channel of Acme's: Ada and Abe both read it. */
const makeCallWorld = Effect.gen(function* () {
	const world = yield* makeWorld
	const general = yield* makeChannel(world.objects, world.org, "public", "general", world.ada)
	return { ...world, general }
})

describe("a channel's call record and card", () => {
	it("the first one in starts a call with its card; joins and leaves keep it current; the last one out ends it", () =>
		run(
			Effect.gen(function* () {
				const { general, ada, abe } = yield* makeCallWorld

				ok(yield* beat(general, ada))
				const [started] = callsOf(general)
				expect(started).toMatchObject({
					startedBy: ada,
					endedAt: null,
					presentIds: [ada],
					joinedIds: [ada],
				})
				// The card: a message of the channel's, by whoever started the call, under the call's id.
				expect(messageOf(general, started!.id)).toEqual({
					authorId: ada,
					content: "Started a call",
					channelId: general.id,
				})

				ok(yield* beat(general, abe))
				expect(callsOf(general)).toMatchObject([{ presentIds: [ada, abe], joinedIds: [ada, abe] }])
				// A heartbeat that changes nothing writes nothing, and one call holds one card.
				ok(yield* beat(general, ada))
				expect(callsOf(general)).toHaveLength(1)
				expect(rows(general.object, `SELECT id FROM messages`)).toHaveLength(1)

				ok(yield* leave(general, ada))
				expect(callsOf(general)).toMatchObject([
					{ endedAt: null, presentIds: [abe], joinedIds: [ada, abe] },
				])

				ok(yield* leave(general, abe))
				const [ended] = callsOf(general)
				expect(ended!.endedAt).not.toBeNull()
				expect(ended).toMatchObject({ presentIds: [], joinedIds: [ada, abe] })

				// Someone joining later starts a new call, with a card of its own.
				ok(yield* beat(general, abe))
				const calls = callsOf(general)
				expect(calls).toHaveLength(2)
				expect(calls[1]).toMatchObject({ startedBy: abe, endedAt: null, presentIds: [abe] })
				expect(calls[1]!.id).not.toBe(calls[0]!.id)
				expect(messageOf(general, calls[1]!.id)?.authorId).toBe(abe)
			}),
		))

	it("the alarm dropping the last one ends the call", () =>
		run(
			Effect.gen(function* () {
				const { general, ada } = yield* makeCallWorld
				ok(yield* beat(general, ada))
				const stale = new Date(Date.now() - VOICE_PRESENCE_TTL_MS - 1_000)
					.toISOString()
					.replace("T", " ")
					.slice(0, 23)
				general.object.storage.db.prepare(`UPDATE voice_sessions SET lastSeenAt = ?`).run(stale)
				yield* general.object.alarm
				expect(callsOf(general)).toMatchObject([{ presentIds: [], joinedIds: [ada] }])
				expect(callsOf(general)[0]!.endedAt).not.toBeNull()
			}),
		))

	it("the card notifies nobody and reaches no bot: it is the channel's record, not a message someone sent", () =>
		run(
			Effect.gen(function* () {
				const { objects, general, ada } = yield* makeCallWorld
				const before = objects.deliveries.length
				ok(yield* beat(general, ada))
				const sent = objects.deliveries.slice(before)
				expect(sent.some((delivery) => delivery.includes("messageCreated"))).toBe(false)
				expect(sent.some((delivery) => delivery.includes("botGateway"))).toBe(false)
			}),
		))

	it("streams the call record to the channel's viewers", () =>
		run(
			Effect.gen(function* () {
				const { general, ada, abe } = yield* makeCallWorld
				const socket = yield* connected(general.object, abe)
				ok(yield* beat(general, ada))
				const calls = socket
					.frames()
					.filter((frame) => frame._tag === "Rows" && frame.table === "voice_calls")
					.flatMap((frame) => frame.upserts as Array<Record<string, unknown>>)
				expect(calls.at(-1)).toMatchObject({ startedBy: ada, presentIds: [ada], endedAt: null })
			}),
		))
})
