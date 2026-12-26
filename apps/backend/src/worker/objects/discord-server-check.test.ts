/** The record of an org's Discord servers and the count of its links (`org/discord-servers.ts`). */
import type { ExternalChannelId, ExternalMessageId, ExternalUserId } from "@hazel/schema"
import { inspect } from "node:util"
import { Deferred, Effect, Exit, Fiber, Logger, Option, Tracer } from "effect"
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"
import {
	connectDiscordAccount,
	discordRequests,
	guildListFailures,
	ownedGuild,
	REFUSAL_TEXT,
} from "../../services/chat-sync/providers/discord/testing-api"
import { makeChatSyncWorld, ok, rows, runScoped } from "../../services/chat-sync/testing-world"
import { orgTarget } from "./kinds"
import { SPREAD_MS } from "./org/discord-servers"
import type { TestObject } from "./testing"

const SERVER = "111111111111111111"
const OTHER = "555555555555555555"
const CHANNEL = "222222222222222222" as ExternalChannelId

beforeEach(() => {
	discordRequests.length = 0
	guildListFailures.length = 0
	vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-26T12:00:00Z") })
})
afterAll(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

const metaOf = (org: TestObject, key: string) =>
	rows<{ value: string }>(org, `SELECT value FROM _object_meta WHERE key = ?`, key)[0]?.value

/** Every table but the object's own meta, whole. */
const dump = (org: TestObject) =>
	rows<{ name: string }>(
		org,
		`SELECT name FROM sqlite_master WHERE type = 'table' AND name <> '_object_meta' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name`,
	).map(({ name }) => [name, rows(org, `SELECT * FROM "${name}"`)])

/** An org with a linked channel, as one made before servers were recorded; its account in `servers`. */
const makeWorld = (servers: ReadonlyArray<string> = [SERVER]) =>
	Effect.gen(function* () {
		const world = yield* makeChatSyncWorld({
			provider: "discord",
			workspaceId: SERVER,
			externalChannelId: CHANNEL,
		})
		yield* connectDiscordAccount(world.objects, world.orgId, world.owner, servers.map(ownedGuild))
		world.org.storage.db.exec(
			`DELETE FROM _object_meta WHERE key IN ('discordServers', 'discordServerCheck')`,
		)
		discordRequests.length = 0
		const spans: Array<Tracer.NativeSpan> = []
		const logged: Array<unknown> = []
		const tracer = Tracer.make({
			span: (options) => {
				const span = new Tracer.NativeSpan(options)
				spans.push(span)
				return span
			},
		})
		const logger = Logger.make(({ message }) => void logged.push(message))
		const alarm = (org: TestObject = world.org) =>
			org.alarm.pipe(Effect.withTracer(tracer), Effect.provide(Logger.layer([logger])))
		const reports = () =>
			spans
				.filter((span) => span.name === "OrgObject.discordServerCheck")
				.map((span) => ({ parent: span.parent._tag, ...Object.fromEntries(span.attributes) }))
		/** The failed spans' names, attributes, events and causes, as text. */
		const failures = () =>
			spans
				.map(({ name, status, attributes, events }) =>
					status._tag === "Ended" && Exit.isFailure(status.exit)
						? [name, inspect([[...attributes], events, status.exit.cause], { depth: 20 })].join(
								" ",
							)
						: "",
				)
				.join("\n")
		/** The alarm now, which finds when to ask, then the one after every request's time has come. */
		const check = Effect.gen(function* () {
			yield* alarm()
			vi.setSystemTime(Date.now() + SPREAD_MS)
			yield* alarm()
		})
		return { ...world, spans, logged, alarm, reports, failures, check }
	})

const totals = (counts: Readonly<Record<string, number>>) => ({
	parent: "None",
	"discord.links": 1,
	"discord.links_connection_inactive": 0,
	"discord.links_paused": 0,
	"discord.links_confirmed": 0,
	"discord.links_unconfirmed": 0,
	"discord.links_not_connected": 0,
	"discord.links_login_expired": 0,
	"discord.links_no_answer": 0,
	...counts,
})

describe("the servers Discord confirmed", () => {
	it("are recorded when a connection or link to them is made", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeChatSyncWorld({
					provider: "discord",
					workspaceId: SERVER,
					externalChannelId: CHANNEL,
				})
				expect(Object.keys(JSON.parse(metaOf(world.org, "discordServers") ?? "{}"))).toEqual([SERVER])
				yield* world.connectTo(OTHER)
				expect(Object.keys(JSON.parse(metaOf(world.org, "discordServers") ?? "{}"))).toEqual([SERVER])
			}),
		))
})

describe("an unreadable record", () => {
	it("counts as empty, and a link is made as before", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				world.org.storage.db
					.prepare(
						`INSERT INTO _object_meta (key, value) VALUES ('discordServers', 'not a record')`,
					)
					.run()
				world.org.storage.db.exec(
					`UPDATE chat_sync_channel_links SET deletedAt = '2026-12-01 00:00:00.000'`,
				)
				yield* ok(yield* world.linkChannel("222222222222222223" as ExternalChannelId))
				expect(Object.keys(JSON.parse(metaOf(world.org, "discordServers") ?? "{}"))).toEqual([SERVER])
			}),
		))
})

describe("the count of links to Discord servers", () => {
	it("asks once, hours later at most, and changes nothing else", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				yield* world.settle
				const before = dump(world.org)
				yield* world.alarm()
				expect(discordRequests).toEqual([])
				expect(world.reports()).toEqual([])
				yield* world.check
				expect(discordRequests).toEqual(["/users/@me/guilds"])
				expect(world.reports()).toEqual([totals({ "discord.links_confirmed": 1 })])
				expect(Object.keys(JSON.parse(metaOf(world.org, "discordServers") ?? "{}"))).toEqual([SERVER])
				yield* world.check
				expect(discordRequests).toHaveLength(1)
				expect(world.reports()).toHaveLength(1)
				expect(dump(world.org)).toEqual(before)
			}),
		))

	it("counts a link whose server the account does not manage, which keeps syncing", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld([OTHER])
				const before = dump(world.org)
				yield* world.check
				expect(world.reports()).toEqual([totals({ "discord.links_unconfirmed": 1 })])
				expect(metaOf(world.org, "discordServers")).toBeUndefined()
				expect(dump(world.org)).toEqual(before)
				yield* world.inbound({
					provider: "discord",
					externalWorkspaceIds: [SERVER],
					externalChannelId: CHANNEL,
					dedupeKey: "discord:gateway:create:444444444444444441",
					author: {
						externalUserId: "333333333333333333" as ExternalUserId,
						displayName: "Dana Discord",
						avatarUrl: null,
						email: null,
						externalWorkspaceId: SERVER,
					},
					event: {
						_tag: "MessageCreate",
						externalMessageId: "444444444444444441" as ExternalMessageId,
						externalWebhookId: null,
						content: "hello",
						externalReplyToMessageId: null,
						attachments: [],
					},
				})
				expect(yield* world.transcript).toEqual(["Dana Discord: hello"])
			}),
		))

	it.each([429, 500, 401, 400, "offline" as const, "unreadable" as const])(
		"ends without an answer after %s, and does not ask again",
		(failure) =>
			runScoped(
				Effect.gen(function* () {
					const world = yield* makeWorld()
					guildListFailures.push(failure)
					yield* world.check
					yield* world.check
					expect(discordRequests).toHaveLength(1)
					expect(world.reports()).toEqual([totals({ "discord.links_no_answer": 1 })])
					// Neither says a word of Discord's answer.
					expect(JSON.stringify(world.logged)).not.toContain(REFUSAL_TEXT)
					expect(world.failures()).toContain("DiscordApiClient.listGuilds")
					expect(world.failures()).not.toContain(REFUSAL_TEXT)
				}),
			),
	)

	it("asks once its note is kept, and not again after a stop during the request", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				yield* world.alarm()
				vi.setSystemTime(Date.now() + SPREAD_MS)
				guildListFailures.push("pending")
				const [waiting, kept] = [
					yield* Deferred.make<string | undefined>(),
					yield* Deferred.make<void>(),
				]
				Object.assign(world.org.storage, {
					sync: () => {
						Deferred.doneUnsafe(waiting, Exit.succeed(metaOf(world.org, "discordServerCheck")))
						return Effect.runPromise(Deferred.await(kept))
					},
				})
				const alarm = yield* Effect.forkChild(world.alarm())
				const note = yield* Deferred.await(waiting).pipe(Effect.timeoutOption("2 seconds"))
				yield* Effect.sleep("30 millis")
				expect(note).toEqual(Option.some(`{"state":"asking"}`))
				expect(discordRequests).toEqual([])
				yield* Deferred.succeed(kept, undefined)
				yield* Effect.promise(() => vi.waitFor(() => expect(discordRequests).toHaveLength(1)))
				yield* Fiber.interrupt(alarm)
				expect(world.reports()).toEqual([])

				const woken = yield* world.objects.reactivate(orgTarget(world.orgId))
				yield* world.alarm(woken)
				yield* world.alarm(woken)
				expect(discordRequests).toHaveLength(1)
				expect(world.reports()).toEqual([totals({ "discord.links_no_answer": 1 })])
			}),
		))

	it("gives paused links and those of an inactive connection their own total, and leaves out deleted channels", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld([OTHER])
				const { db } = world.org.storage
				const connection = (serverId: string, status: string) => {
					const id = crypto.randomUUID()
					db.prepare(
						`INSERT INTO chat_sync_connections (id, organizationId, provider, externalWorkspaceId, status, createdBy)
						 VALUES (?, ?, 'discord', ?, ?, ?)`,
					).run(id, world.orgId, serverId, status, world.owner)
					return id
				}
				const link = (connectionId: string, isActive: 0 | 1, deletedAt: string | null = null) => {
					const channelId = crypto.randomUUID()
					db.prepare(
						`INSERT INTO channels (id, name, type, organizationId, deletedAt) VALUES (?, 'c', 'public', ?, ?)`,
					).run(channelId, world.orgId, deletedAt)
					db.prepare(
						`INSERT INTO chat_sync_channel_links (id, syncConnectionId, hazelChannelId, externalChannelId, isActive)
						 VALUES (?, ?, ?, ?, ?)`,
					).run(crypto.randomUUID(), connectionId, channelId, crypto.randomUUID(), isActive)
				}
				const paused = connection("600000000000000001", "paused")
				link(paused, 1)
				link(paused, 0)
				link(world.syncConnectionId, 0)
				link(world.syncConnectionId, 1, "2026-12-01 00:00:00.000")
				link(connection(OTHER, "active"), 1)
				yield* world.check
				const [report] = world.reports()
				expect(report).toEqual(
					totals({
						"discord.links": 5,
						"discord.links_connection_inactive": 2,
						"discord.links_paused": 1,
						"discord.links_confirmed": 1,
						"discord.links_unconfirmed": 1,
					}),
				)
			}),
		))

	it("reports links that need no answer without asking", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				world.org.storage.db.exec(`UPDATE chat_sync_channel_links SET isActive = 0`)
				yield* world.check
				expect(discordRequests).toEqual([])
				expect(world.reports()).toEqual([totals({ "discord.links_paused": 1 })])
			}),
		))

	it("leaves a login that has to be renewed as it is", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				world.org.storage.db
					.prepare(`UPDATE integration_tokens SET expiresAt = '2026-12-01 00:00:00.000'`)
					.run()
				const before = dump(world.org)
				yield* world.check
				expect(discordRequests).toEqual([])
				expect(world.reports()).toEqual([totals({ "discord.links_login_expired": 1 })])
				expect(dump(world.org)).toEqual(before)
			}),
		))

	it("asks nothing for an account that is not connected, or without a link", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				world.org.storage.db.exec(`UPDATE integration_connections SET status = 'revoked'`)
				yield* world.check
				expect(world.reports()).toEqual([totals({ "discord.links_not_connected": 1 })])
				const unlinked = yield* makeWorld()
				unlinked.org.storage.db.exec(
					`UPDATE chat_sync_channel_links SET deletedAt = '2026-12-01 00:00:00.000'`,
				)
				yield* unlinked.check
				expect(unlinked.reports()).toEqual([])
				expect(discordRequests).toEqual([])
			}),
		))

	it("puts no server, channel or organization in a span of its own or a log", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				yield* world.check
				const [report] = world.spans.filter((span) => span.name === "OrgObject.discordServerCheck")
				const text = (value: unknown) => JSON.stringify(value)
				const own = world.spans.map((span) => [span.name, ...span.attributes])
				// The statements are among them.
				expect(text(own)).toContain("_object_meta")
				for (const id of [SERVER, CHANNEL]) {
					expect(text(own)).not.toContain(id)
					expect(text(world.logged)).not.toContain(id)
				}
				expect(text([...(report?.attributes ?? [])])).not.toContain(world.orgId)
			}),
		))
})
