/** Which bots a message event goes to, and what a bot reads of a channel. */
import { CreateDmChannelRequest, CreateThreadRequest } from "@hazel/domain/rpc"
import type { ApiScope } from "@hazel/domain/scopes"
import type { BotId, ChannelId, ConnectInviteId, MessageId, UserId } from "@hazel/schema"
import { Cause, Effect, Exit, Option } from "effect"
import { describe, expect, it } from "vitest"
import type { HazelRpcTag } from "../../rpc/dispatch"
import { makeSharedWorld, viewersOf } from "./access-testing"
import { callObject } from "./calls"
import { MAX_DELIVERY_DEPTH, WORKER_CALL_DEPTH } from "./call-depth"
import { ListMessagesCall, MessagesByIdsCall } from "./channel/api-messages"
import { LiveAccessCall } from "./channel/live-access"
import { channelTarget, orgTarget } from "./kinds"
import { MessageBotsCall } from "./org/message-bots"
import { ObjectStubs } from "./protocol"
import type { TestObject, TestObjectsOptions } from "./testing"
import {
	call,
	directoryUser,
	firstRow,
	makeOrg,
	makeWorld,
	messageIn,
	ok,
	orgMemberOf,
	run,
	uuid,
} from "./thread-testing"

interface Bot {
	readonly botId: BotId
	readonly userId: UserId
}

const everyKind = ["message.create", "message.update", "message.delete"]

const allScopes: ReadonlyArray<ApiScope> = [
	"messages:read",
	"messages:write",
	"message-reactions:write",
	"channels:read",
	"channels:write",
	"channel-members:write",
]

const refusal = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined

const unauthorized = expect.objectContaining({ _tag: "UnauthorizedError" })

/** An organization with a channel of everyone but bots, and what its bots are told. */
const makeBotWorld = (type: "public" | "private" = "private", options: TestObjectsOptions = {}) =>
	Effect.gen(function* () {
		const world = yield* makeWorld(type, options)
		const { objects, org, owner, follower } = world
		const install = (name: string) =>
			Effect.map(
				org.as(owner, "bot.create", { name, scopes: ["messages:read"], organizationId: org.id }),
				({ data }): Bot => ({ botId: data.id, userId: data.userId }),
			)
		const objectOf = (id: ChannelId) => objects.get(channelTarget(id))
		/** The kinds of message event `bot` got from `channelId` while `work` ran. */
		const toldDuring = <A, E, R>(bot: Bot, channelId: ChannelId, work: Effect.Effect<A, E, R>) =>
			Effect.gen(function* () {
				const start = objects.published.length
				yield* work
				return objects.published
					.slice(start)
					.filter(
						({ botId, envelope }) =>
							botId === bot.botId &&
							envelope.eventType.startsWith("message.") &&
							(envelope.payload as { channelId: string }).channelId === channelId,
					)
					.map(({ envelope }) => envelope.eventType)
			})
		/** `author` writes a message in `channelId`, edits it and deletes it. */
		const writes = (channelId: ChannelId, author: UserId = owner) =>
			Effect.gen(function* () {
				const object = yield* objectOf(channelId)
				const id = yield* messageIn(object, channelId, author)
				const as = (tag: HazelRpcTag, change: { readonly content?: string }) =>
					Effect.map(call(object, channelId, tag, { id, channelId, ...change }, author), ok)
				yield* as("message.update", { content: "edited" })
				yield* as("message.delete", {})
				yield* object.afterCommit
			})
		const told = (bot: Bot, channelId: ChannelId) => toldDuring(bot, channelId, writes(channelId))
		const threadIn = (channelId: ChannelId) =>
			Effect.gen(function* () {
				const messageId = yield* messageIn(yield* objectOf(channelId), channelId, owner)
				const thread = yield* org.as(
					owner,
					"channel.createThread",
					new CreateThreadRequest({ messageId, channelId, organizationId: org.id }),
				)
				return thread.data.id as ChannelId
			})
		const dm = (kind: "single" | "direct", participantIds: ReadonlyArray<UserId> = [follower]) =>
			Effect.map(
				org.as(
					owner,
					"channel.createDm",
					new CreateDmChannelRequest({
						participantIds: [...participantIds],
						type: kind,
						organizationId: org.id,
					}),
				),
				({ data }) => data.id as ChannelId,
			)
		const channel = (kind: "public" | "private", addAllMembers = false) =>
			Effect.gen(function* () {
				const id = uuid() as ChannelId
				yield* org.as(owner, "channel.create", {
					id,
					name: "room",
					icon: null,
					type: kind,
					organizationId: org.id,
					parentChannelId: null,
					sectionId: null,
					addAllMembers,
				})
				return id
			})
		const makeAdmin = (bot: Bot) =>
			org.as(owner, "organizationMember.update", {
				id: orgMemberOf(org.object, bot.userId),
				role: "admin",
			})
		const membership = (channelId: ChannelId, userId: UserId) =>
			firstRow<{ id: string }>(
				org.object,
				`SELECT id FROM channel_members WHERE channelId = ? AND userId = ? AND deletedAt IS NULL`,
				channelId,
				userId,
			).id
		return {
			...world,
			install,
			objectOf,
			told,
			toldDuring,
			writes,
			threadIn,
			dm,
			channel,
			makeAdmin,
			membership,
		}
	})

const outside = {
	"a direct message": (world: BotWorld) => world.dm("single"),
	"a group message": (world: BotWorld) => world.dm("direct", [world.follower, world.other]),
	"a private channel": (world: BotWorld) => world.channel("private"),
}
type BotWorld = Effect.Success<ReturnType<typeof makeBotWorld>>

const inside = {
	"a direct message": (world: BotWorld, bot: Bot) => world.dm("single", [bot.userId]),
	"a group message": (world: BotWorld, bot: Bot) => world.dm("direct", [world.follower, bot.userId]),
	"a private channel": (world: BotWorld, _bot: Bot) => world.channel("private", true),
}

describe("a message goes to", () => {
	for (const [name, make] of Object.entries(outside))
		for (const installed of ["before", "after"] as const)
			it(`${name}: the bots in it, also for one installed ${installed} it was made`, () =>
				run(
					Effect.gen(function* () {
						const world = yield* makeBotWorld()
						const early = installed === "before" ? yield* world.install("Helper") : undefined
						const id = yield* make(world)
						const threadId = yield* world.threadIn(id)
						const bot = early ?? (yield* world.install("Helper"))
						expect(yield* world.told(bot, id)).toEqual([])
						expect(yield* world.told(bot, threadId)).toEqual([])
					}),
				))

	for (const [name, make] of Object.entries(inside))
		it(`${name}: a bot that is in it, with its threads`, () =>
			run(
				Effect.gen(function* () {
					const world = yield* makeBotWorld()
					const bot = yield* world.install("Helper")
					const id = yield* make(world, bot)
					const threadId = yield* world.threadIn(id)
					expect(yield* world.told(bot, id)).toEqual(everyKind)
					expect(yield* world.told(bot, threadId)).toEqual(everyKind)
				}),
			))

	it("a public channel: every installed bot, with its threads", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeBotWorld("public")
				const early = yield* world.install("Early")
				const id = yield* world.channel("public")
				const threadId = yield* world.threadIn(id)
				const late = yield* world.install("Late")
				for (const bot of [early, late])
					for (const channelId of [id, threadId, world.parentId, world.threadId])
						expect(yield* world.told(bot, channelId)).toEqual(everyKind)
			}),
		))

	it("a private channel: a bot from when it is added until it is removed", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeBotWorld()
				const { org, parentId, threadId } = world
				const bot = yield* world.install("Helper")
				expect(yield* world.told(bot, parentId)).toEqual([])
				org.object.storage.db
					.prepare(`INSERT INTO channel_members (channelId, userId) VALUES (?, ?)`)
					.run(parentId, bot.userId)
				expect(yield* world.told(bot, parentId)).toEqual(everyKind)
				expect(yield* world.told(bot, threadId)).toEqual(everyKind)
				yield* org.as(world.owner, "channelMember.delete", {
					id: world.membership(parentId, bot.userId),
				})
				expect(yield* world.told(bot, parentId)).toEqual([])
				expect(yield* world.told(bot, threadId)).toEqual([])
			}),
		))

	it("the bots in it, whatever their role in the organization", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeBotWorld()
				const bot = yield* world.install("Helper")
				yield* world.makeAdmin(bot)
				const dmId = yield* world.dm("single")
				for (const id of [dmId, yield* world.threadIn(dmId), world.parentId, world.threadId])
					expect(yield* world.told(bot, id)).toEqual([])
			}),
		))

	it("a bot until it is uninstalled", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeBotWorld()
				const bot = yield* world.install("Helper")
				const id = yield* world.dm("single", [bot.userId])
				expect(yield* world.told(bot, id)).toEqual(everyKind)
				yield* world.org.as(world.owner, "bot.uninstall", {
					botId: bot.botId,
					organizationId: world.org.id,
				})
				expect(yield* world.told(bot, id)).toEqual([])
			}),
		))
})

describe("the bots are the organization's answer at the time", () => {
	it("whatever readers the channel's object holds", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeBotWorld()
				const [member, other] = [yield* world.install("In"), yield* world.install("Out")]
				const id = yield* world.dm("single", [member.userId])
				const threadId = yield* world.threadIn(id)
				for (const channelId of [id, threadId]) {
					const { db } = (yield* world.objectOf(channelId)).storage
					db.prepare(`DELETE FROM channel_viewers WHERE userId = ?`).run(member.userId)
					db.prepare(
						`INSERT INTO channel_viewers (userId, organizationId, role) VALUES (?, ?, 'member')`,
					).run(other.userId, world.org.id)
				}
				world.org.object.storage.db
					.prepare(`DELETE FROM channel_access WHERE userId = ?`)
					.run(member.userId)
				for (const channelId of [id, threadId]) {
					expect(yield* world.told(member, channelId)).toEqual(everyKind)
					expect(yield* world.told(other, channelId)).toEqual([])
				}
			}),
		))

	it("a message still waiting goes to the bots in the channel when it is sent on", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeBotWorld()
				const { objects, org, owner, parentId, parent } = world
				const [staying, leaving] = [yield* world.install("Stays"), yield* world.install("Leaves")]
				for (const bot of [staying, leaving])
					org.object.storage.db
						.prepare(`INSERT INTO channel_members (channelId, userId) VALUES (?, ?)`)
						.run(parentId, bot.userId)
				objects.setUnreachable(orgTarget(org.id), true)
				yield* messageIn(parent, parentId, owner)
				objects.setUnreachable(orgTarget(org.id), false)
				yield* org.as(owner, "channelMember.delete", {
					id: world.membership(parentId, leaving.userId),
				})
				const start = objects.published.length
				parent.storage.db.prepare(`UPDATE _outbox SET next_at = 0`).run()
				yield* parent.alarm
				const got = objects.published
					.slice(start)
					.filter((each) => each.envelope.eventType === "message.create")
					.map((each) => each.botId)
				expect(got).toEqual([staying.botId])
			}),
		))

	it("asked again until the organization answers", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeBotWorld()
				const [member, other] = [yield* world.install("In"), yield* world.install("Out")]
				const id = yield* world.dm("single", [member.userId])
				const object = yield* world.objectOf(id)
				const target = orgTarget(world.org.id)
				world.objects.setUnreachable(target, true)
				expect(yield* world.told(member, id)).toEqual([])
				world.objects.setUnreachable(target, false)
				const retry = Effect.gen(function* () {
					for (let round = 0; round < 4; round++) {
						object.storage.db.prepare(`UPDATE _outbox SET next_at = 0`).run()
						yield* object.alarm
					}
				})
				const start = world.objects.published.length
				yield* retry
				const sent = world.objects.published.slice(start)
				const kinds = (bot: Bot) =>
					sent.filter((each) => each.botId === bot.botId).map((each) => each.envelope.eventType)
				expect(kinds(member)).toEqual(everyKind)
				expect(kinds(other)).toEqual([])
			}),
		))
})

describe("a burst of messages from the organization", () => {
	it(
		"reaches the bots within workerd's subrequest depth limit",
		() =>
			run(
				Effect.gen(function* () {
					const world = yield* makeBotWorld("public", { subrequestDepthLimit: 16 })
					const { objects, org, parentId, parent, owner } = world
					const bot = yield* world.install("Helper")
					const count = 60
					const insert = org.object.storage.db.prepare(
						`INSERT INTO _outbox (id, target, kind, payload, next_at, created_at) VALUES (?, ?, 'channel.postSystemMessage', ?, 0, 0)`,
					)
					for (let index = 0; index < count; index++) {
						const id = uuid()
						const payload = {
							id,
							channelId: parentId,
							authorId: owner,
							content: `item ${index}`,
							embeds: null,
						}
						insert.run(id, `channel:${parentId}`, JSON.stringify(payload))
					}
					const pending = (object: TestObject) =>
						firstRow<{ n: number }>(
							object,
							`SELECT count(*) AS n FROM _outbox WHERE status = 'pending'`,
						).n
					for (let round = 0; round < 100; round++) {
						if (pending(org.object) + pending(parent) === 0) break
						yield* Effect.sleep("2 millis")
						yield* Effect.all([org.object.alarm, parent.alarm], { concurrency: 2 })
					}
					expect(objects.depthRefused).toEqual([])
					const got = objects.published.filter(
						({ botId, envelope }) =>
							botId === bot.botId && envelope.eventType === "message.create",
					)
					expect(got).toHaveLength(count)
				}),
			),
		30_000,
	)
})

describe("a call made while delivering", () => {
	for (const { depth, left } of [
		{ depth: WORKER_CALL_DEPTH, left: 0 },
		{ depth: MAX_DELIVERY_DEPTH, left: 1 },
	])
		it(`at depth ${depth} leaves ${left} of the object's waiting deliveries to its alarm`, () =>
			run(
				Effect.gen(function* () {
					const { org, parentId } = yield* makeBotWorld()
					const { object } = org
					const waiting = () =>
						firstRow<{ n: number }>(object, `SELECT count(*) AS n FROM _outbox`).n
					expect(waiting()).toBe(0)
					object.storage.db
						.prepare(
							`INSERT INTO _outbox (id, target, kind, payload, next_at, created_at) VALUES (?, ?, 'channel.postSystemMessage', ?, 0, 0)`,
						)
						.run(
							uuid(),
							`channel:${parentId}`,
							JSON.stringify({
								id: uuid(),
								channelId: parentId,
								authorId: uuid(),
								content: "waiting",
								embeds: null,
							}),
						)
					yield* object.call({
						objectId: org.id,
						name: MessageBotsCall.name,
						payload: { channelId: parentId },
						depth,
					})
					while ((yield* object.deliveriesInFlight) > 0) yield* Effect.sleep("1 millis")
					expect(waiting()).toBe(left)
					yield* object.alarm
					expect(waiting()).toBe(0)
				}),
			))
})

describe("a shared channel's message", () => {
	it("goes to the host's bots in it, whoever writes it", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeBotWorld()
				const { objects, org, owner } = world
				const out = yield* world.install("Out")
				const hostId = yield* world.dm("direct", [
					world.follower,
					(yield* world.install("In")).userId,
				])
				const inBot = firstRow<Bot>(
					org.object,
					`SELECT id AS botId, userId FROM bots WHERE name = 'In'`,
				)
				const accepter = uuid() as UserId
				yield* directoryUser(objects, accepter)
				const beta = yield* makeOrg(objects, "beta", accepter, [])
				const { data: guestBot } = yield* beta.as(accepter, "bot.create", {
					name: "Guest",
					scopes: ["messages:read"],
					organizationId: beta.id,
				})
				const inviteId: ConnectInviteId = (yield* org.as(owner, "connectShare.invite.create", {
					channelId: hostId,
					target: { kind: "slug", value: "beta" },
					allowGuestMemberAdds: true,
				})).data.id
				yield* beta.as(accepter, "connectShare.invite.accept", {
					inviteId,
					guestOrganizationId: beta.id,
				})
				const mountId = firstRow<{ id: ChannelId }>(
					beta.object,
					`SELECT channelId AS id FROM connect_conversation_channels WHERE organizationId = ?`,
					beta.id,
				).id
				const host = yield* world.objectOf(hostId)
				expect(viewersOf(host)).toContain(accepter)

				const start = objects.published.length
				yield* messageIn(host, hostId, owner)
				// A guest names its own channel; the host's object keeps the message.
				ok(
					yield* call(
						host,
						hostId,
						"message.create",
						{
							channelId: mountId,
							content: "from beta",
							embeds: null,
							replyToMessageId: null,
							threadChannelId: null,
							authorId: accepter,
							deletedAt: null,
						},
						accepter,
					),
				)
				yield* host.afterCommit
				const got = (botId: BotId) =>
					objects.published
						.slice(start)
						.filter(
							(each) => each.botId === botId && each.envelope.eventType === "message.create",
						).length
				expect(got(inBot.botId)).toBe(2)
				expect(got(out.botId)).toBe(0)
				expect(got(guestBot.id)).toBe(0)
			}),
		))
})

describe("a thread a guest organization opens in a shared channel", () => {
	/** Two bots of the guest organization, one of them in its copy of the channel, and the host's in the channel. */
	const makeGuestThread = Effect.gen(function* () {
		const world = yield* makeSharedWorld
		const { objects, org, owner, beta, guestOwner, mountId, parent, parentId } = world
		const install = (into: typeof org, by: UserId, name: string) =>
			Effect.map(
				into.as(by, "bot.create", { name, scopes: ["messages:read"], organizationId: into.id }),
				({ data }): Bot => ({ botId: data.id, userId: data.userId }),
			)
		const [member, other] = [
			yield* install(beta, guestOwner, "In"),
			yield* install(beta, guestOwner, "Out"),
		]
		const host = yield* install(org, owner, "Host")
		yield* beta.as(guestOwner, "connectShare.member.add", { channelId: mountId, userId: member.userId })
		yield* org.as(owner, "connectShare.member.add", { channelId: parentId, userId: host.userId })
		const threadId = (yield* beta.as(
			guestOwner,
			"channel.createThread",
			new CreateThreadRequest({
				messageId: yield* messageIn(parent, parentId, guestOwner),
				channelId: mountId,
				organizationId: beta.id,
			}),
		)).data.id as ChannelId
		const thread = yield* objects.get(channelTarget(threadId))
		/** Which of the bots a message by `guestOwner` in `channelId` goes to. */
		const told = (object: TestObject, channelId: ChannelId) =>
			Effect.gen(function* () {
				const start = objects.published.length
				yield* messageIn(object, channelId, guestOwner)
				yield* object.afterCommit
				const got = new Set(
					objects.published
						.slice(start)
						.filter((each) => each.envelope.eventType === "message.create")
						.map((each) => each.botId),
				)
				return Object.entries({ member, other, host }).flatMap(([name, bot]) =>
					got.has(bot.botId) ? [name] : [],
				)
			})
		return { ...world, threadId, thread, told }
	})

	it("goes to that organization's bots that are in its copy; the channel's own messages to the host's", () =>
		run(
			Effect.gen(function* () {
				const { thread, threadId, parent, parentId, told } = yield* makeGuestThread
				expect(yield* told(thread, threadId)).toEqual(["member"])
				expect(yield* told(parent, parentId)).toEqual(["host"])
			}),
		))

	it("goes to all of that organization's bots when the channel is public", () =>
		run(
			Effect.gen(function* () {
				const { org, owner, thread, threadId, parent, parentId, told } = yield* makeGuestThread
				org.object.storage.db
					.prepare(`UPDATE channels SET type = 'public' WHERE id = ?`)
					.run(parentId)
				// The guest's copy follows the host channel's type.
				yield* org.as(owner, "channel.update", { id: parentId, name: "open" })
				expect(yield* told(thread, threadId)).toEqual(["member", "other"])
				expect(yield* told(parent, parentId)).toEqual(["host"])
			}),
		))
})

describe("a button on a bot's message", () => {
	it("tells the bot that posted it", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeBotWorld()
				const bot = yield* world.install("Helper")
				const id = yield* world.dm("single", [bot.userId])
				const object = yield* world.objectOf(id)
				const { data } = ok(
					yield* call(
						object,
						id,
						"message.create",
						{
							channelId: id,
							content: "Deploy?",
							embeds: [{ actions: [{ id: "yes", label: "Yes" }] }],
							replyToMessageId: null,
							threadChannelId: null,
							authorId: bot.userId,
							deletedAt: null,
						},
						bot.userId,
						allScopes,
					),
				)
				ok(
					yield* call(
						object,
						id,
						"message.interact",
						{ channelId: id, messageId: data.id, actionId: "yes" },
						world.owner,
					),
				)
				yield* object.afterCommit
				const presses = world.objects.published.filter(
					(each) => each.envelope.eventType === "interaction.create",
				)
				expect(presses.map((each) => each.botId)).toEqual([bot.botId])
			}),
		))
})

describe("a bot reads a channel it is in", () => {
	for (const [name, make] of Object.entries(outside))
		it(`${name}: not from outside`, () =>
			run(
				Effect.gen(function* () {
					const world = yield* makeBotWorld()
					const { objects, org, owner } = world
					const bot = yield* world.install("Helper")
					yield* world.makeAdmin(bot)
					const dmId = yield* make(world)
					const threadId = yield* world.threadIn(dmId)
					for (const id of [dmId, threadId]) {
						const object: TestObject = yield* world.objectOf(id)
						const messageId: MessageId = yield* messageIn(object, id, owner)
						const { userId } = bot
						const target = channelTarget(id)
						const page = { startingAfter: null, endingBefore: null, limit: 10 }
						const ask = <A, E>(work: Effect.Effect<A, E, ObjectStubs>) =>
							Effect.exit(Effect.provideService(work, ObjectStubs, objects.stubs))
						expect(
							refusal(
								yield* ask(
									callObject(ListMessagesCall, target, { userId, channelId: id, ...page }),
								),
							),
						).toEqual(unauthorized)
						expect(
							refusal(
								yield* ask(
									callObject(MessagesByIdsCall, target, { userId, ids: [messageId] }),
								),
							),
						).toEqual(unauthorized)
						expect(
							ok(yield* ask(callObject(LiveAccessCall, target, { userId, messageId }))).viewer,
						).toBe(false)
						const rpc = (tag: HazelRpcTag, payload: unknown) =>
							call(object, id, tag, payload, userId, allScopes)
						const named = { channelId: id, messageId }
						for (const refused of [
							yield* rpc("messageReaction.toggle", { ...named, emoji: "👍" }),
							yield* rpc("message.interact", { ...named, actionId: "yes" }),
							yield* rpc("pinnedMessage.create", named),
							yield* rpc("message.htmlRenderUrl", { ...named, renderId: uuid() }),
							yield* rpc("message.delete", { id: messageId, channelId: id }),
							yield* call(
								org.object,
								org.id,
								"channel.createThread",
								new CreateThreadRequest({ ...named, organizationId: org.id }),
								userId,
								allScopes,
							),
						])
							expect(refusal(refused)).toEqual(unauthorized)
					}
					const found = ok(
						yield* call(
							org.object,
							org.id,
							"message.search",
							{ organizationId: org.id, query: "message" },
							bot.userId,
							allScopes,
						),
					)
					const channels = found.results.map((hit: { channelId: string }) => hit.channelId)
					expect(channels).not.toContain(dmId)
					expect(channels).not.toContain(threadId)
				}),
			))
})
