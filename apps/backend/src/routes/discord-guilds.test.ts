/**
 * Which Discord servers an organization lists, connects and links: those its connected Discord
 * account manages. Through the real routes and org object on node SQLite, Discord's API behind a
 * fake `fetch`.
 */
import { NodeHttpPlatform, NodeServices } from "@effect/platform-node"
import { CurrentUser } from "@hazel/domain"
import { IntegrationResourceGroup } from "@hazel/domain/http"
import { Discord, GitHub, Slack } from "@hazel/integrations"
import type { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { Cause, ConfigProvider, Context, Effect, Exit, Layer, Logger, Option, Redacted } from "effect"
import { FetchHttpClient, HttpRouter, Etag } from "effect/http"
import { HttpApi, HttpApiBuilder } from "effect/http-api"
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"
import {
	type AccountGuild,
	connectDiscordAccount,
	discordRequests,
	guildListFailures,
	ownedGuild,
	REFUSAL_TEXT,
	stubDiscordApi,
} from "../services/chat-sync/providers/discord/testing-api"
import { callRpc, ok, rows, runScoped, userOf } from "../services/chat-sync/testing-world"
import { Directory } from "../services/directory"
import { orgTarget } from "../worker/objects/kinds"
import { ObjectStubs } from "../worker/objects/protocol"
import { makeTestObjects } from "../worker/objects/testing"
import { HttpIntegrationResourceLive } from "./integration-resources.http"

const API = "https://api.hazel.test"
const OWN = "111111111111111111"
const MANAGED = "222222222222222222"
const ADMINISTERED = "333333333333333333"
/** A server the account is only a member of. */
const JOINED = "444444444444444444"
/** A server the account is not in. */
const OTHER = "555555555555555555"

const guild = (id: string, permissions: bigint): AccountGuild => ({
	id,
	name: `Guild ${id}`,
	owner: false,
	permissions: String(permissions),
})
const GUILDS = [
	ownedGuild(OWN),
	guild(MANAGED, 0x20n | 0x400n | (1n << 49n)),
	guild(ADMINISTERED, 0x8n),
	guild(JOINED, 0x400n | 0x800n | (1n << 49n)),
]

stubDiscordApi()
beforeEach(() => {
	discordRequests.length = 0
	guildListFailures.length = 0
})
afterAll(() => void vi.unstubAllGlobals())

const signedIn = Layer.succeed(
	CurrentUser.Authorization,
	CurrentUser.Authorization.of({
		bearer: (httpEffect, { credential }) =>
			Effect.provideService(httpEffect, CurrentUser.Context, userOf(Redacted.value(credential))),
	}),
)

/** An organization with an owner, a public channel and a Discord account in `GUILDS`. */
const makeWorld = Effect.gen(function* () {
	const objects = yield* makeTestObjects
	const directory = Context.get(objects.directory, Directory)
	const orgId = crypto.randomUUID() as OrganizationId
	const owner = crypto.randomUUID() as UserId
	const org = yield* objects.get(orgTarget(orgId))
	const db = org.storage.db
	db.prepare(`INSERT INTO organizations (id, name, slug) VALUES (?, 'Acme', 'acme')`).run(orgId)
	db.prepare(
		`INSERT INTO users (id, externalId, email, firstName, lastName) VALUES (?, ?, 'o@example.com', 'O', 'W')`,
	).run(owner, `ext-${owner}`)
	db.prepare(`INSERT INTO organization_members (organizationId, userId, role) VALUES (?, ?, 'owner')`).run(
		orgId,
		owner,
	)
	yield* directory.upsertMembership({ userId: owner, organizationId: orgId, deletedAt: null })
	yield* connectDiscordAccount(objects, orgId, owner, GUILDS)
	discordRequests.length = 0

	const rpc = (
		tag: Parameters<typeof callRpc>[2],
		payload: Readonly<Record<string, unknown>>,
		user: string = owner,
	) => callRpc(org, orgId, tag, { organizationId: orgId, ...payload }, user)
	const channel = (yield* ok(
		yield* rpc("channel.create", {
			name: "general",
			icon: null,
			type: "public",
			parentChannelId: null,
			sectionId: null,
		}),
	)) as { data: { id: ChannelId } }

	const app = HttpApiBuilder.layer(HttpApi.make("HazelApp").add(IntegrationResourceGroup)).pipe(
		Layer.provideMerge(HttpIntegrationResourceLive),
		Layer.provideMerge(
			Layer.mergeAll(
				Discord.DiscordApiClient.layer,
				Slack.SlackApiClient.layer,
				GitHub.GitHubApiClient.layer,
			),
		),
		Layer.provideMerge(FetchHttpClient.layer),
		Layer.provideMerge(Layer.succeedContext(objects.directory)),
		Layer.provideMerge(Layer.succeed(ObjectStubs, objects.stubs)),
		Layer.provideMerge(signedIn),
		Layer.provideMerge(
			ConfigProvider.layer(ConfigProvider.fromUnknown({ DISCORD_BOT_TOKEN: "bot-token" })),
		),
		Layer.provideMerge(HttpRouter.layer),
		Layer.provideMerge(Etag.layer),
		Layer.provideMerge(NodeServices.layer),
		Layer.provideMerge(NodeHttpPlatform.layer),
	)
	const { handler, dispose } = HttpRouter.toWebHandler(app as never, { disableLogger: true })
	yield* Effect.addFinalizer(() => Effect.promise(() => dispose()))
	const get = (path: string) =>
		Effect.promise(async () => {
			const response = await handler(
				new Request(`${API}/integrations/resources/${orgId}${path}`, {
					headers: { authorization: `Bearer ${owner}` },
				}),
				Context.empty() as Context.Context<any>,
			)
			return { status: response.status, body: (await response.json()) as any }
		})

	const connect = (externalWorkspaceId: string, user?: string) =>
		rpc(
			"chatSync.connection.create",
			{ provider: "discord", externalWorkspaceId, externalWorkspaceName: "Server" },
			user,
		)
	/** A connection saved for `guildId` before now, whatever the account manages today. */
	const savedConnection = (guildId: string) => {
		const id = crypto.randomUUID()
		db.prepare(
			`INSERT INTO chat_sync_connections (id, organizationId, provider, externalWorkspaceId, status, createdBy)
			 VALUES (?, ?, 'discord', ?, 'active', ?)`,
		).run(id, orgId, guildId, owner)
		return id
	}
	const link = (syncConnectionId: string, guildId: string) =>
		rpc("chatSync.channelLink.create", {
			syncConnectionId,
			hazelChannelId: channel.data.id,
			externalChannelId: `${guildId}9`,
		})
	const migrate = (syncConnectionId: string, guildId: string) =>
		rpc("chatSync.migrate", {
			syncConnectionId,
			channels: [{ externalChannelId: `${guildId}9`, externalChannelName: "general" }],
			history: "none",
		})
	const count = (table: "chat_sync_connections" | "chat_sync_channel_links") =>
		rows<{ n: number }>(org, `SELECT count(*) AS n FROM ${table}`)[0]?.n
	return { db, get, connect, savedConnection, link, migrate, count }
}).pipe(Effect.orDie)

const failureOf = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit)
		? (Option.getOrUndefined(Cause.findErrorOption(exit.cause)) as { _tag: string } | undefined)?._tag
		: "succeeded"

describe("an organization's Discord servers", () => {
	it("are the ones its account owns or manages", () =>
		runScoped(
			Effect.gen(function* () {
				const { get } = yield* makeWorld
				const { status, body } = yield* get("/discord/guilds")
				expect(status).toBe(200)
				expect(body.guilds.map((each: { id: string }) => each.id)).toEqual([
					OWN,
					MANAGED,
					ADMINISTERED,
				])
			}),
		))

	it("list their channels, and no other server's", () =>
		runScoped(
			Effect.gen(function* () {
				const { get } = yield* makeWorld
				for (const id of [OWN, MANAGED, ADMINISTERED]) {
					const { status, body } = yield* get(`/discord/guilds/${id}/channels`)
					expect(status).toBe(200)
					expect(body.channels).toMatchObject([{ id: `${id}9`, guildId: id }])
				}
				discordRequests.length = 0
				for (const id of [JOINED, OTHER]) {
					const { status, body } = yield* get(`/discord/guilds/${id}/channels`)
					expect(status).not.toBe(200)
					expect(body).toMatchObject({ _tag: "IntegrationResourceError", reason: "NotManaged" })
				}
				// The bot was not asked for them.
				expect(new Set(discordRequests)).toEqual(new Set(["/users/@me/guilds"]))
			}),
		))

	it("are the ones a chat sync connection can be for", () =>
		runScoped(
			Effect.gen(function* () {
				const { connect, count } = yield* makeWorld
				for (const id of [JOINED, OTHER])
					expect(failureOf(yield* connect(id))).toBe("ChatSyncWorkspaceNotManagedError")
				expect(count("chat_sync_connections")).toBe(0)
				yield* ok(yield* connect(OWN))
				// One server per Discord connection, so another organization for each of the others.
				for (const id of [MANAGED, ADMINISTERED]) yield* ok(yield* (yield* makeWorld).connect(id))
			}),
		))

	it("are the ones whose channels it links and migrates", () =>
		runScoped(
			Effect.gen(function* () {
				const { savedConnection, link, migrate, count } = yield* makeWorld
				const other = savedConnection(OTHER)
				expect(failureOf(yield* link(other, OTHER))).toBe("ChatSyncWorkspaceNotManagedError")
				expect(failureOf(yield* migrate(other, OTHER))).toBe("ChatSyncWorkspaceNotManagedError")
				expect(count("chat_sync_channel_links")).toBe(0)
				const own = savedConnection(OWN)
				expect(failureOf(yield* link(own, OWN))).toBe("succeeded")
				const managed = savedConnection(MANAGED)
				expect(failureOf(yield* migrate(managed, MANAGED))).toBe("succeeded")
				expect(count("chat_sync_channel_links")).toBe(2)
			}),
		))

	it("are none once the connection is not active", () =>
		runScoped(
			Effect.gen(function* () {
				const { db, get, connect, savedConnection, link } = yield* makeWorld
				const own = savedConnection(OWN)
				db.prepare(`UPDATE integration_connections SET status = 'suspended'`).run()
				expect((yield* get(`/discord/guilds/${OWN}/channels`)).status).not.toBe(200)
				expect(failureOf(yield* connect(OWN))).toBe("ChatSyncIntegrationNotConnectedError")
				expect(failureOf(yield* link(own, OWN))).toBe("ChatSyncIntegrationNotConnectedError")
			}),
		))

	it("are asked for again when Discord is busy", () =>
		runScoped(
			Effect.gen(function* () {
				const { connect } = yield* makeWorld
				guildListFailures.push(429)
				expect(failureOf(yield* connect(OWN))).toBe("succeeded")
			}),
		))

	it.each([
		["down", [503]],
		["unreachable", ["offline" as const]],
		["busy for longer", [429, 429, 429, 429]],
	])(
		"say to try again while Discord is %s, and nothing is saved",
		(_, failures) =>
			runScoped(
				Effect.gen(function* () {
					const { get, connect, savedConnection, link, migrate, count } = yield* makeWorld
					const fails = () => void guildListFailures.push(...failures)
					fails()
					expect(failureOf(yield* connect(OWN))).toBe("ChatSyncProviderUnavailableError")
					expect(count("chat_sync_connections")).toBe(0)
					fails()
					expect((yield* get("/discord/guilds")).body).toMatchObject({
						_tag: "IntegrationResourceError",
						reason: "Unavailable",
					})
					const own = savedConnection(OWN)
					fails()
					expect(failureOf(yield* link(own, OWN))).toBe("ChatSyncProviderUnavailableError")
					fails()
					expect(failureOf(yield* migrate(own, OWN))).toBe("ChatSyncProviderUnavailableError")
					expect(count("chat_sync_channel_links")).toBe(0)
					// Answered again, the same call goes through.
					expect(failureOf(yield* link(own, OWN))).toBe("succeeded")
				}),
			),
		20_000,
	)

	it("are logged by kind and status when Discord does not list them", () => {
		const logged: Array<unknown> = []
		const logger = Logger.make(({ message, cause }) => void logged.push([message, Cause.pretty(cause)]))
		return runScoped(
			Effect.gen(function* () {
				const { connect } = yield* makeWorld
				guildListFailures.push(400)
				yield* connect(OWN)
				const text = JSON.stringify(logged)
				expect(text).toContain(`"error":"DiscordApiError","status":400`)
				expect(text).not.toContain(REFUSAL_TEXT)
			}).pipe(Effect.provide(Logger.layer([logger]))),
		)
	})

	it("need Discord connected again once it refuses the account's token", () =>
		runScoped(
			Effect.gen(function* () {
				const { get, connect } = yield* makeWorld
				guildListFailures.push(401, 401)
				expect(failureOf(yield* connect(OWN))).toBe("ChatSyncIntegrationNotConnectedError")
				expect((yield* get("/discord/guilds")).body._tag).toBe(
					"IntegrationNotConnectedForPreviewError",
				)
			}),
		))

	it("are asked for only for someone who may connect them", () =>
		runScoped(
			Effect.gen(function* () {
				const { connect } = yield* makeWorld
				expect(failureOf(yield* connect(OWN, crypto.randomUUID()))).toBe("UnauthorizedError")
				expect(discordRequests).toEqual([])
			}),
		))
})
