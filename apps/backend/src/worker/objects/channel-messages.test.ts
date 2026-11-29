/**
 * The `ChannelObject`'s message slice on node SQLite: messages, reactions, pins, typing and
 * attachments run through `invoke`, and the side effects that left the global outbox
 * (notifications in the `OrgObject` and `UserObject`s, bot events, thread naming, upload cleanup).
 */
import { CurrentUser, UnauthorizedError } from "@hazel/domain"
import { Message } from "@hazel/domain/models"
import { CreateTypingIndicatorPayload } from "@hazel/domain/rpc"
import type { ChannelId, ChannelMemberId, MessageId, OrganizationId, UserId } from "@hazel/schema"
import { Cause, Effect, Exit, Option, type Scope } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { decodeExit, encodePayload, type HazelRpcTag, rpcFor } from "../../rpc/dispatch"
import { channelTarget, orgTarget, userTarget } from "./kinds"
import { encodeInvokePrincipal } from "./principal"
import { makeTestObjectsWith, type TestObject, type TestObjects, type TestObjectsOptions } from "./testing"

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

type ChannelType = "public" | "private" | "thread" | "direct" | "single"

interface World {
	readonly objects: TestObjects
	readonly org: TestObject
	readonly orgId: OrganizationId
	readonly author: UserId
	readonly alice: UserId
	readonly muted: UserId
	readonly outsider: UserId
	/** organization_members ids by user. */
	readonly memberIds: Map<UserId, string>
	readonly channel: (
		type: ChannelType,
		name?: string,
	) => Effect.Effect<{ id: ChannelId; object: TestObject }>
}

/**
 * An org with an author, alice and a muted member (channel members of every channel made with
 * `channel`), its rows written straight into the `OrgObject`, and viewers delivered to the channel.
 */
const makeWorldWith = (options: TestObjectsOptions = {}) =>
	Effect.gen(function* () {
		const objects = yield* makeTestObjectsWith(options)
		const orgId = uuid() as OrganizationId
		const org = yield* objects.get(orgTarget(orgId))
		const [author, alice, muted, outsider] = [uuid(), uuid(), uuid(), uuid()] as Array<UserId>
		const memberIds = new Map<UserId, string>()
		const db = org.storage.db
		db.prepare(`INSERT INTO organizations (id, name, slug) VALUES (?, 'Acme', 'acme')`).run(orgId)
		for (const userId of [author!, alice!, muted!]) {
			const id = uuid()
			memberIds.set(userId, id)
			db.prepare(
				`INSERT INTO organization_members (id, organizationId, userId, role) VALUES (?, ?, ?, 'member')`,
			).run(id, orgId, userId)
		}

		const channel = (type: ChannelType, name = `${type}-channel`) =>
			Effect.gen(function* () {
				const id = uuid() as ChannelId
				db.prepare(`INSERT INTO channels (id, name, type, organizationId) VALUES (?, ?, ?, ?)`).run(
					id,
					name,
					type,
					orgId,
				)
				for (const userId of [author!, alice!, muted!]) {
					db.prepare(
						`INSERT INTO channel_members (channelId, userId, isMuted) VALUES (?, ?, ?)`,
					).run(id, userId, userId === muted ? 1 : 0)
				}
				const object = yield* objects.get(channelTarget(id))
				const applied = yield* object.applyEffect({
					objectId: id,
					kind: "channel.setViewers",
					payload: {
						organizationId: orgId,
						conversationId: null,
						viewers: [author!, alice!, muted!].map((userId) => ({
							userId,
							organizationId: orgId,
							role: "member",
						})),
						bots: [],
					},
					key: `viewers:${id}`,
					sender: { kind: "org", id: orgId },
				})
				expect(applied._tag).toBe("Applied")
				return { id, object }
			})

		return {
			objects,
			org,
			orgId,
			author: author!,
			alice: alice!,
			muted: muted!,
			outsider: outsider!,
			memberIds,
			channel,
		} satisfies World
	})

const message = (
	channelId: ChannelId,
	authorId: UserId,
	content: string,
	replyTo: MessageId | null = null,
) => ({
	channelId,
	content,
	embeds: null,
	replyToMessageId: replyTo,
	threadChannelId: null,
	authorId,
	deletedAt: null,
})

const send = (
	world: World,
	target: { id: ChannelId; object: TestObject },
	as: UserId,
	content: string,
	replyTo?: MessageId,
) =>
	Effect.map(
		call(
			target.object,
			target.id,
			"message.create",
			message(target.id, as, content, replyTo ?? null),
			as,
		),
		(exit) => ok(exit).data as { id: MessageId },
	)

/** The notifications in `userId`'s `UserObject`, as (memberId, messageId). */
const notificationsOf = (world: World, userId: UserId) =>
	Effect.map(
		world.objects.get(userTarget(userId)),
		(object) =>
			object.storage.db.prepare(`SELECT memberId, resourceId FROM notifications`).all() as Array<{
				memberId: string
				resourceId: string
			}>,
	)

const countsIn = (world: World, channelId: ChannelId) =>
	Object.fromEntries(
		(
			world.org.storage.db
				.prepare(`SELECT userId, notificationCount FROM channel_members WHERE channelId = ?`)
				.all(channelId) as Array<{ userId: string; notificationCount: number }>
		).map((row) => [row.userId, row.notificationCount]),
	)

/** Make deferred outbox rows due and run the object's alarm. */
const runAlarm = (object: TestObject) =>
	Effect.gen(function* () {
		object.storage.db.exec(`UPDATE _outbox SET next_at = 0 WHERE status = 'pending'`)
		yield* object.alarm
	})

const makeWorld = makeWorldWith()

/** RealtimeKit's REST API, faked at `fetch`: one meeting per create, a token per participant. */
const fakeRealtimeKit = () => {
	const requests: Array<{ readonly url: string; readonly body: any }> = []
	vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init)
		const body = (await request.json()) as { readonly custom_participant_id?: string }
		requests.push({ url: request.url, body })
		const json = request.url.endsWith("/meetings")
			? { success: true, data: { id: `meeting-${requests.length}` } }
			: { success: true, data: { id: "p", token: `token-${body.custom_participant_id}` } }
		return Response.json(json)
	})
	return requests
}

const REALTIMEKIT_CONFIG = {
	REALTIMEKIT_ACCOUNT_ID: "acct",
	REALTIMEKIT_APP_ID: "app",
	REALTIMEKIT_API_TOKEN: "rtk-token",
}

describe("ChannelObject messages", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it("answers a send before its side effects land; they follow without another write", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const channel = yield* world.channel("direct")
				// The OrgObject is slow (cold): the notification fan-out waits on it.
				const slowOrg = world.objects.hold(orgTarget(world.orgId))

				const message = yield* send(world, channel, world.author, "hello")
				yield* slowOrg.reached
				expect(yield* notificationsOf(world, world.alice)).toEqual([])

				yield* slowOrg.release
				yield* Effect.repeat(notificationsOf(world, world.alice), {
					until: (rows) => rows.length > 0,
				})
				expect(yield* notificationsOf(world, world.alice)).toEqual([
					{ memberId: world.memberIds.get(world.alice), resourceId: message.id },
				])
			}),
		))

	it("derives the id from the client nonce; a resend answers with the same message", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const channel = yield* world.channel("public")
				const clientNonce = crypto.randomUUID()
				const create = (as: UserId) =>
					Effect.map(
						call(
							channel.object,
							channel.id,
							"message.create",
							{ ...message(channel.id, as, "optimistic"), clientNonce },
							as,
						),
						(exit) => ok(exit).data.id as MessageId,
					)
				const outboxSize = () =>
					(
						channel.object.storage.db.prepare(`SELECT count(*) AS n FROM _outbox`).get() as {
							n: number
						}
					).n
				const expected = Message.clientMessageId(channel.id, world.author, clientNonce)

				expect(yield* create(world.author)).toBe(expected)
				const afterFirst = outboxSize()
				// The retry finds the message: no second row, no side effects run again.
				expect(yield* create(world.author)).toBe(expected)
				expect(outboxSize()).toBe(afterFirst)

				// The same nonce from another member names their own message, never the author's.
				const stolen = yield* create(world.alice)
				expect(stolen).toBe(Message.clientMessageId(channel.id, world.alice, clientNonce))

				const rows = channel.object.storage.db
					.prepare(`SELECT id, "authorId" FROM messages ORDER BY "authorId" = ? DESC`)
					.all(world.author) as Array<{ id: string; authorId: string }>
				expect(rows).toEqual([
					{ id: expected, authorId: world.author },
					{ id: stolen, authorId: world.alice },
				])
			}),
		))

	it("notifies mentioned users and the replied-to author, never the author; a mute lets a mention through", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const channel = yield* world.channel("public")

				const first = yield* send(world, channel, world.alice, "first")
				expect(yield* notificationsOf(world, world.author)).toEqual([])

				// A reply to alice that mentions the muted member and the author themself.
				const reply = yield* send(
					world,
					channel,
					world.author,
					`@[userId:${world.muted}] @[userId:${world.author}] see above`,
					first.id,
				)
				expect(yield* notificationsOf(world, world.alice)).toEqual([
					{ memberId: world.memberIds.get(world.alice), resourceId: reply.id },
				])
				expect(yield* notificationsOf(world, world.muted)).toEqual([
					{ memberId: world.memberIds.get(world.muted), resourceId: reply.id },
				])
				expect(yield* notificationsOf(world, world.author)).toEqual([])
				expect(countsIn(world, channel.id)).toEqual({
					[world.author]: 0,
					[world.alice]: 1,
					[world.muted]: 1,
				})

				// A plain message: nobody is on the `all` level, and the muted member's mute holds.
				yield* send(world, channel, world.author, "plain")
				expect(countsIn(world, channel.id)[world.alice]).toBe(1)
				expect((yield* notificationsOf(world, world.muted)).length).toBe(1)
			}),
		))

	it("notifies every unmuted member in a DM, and on @channel, except who is looking at it", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const dm = yield* world.channel("direct")
				const sent = yield* send(world, dm, world.author, "hey")
				expect((yield* notificationsOf(world, world.alice)).map((n) => n.resourceId)).toEqual([
					sent.id,
				])
				expect(yield* notificationsOf(world, world.muted)).toEqual([])

				// Alice is online in the channel: no notification for her.
				const channel = yield* world.channel("public")
				world.org.storage.db
					.prepare(
						`INSERT INTO user_presence_status (userId, status, activeChannelId, suppressNotifications) VALUES (?, 'online', ?, 0)`,
					)
					.run(world.alice, channel.id)
				yield* send(world, channel, world.author, "@[directive:channel] standup")
				expect((yield* notificationsOf(world, world.alice)).length).toBe(1)
				expect(countsIn(world, channel.id)[world.alice]).toBe(0)
			}),
		))

	it("follows each member's level, and notifies silently in do not disturb", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const channel = yield* world.channel("public")
				world.org.storage.db
					.prepare(
						`UPDATE channel_members SET notificationLevel = 'all' WHERE channelId = ? AND userId = ?`,
					)
					.run(channel.id, world.alice)
				world.org.storage.db
					.prepare(
						`INSERT INTO user_presence_status (userId, status, suppressNotifications) VALUES (?, 'dnd', 0)`,
					)
					.run(world.alice)

				const sent = yield* send(world, channel, world.author, "plain")
				const user = yield* world.objects.get(userTarget(world.alice))
				expect(
					user.storage.db.prepare(`SELECT resourceId, reason, silent FROM notifications`).all(),
				).toEqual([{ resourceId: sent.id, reason: "message", silent: 1 }])
				// A plain message only marks the channel unread: the badge counts mentions.
				expect(countsIn(world, channel.id)[world.alice]).toBe(0)

				// `nothing` silences even a mention.
				world.org.storage.db
					.prepare(
						`UPDATE channel_members SET notificationLevel = 'nothing' WHERE channelId = ? AND userId = ?`,
					)
					.run(channel.id, world.alice)
				yield* send(world, channel, world.author, `@[userId:${world.alice}] hi`)
				expect(countsIn(world, channel.id)[world.alice]).toBe(0)
			}),
		))

	it("All messages: every message notifies, the badge counts only mentions, deletes keep it in step", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const channel = yield* world.channel("public")
				world.org.storage.db
					.prepare(
						`UPDATE channel_members SET notificationLevel = 'all' WHERE channelId = ? AND userId = ?`,
					)
					.run(channel.id, world.alice)
				const reasons = () =>
					Effect.map(
						world.objects.get(userTarget(world.alice)),
						(user) =>
							user.storage.db
								.prepare(`SELECT resourceId, reason FROM notifications ORDER BY reason`)
								.all() as Array<{ resourceId: string; reason: string }>,
					)
				const remove = (id: MessageId) =>
					call(
						channel.object,
						channel.id,
						"message.delete",
						{ id, channelId: channel.id },
						world.author,
					).pipe(Effect.map(ok))

				const settle = Effect.gen(function* () {
					yield* runAlarm(channel.object)
					yield* runAlarm(world.org)
					yield* runAlarm(yield* world.objects.get(userTarget(world.alice)))
				})

				// With nothing on her count, a deleted plain message still reaches her notifications.
				const early = yield* send(world, channel, world.author, "early")
				expect(countsIn(world, channel.id)[world.alice]).toBe(0)
				yield* remove(early.id)
				yield* settle
				expect(yield* reasons()).toEqual([])

				const plain = yield* send(world, channel, world.author, "plain")
				const mention = yield* send(world, channel, world.author, `@[userId:${world.alice}] hi`)
				const reply = yield* send(world, channel, world.author, "answer", mention.id)
				expect(yield* reasons()).toEqual([
					{ resourceId: mention.id, reason: "mention" },
					{ resourceId: plain.id, reason: "message" },
					{ resourceId: reply.id, reason: "message" },
				])
				expect(countsIn(world, channel.id)[world.alice]).toBe(1)

				// Deleting a plain message drops its notification and leaves the count alone.
				yield* remove(plain.id)
				yield* settle
				expect((yield* reasons()).map((row) => row.resourceId)).not.toContain(plain.id)
				expect(countsIn(world, channel.id)[world.alice]).toBe(1)

				// Deleting the mention takes it off the count.
				yield* remove(mention.id)
				yield* settle
				expect((yield* reasons()).map((row) => row.resourceId)).toEqual([reply.id])
				expect(countsIn(world, channel.id)[world.alice]).toBe(0)

				// Her level drops off All messages: a plain notification she still holds goes with its message.
				world.org.storage.db
					.prepare(
						`UPDATE channel_members SET notificationLevel = 'mentions' WHERE channelId = ? AND userId = ?`,
					)
					.run(channel.id, world.alice)
				yield* remove(reply.id)
				yield* settle
				expect(yield* reasons()).toEqual([])
			}),
		))

	it("the organization's and the section's settings reach delivery: a level opts in, a mute holds back", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const channel = yield* world.channel("public")
				const db = world.org.storage.db
				const delivered = () =>
					Effect.map(world.objects.get(userTarget(world.alice)), (user) =>
						(
							user.storage.db.prepare(`SELECT resourceId FROM notifications`).all() as Array<{
								resourceId: string
							}>
						).map((row) => row.resourceId),
					)

				// On the channel type's default (mentions), a plain message does not notify her.
				const quiet = yield* send(world, channel, world.author, "quiet")
				expect(yield* delivered()).not.toContain(quiet.id)

				// Her organization setting, All messages, opts her in.
				db.prepare(
					`INSERT INTO notification_overrides (userId, organizationId, scope, scopeId, level) VALUES (?, ?, 'organization', ?, 'all')`,
				).run(world.alice, world.orgId, world.orgId)
				const everyone = yield* send(world, channel, world.author, "for all")
				expect(yield* delivered()).toContain(everyone.id)

				// The channel's section, muted, holds plain messages back but lets a mention through.
				const sectionId = uuid()
				db.prepare(
					`INSERT INTO channel_sections (id, organizationId, name) VALUES (?, ?, 'Projects')`,
				).run(sectionId, world.orgId)
				db.prepare(`UPDATE channels SET sectionId = ? WHERE id = ?`).run(sectionId, channel.id)
				db.prepare(
					`INSERT INTO notification_overrides (userId, organizationId, scope, scopeId, isMuted) VALUES (?, ?, 'section', ?, 1)`,
				).run(world.alice, world.orgId, sectionId)
				const held = yield* send(world, channel, world.author, "held back")
				const mention = yield* send(
					world,
					channel,
					world.author,
					`@[userId:${world.alice}] still you`,
				)
				const ids = yield* delivered()
				expect(ids).not.toContain(held.id)
				expect(ids).toContain(mention.id)
			}),
		))

	it("a thread under a muted channel stays quiet but for mentions", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const parent = yield* world.channel("public")
				const thread = yield* world.channel("thread")
				world.org.storage.db
					.prepare(`UPDATE channels SET parentChannelId = ? WHERE id = ?`)
					.run(parent.id, thread.id)
				world.org.storage.db
					.prepare(`UPDATE channel_members SET isMuted = 1 WHERE channelId = ? AND userId = ?`)
					.run(parent.id, world.alice)

				yield* send(world, thread, world.author, "progress")
				expect(countsIn(world, thread.id)[world.alice]).toBe(0)
				yield* send(world, thread, world.author, `@[userId:${world.alice}] look`)
				expect(countsIn(world, thread.id)[world.alice]).toBe(1)
			}),
		))

	it(
		"@channel, and 120 mentions, reach every member of a channel past 100 members",
		() =>
			run(
				Effect.gen(function* () {
					const world = yield* makeWorld
					const channel = yield* world.channel("public")
					const db = world.org.storage.db
					const extra = Array.from({ length: 150 }, () => uuid())
					for (const userId of extra) {
						db.prepare(
							`INSERT INTO organization_members (id, organizationId, userId, role) VALUES (?, ?, ?, 'member')`,
						).run(uuid(), world.orgId, userId)
						db.prepare(`INSERT INTO channel_members (channelId, userId) VALUES (?, ?)`).run(
							channel.id,
							userId,
						)
					}

					yield* send(world, channel, world.author, "@[directive:channel] all hands")
					const counts = countsIn(world, channel.id)
					expect(extra.every((userId) => counts[userId] === 1)).toBe(true)
					expect(counts[world.alice]).toBe(1)
					expect(counts[world.muted]).toBe(0)

					// Mentioning 120 of them by name (on the default `mentions` level) reaches the same set.
					const named = extra.slice(0, 120)
					yield* send(
						world,
						channel,
						world.author,
						named.map((userId) => `@[userId:${userId}]`).join(" "),
					)
					const after = countsIn(world, channel.id)
					expect(named.every((userId) => after[userId] === 2)).toBe(true)
					expect(extra.slice(120).every((userId) => after[userId] === 1)).toBe(true)
					expect(after[world.alice]).toBe(1)
				}),
			),
		// Over a hundred members and 120 mentions: about 5 s on CI on its own, so the default is too tight.
		20_000,
	)

	it("update and delete: the author's, bots hear about them, others are refused", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const channel = yield* world.channel("public")
				channel.object.storage.db
					.prepare(`INSERT INTO channel_bots (botId, botUserId) VALUES (?, ?)`)
					.run(uuid(), uuid())
				const sent = yield* send(world, channel, world.author, "draft")

				const denied = yield* call(
					channel.object,
					channel.id,
					"message.update",
					{ id: sent.id, channelId: channel.id, content: "hijack" },
					world.alice,
				)
				expect(unauthorized(denied)).toBe(true)

				const updated = ok(
					yield* call(
						channel.object,
						channel.id,
						"message.update",
						{ id: sent.id, channelId: channel.id, content: "final" },
						world.author,
					),
				)
				expect(updated.data.content).toBe("final")

				ok(
					yield* call(
						channel.object,
						channel.id,
						"message.delete",
						{ id: sent.id, channelId: channel.id },
						world.author,
					),
				)
				expect(world.objects.published.map((p) => p.envelope.eventType)).toEqual([
					"message.create",
					"message.update",
					"message.delete",
				])
				const left = channel.object.storage.db
					.prepare(`SELECT count(*) AS n FROM messages`)
					.get() as {
					n: number
				}
				expect(left.n).toBe(0)
			}),
		))

	it("messageReaction.toggle adds then removes; outsiders are refused", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const channel = yield* world.channel("public")
				const sent = yield* send(world, channel, world.author, "react to me")
				const toggle = (as: UserId) =>
					call(
						channel.object,
						channel.id,
						"messageReaction.toggle",
						{ messageId: sent.id, channelId: channel.id, emoji: "🎉" },
						as,
					)

				const added = ok(yield* toggle(world.alice))
				expect(added.wasCreated).toBe(true)
				expect(added.transactionId).toMatch(new RegExp(`^channel:${channel.id}:\\d+$`))
				const removed = ok(yield* toggle(world.alice))
				expect(removed.wasCreated).toBe(false)
				const reactions = channel.object.storage.db
					.prepare(`SELECT count(*) AS n FROM message_reactions`)
					.get() as { n: number }
				expect(reactions.n).toBe(0)

				expect(unauthorized(yield* toggle(world.outsider))).toBe(true)
			}),
		))

	it("pinnedMessage.create pins for a viewer, refuses an outsider", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const channel = yield* world.channel("public")
				const sent = yield* send(world, channel, world.author, "pin me")
				const pin = (as: UserId) =>
					call(
						channel.object,
						channel.id,
						"pinnedMessage.create",
						{ channelId: channel.id, messageId: sent.id },
						as,
					)
				const pinned = ok(yield* pin(world.alice))
				expect(pinned.data.pinnedBy).toBe(world.alice)
				expect(unauthorized(yield* pin(world.outsider))).toBe(true)
			}),
		))

	it("voice.join: RealtimeKit makes the channel's meeting once and reuses it", () =>
		run(
			Effect.gen(function* () {
				const requests = fakeRealtimeKit()
				const world = yield* makeWorldWith({ config: REALTIMEKIT_CONFIG })
				const channel = yield* world.channel("public")
				const join = (as: UserId) =>
					call(
						channel.object,
						channel.id,
						"voice.join",
						{ channelId: channel.id, provider: "realtimekit" },
						as,
					)

				const first = ok(yield* join(world.alice))
				const second = ok(yield* join(world.author))
				expect(first).toMatchObject({
					_tag: "RealtimeKit",
					meetingId: "meeting-1",
					authToken: `token-${world.alice}`,
				})
				expect(second).toMatchObject({ meetingId: "meeting-1", authToken: `token-${world.author}` })

				const base = "https://api.cloudflare.com/client/v4/accounts/acct/realtime/kit/app"
				expect(requests.map((request) => request.url)).toEqual([
					`${base}/meetings`,
					`${base}/meetings/meeting-1/participants`,
					`${base}/meetings/meeting-1/participants`,
				])
				const participant = requests[1]!.body
				expect(participant).toMatchObject({
					custom_participant_id: world.alice,
					preset_name: "group_call_participant",
				})
				expect(Date.parse(participant.token.expires_on)).toBeGreaterThan(
					Date.parse(participant.token.not_before),
				)
				// An outsider is refused before any provider call.
				expect(unauthorized(yield* join(world.outsider))).toBe(true)
				expect(requests).toHaveLength(3)
			}),
		))

	it("voice.join: a LiveKit token for the channel's room, for viewers only", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const channel = yield* world.channel("public")
				const join = (provider: "livekit" | "realtimekit", as: UserId) =>
					call(channel.object, channel.id, "voice.join", { channelId: channel.id, provider }, as)

				const credentials = ok(yield* join("livekit", world.alice))
				expect(credentials._tag).toBe("LiveKit")
				expect(credentials.url).toBe("wss://livekit.test")
				expect(credentials.roomName).toBe(`hazel-${channel.id}`)

				// Signed with the api secret, as LiveKit verifies it, and scoped to the room.
				const [header, body, signature] = credentials.token.split(".")
				const key = yield* Effect.promise(() =>
					crypto.subtle.importKey(
						"raw",
						new TextEncoder().encode("lk-secret"),
						{ name: "HMAC", hash: "SHA-256" },
						false,
						["verify"],
					),
				)
				const verified = yield* Effect.promise(() =>
					crypto.subtle.verify(
						"HMAC",
						key,
						Buffer.from(signature, "base64url"),
						new TextEncoder().encode(`${header}.${body}`),
					),
				)
				expect(verified).toBe(true)
				const claims = JSON.parse(Buffer.from(body, "base64url").toString())
				expect(claims).toMatchObject({
					iss: "lk-key",
					sub: world.alice,
					video: {
						room: `hazel-${channel.id}`,
						roomJoin: true,
						canPublish: true,
						canPublishSources: ["microphone"],
					},
				})
				expect(claims.exp).toBeGreaterThan(claims.nbf)

				const unconfigured = yield* join("realtimekit", world.alice)
				expect(
					Exit.isFailure(unconfigured) &&
						Option.match(Cause.findErrorOption(unconfigured.cause), {
							onNone: () => false,
							onSome: (error) =>
								(error as { _tag: string })._tag === "VoiceProviderNotConfiguredError",
						}),
				).toBe(true)

				expect(unauthorized(yield* join("livekit", world.outsider))).toBe(true)
			}),
		))

	it("typing indicators expire on the alarm", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const channel = yield* world.channel("public")
				const typing = ok(
					yield* call(
						channel.object,
						channel.id,
						"typingIndicator.create",
						new CreateTypingIndicatorPayload({
							channelId: channel.id,
							memberId: uuid() as ChannelMemberId,
							lastTyped: Date.now() + 3_600_000,
						}),
						world.alice,
					),
				)
				// The object's clock, not the client's.
				expect(typing.data.lastTyped).toBeLessThanOrEqual(Date.now())
				expect(channel.object.storage.alarm()).not.toBeNull()
				expect(
					unauthorized(
						yield* call(
							channel.object,
							channel.id,
							"typingIndicator.create",
							new CreateTypingIndicatorPayload({
								channelId: channel.id,
								memberId: uuid() as ChannelMemberId,
							}),
							world.outsider,
						),
					),
				).toBe(true)

				channel.object.storage.db.exec(`UPDATE typing_indicators SET lastTyped = 0`)
				yield* channel.object.alarm
				const left = channel.object.storage.db
					.prepare(`SELECT count(*) AS n FROM typing_indicators`)
					.get() as { n: number }
				expect(left.n).toBe(0)
			}),
		))

	it("uploads: created for viewers only, failed by the alarm once stale", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const channel = yield* world.channel("public")
				const create = (uploadedBy: UserId, id: string) =>
					channel.object.applyEffect({
						objectId: channel.id,
						kind: "channel.createAttachment",
						payload: {
							id,
							organizationId: world.orgId,
							channelId: channel.id,
							uploadedBy,
							fileName: "a.png",
							fileSize: 10,
						},
						key: `attachment:${id}`,
						sender: { kind: "worker" },
					})
				const fresh = uuid()
				const stale = uuid()
				expect((yield* create(world.alice, fresh))._tag).toBe("Applied")
				expect((yield* create(world.alice, stale))._tag).toBe("Applied")
				expect((yield* create(world.outsider, uuid()))._tag).toBe("Rejected")
				expect(channel.object.storage.alarm()).not.toBeNull()

				channel.object.storage.db
					.prepare(`UPDATE attachments SET uploadedAt = '2000-01-01 00:00:00.000' WHERE id = ?`)
					.run(stale)
				yield* channel.object.alarm
				const statuses = Object.fromEntries(
					(
						channel.object.storage.db
							.prepare(`SELECT id, status FROM attachments`)
							.all() as Array<{
							id: string
							status: string
						}>
					).map((row) => [row.id, row.status]),
				)
				expect(statuses).toEqual({ [fresh]: "uploading", [stale]: "failed" })
			}),
		))

	it("attachments: complete and fail only from uploading; a message links a finished, unlinked one", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const channel = yield* world.channel("public")
				const db = channel.object.storage.db
				const create = (id: string) =>
					channel.object.applyEffect({
						objectId: channel.id,
						kind: "channel.createAttachment",
						payload: {
							id,
							organizationId: world.orgId,
							channelId: channel.id,
							uploadedBy: world.author,
							fileName: "a.png",
							fileSize: 10,
						},
						key: `attachment:${id}`,
						sender: { kind: "worker" },
					})
				const rowOf = (id: string) =>
					db.prepare(`SELECT status, messageId FROM attachments WHERE id = ?`).get(id) as {
						status: string
						messageId: string | null
					}
				const attachmentCall = (tag: HazelRpcTag, id: string) =>
					call(channel.object, channel.id, tag, { id, channelId: channel.id }, world.author)
				const errorTag = (exit: Exit.Exit<unknown, unknown>) =>
					Exit.isFailure(exit)
						? Option.match(Cause.findErrorOption(exit.cause), {
								onNone: () => "defect",
								onSome: (error) => (error as { _tag: string })._tag,
							})
						: "success"

				const [done, failed, pending, gone] = [uuid(), uuid(), uuid(), uuid()]
				for (const id of [done, failed, pending, gone])
					expect((yield* create(id))._tag).toBe("Applied")

				// uploading -> complete; a retried complete answers with it; a late fail leaves it.
				ok(yield* attachmentCall("attachment.complete", done))
				ok(yield* attachmentCall("attachment.complete", done))
				ok(yield* attachmentCall("attachment.fail", done))
				expect(rowOf(done).status).toBe("complete")

				// uploading -> failed; failed never completes.
				ok(yield* attachmentCall("attachment.fail", failed))
				expect(errorTag(yield* attachmentCall("attachment.complete", failed))).toBe(
					"AttachmentInvalidStateError",
				)
				expect(rowOf(failed).status).toBe("failed")

				// A deleted upload does not complete.
				ok(yield* attachmentCall("attachment.delete", gone))
				expect(errorTag(yield* attachmentCall("attachment.complete", gone))).not.toBe("success")

				// Only the complete one is linked; a second message cannot take it over.
				const first = ok(
					yield* call(
						channel.object,
						channel.id,
						"message.create",
						{
							...message(channel.id, world.author, "files"),
							attachmentIds: [done, failed, pending],
						},
						world.author,
					),
				).data as { id: MessageId }
				expect(rowOf(done).messageId).toBe(first.id)
				expect(rowOf(failed).messageId).toBeNull()
				expect(rowOf(pending).messageId).toBeNull()
				ok(
					yield* call(
						channel.object,
						channel.id,
						"message.create",
						{ ...message(channel.id, world.author, "again"), attachmentIds: [done] },
						world.author,
					),
				)
				expect(rowOf(done).messageId).toBe(first.id)

				// The stale sweep fails unlinked uploads only.
				db.prepare(
					`UPDATE attachments SET status = 'uploading', uploadedAt = '2000-01-01 00:00:00.000'`,
				).run()
				yield* channel.object.alarm
				expect(rowOf(done)).toEqual({ status: "uploading", messageId: first.id })
				expect(rowOf(pending).status).toBe("failed")
			}),
		))

	it("threads: linked from the parent, named once past 3 replies, renamed in the OrgObject", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const parent = yield* world.channel("public")
				const thread = yield* world.channel("thread", "Thread")
				const original = yield* send(world, parent, world.author, "Shall we ship Friday?")

				// The OrgObject's channel.createThread sends this to the parent.
				const linked = yield* parent.object.applyEffect({
					objectId: parent.id,
					kind: "channel.setThreadChannel",
					payload: { messageId: original.id, threadChannelId: thread.id },
					key: uuid(),
					sender: { kind: "org", id: world.orgId },
				})
				expect(linked._tag).toBe("Applied")
				const parentRow = parent.object.storage.db
					.prepare(`SELECT threadChannelId FROM messages WHERE id = ?`)
					.get(original.id) as { threadChannelId: string }
				expect(parentRow.threadChannelId).toBe(thread.id)

				for (const text of ["yes", "no", "maybe"]) yield* send(world, thread, world.alice, text)
				const aiRows = () =>
					(
						thread.object.storage.db
							.prepare(`SELECT count(*) AS n FROM _outbox WHERE target = 'ai'`)
							.get() as { n: number }
					).n
				expect(aiRows()).toBe(0)
				yield* send(world, thread, world.author, "let's do it")
				yield* send(world, thread, world.author, "done")
				// Requested once, and left to the alarm.
				expect(aiRows()).toBe(1)
				expect(world.objects.namingRequests).toEqual([])

				world.objects.setThreadName("Friday ship plan")
				yield* runAlarm(thread.object)
				expect(aiRows()).toBe(0)
				expect(world.objects.namingRequests.length).toBe(1)
				expect(world.objects.namingRequests[0]!.original?.content).toBe("Shall we ship Friday?")
				expect(world.objects.namingRequests[0]!.replies.length).toBe(5)
				const renamed = world.org.storage.db
					.prepare(`SELECT name FROM channels WHERE id = ?`)
					.get(thread.id) as { name: string }
				expect(renamed.name).toBe("Friday ship plan")

				// channel.generateName (admins and owners) renames whatever the name is now.
				const asMember = yield* call(
					thread.object,
					thread.id,
					"channel.generateName",
					{ channelId: thread.id },
					world.alice,
				)
				expect(unauthorized(asMember)).toBe(true)
				thread.object.storage.db
					.prepare(`UPDATE channel_viewers SET role = 'admin' WHERE userId = ?`)
					.run(world.alice)
				world.objects.setThreadName("Second name")
				ok(
					yield* call(
						thread.object,
						thread.id,
						"channel.generateName",
						{ channelId: thread.id },
						world.alice,
					),
				)
				yield* runAlarm(thread.object)
				const again = world.org.storage.db
					.prepare(`SELECT name FROM channels WHERE id = ?`)
					.get(thread.id) as { name: string }
				expect(again.name).toBe("Second name")

				// Not a thread: refused.
				parent.object.storage.db
					.prepare(`UPDATE channel_viewers SET role = 'admin' WHERE userId = ?`)
					.run(world.alice)
				const plain = yield* call(
					parent.object,
					parent.id,
					"channel.generateName",
					{ channelId: parent.id },
					world.alice,
				)
				expect(Exit.isFailure(plain)).toBe(true)
			}),
		))
})
