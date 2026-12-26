/** `channel.update` and `channel.delete`: who changes a channel, and what the answer and the bots are told. */
import { CreateDmChannelRequest, CreateThreadRequest } from "@hazel/domain/rpc"
import type { BotId, ChannelId, UserId } from "@hazel/schema"
import { Cause, Effect, Exit, Option } from "effect"
import { describe, expect, it } from "vitest"
import type { HazelRpcTag } from "../../rpc/dispatch"
import { channelTarget } from "./kinds"
import type { TestObject } from "./testing"
import { call, makeWorld, membershipOf, ok, orgMemberOf, rows, run, uuid } from "./thread-testing"

const refusal = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined

const unauthorized = expect.objectContaining({ _tag: "UnauthorizedError" })

const post = (channel: TestObject, channelId: ChannelId, author: UserId, content: string) =>
	Effect.map(
		call(
			channel,
			channelId,
			"message.create",
			{
				channelId,
				content,
				embeds: null,
				replyToMessageId: null,
				threadChannelId: null,
				authorId: author,
				deletedAt: null,
			},
			author,
		),
		ok,
	)

/** Everyone an admin, a direct message of `owner` and `follower` with a message, and two bots. */
const makeDmWorld = (type: "single" | "direct" = "single") =>
	Effect.gen(function* () {
		const world = yield* makeWorld()
		const { objects, org, owner, follower, other } = world
		for (const user of [follower, other])
			yield* org.as(owner, "organizationMember.update", {
				id: orgMemberOf(org.object, user),
				role: "admin",
			})
		const db = org.object.storage.db
		/** An installed bot, a member of the organization. */
		const installBot = () => {
			const [botId, userId] = [uuid(), uuid()] as [BotId, UserId]
			db.prepare(
				`INSERT INTO users (id, externalId, email, firstName, lastName, userType) VALUES (?, ?, ?, 'Bot', '', 'machine')`,
			).run(userId, `ext-${userId}`, `${userId}@example.com`)
			db.prepare(
				`INSERT INTO organization_members (organizationId, userId, role) VALUES (?, ?, 'member')`,
			).run(org.id, userId)
			db.prepare(
				`INSERT INTO bots (id, userId, createdBy, name, apiTokenHash) VALUES (?, ?, ?, 'Bot', ?)`,
			).run(botId, userId, owner, uuid())
			db.prepare(
				`INSERT INTO bot_installations (id, botId, organizationId, installedBy) VALUES (?, ?, ?, ?)`,
			).run(uuid(), botId, org.id, owner)
			return { botId, userId }
		}
		const [reading, outside] = [installBot(), installBot()]
		const dmId: ChannelId = (yield* org.as(
			owner,
			"channel.createDm",
			new CreateDmChannelRequest({
				participantIds: type === "direct" ? [follower, reading.userId] : [follower],
				type,
				organizationId: org.id,
			}),
		)).data.id
		const dm = yield* objects.get(channelTarget(dmId))
		const message = yield* post(dm, dmId, owner, "see you at noon")
		const channel = (id: ChannelId) =>
			rows<{ name: string; deletedAt: string | null; lastMessagePreview: string | null }>(
				org.object,
				`SELECT name, deletedAt, lastMessagePreview FROM channels WHERE id = ?`,
				id,
			)[0]
		expect(channel(dmId)?.lastMessagePreview).toBe("see you at noon")
		const ask = (user: UserId, tag: HazelRpcTag, payload: unknown) =>
			call(org.object, org.id, tag, payload, user)
		/** What each bot was told of `eventType`. */
		const told = (eventType: string) => {
			const events = objects.published.filter((each) => each.envelope.eventType === eventType)
			const to = (bot: { readonly botId: BotId }) =>
				events.filter((each) => each.botId === bot.botId).map((each) => each.envelope.payload)
			return { reading: to(reading), outside: to(outside) }
		}
		return { ...world, dmId, message, channel, ask, told, reading, outside }
	})

const nothingOfLast = { lastMessageAt: null, lastMessageAuthorId: null, lastMessagePreview: null }

describe("changing a direct message", () => {
	for (const type of ["single", "direct"] as const)
		it(`is for an admin in it (${type})`, () =>
			run(
				Effect.gen(function* () {
					const { owner, other, dmId, channel, ask } = yield* makeDmWorld(type)
					const before = channel(dmId)
					expect(refusal(yield* ask(other, "channel.update", { id: dmId, name: "x" }))).toEqual(
						unauthorized,
					)
					expect(refusal(yield* ask(other, "channel.delete", { id: dmId }))).toEqual(unauthorized)
					expect(channel(dmId)).toEqual(before)

					const renamed = ok(yield* ask(owner, "channel.update", { id: dmId, name: "lunch" }))
					expect(renamed.data).toMatchObject({
						name: "lunch",
						lastMessagePreview: "see you at noon",
					})
					ok(yield* ask(owner, "channel.delete", { id: dmId }))
					expect(channel(dmId)?.deletedAt).not.toBeNull()
				}),
			))

	it("goes for its threads too", () =>
		run(
			Effect.gen(function* () {
				const { org, owner, other, dmId, message, ask } = yield* makeDmWorld()
				const id: ChannelId = (yield* org.as(
					owner,
					"channel.createThread",
					new CreateThreadRequest({
						messageId: message.data.id,
						channelId: dmId,
						organizationId: org.id,
					}),
				)).data.id
				expect(refusal(yield* ask(other, "channel.update", { id, name: "x" }))).toEqual(unauthorized)
				expect(refusal(yield* ask(other, "channel.delete", { id }))).toEqual(unauthorized)
				ok(yield* ask(owner, "channel.update", { id, name: "x" }))
			}),
		))
})

describe("a channel's last message in what a change answers", () => {
	it("a private channel: any admin renames it, its readers get the last message", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeDmWorld()
				const { org, owner, other, parentId, channel, ask } = world
				yield* org.as(other, "channelMember.delete", { id: membershipOf(world, parentId, other) })
				org.object.storage.db
					.prepare(
						`UPDATE channels SET lastMessagePreview = 'the plan', lastMessageAuthorId = ?, lastMessageAt = createdAt WHERE id = ?`,
					)
					.run(owner, parentId)
				const byOther = ok(yield* ask(other, "channel.update", { id: parentId, name: "one" }))
				expect(byOther.data).toMatchObject({ name: "one", ...nothingOfLast })
				const byOwner = ok(yield* ask(owner, "channel.update", { id: parentId, name: "two" }))
				expect(byOwner.data).toMatchObject({ name: "two", lastMessagePreview: "the plan" })
				expect(channel(parentId)?.lastMessagePreview).toBe("the plan")
				ok(yield* ask(other, "channel.delete", { id: parentId }))
			}),
		))

	it("bots get it with an update of a channel they read, and not when it is deleted", () =>
		run(
			Effect.gen(function* () {
				const { org, owner, dmId, ask, told } = yield* makeDmWorld("direct")
				ok(yield* ask(owner, "channel.update", { id: dmId, name: "lunch" }))
				yield* org.object.afterCommit
				expect(told("channel.update").reading).toMatchObject([
					{ id: dmId, name: "lunch", lastMessagePreview: "see you at noon" },
				])
				for (const event of told("channel.update").outside) expect(event).toMatchObject(nothingOfLast)

				ok(yield* ask(owner, "channel.delete", { id: dmId }))
				yield* org.object.afterCommit
				expect(told("channel.delete").reading).toMatchObject([
					{ id: dmId, name: "lunch", ...nothingOfLast },
				])
				for (const event of told("channel.delete").outside) expect(event).toMatchObject(nothingOfLast)
			}),
		))
})
