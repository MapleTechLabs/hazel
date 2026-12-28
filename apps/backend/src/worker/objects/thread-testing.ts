/** The world of the thread tests, built through the RPCs: an organization with a channel and a thread in it. */
import { SQLite, schema } from "@hazel/db"
import { CurrentUser } from "@hazel/domain"
import { CreateThreadRequest } from "@hazel/domain/rpc"
import type { ApiScope } from "@hazel/domain/scopes"
import type { ChannelId, MessageId, OrganizationId, UserId } from "@hazel/schema"
import { Cause, Effect, Exit, type Scope } from "effect"
import { decodeExit, encodePayload, type HazelRpcTag, rpcFor } from "../../rpc/dispatch"
import { Directory } from "../../services/directory"
import { channelTarget, orgTarget } from "./kinds"
import { encodeInvokePrincipal } from "./principal"
import { makeTestObjectsWith, type TestObject, type TestObjects, type TestObjectsOptions } from "./testing"

export const uuid = () => crypto.randomUUID()

export const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, E>)

/** The signed-in user a call is made as. */
export const userOf = (id: UserId) =>
	new CurrentUser.Schema({
		id,
		role: "member",
		email: `${id}@example.com`,
		isOnboarded: true,
		timezone: null,
		settings: null,
	})

/** `botScopes`: the caller is a bot that was granted these. */
export const call = (
	object: TestObject,
	id: string,
	tag: HazelRpcTag,
	payload: unknown,
	user: UserId,
	botScopes: ReadonlyArray<ApiScope> | null = null,
) =>
	Effect.gen(function* () {
		const rpc = yield* rpcFor(tag)
		const response = yield* object.invoke({
			objectId: id,
			tag,
			payload: yield* encodePayload(rpc, payload),
			principal: yield* encodeInvokePrincipal({
				user: userOf(user),
				botScopes,
			}),
		})
		return yield* decodeExit(rpc, structuredClone(response).exit)
	})

/** The answer, untyped as `call` leaves it; a failure throws. */
export const ok = (exit: Exit.Exit<any, unknown>) => {
	if (Exit.isFailure(exit)) throw new Error(Cause.pretty(exit.cause))
	return exit.value
}

export const rows = <T>(object: TestObject, query: string, ...params: Array<string>) =>
	object.storage.db.prepare(query).all(...params) as Array<T>

/** The first row, which the test needs to be there. */
export const firstRow = <T>(object: TestObject, query: string, ...params: Array<string>) => {
	const [row] = rows<T>(object, query, ...params)
	if (row === undefined) throw new Error(`No row: ${query}`)
	return row
}

export const directoryUser = (objects: TestObjects, id: UserId) =>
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
	).pipe(Effect.provideContext(objects.directory))

/** An org of `owner` and the others, joined by its public link. */
export const makeOrg = (objects: TestObjects, slug: string, owner: UserId, others: ReadonlyArray<UserId>) =>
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

/** A message of `author` in `channelId`, whose object is `channel` (the host's for a mount). */
export const postIn = (channel: TestObject, channelId: ChannelId, author: UserId, content: string) =>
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
	)

/** The id of a new message there, for a thread to start on. */
export const messageIn = (channel: TestObject, channelId: ChannelId, author: UserId) =>
	Effect.map(postIn(channel, channelId, author, "a message"), (exit): MessageId => ok(exit).data.id)

/** A channel of everyone in the org, with a thread that `follower` follows. */
export const makeWorld = (type: "public" | "private" = "private", options: TestObjectsOptions = {}) =>
	Effect.gen(function* () {
		const objects = yield* makeTestObjectsWith(options)
		const [owner, follower, other] = [uuid(), uuid(), uuid()] as [UserId, UserId, UserId]
		yield* Effect.forEach([owner, follower, other], (id) => directoryUser(objects, id))
		const org = yield* makeOrg(objects, "acme", owner, [follower, other])
		const parentId = uuid() as ChannelId
		yield* org.as(owner, "channel.create", {
			id: parentId,
			name: "team",
			icon: null,
			type,
			organizationId: org.id,
			parentChannelId: null,
			sectionId: null,
			addAllMembers: true,
		})
		const parent = yield* objects.get(channelTarget(parentId))
		const messageId = yield* messageIn(parent, parentId, owner)
		const threadId = (yield* org.as(
			owner,
			"channel.createThread",
			new CreateThreadRequest({
				messageId,
				channelId: parentId,
				organizationId: org.id,
			}),
		)).data.id as ChannelId
		yield* org.as(follower, "channelMember.create", { channelId: threadId })
		const thread = yield* objects.get(channelTarget(threadId))
		return { objects, org, owner, follower, other, parentId, parent, messageId, threadId, thread }
	})

export type World = Effect.Success<ReturnType<typeof makeWorld>>

export const membershipOf = (world: World, channelId: ChannelId, user: UserId) =>
	firstRow<{ id: string }>(
		world.org.object,
		`SELECT id FROM channel_members WHERE channelId = ? AND userId = ? AND deletedAt IS NULL`,
		channelId,
		user,
	).id

export const orgMemberOf = (org: TestObject, user: UserId) =>
	firstRow<{ id: string }>(org, `SELECT id FROM organization_members WHERE userId = ?`, user).id

export const post = (world: World, author: UserId, content: string) =>
	postIn(world.thread, world.threadId, author, content)

export const removeFromParent = (world: World, by: UserId) =>
	world.org.as(by, "channelMember.delete", {
		id: membershipOf(world, world.parentId, world.follower),
	})

/** A bot installed in the organization, as `org` and `channel` (one of its channels) store it. */
export const installBot = (
	org: TestObject,
	organizationId: OrganizationId,
	channel: TestObject,
	installedBy: UserId,
) => {
	const [botId, userId] = [uuid(), uuid()]
	const { db } = org.storage
	db.prepare(`INSERT INTO bots (id, userId, createdBy, name, apiTokenHash) VALUES (?, ?, ?, 'Bot', ?)`).run(
		botId,
		userId,
		installedBy,
		uuid(),
	)
	db.prepare(
		`INSERT INTO bot_installations (id, botId, organizationId, installedBy) VALUES (?, ?, ?, ?)`,
	).run(uuid(), botId, organizationId, installedBy)
	channel.storage.db.prepare(`INSERT INTO channel_bots (botId, botUserId) VALUES (?, ?)`).run(botId, userId)
}
