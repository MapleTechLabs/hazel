/**
 * The directory path (D1, run in the api Worker) and the `UserObject`, on node SQLite: profile
 * updates fanned out to the user's orgs, bot create/uninstall/install end to end (org member,
 * `channel_bots`, directory rows), invitation accept, notifications in the owner's object, and
 * presence (socket-driven online/offline, projections, status expiry on the alarm).
 */
import { CurrentUser } from "@hazel/domain"
import type { BotId, ChannelId, NotificationId, OrganizationId, UserId } from "@hazel/schema"
import { makeFakeSocket } from "@hazel/sync-do/testing"
import { Cause, Effect, Exit, Fiber, Option, type Scope } from "effect"
import { Hex } from "effect/encoding"
import { describe, expect, it } from "vitest"
import { decodeExit, encodePayload, type HazelRpcTag, rpcFor } from "../../rpc/dispatch"
import { Directory } from "../../services/directory"
import { callObject } from "./calls"
import { channelTarget, orgTarget, userTarget } from "./kinds"
import {
	hashInstallCode,
	OrganizationChannelsCall,
	OrganizationUsersCall,
	RedeemBotInstallGrantCall,
} from "./org/bot-install-grants"
import { ListChannelsCall } from "./org/api-v1"
import { ObjectStubs } from "./protocol"
import { encodeInvokePrincipal } from "./principal"
import { makeOrgSource } from "./sources/org-source"
import { makeTestObjects, type TestObject, type TestObjects } from "./testing"

const uuid = () => crypto.randomUUID()

const userOf = (id: string, email = `${id}@example.com`) =>
	new CurrentUser.Schema({
		id: id as UserId,
		role: "member",
		email,
		isOnboarded: true,
		timezone: null,
		settings: null,
	})

const principalOf = (user: string, email?: string) => ({ user: userOf(user, email), botScopes: null })

/** Call `tag` on `object` as `user`, the way the api Worker forwards it. */
const call = (object: TestObject, objectId: string, tag: HazelRpcTag, payload: unknown, user: string) =>
	Effect.gen(function* () {
		const rpc = yield* rpcFor(tag)
		const response = yield* object.invoke({
			objectId,
			tag,
			payload: yield* encodePayload(rpc, payload),
			principal: yield* encodeInvokePrincipal(principalOf(user)),
		})
		return yield* decodeExit(rpc, structuredClone(response).exit)
	})

const ok = <A>(exit: Exit.Exit<unknown, unknown>): A => {
	if (Exit.isFailure(exit)) throw new Error(Cause.pretty(exit.cause))
	return exit.value as A
}

const errorTag = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit)
		? Option.match(Cause.findErrorOption(exit.cause), {
				onNone: () => "defect",
				onSome: (error) => (error as { _tag?: string })._tag,
			})
		: undefined

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, E>)

interface Seed {
	readonly orgId: OrganizationId
	readonly owner: UserId
	readonly member: UserId
}

/**
 * An org (owner and member) in its object, and the directory's view of it: `users`, `org_index`
 * and `membership_index`.
 */
const seed = (objects: TestObjects) =>
	Effect.gen(function* () {
		const s: Seed = { orgId: uuid() as OrganizationId, owner: uuid() as UserId, member: uuid() as UserId }
		const org = yield* objects.get(orgTarget(s.orgId))
		const db = org.storage.db
		db.prepare(`INSERT INTO organizations (id, name, slug) VALUES (?, 'Acme', 'acme')`).run(s.orgId)
		for (const [id, role] of [
			[s.owner, "owner"],
			[s.member, "member"],
		] as const) {
			db.prepare(
				`INSERT INTO users (id, externalId, email, firstName, lastName) VALUES (?, ?, ?, 'First', 'Last')`,
			).run(id, `ext-${id}`, `${id}@example.com`)
			db.prepare(
				`INSERT INTO organization_members (organizationId, userId, role) VALUES (?, ?, ?)`,
			).run(s.orgId, id, role)
			yield* insertDirectoryUser(objects, id, `${id}@example.com`)
			yield* Effect.provideContext(
				Effect.flatMap(Directory, (d) =>
					d.upsertMembership({ userId: id, organizationId: s.orgId, deletedAt: null }),
				),
				objects.directory,
			)
		}
		yield* Effect.provideContext(
			Effect.flatMap(Directory, (d) =>
				d.upsertOrg({ id: s.orgId, slug: "acme", name: "Acme", deletedAt: null }),
			),
			objects.directory,
		)
		return { seed: s, org }
	}).pipe(Effect.orDie)

const insertDirectoryUser = (objects: TestObjects, id: string, email: string) =>
	objects.directorySql.unsafe(
		`INSERT INTO users (id, "externalId", email, "firstName", "lastName") VALUES ('${id}', 'ext-${id}', '${email}', 'First', 'Last')`,
	)

/** Rows from the directory database. */
const directoryRows = <A>(objects: TestObjects, statement: string) =>
	objects.directorySql.unsafe(statement).pipe(
		Effect.map((rows) => rows as ReadonlyArray<A>),
		Effect.orDie,
	)

const createChannel = (org: TestObject, s: Seed, name: string, type: "public" | "private" = "public") =>
	Effect.map(
		call(
			org,
			s.orgId,
			"channel.create",
			{
				name,
				icon: null,
				type,
				organizationId: s.orgId,
				parentChannelId: null,
				sectionId: null,
			},
			s.owner,
		),
		(exit) => ok<{ data: { id: ChannelId } }>(exit).data.id,
	)

describe("directory path", () => {
	it("user.update writes the directory and projects to each org, returning an org txid", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const { seed: s, org } = yield* seed(objects)
				const exit = yield* objects.invokeDirectory(
					"user.update",
					{ id: s.member, firstName: "Renamed" },
					principalOf(s.member),
				)
				const response = ok<{ data: { firstName: string }; transactionId: string }>(exit)
				expect(response.data.firstName).toBe("Renamed")
				expect(response.transactionId).toMatch(new RegExp(`^org:${s.orgId}:\\d+$`))
				const copy = org.storage.db.prepare(`SELECT firstName FROM users WHERE id = ?`).get(s.member)
				expect(copy).toEqual({ firstName: "Renamed" })

				const other = yield* objects.invokeDirectory(
					"user.update",
					{ id: s.owner, firstName: "Nope" },
					principalOf(s.member),
				)
				expect(errorTag(other)).toBe("UnauthorizedError")
			}),
		))

	it("bot.create, uninstall and installById move the bot user, channel_bots and the directory", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const { seed: s, org } = yield* seed(objects)
				const channelId = yield* createChannel(org, s, "general")
				const channel = yield* objects.get(channelTarget(channelId))

				const created = ok<{
					data: { id: string; userId: string }
					token: string
					transactionId: string
				}>(
					yield* call(
						org,
						s.orgId,
						"bot.create",
						{ name: "Helper", scopes: ["messages:read"], organizationId: s.orgId },
						s.owner,
					),
				)
				const { id: botId, userId: botUserId } = created.data
				expect(created.token).toMatch(/^hzl_bot_/)
				expect(created.transactionId).toMatch(new RegExp(`^org:${s.orgId}:\\d+$`))

				// Directory: the bot (with its token hash), its user, its membership, the count.
				const hash = Hex.encode(
					new Uint8Array(
						yield* Effect.promise(() =>
							crypto.subtle.digest("SHA-256", new TextEncoder().encode(created.token)),
						),
					),
				)
				const bots = yield* directoryRows<{ apiTokenHash: string; installCount: number }>(
					objects,
					`SELECT "apiTokenHash", "installCount" FROM bots WHERE id = '${botId}'`,
				)
				expect(bots).toEqual([{ apiTokenHash: hash, installCount: 1 }])
				expect(
					yield* directoryRows(objects, `SELECT id FROM users WHERE id = '${botUserId}'`),
				).toHaveLength(1)

				// Org: member, installation, a copy without the hash; channel_bots on the channel.
				const member = org.storage.db
					.prepare(`SELECT deletedAt FROM organization_members WHERE userId = ?`)
					.get(botUserId)
				expect(member).toEqual({ deletedAt: null })
				expect(org.storage.db.prepare(`SELECT apiTokenHash FROM bots`).all()).toEqual([
					{ apiTokenHash: "" },
				])
				const channelBots = () =>
					channel.storage.db.prepare(`SELECT botId FROM channel_bots`).all() as Array<{
						botId: string
					}>
				expect(channelBots()).toEqual([{ botId }])

				// A plain member may not install or uninstall.
				const denied = yield* call(
					org,
					s.orgId,
					"bot.uninstall",
					{ botId, organizationId: s.orgId },
					s.member,
				)
				expect(errorTag(denied)).toBe("UnauthorizedError")

				ok(yield* call(org, s.orgId, "bot.uninstall", { botId, organizationId: s.orgId }, s.owner))
				expect(channelBots()).toEqual([])
				expect(org.storage.db.prepare(`SELECT count(*) AS n FROM bots`).get()).toEqual({ n: 0 })
				expect(
					(
						org.storage.db
							.prepare(`SELECT deletedAt FROM organization_members WHERE userId = ?`)
							.get(botUserId) as { deletedAt: string | null }
					).deletedAt,
				).not.toBeNull()
				expect(
					yield* directoryRows(objects, `SELECT "installCount" FROM bots WHERE id = '${botId}'`),
				).toEqual([{ installCount: 0 }])

				ok(yield* call(org, s.orgId, "bot.installById", { botId, organizationId: s.orgId }, s.owner))
				expect(channelBots()).toEqual([{ botId }])
				const again = yield* call(
					org,
					s.orgId,
					"bot.installById",
					{ botId, organizationId: s.orgId },
					s.owner,
				)
				expect(errorTag(again)).toBe("BotAlreadyInstalledError")
				const installed = ok<{ data: Array<{ id: string }> }>(
					yield* call(org, s.orgId, "bot.listInstalled", { organizationId: s.orgId }, s.member),
				)
				expect(installed.data.map((bot) => bot.id)).toEqual([botId])

				// Directory-path edits fan out to the org's copy.
				ok(
					yield* objects.invokeDirectory(
						"bot.update",
						{ id: botId, name: "Helper 2" },
						principalOf(s.owner),
					),
				)
				expect(org.storage.db.prepare(`SELECT name FROM bots`).get()).toEqual({ name: "Helper 2" })
				expect(
					org.storage.db.prepare(`SELECT firstName FROM users WHERE id = ?`).get(botUserId),
				).toEqual({
					firstName: "Helper 2",
				})
				ok(yield* objects.invokeDirectory("bot.delete", { id: botId }, principalOf(s.owner)))
				expect(channelBots()).toEqual([])

				// Without an org there is nothing to install into.
				const none = yield* objects.invokeDirectory("bot.install", { botId }, principalOf(s.owner))
				expect(errorTag(none)).toBe("ActiveOrganizationRequiredError")
			}),
		))

	it("a bot's settings are its creator's; others see the bot without them", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const { seed: s, org } = yield* seed(objects)
				const settings = { webhookUrl: "https://hooks.example.com/1", metadata: { note: "own" } }
				const created = ok<{ data: { id: BotId; webhookUrl: string } }>(
					yield* call(
						org,
						s.orgId,
						"bot.create",
						{
							name: "Helper",
							scopes: ["messages:read"],
							isPublic: true,
							webhookUrl: settings.webhookUrl,
							organizationId: s.orgId,
						},
						s.owner,
					),
				)
				const botId = created.data.id
				expect(created.data.webhookUrl).toBe(settings.webhookUrl)
				const copy = () =>
					org.storage.db
						.prepare(`SELECT webhookUrl, json_extract(metadata, '$') AS metadata FROM bots`)
						.get()
				expect(copy()).toEqual({ webhookUrl: null, metadata: null })
				// A copy from before the org's copies left them out.
				org.storage.db
					.prepare(`UPDATE bots SET webhookUrl = ?, metadata = ?, apiTokenHash = 'hash'`)
					.run(settings.webhookUrl, JSON.stringify(settings.metadata))
				yield* directoryRows(
					objects,
					`UPDATE bots SET metadata = '${JSON.stringify(settings.metadata)}' WHERE id = '${botId}'`,
				)

				const without = [{ id: botId, name: "Helper", webhookUrl: null, metadata: null }]
				const source = makeOrgSource(org.storage.sql)
				for (const person of [s.owner, s.member]) {
					const installed = ok<{ data: ReadonlyArray<object> }>(
						yield* call(org, s.orgId, "bot.listInstalled", { organizationId: s.orgId }, person),
					)
					expect(installed.data).toMatchObject(without)
					const marketplace = ok<{ data: ReadonlyArray<object> }>(
						yield* objects.invokeDirectory(
							"bot.listPublic",
							{ organizationId: s.orgId },
							principalOf(person),
						),
					)
					expect(marketplace.data).toMatchObject(without)
					const synced = yield* org.run(
						source.tables
							.find((table) => table.name === "bots")!
							.load({ userId: person } as never, "all"),
					)
					expect(synced.map(({ row }) => row)).toMatchObject([{ ...without[0], apiTokenHash: "" }])
				}

				const own = ok<{ data: object }>(
					yield* objects.invokeDirectory("bot.get", { id: botId }, principalOf(s.owner)),
				)
				expect(own.data).toMatchObject({ id: botId, ...settings })
				// An edit copies the bot to its orgs again.
				ok(
					yield* objects.invokeDirectory(
						"bot.update",
						{ id: botId, name: "Helper 2" },
						principalOf(s.owner),
					),
				)
				expect(copy()).toEqual({ webhookUrl: null, metadata: null })
			}),
		))

	it("lists an organization's bots to its active members", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const { seed: s, org } = yield* seed(objects)
				const list = (person: UserId) =>
					call(org, s.orgId, "bot.listInstalled", { organizationId: s.orgId }, person)
				expect(ok(yield* list(s.member))).toMatchObject({ data: [] })
				expect(errorTag(yield* list(uuid() as UserId))).toBe("UnauthorizedError")
				org.storage.db
					.prepare(
						`UPDATE organization_members SET deletedAt = '2026-01-01 00:00:00.000' WHERE userId = ?`,
					)
					.run(s.member)
				expect(errorTag(yield* list(s.member))).toBe("UnauthorizedError")
			}),
		))

	it("bot install grants: a registered redirect, an admin's approval, one redemption by that bot", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const home = yield* seed(objects)
				const away = yield* seed(objects)
				const worker = <A, E>(effect: Effect.Effect<A, E, ObjectStubs | Directory>) =>
					effect.pipe(
						Effect.provideService(ObjectStubs, objects.stubs),
						Effect.provideContext(objects.directory),
						Effect.exit,
					)
				const redirectUri = "https://maple.example/oauth/chat/hazel/callback"
				const created = ok<{ data: { id: string; userId: string } }>(
					yield* call(
						home.org,
						home.seed.orgId,
						"bot.create",
						{ name: "Maple", scopes: ["messages:read"], organizationId: home.seed.orgId },
						home.seed.owner,
					),
				)
				const botId = created.data.id
				const request = (uri: string) =>
					objects.invokeDirectory(
						"bot.getInstallRequest",
						{ botId, redirectUri: uri },
						principalOf(away.seed.owner),
					)
				expect(errorTag(yield* request(redirectUri))).toBe("BotInstallRedirectMismatchError")

				ok(
					yield* objects.invokeDirectory(
						"bot.update",
						{ id: botId, installRedirectUris: [redirectUri] },
						principalOf(home.seed.owner),
					),
				)
				expect(ok<{ name: string }>(yield* request(redirectUri)).name).toBe("Maple")
				expect(errorTag(yield* request(`${redirectUri}?x=1`))).toBe("BotInstallRedirectMismatchError")

				const authorize = (user: UserId, uri = redirectUri) =>
					call(
						away.org,
						away.seed.orgId,
						"bot.authorizeInstall",
						{ botId, organizationId: away.seed.orgId, redirectUri: uri },
						user,
					)
				expect(errorTag(yield* authorize(away.seed.member))).toBe("UnauthorizedError")
				expect(errorTag(yield* authorize(away.seed.owner, "https://evil.example/cb"))).toBe(
					"BotInstallRedirectMismatchError",
				)
				const { code } = ok<{ code: string }>(yield* authorize(away.seed.owner))
				expect(code.startsWith(`${away.seed.orgId}.`)).toBe(true)
				expect(away.org.storage.db.prepare(`SELECT botId FROM bot_installations`).all()).toEqual([
					{ botId },
				])
				// Approving again while installed mints another grant rather than failing.
				const second = ok<{ code: string }>(yield* authorize(away.seed.owner)).code
				expect(second).not.toBe(code)

				const redeem = (input: { code: string; botId?: string; redirectUri?: string }) =>
					Effect.flatMap(hashInstallCode(input.code), (codeHash) =>
						worker(
							callObject(RedeemBotInstallGrantCall, orgTarget(away.seed.orgId), {
								botId: (input.botId ?? botId) as never,
								codeHash,
								redirectUri: input.redirectUri ?? redirectUri,
							}),
						),
					)
				expect(errorTag(yield* redeem({ code, botId: uuid() }))).toBe("BotInstallGrantInvalidError")
				expect(errorTag(yield* redeem({ code, redirectUri: `${redirectUri}/x` }))).toBe(
					"BotInstallGrantInvalidError",
				)
				expect(ok(yield* redeem({ code }))).toEqual({
					organizationId: away.seed.orgId,
					organizationName: "Acme",
					installedBy: away.seed.owner,
				})
				expect(errorTag(yield* redeem({ code }))).toBe("BotInstallGrantInvalidError")
				// An expired grant is refused.
				away.org.storage.db
					.prepare(`UPDATE bot_install_grants SET expiresAt = '2000-01-01 00:00:00.000'`)
					.run()
				expect(errorTag(yield* redeem({ code: second }))).toBe("BotInstallGrantInvalidError")

				// The bot reads the org's people by id; another org it is not in refuses.
				const users = ok<ReadonlyArray<{ id: string; isBot: boolean; displayName: string }>>(
					yield* worker(
						callObject(OrganizationUsersCall, orgTarget(away.seed.orgId), {
							botId: botId as never,
							botUserId: created.data.userId as UserId,
							ids: [away.seed.owner, created.data.userId as UserId, uuid() as UserId],
						}),
					),
				)
				expect(users.map((user) => [user.id, user.isBot]).sort()).toEqual(
					[
						[away.seed.owner, false],
						[created.data.userId, true],
					].sort(),
				)
				const stranger = yield* seed(objects)
				const refused = yield* worker(
					callObject(OrganizationUsersCall, orgTarget(stranger.seed.orgId), {
						botId: botId as never,
						botUserId: created.data.userId as UserId,
						ids: [stranger.seed.owner],
					}),
				)
				expect(errorTag(refused)).toBe("BotNotInstalledError")
			}),
		))

	it("an install through a regional callback publishes to its region, refuses another region, and a reinstall follows the new install", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const home = yield* seed(objects)
				const away = yield* seed(objects)
				const redirectUri = "https://maple.example/oauth/chat/hazel/callback"
				const euRedirectUri = "https://eu.maple.example/oauth/chat/hazel/callback?hazel_region=eu"
				const created = ok<{ data: { id: string } }>(
					yield* call(
						home.org,
						home.seed.orgId,
						"bot.create",
						{ name: "Maple", scopes: ["messages:read"], organizationId: home.seed.orgId },
						home.seed.owner,
					),
				)
				const botId = created.data.id
				ok(
					yield* objects.invokeDirectory(
						"bot.update",
						{ id: botId, installRedirectUris: [redirectUri, euRedirectUri] },
						principalOf(home.seed.owner),
					),
				)
				const authorize = (uri: string) =>
					call(
						away.org,
						away.seed.orgId,
						"bot.authorizeInstall",
						{ botId, organizationId: away.seed.orgId, redirectUri: uri },
						away.seed.owner,
					)
				const installations = () =>
					away.org.storage.db.prepare(`SELECT id, region FROM bot_installations`).all() as Array<{
						id: string
						region: string | null
					}>

				// The bot's events in this org, by the region session they were published to.
				const regionsOfChannelCreates = () =>
					objects.published
						.filter(
							(entry) => entry.botId === botId && entry.envelope.eventType === "channel.create",
						)
						.map((entry) => entry.region)

				ok(yield* authorize(euRedirectUri))
				expect(installations().map((row) => row.region)).toEqual(["eu"])
				const incidents = yield* createChannel(away.org, away.seed, "incidents")
				// Every event of a regional install goes to its region's session, from the first one.
				expect(regionsOfChannelCreates()).toEqual(["eu"])
				// The channel learns the bot with its region, so its messages go there too.
				const channel = yield* objects.get(channelTarget(incidents))
				expect(channel.storage.db.prepare(`SELECT botId, region FROM channel_bots`).all()).toEqual([
					{ botId, region: "eu" },
				])
				ok(
					yield* call(
						channel,
						incidents,
						"message.create",
						{
							channelId: incidents,
							content: "checkout is slow",
							embeds: null,
							replyToMessageId: null,
							threadChannelId: null,
							authorId: away.seed.owner,
							deletedAt: null,
						},
						away.seed.owner,
					),
				)
				expect(
					objects.published
						.filter((entry) => entry.envelope.eventType === "message.create")
						.map((entry) => [entry.botId, entry.region]),
				).toEqual([[botId, "eu"]])

				// Approving again from the same region mints another grant; another region is refused,
				// and a link that edits the region no longer matches a registered callback.
				ok(yield* authorize(euRedirectUri))
				expect(errorTag(yield* authorize(redirectUri))).toBe("BotInstallRegionConflictError")
				expect(errorTag(yield* authorize(`${redirectUri}?hazel_region=us-west`))).toBe(
					"BotInstallRedirectMismatchError",
				)

				// Removed, then installed from the default region: its events follow the new install.
				ok(
					yield* call(
						away.org,
						away.seed.orgId,
						"bot.uninstall",
						{ botId, organizationId: away.seed.orgId },
						away.seed.owner,
					),
				)
				ok(yield* authorize(redirectUri))
				expect(installations().map((row) => row.region)).toEqual([null])
				yield* createChannel(away.org, away.seed, "alerts")
				expect(regionsOfChannelCreates()).toEqual(["eu", null])
			}),
		))

	it("a bot lists the channels it can post in: public ones, and private ones it is in", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const { seed: s, org } = yield* seed(objects)
				const created = ok<{ data: { id: string; userId: string } }>(
					yield* call(
						org,
						s.orgId,
						"bot.create",
						{ name: "Maple", scopes: ["channels:read"], organizationId: s.orgId },
						s.owner,
					),
				)
				const botId = created.data.id as BotId
				const botUserId = created.data.userId as UserId
				const general = yield* createChannel(org, s, "general")
				// The bot is added to one private channel; the update recomputes its access.
				const incidents = yield* createChannel(org, s, "incidents", "private")
				org.storage.db
					.prepare(`INSERT INTO channel_members (channelId, userId) VALUES (?, ?)`)
					.run(incidents, botUserId)
				ok(yield* call(org, s.orgId, "channel.update", { id: incidents, name: "incidents" }, s.owner))
				yield* createChannel(org, s, "leadership", "private")
				const gone = yield* createChannel(org, s, "archive")
				ok(yield* call(org, s.orgId, "channel.delete", { id: gone }, s.owner))

				const list = (orgId: OrganizationId) =>
					callObject(OrganizationChannelsCall, orgTarget(orgId), { botId, botUserId }).pipe(
						Effect.provideService(ObjectStubs, objects.stubs),
						Effect.provideContext(objects.directory),
						Effect.exit,
					)
				expect(ok(yield* list(s.orgId))).toEqual([
					{ id: general, name: "general", private: false },
					{ id: incidents, name: "incidents", private: true },
				])

				// An org the bot is not installed in refuses.
				const stranger = yield* seed(objects)
				expect(errorTag(yield* list(stranger.seed.orgId))).toBe("BotNotInstalledError")

				// So does a deleted org, whose member and access rows are left behind.
				org.storage.db
					.prepare(`UPDATE organizations SET deletedAt = '2026-10-31 00:00:00.000' WHERE id = ?`)
					.run(s.orgId)
				expect(errorTag(yield* list(s.orgId))).toBe("BotNotInstalledError")
			}),
		))

	it("org.listChannels lists the channels the app shows", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const { seed: s, org } = yield* seed(objects)
				const general = yield* createChannel(org, s, "general")
				const leadership = yield* createChannel(org, s, "leadership", "private")

				const list = (userId: UserId) =>
					callObject(ListChannelsCall, orgTarget(s.orgId), { userId }).pipe(
						Effect.provideService(ObjectStubs, objects.stubs),
						Effect.provideContext(objects.directory),
						Effect.exit,
					)
				const idsFor = (userId: UserId) =>
					Effect.map(list(userId), (exit) =>
						ok<ReadonlyArray<{ id: ChannelId }>>(exit)
							.map((channel) => channel.id)
							.sort(),
					)
				expect(yield* idsFor(s.owner)).toEqual([general, leadership].sort())
				expect(yield* idsFor(s.member)).toEqual([general])

				// Added to the channel they see it, removed again they do not; the update recomputes access.
				const recompute = call(
					org,
					s.orgId,
					"channel.update",
					{ id: leadership, name: "leadership" },
					s.owner,
				)
				org.storage.db
					.prepare(`INSERT INTO channel_members (channelId, userId) VALUES (?, ?)`)
					.run(leadership, s.member)
				ok(yield* recompute)
				expect(yield* idsFor(s.member)).toEqual([general, leadership].sort())
				org.storage.db
					.prepare(
						`UPDATE channel_members SET deletedAt = '2026-10-31 00:00:00.000' WHERE channelId = ? AND userId = ?`,
					)
					.run(leadership, s.member)
				ok(yield* recompute)
				expect(yield* idsFor(s.member)).toEqual([general])

				expect(errorTag(yield* list(uuid() as UserId))).toBe("UnauthorizedError")
			}),
		))

	it("invitation.accept joins the org and #general, and only once", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const { seed: s, org } = yield* seed(objects)
				const general = yield* createChannel(org, s, "general")
				const invitee = uuid() as UserId
				yield* insertDirectoryUser(objects, invitee, "invitee@example.com").pipe(Effect.orDie)

				// Created in the org object: members are skipped, the row lands in D1.
				const created = ok<{ invited: Array<{ email: string }>; skipped: Array<{ email: string }> }>(
					yield* call(
						org,
						s.orgId,
						"invitation.create",
						{
							organizationId: s.orgId,
							emails: ["other@example.com", `${s.member}@example.com`],
							role: "member",
						},
						s.owner,
					),
				)
				expect(created.invited.map((i) => i.email)).toEqual(["other@example.com"])
				expect(created.skipped.map((i) => i.email)).toEqual([`${s.member}@example.com`])
				const listed = ok<Array<{ id: string }>>(
					yield* call(org, s.orgId, "invitation.list", { organizationId: s.orgId }, s.owner),
				)
				expect(listed).toHaveLength(1)
				// Revoke routes by the D1 row's org; it runs in the org for the admin check.
				ok(yield* call(org, s.orgId, "invitation.revoke", { id: listed[0]!.id }, s.owner))
				expect(
					yield* directoryRows(
						objects,
						`SELECT status FROM organization_invitations WHERE id = '${listed[0]!.id}'`,
					),
				).toEqual([{ status: "revoked" }])

				// A known token for the invitee.
				const token = "invite-token"
				const hash = Hex.encode(
					new Uint8Array(
						yield* Effect.promise(() =>
							crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
						),
					),
				)
				yield* objects.directorySql
					.unsafe(
						`INSERT INTO organization_invitations (id, "organizationId", email, role, "tokenHash", "invitedBy", "expiresAt")
						VALUES ('${uuid()}', '${s.orgId}', 'invitee@example.com', 'admin', '${hash}', '${s.owner}', '${new Date(Date.now() + 60_000).toISOString()}')`,
					)
					.pipe(Effect.orDie)

				const preview = ok<{ organizationName: string; status: string }>(
					yield* objects.invokeDirectory("invitation.preview", { token }, principalOf(s.member)),
				)
				expect(preview).toMatchObject({ organizationName: "Acme", status: "Pending" })

				const mismatch = yield* objects.invokeDirectory(
					"invitation.accept",
					{ token },
					principalOf(s.member),
				)
				expect(errorTag(mismatch)).toBe("InvitationEmailMismatchError")

				const accepted = ok<{ organizationId: string; slug: string }>(
					yield* objects.invokeDirectory(
						"invitation.accept",
						{ token },
						principalOf(invitee, "invitee@example.com"),
					),
				)
				expect(accepted).toMatchObject({ organizationId: s.orgId, slug: "acme" })
				expect(
					org.storage.db
						.prepare(`SELECT role FROM organization_members WHERE userId = ?`)
						.get(invitee),
				).toEqual({ role: "admin" })
				expect(
					org.storage.db
						.prepare(
							`SELECT count(*) AS n FROM channel_members WHERE userId = ? AND channelId = ?`,
						)
						.get(invitee, general),
				).toEqual({ n: 1 })
				expect(org.storage.db.prepare(`SELECT email FROM users WHERE id = ?`).get(invitee)).toEqual({
					email: "invitee@example.com",
				})
				expect(
					yield* directoryRows(
						objects,
						`SELECT "deletedAt" FROM membership_index WHERE "userId" = '${invitee}'`,
					),
				).toEqual([{ deletedAt: null }])
				const user = yield* objects.get(userTarget(invitee))
				expect(
					user.storage.db.prepare(`SELECT organizationId FROM user_organizations`).all(),
				).toEqual([{ organizationId: s.orgId }])
				const channel = yield* objects.get(channelTarget(general))
				expect(
					channel.storage.db
						.prepare(`SELECT role FROM channel_viewers WHERE userId = ?`)
						.get(invitee),
				).toEqual({ role: "admin" })

				const again = yield* objects.invokeDirectory(
					"invitation.accept",
					{ token },
					principalOf(invitee, "invitee@example.com"),
				)
				expect(errorTag(again)).toBe("InvitationUnavailableError")
			}),
		))
})

describe("how a bot becomes a member", () => {
	/** An org with a public link and `#general`, and a bot of another org that is not installed in it. */
	const makeWorld = Effect.gen(function* () {
		const objects = yield* makeTestObjects
		const home = yield* seed(objects)
		const { seed: s, org } = yield* seed(objects)
		yield* createChannel(org, s, "general")
		const slug = `public-${s.orgId}`
		org.storage.db.prepare(`UPDATE organizations SET slug = ?, isPublic = 1`).run(slug)
		yield* Effect.flatMap(Directory, (directory) =>
			directory.upsertOrg({ id: s.orgId, slug, name: "Acme", isPublic: true, deletedAt: null }),
		).pipe(Effect.provideContext(objects.directory), Effect.orDie)
		const created = ok<{ data: { id: BotId; userId: UserId } }>(
			yield* call(
				home.org,
				home.seed.orgId,
				"bot.create",
				{
					name: "Helper",
					scopes: ["organizations:write"],
					organizationId: home.seed.orgId,
					isPublic: true,
				},
				home.seed.owner,
			),
		)
		const bot = created.data
		/** `userId`'s membership in the org and in the directory's index. */
		const membershipOf = (userId: UserId) =>
			Effect.map(
				directoryRows<{ deletedAt: string | null }>(
					objects,
					`SELECT "deletedAt" FROM membership_index WHERE "userId" = '${userId}' AND "organizationId" = '${s.orgId}'`,
				),
				(indexed) => ({
					member: org.storage.db
						.prepare(
							`SELECT count(*) AS n FROM organization_members WHERE userId = ? AND deletedAt IS NULL`,
						)
						.get(userId),
					indexed: indexed.filter((row) => row.deletedAt === null).length,
				}),
			)
		const join = (userId: UserId) =>
			objects.invokeDirectory("organization.joinViaPublicInvite", { slug }, principalOf(userId))
		const install = (tag: "bot.installById" | "bot.uninstall") =>
			call(org, s.orgId, tag, { botId: bot.id, organizationId: s.orgId }, s.owner)
		return { objects, seed: s, org, bot, join, install, membershipOf }
	})
	const OUT = { member: { n: 0 }, indexed: 0 }
	const IN = { member: { n: 1 }, indexed: 1 }

	it("an install adds it, the public link is for people", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, bot, join, install, membershipOf } = yield* makeWorld

				expect(errorTag(yield* join(bot.userId))).toBe("UnauthorizedError")
				expect(yield* membershipOf(bot.userId)).toEqual(OUT)
				expect(org.storage.db.prepare(`SELECT id FROM users WHERE id = ?`).get(bot.userId)).toBe(
					undefined,
				)

				ok(yield* install("bot.installById"))
				expect(yield* membershipOf(bot.userId)).toEqual(IN)
				expect(errorTag(yield* join(bot.userId))).toBe("AlreadyMemberError")

				// Uninstalled, its former membership does not come back by the link; an install brings it.
				ok(yield* install("bot.uninstall"))
				expect(errorTag(yield* join(bot.userId))).toBe("UnauthorizedError")
				expect(yield* membershipOf(bot.userId)).toEqual(OUT)
				ok(yield* install("bot.installById"))
				expect(yield* membershipOf(bot.userId)).toEqual(IN)

				const person = uuid() as UserId
				yield* insertDirectoryUser(objects, person, `${person}@example.com`).pipe(Effect.orDie)
				ok(yield* join(person))
				expect(yield* membershipOf(person)).toEqual(IN)
			}),
		))

	it("an email invitation is for people, and stays open", () =>
		run(
			Effect.gen(function* () {
				const { objects, seed: s, bot, membershipOf } = yield* makeWorld
				const token = "invite-token-for-a-bot"
				const hash = Hex.encode(
					new Uint8Array(
						yield* Effect.promise(() =>
							crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
						),
					),
				)
				yield* objects.directorySql
					.unsafe(
						`INSERT INTO organization_invitations (id, "organizationId", email, role, "tokenHash", "invitedBy", "expiresAt")
						VALUES ('${uuid()}', '${s.orgId}', 'helper@example.com', 'admin', '${hash}', '${s.owner}', '${new Date(Date.now() + 60_000).toISOString()}')`,
					)
					.pipe(Effect.orDie)
				const accepted = yield* objects.invokeDirectory(
					"invitation.accept",
					{ token },
					principalOf(bot.userId, "helper@example.com"),
				)
				expect(errorTag(accepted)).toBe("UnauthorizedError")
				expect(yield* membershipOf(bot.userId)).toEqual(OUT)
				expect(yield* directoryRows(objects, `SELECT status FROM organization_invitations`)).toEqual([
					{ status: "pending" },
				])
			}),
		))
})

describe("invitation.accept racing a revoke", () => {
	/** A pending invitation for `email` with a known token; returns its id and token. */
	const invite = (objects: TestObjects, s: Seed, email: string) =>
		Effect.gen(function* () {
			const id = uuid()
			const token = `invite-token-${id}`
			const hash = Hex.encode(
				new Uint8Array(
					yield* Effect.promise(() =>
						crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
					),
				),
			)
			yield* objects.directorySql
				.unsafe(
					`INSERT INTO organization_invitations (id, "organizationId", email, role, "tokenHash", "invitedBy", "expiresAt")
					VALUES ('${id}', '${s.orgId}', '${email}', 'member', '${hash}', '${s.owner}', '${new Date(Date.now() + 60_000).toISOString()}')`,
				)
				.pipe(Effect.orDie)
			return { id, token }
		})

	const statusOf = (objects: TestObjects, id: string) =>
		Effect.map(
			directoryRows<{ status: string }>(
				objects,
				`SELECT status FROM organization_invitations WHERE id = '${id}'`,
			),
			(rows) => rows[0]?.status,
		)

	const isMember = (org: TestObject, userId: UserId) =>
		org.storage.db
			.prepare(`SELECT count(*) AS n FROM organization_members WHERE userId = ? AND deletedAt IS NULL`)
			.get(userId)

	it("a revoke while the invitee joins finds it claimed: they join and it ends accepted", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const { seed: s, org } = yield* seed(objects)
				const invitee = uuid() as UserId
				yield* insertDirectoryUser(objects, invitee, "invitee@example.com").pipe(Effect.orDie)
				const { id, token } = yield* invite(objects, s, "invitee@example.com")

				// The join is in flight (the org is slow) when an admin revokes.
				const slow = objects.hold(orgTarget(s.orgId))
				const accept = yield* Effect.forkChild(
					objects.invokeDirectory(
						"invitation.accept",
						{ token },
						principalOf(invitee, "invitee@example.com"),
					),
				)
				yield* slow.reached
				expect(yield* statusOf(objects, id)).toBe("accepting")
				// Refused (not silently ignored): the admin learns it is being accepted.
				expect(errorTag(yield* call(org, s.orgId, "invitation.revoke", { id }, s.owner))).toBe(
					"InvitationUnavailableError",
				)
				expect(yield* statusOf(objects, id)).toBe("accepting")

				yield* slow.release
				ok(yield* Fiber.join(accept))
				expect(yield* statusOf(objects, id)).toBe("accepted")
				expect(isMember(org, invitee)).toEqual({ n: 1 })
			}),
		))

	it("a join that fails hands the claim back: pending again, and a retry joins", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const { seed: s, org } = yield* seed(objects)
				const invitee = uuid() as UserId
				yield* insertDirectoryUser(objects, invitee, "invitee@example.com").pipe(Effect.orDie)
				const { id, token } = yield* invite(objects, s, "invitee@example.com")
				const accept = objects.invokeDirectory(
					"invitation.accept",
					{ token },
					principalOf(invitee, "invitee@example.com"),
				)

				objects.setUnreachable(orgTarget(s.orgId), true)
				expect(errorTag(yield* accept)).toBe("InternalServerError")
				expect(yield* statusOf(objects, id)).toBe("pending")
				expect(isMember(org, invitee)).toEqual({ n: 0 })

				objects.setUnreachable(orgTarget(s.orgId), false)
				ok(yield* accept)
				expect(yield* statusOf(objects, id)).toBe("accepted")
				expect(isMember(org, invitee)).toEqual({ n: 1 })
			}),
		))

	it("a claim left by a join that never settled is the invitee's to retry, and nobody else's", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const { seed: s, org } = yield* seed(objects)
				const invitee = uuid() as UserId
				yield* insertDirectoryUser(objects, invitee, "invitee@example.com").pipe(Effect.orDie)
				const { id, token } = yield* invite(objects, s, "invitee@example.com")
				// The Worker died mid-join: claimed, never settled.
				yield* objects.directorySql
					.unsafe(
						`UPDATE organization_invitations SET status = 'accepting', "acceptedBy" = '${invitee}' WHERE id = '${id}'`,
					)
					.pipe(Effect.orDie)
				// Not revocable meanwhile.
				// Refused (not silently ignored): the admin learns it is being accepted.
				expect(errorTag(yield* call(org, s.orgId, "invitation.revoke", { id }, s.owner))).toBe(
					"InvitationUnavailableError",
				)
				expect(yield* statusOf(objects, id)).toBe("accepting")

				ok(
					yield* objects.invokeDirectory(
						"invitation.accept",
						{ token },
						principalOf(invitee, "invitee@example.com"),
					),
				)
				expect(yield* statusOf(objects, id)).toBe("accepted")
				expect(isMember(org, invitee)).toEqual({ n: 1 })
			}),
		))
})

describe("customers.organizations", () => {
	it("lists the caller's live organizations by name, nothing deleted or left", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const [me, other] = [uuid(), uuid()]
				const [beta, acme, gone, left, foreign] = [
					uuid(),
					uuid(),
					uuid(),
					uuid(),
					uuid(),
				] as Array<OrganizationId>
				yield* Effect.flatMap(Directory, (directory) =>
					Effect.all([
						directory.upsertOrg({ id: beta, name: "Beta", slug: "beta", deletedAt: null }),
						directory.upsertOrg({ id: acme, name: "Acme", slug: null, deletedAt: null }),
						directory.upsertOrg({ id: gone, name: "Gone", slug: "gone", deletedAt: new Date() }),
						directory.upsertOrg({ id: left, name: "Left", slug: "left", deletedAt: null }),
						directory.upsertOrg({
							id: foreign,
							name: "Foreign",
							slug: "foreign",
							deletedAt: null,
						}),
						directory.upsertMembership({
							userId: me as UserId,
							organizationId: beta,
							deletedAt: null,
						}),
						directory.upsertMembership({
							userId: me as UserId,
							organizationId: acme,
							deletedAt: null,
						}),
						directory.upsertMembership({
							userId: me as UserId,
							organizationId: gone,
							deletedAt: null,
						}),
						directory.upsertMembership({
							userId: me as UserId,
							organizationId: left,
							deletedAt: new Date(),
						}),
						directory.upsertMembership({
							userId: other as UserId,
							organizationId: foreign,
							deletedAt: null,
						}),
					]),
				).pipe(Effect.provideContext(objects.directory))

				const exit = yield* objects.invokeDirectory("customers.organizations", {}, principalOf(me))
				expect(ok<{ organizations: unknown }>(exit).organizations).toEqual([
					{ id: acme, name: "Acme", slug: null },
					{ id: beta, name: "Beta", slug: "beta" },
				])
			}),
		))
})

describe("UserObject", () => {
	it("notifications are the owner's: update, deleteByMessageIds, others refused", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const owner = uuid() as UserId
				const user = yield* objects.get(userTarget(owner))
				const id = uuid() as NotificationId
				const messageId = uuid()
				user.storage.db
					.prepare(
						`INSERT INTO notifications (id, memberId, resourceId, resourceType) VALUES (?, ?, ?, 'message')`,
					)
					.run(id, uuid(), messageId)

				const read = ok<{ data: { readAt: unknown }; transactionId: string }>(
					yield* call(user, owner, "notification.update", { id, readAt: new Date() }, owner),
				)
				expect(read.data.readAt).not.toBeNull()
				expect(read.transactionId).toMatch(new RegExp(`^user:${owner}:\\d+$`))

				const stranger = yield* call(user, owner, "notification.update", { id, readAt: null }, uuid())
				expect(errorTag(stranger)).toBe("UnauthorizedError")

				const created = ok<{ data: { memberId: string } }>(
					yield* call(
						user,
						owner,
						"notification.create",
						{
							memberId: uuid(),
							targetedResourceId: null,
							targetedResourceType: null,
							resourceId: uuid(),
							resourceType: "message",
							readAt: null,
						},
						owner,
					),
				)
				expect(created.data.memberId).toBeDefined()

				const deleted = ok<{ deletedCount: number }>(
					yield* call(
						user,
						owner,
						"notification.deleteByMessageIds",
						{ messageIds: [messageId], channelId: uuid() },
						owner,
					),
				)
				expect(deleted.deletedCount).toBe(1)
			}),
		))

	it("presence: a socket marks the user online in their orgs, the last close offline, status expires", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const { seed: s, org } = yield* seed(objects)
				const user = yield* objects.get(userTarget(s.member))
				// The org told the user's object about the membership (as `publishMembership` does).
				const joined = yield* user.applyEffect({
					objectId: s.member,
					kind: "user.setOrganization",
					payload: { organizationId: s.orgId, deletedAt: null },
					key: uuid(),
					sender: { kind: "org", id: s.orgId },
				})
				expect(joined._tag).toBe("Applied")

				const orgStatus = () =>
					org.storage.db
						.prepare(`SELECT status, statusEmoji FROM user_presence_status WHERE userId = ?`)
						.get(s.member) as { status: string; statusEmoji: string | null } | undefined

				const first = makeFakeSocket()
				const second = makeFakeSocket()
				expect(yield* user.adopt(first, { userId: s.member, expiresAt: null })).toBe("accepted")
				expect(yield* user.adopt(second, { userId: s.member, expiresAt: null })).toBe("accepted")
				// The projection is delivered after the upgrade answers, not before.
				for (let i = 0; i < 100 && orgStatus()?.status !== "online"; i++) {
					yield* Effect.sleep("5 millis")
				}
				expect(orgStatus()?.status).toBe("online")

				// Someone else's socket is refused and changes nothing.
				expect(yield* user.adopt(makeFakeSocket(), { userId: s.owner, expiresAt: null })).toBe(
					"forbidden",
				)

				first.close(1000, "bye")
				yield* user.onClose(first)
				expect(orgStatus()?.status).toBe("online")
				second.close(1000, "bye")
				yield* user.onClose(second)
				expect(orgStatus()?.status).toBe("offline")

				// A custom status set while offline shows (offline); one already expired never does.
				const updated = ok<{ transactionId: string }>(
					yield* call(
						user,
						s.member,
						"userPresenceStatus.update",
						{ status: "busy", statusEmoji: "🎧", statusExpiresAt: new Date(Date.now() + 60_000) },
						s.member,
					),
				)
				expect(updated.transactionId).toMatch(new RegExp(`^user:${s.member}:\\d+$`))
				expect(orgStatus()).toEqual({ status: "offline", statusEmoji: "🎧" })
				// The expiry arms the alarm (the simulation covers it running, `user/presence-sim.test.ts`).
				expect(user.storage.alarm()).not.toBeNull()
				ok(
					yield* call(
						user,
						s.member,
						"userPresenceStatus.update",
						{ statusEmoji: "🎧", statusExpiresAt: new Date(Date.now() - 1_000) },
						s.member,
					),
				)
				expect(orgStatus()?.statusEmoji).toBeNull()

				// Another user's presence RPC in this object is refused.
				const foreign = yield* call(user, s.member, "userPresenceStatus.clearStatus", {}, s.owner)
				expect(errorTag(foreign)).toBe("UnauthorizedError")
			}),
		))
})
