/**
 * Who may list and run an organization's bot commands, through the real routes over objects built
 * by the RPCs: its members, in the channels they read. The bearer credential is the caller's id.
 */
import { NodeHttpPlatform, NodeServices } from "@effect/platform-node"
import { BotCommandRepo, BotRepo } from "@hazel/backend-core"
import { Database, SQLite, schema } from "@hazel/db"
import { CurrentUser } from "@hazel/domain"
import { BotCommandsApiGroup, IntegrationCommandGroup } from "@hazel/domain/http"
import { CreateThreadRequest } from "@hazel/domain/rpc"
import type { BotId, ChannelId, MessageId, OrganizationId, UserId } from "@hazel/schema"
import { Context, Effect, Layer, Redacted } from "effect"
import { Etag, HttpRouter } from "effect/http"
import { HttpApi, HttpApiBuilder } from "effect/http-api"
import { describe, expect, it } from "vitest"
import { BotGatewayService } from "../services/bot-gateway-service"
import { Directory } from "../services/directory"
import { makeSharedWorld } from "../worker/objects/access-testing"
import { ObjectStubs } from "../worker/objects/protocol"
import type { TestObject, TestObjects } from "../worker/objects/testing"
import {
	makeWorld,
	messageIn,
	orgMemberOf,
	removeFromParent,
	run,
	uuid,
} from "../worker/objects/thread-testing"
import { HttpBotCommandsLive } from "./bot-commands.http"
import { HttpIntegrationCommandLive } from "./integration-commands.http"

const signedIn = Layer.succeed(
	CurrentUser.Authorization,
	CurrentUser.Authorization.of({
		bearer: (httpEffect, { credential }) =>
			Effect.provideService(
				httpEffect,
				CurrentUser.Context,
				new CurrentUser.Schema({
					id: Redacted.value(credential) as UserId,
					role: "member",
					email: "someone@example.com",
					isOnboarded: true,
					timezone: null,
					settings: null,
				}),
			),
	}),
)

/** A bot with a `deploy` command, installed in `org`, and the routes that list and run it. */
const makeCommands = (objects: TestObjects, org: { id: OrganizationId; object: TestObject }) =>
	Effect.gen(function* () {
		const directory = Context.get(objects.directory, Directory)
		const [botId, botUserId] = [uuid() as BotId, uuid() as UserId]
		yield* directory.db.run(
			SQLite.insertInto(schema.botsTable).values({
				id: botId,
				userId: botUserId,
				createdBy: uuid() as UserId,
				name: "Helper",
				apiTokenHash: "hash",
			}),
		)
		yield* directory.db.run(
			SQLite.insertInto(schema.botCommandsTable).values({
				botId,
				name: "deploy",
				description: "Ship it",
			}),
		)
		yield* directory.upsertMembership({ userId: botUserId, organizationId: org.id, deletedAt: null })
		org.object.storage.db
			.prepare(
				`INSERT INTO bot_installations (id, botId, organizationId, installedBy) VALUES (?, ?, ?, ?)`,
			)
			.run(uuid(), botId, org.id, uuid())

		/** What the bot was sent. */
		const sent: Array<{ channelId: ChannelId; userId: UserId; orgId: OrganizationId }> = []
		const routes = Layer.mergeAll(HttpBotCommandsLive, HttpIntegrationCommandLive).pipe(
			Layer.provideMerge(Layer.mergeAll(BotRepo.layer, BotCommandRepo.layer)),
			Layer.provideMerge(Layer.succeed(Database.Database, directory.db)),
			Layer.provideMerge(Layer.succeedContext(objects.directory)),
			Layer.provideMerge(Layer.succeed(ObjectStubs, objects.stubs)),
			Layer.provideMerge(
				Layer.succeed(BotGatewayService, {
					publishCommand: (_: BotId, { channelId, userId, orgId }: (typeof sent)[number]) =>
						Effect.sync(() => sent.push({ channelId, userId, orgId })),
				} as never),
			),
			Layer.provideMerge(signedIn),
		)
		const app = HttpApiBuilder.layer(
			HttpApi.make("HazelApp").add(BotCommandsApiGroup).add(IntegrationCommandGroup),
		).pipe(
			Layer.provideMerge(routes),
			Layer.provideMerge(HttpRouter.layer),
			Layer.provideMerge(Etag.layer),
			Layer.provideMerge(NodeServices.layer),
			Layer.provideMerge(NodeHttpPlatform.layer),
		)
		const { handler, dispose } = HttpRouter.toWebHandler(app as never, { disableLogger: true })
		yield* Effect.addFinalizer(() => Effect.promise(() => dispose()))
		const request = (user: UserId, path: string, init: RequestInit = {}) =>
			Effect.promise(async () => {
				const response = await handler(
					new Request(`http://localhost${path}`, {
						...init,
						headers: { authorization: `Bearer ${user}`, "content-type": "application/json" },
					}),
					Context.empty() as Context.Context<any>,
				)
				return { status: response.status, body: (await response.json()) as any }
			})
		return {
			sent,
			execute: (user: UserId, channelId: ChannelId) =>
				request(user, `/bot-commands/${org.id}/bots/${botId}/commands/deploy/execute`, {
					method: "POST",
					body: JSON.stringify({ channelId, arguments: [] }),
				}),
			list: (user: UserId) => request(user, `/integrations/${org.id}/commands`),
		}
	})

const accepted = { status: 200, body: { message: "Command sent to bot" } }
const refused = { status: 401, body: { _tag: "UnauthorizedError" } }

describe("running a bot command", () => {
	it("is open to the channel's readers, in the channel and its threads", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, owner, follower, parentId, threadId } = yield* makeWorld()
				const commands = yield* makeCommands(objects, org)
				for (const [userId, channelId] of [
					[owner, parentId],
					[follower, parentId],
					[follower, threadId],
				] as const) {
					expect(yield* commands.execute(userId, channelId)).toMatchObject(accepted)
					expect(commands.sent.pop()).toEqual({ channelId, userId, orgId: org.id })
				}
			}),
		))

	it("needs a public channel's reader to be a member of the organization only", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld("public")
				const commands = yield* makeCommands(world.objects, world.org)
				yield* removeFromParent(world, world.owner)
				expect(yield* commands.execute(world.follower, world.parentId)).toMatchObject(accepted)
			}),
		))

	it("needs an active membership of the organization", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, follower, parentId } = yield* makeWorld("public")
				const commands = yield* makeCommands(objects, org)
				yield* org.as(follower, "organizationMember.delete", {
					id: orgMemberOf(org.object, follower),
					organizationId: org.id,
				})
				for (const user of [uuid() as UserId, follower])
					expect(yield* commands.execute(user, parentId)).toMatchObject(refused)
				expect(commands.sent).toEqual([])
			}),
		))

	it("needs a channel of the organization that the caller reads", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { objects, org, owner, follower, parentId, threadId } = world
				const commands = yield* makeCommands(objects, org)
				yield* removeFromParent(world, owner)
				for (const channelId of [parentId, threadId])
					expect(yield* commands.execute(follower, channelId)).toMatchObject(refused)
				expect(yield* commands.execute(owner, uuid() as ChannelId)).toMatchObject(refused)
				expect(commands.sent).toEqual([])
			}),
		))

	it("works for a guest organization's bot in its mount of a shared channel", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, beta, guestOwner, guest, mountId, parentId, parent } =
					yield* makeSharedWorld
				const own = yield* makeCommands(objects, beta)
				const threadId = (yield* beta.as(
					guestOwner,
					"channel.createThread",
					new CreateThreadRequest({
						messageId: yield* messageIn(parent, parentId, guestOwner),
						channelId: mountId,
						organizationId: beta.id,
					}),
				)).data.id as ChannelId
				expect(yield* own.execute(guestOwner, mountId)).toMatchObject(accepted)
				expect(yield* own.execute(guestOwner, threadId)).toMatchObject(accepted)
				expect(yield* own.execute(guest, mountId)).toMatchObject(refused)
				// The host's channel is the host's: its bots are run from there.
				expect(yield* own.execute(guestOwner, parentId)).toMatchObject(refused)
				const hosts = yield* makeCommands(objects, org)
				expect(yield* hosts.execute(guestOwner, parentId)).toMatchObject(refused)
			}),
		))
})

describe("listing the bot commands", () => {
	it("is open to the organization's members", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, owner, follower } = yield* makeWorld()
				const commands = yield* makeCommands(objects, org)
				yield* org.as(follower, "organizationMember.delete", {
					id: orgMemberOf(org.object, follower),
					organizationId: org.id,
				})
				expect(yield* commands.list(owner)).toMatchObject({
					status: 200,
					body: { commands: [{ name: "deploy", bot: { name: "Helper" } }] },
				})
				for (const user of [uuid() as UserId, follower])
					expect(yield* commands.list(user)).toMatchObject(refused)
			}),
		))
})
