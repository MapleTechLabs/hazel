/**
 * A bot that answers in threads, as one outside Hazel runs: a plain member of the organization with
 * its token, the events its gateway is sent, and the HTTP API. It joins no channel itself.
 */
import { CreateDmChannelRequest, CreateThreadRequest } from "@hazel/domain/rpc"
import type { ApiScope } from "@hazel/domain/scopes"
import type { ChannelId, MessageId, UserId } from "@hazel/schema"
import { Effect, Fiber } from "effect"
import { describe, expect, it } from "vitest"
import { channelTarget } from "../worker/objects/kinds"
import type { TestObject, TestObjectsOptions } from "../worker/objects/testing"
import { call, makeWorld, messageIn, ok, postIn, rows, run, uuid } from "../worker/objects/thread-testing"
import { botHttp } from "./bot-http.testing"

const scopes: ReadonlyArray<ApiScope> = ["messages:read", "messages:write", "channels:read", "channels:write"]

/** What `object` sends on after it answered is delivered, also while the test holds other deliveries. */
const delivered = (object: TestObject): Effect.Effect<void> =>
	Effect.flatMap(object.deliveriesInFlight, (count) =>
		count === 0 ? Effect.void : Effect.andThen(Effect.sleep("1 millis"), delivered(object)),
	)

const makeBotWorld = (options: TestObjectsOptions = {}) =>
	Effect.gen(function* () {
		const world = yield* makeWorld("public", options)
		const { objects, org, owner, follower, other } = world
		const { data: bot, token } = yield* org.as(owner, "bot.create", {
			name: "Helper",
			scopes,
			organizationId: org.id,
		})
		const http = yield* botHttp(objects, token)
		const post = (path: string, body: unknown) =>
			http.request(path, { method: "POST", body: JSON.stringify(body) })

		const objectOf = (id: ChannelId) => objects.get(channelTarget(id))
		const channel = (type: "public" | "private", name: string, addAllMembers: boolean) =>
			Effect.gen(function* () {
				const id = uuid() as ChannelId
				yield* org.as(owner, "channel.create", {
					id,
					name,
					icon: null,
					type,
					organizationId: org.id,
					parentChannelId: null,
					sectionId: null,
					addAllMembers,
				})
				return id
			})
		const dm = (type: "single" | "direct", participantIds: ReadonlyArray<UserId>) =>
			Effect.map(
				org.as(
					owner,
					"channel.createDm",
					new CreateDmChannelRequest({
						participantIds: [...participantIds],
						type,
						organizationId: org.id,
					}),
				),
				({ data }) => data.id as ChannelId,
			)
		return {
			...world,
			bot: { botId: bot.id, userId: bot.userId },
			http,
			objectOf,
			/** A public channel the bot is not a member of. */
			publicChannel: channel("public", "open", false),
			/** A private channel the bot was added to. */
			privateChannel: channel("private", "added", true),
			/** Conversations the bot is not in. */
			elsewhere: {
				"a private channel": channel("private", "closed", false),
				"a direct message": dm("single", [follower]),
				"a group message": dm("direct", [follower, other]),
			},
			/** `author` writes `content` in `channelId`. */
			write: (channelId: ChannelId, author: UserId, content: string) =>
				Effect.gen(function* () {
					const object = yield* objectOf(channelId)
					const { data } = ok(yield* postIn(object, channelId, author, content))
					yield* delivered(object)
					return data.id as MessageId
				}),
			/** What people wrote in `channelId`, as the bot was told. */
			heard: (channelId: ChannelId) =>
				objects.published.flatMap(({ botId, envelope }) =>
					botId === bot.id &&
					envelope.eventType === "message.create" &&
					envelope.payload.channelId === channelId &&
					envelope.payload.authorId !== bot.userId
						? [envelope.payload.content]
						: [],
				),
			pressed: () =>
				objects.published.flatMap(({ botId, envelope }) =>
					botId === bot.id && envelope.eventType === "interaction.create" ? [envelope.payload] : [],
				),
			isMember: (channelId: ChannelId) =>
				rows(
					org.object,
					`SELECT id FROM channel_members WHERE channelId = ? AND userId = ? AND deletedAt IS NULL`,
					channelId,
					bot.userId,
				).length > 0,
			answer: (channelId: ChannelId, content: string, embeds: unknown = null) =>
				post("/api/v1/messages", {
					channelId,
					content,
					replyToMessageId: null,
					threadChannelId: null,
					embeds,
				}),
			openThread: (channelId: ChannelId, messageId: MessageId) =>
				post(`/api/v1/channels/${channelId}/threads`, { messageId }),
			/** A thread a person opens. */
			threadOf: (channelId: ChannelId, messageId: MessageId, by: UserId = owner) =>
				Effect.map(
					org.as(
						by,
						"channel.createThread",
						new CreateThreadRequest({ messageId, channelId, organizationId: org.id }),
					),
					({ data }) => data.id as ChannelId,
				),
			latest: (channelId: ChannelId) =>
				http.request(`/api/v1/messages?channel_id=${channelId}&limit=20`),
		}
	})
type BotWorld = Effect.Success<ReturnType<typeof makeBotWorld>>

const rooms = {
	"a public channel it is not a member of": {
		make: (world: BotWorld) => world.publicChannel,
		member: false,
	},
	"a private channel it was added to": {
		make: (world: BotWorld) => world.privateChannel,
		member: true,
	},
}

const elsewhere = ["a private channel", "a direct message", "a group message"] as const

for (const [name, { make, member }] of Object.entries(rooms))
	describe(`a bot that answers in threads, in ${name}`, () => {
		it("opens a thread on a message and gets the replies there", () =>
			run(
				Effect.gen(function* () {
					const world = yield* makeBotWorld()
					const roomId = yield* make(world)
					expect(world.isMember(roomId)).toBe(member)
					const messageId = yield* world.write(roomId, world.owner, "a question")
					expect(world.heard(roomId)).toEqual(["a question"])
					const opened = yield* world.http.json(yield* world.openThread(roomId, messageId))
					const threadId = opened.data.id as ChannelId
					yield* world.http.json(yield* world.answer(threadId, "an answer"))
					yield* world.write(threadId, world.owner, "a follow-up")
					yield* world.write(threadId, world.owner, "another one")
					expect(world.heard(threadId)).toEqual(["a follow-up", "another one"])
					expect(world.isMember(roomId)).toBe(member)
				}),
			))

		it("gets the messages of a thread someone else opened", () =>
			run(
				Effect.gen(function* () {
					const world = yield* makeBotWorld()
					const roomId = yield* make(world)
					const messageId = yield* world.write(roomId, world.owner, "a question")
					const threadId = yield* world.threadOf(roomId, messageId)
					yield* world.write(threadId, world.owner, "a detail")
					yield* world.http.json(yield* world.answer(threadId, "an answer"))
					yield* world.write(threadId, world.owner, "a follow-up")
					expect(world.heard(threadId)).toEqual(["a detail", "a follow-up"])
				}),
			))

		for (const opener of ["the bot", "someone else"] as const)
			it(`gets the first message of a thread ${opener} just opened, while its rows are on their way`, () =>
				run(
					Effect.gen(function* () {
						const world = yield* makeBotWorld({ viewerGrantWaitMs: 5_000 })
						const roomId = yield* make(world)
						const messageId = yield* world.write(roomId, world.owner, "a question")
						// The id is the caller's here, so that the rows to it can be held from the start.
						const threadId = uuid() as ChannelId
						const toThread = world.objects.hold(channelTarget(threadId))
						const toParent = world.objects.hold(channelTarget(roomId))
						const byBot = opener === "the bot"
						ok(
							yield* call(
								world.org.object,
								world.org.id,
								"channel.createThread",
								new CreateThreadRequest({
									id: threadId,
									messageId,
									channelId: roomId,
									organizationId: world.org.id,
								}),
								byBot ? world.bot.userId : world.owner,
								byBot ? scopes : null,
							),
						)
						const first = yield* Effect.forkChild(
							world.write(threadId, world.owner, "right away"),
						)
						yield* toThread.reached
						expect(world.heard(threadId)).toEqual([])
						yield* toThread.release
						yield* Fiber.join(first)
						expect(world.heard(threadId)).toEqual(["right away"])
						yield* toParent.release
						yield* world.write(threadId, world.owner, "a follow-up")
						expect(world.heard(threadId)).toEqual(["right away", "a follow-up"])
					}),
				))

		it("is told of a press on its button, there and in a thread", () =>
			run(
				Effect.gen(function* () {
					const world = yield* makeBotWorld()
					const roomId = yield* make(world)
					const threadId = yield* world.threadOf(
						roomId,
						yield* world.write(roomId, world.owner, "a question"),
					)
					for (const channelId of [roomId, threadId]) {
						const posted = yield* world.http.json(
							yield* world.answer(channelId, "Go on?", [
								{ actions: [{ id: "yes", label: "Yes" }] },
							]),
						)
						const object = yield* world.objectOf(channelId)
						const press = { channelId, messageId: posted.data.id, actionId: "yes" }
						ok(yield* call(object, channelId, "message.interact", press, world.owner))
						yield* delivered(object)
						expect(world.pressed().at(-1)).toMatchObject({ ...press, userId: world.owner })
					}
					expect(world.pressed()).toHaveLength(2)
				}),
			))

		it("reads the latest 20 messages, there and in a thread", () =>
			run(
				Effect.gen(function* () {
					const world = yield* makeBotWorld()
					const roomId = yield* make(world)
					const threadId = yield* world.threadOf(
						roomId,
						yield* world.write(roomId, world.owner, "a question"),
					)
					for (const channelId of [roomId, threadId]) {
						const object = yield* world.objectOf(channelId)
						const start = Date.now()
						// Stored rather than sent: this is about reading them. Apart in time, their order.
						for (let index = 1; index <= 22; index++)
							rows(
								object,
								`INSERT INTO messages (id, channelId, authorId, content, createdAt) VALUES (?, ?, ?, ?, ?)`,
								uuid(),
								channelId,
								world.owner,
								`message ${index}`,
								new Date(start + index).toISOString().replace("T", " ").slice(0, 23),
							)
						const page = yield* world.http.json(yield* world.latest(channelId))
						expect(page.data.map((message: { content: string }) => message.content)).toEqual(
							Array.from({ length: 20 }, (_, index) => `message ${22 - index}`),
						)
						expect(page.has_more).toBe(true)
					}
				}),
			))
	})

describe("a bot that answers in threads, elsewhere", () => {
	for (const name of elsewhere)
		it(`${name} it is not in: neither its messages nor its threads`, () =>
			run(
				Effect.gen(function* () {
					const world = yield* makeBotWorld()
					const roomId = yield* world.elsewhere[name]
					const messageId = yield* messageIn(yield* world.objectOf(roomId), roomId, world.owner)
					const threadId = yield* world.threadOf(roomId, messageId)
					for (const channelId of [roomId, threadId]) {
						yield* world.write(channelId, world.owner, "among us")
						expect(world.heard(channelId)).toEqual([])
						expect((yield* world.latest(channelId)).status).toBe(401)
					}
					expect((yield* world.openThread(roomId, messageId)).status).toBe(401)
				}),
			))

	it("its channel list: the public channels, and the private ones it was added to", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeBotWorld()
				yield* world.publicChannel
				yield* world.privateChannel
				for (const name of elsewhere) yield* world.elsewhere[name]
				const listed = yield* world.http.json(
					yield* world.http.request(`/api/v1/organizations/${world.org.id}/bot-channels`),
				)
				// "general" and "team" are the world's own public channels; the thread in "team" is not listed.
				expect(
					listed.data.map((each: { name: string; private: boolean }) => [each.name, each.private]),
				).toEqual([
					["added", true],
					["general", false],
					["open", false],
					["team", false],
				])
			}),
		))
})
