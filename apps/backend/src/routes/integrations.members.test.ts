/**
 * Who may connect and disconnect integrations, through the real routes on node SQLite
 * (`makeTestObjects`): the organization's own are its admins' and owners', a personal one is any
 * member's.
 */
import { NodeHttpPlatform, NodeServices } from "@effect/platform-node"
import { CurrentUser } from "@hazel/domain"
import { IntegrationGroup } from "@hazel/domain/http"
import type { OrganizationId, UserId } from "@hazel/schema"
import { Context, Effect, Layer, Redacted, type Scope } from "effect"
import { Etag, HttpRouter } from "effect/http"
import { HttpApi, HttpApiBuilder } from "effect/http-api"
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ChatSyncInstallations } from "../services/chat-sync/chat-sync-installations"
import { Directory } from "../services/directory"
import { OAuthProviderRegistry } from "../services/oauth"
import { callObject } from "../worker/objects/calls"
import { orgTarget } from "../worker/objects/kinds"
import { ConnectIntegrationCall } from "../worker/objects/org/integrations"
import { ObjectStubs } from "../worker/objects/protocol"
import { makeTestObjects } from "../worker/objects/testing"
import { HttpIntegrationLive } from "./integrations.http"

const uuid = () => crypto.randomUUID()
/** As SQLite stores a date. */
const sqlDate = (date: Date) => date.toISOString().replace("T", " ").replace("Z", "")

/** The requests the provider received. Its client uses the global `fetch`: none leaves the test. */
const provider: Array<string> = []
vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
	provider.push(input instanceof Request ? input.url : String(input))
	onAsked()
	return Response.json({ space: { id: "s1", name: "Docs" } })
})
/** Runs while the provider answers. */
let onAsked: () => void = () => {}
beforeEach(() => {
	provider.length = 0
	onAsked = () => {}
})
afterAll(() => {
	vi.unstubAllGlobals()
})

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, E>)

/** An organization, and the integration routes; the bearer credential is the caller's user id. */
const makeWorld = Effect.gen(function* () {
	const objects = yield* makeTestObjects
	const orgId = uuid() as OrganizationId
	const org = yield* objects.get(orgTarget(orgId))
	org.storage.db.prepare(`INSERT INTO organizations (id, name, slug) VALUES (?, 'Acme', 'acme')`).run(orgId)
	const directory = Context.get(objects.directory, Directory)

	const person = (role: "owner" | "admin" | "member", deletedAt: Date | null = null) =>
		Effect.gen(function* () {
			const userId = uuid() as UserId
			org.storage.db
				.prepare(
					`INSERT INTO organization_members (id, organizationId, userId, role, deletedAt) VALUES (?, ?, ?, ?, ?)`,
				)
				.run(uuid(), orgId, userId, role, deletedAt === null ? null : sqlDate(deletedAt))
			yield* directory.upsertMembership({ userId, organizationId: orgId, deletedAt })
			return userId
		})

	const routes = HttpIntegrationLive.pipe(
		Layer.provideMerge(Layer.succeedContext(objects.directory)),
		Layer.provideMerge(Layer.succeed(ObjectStubs, objects.stubs)),
		// Only the OAuth endpoints reach these two.
		Layer.provideMerge(Layer.succeed(OAuthProviderRegistry, {} as never)),
		Layer.provideMerge(Layer.succeed(ChatSyncInstallations, {} as never)),
		Layer.provideMerge(
			Layer.succeed(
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
			),
		),
	)
	const app = HttpApiBuilder.layer(HttpApi.make("HazelApp").add(IntegrationGroup)).pipe(
		Layer.provideMerge(routes),
		Layer.provideMerge(HttpRouter.layer),
		Layer.provideMerge(Etag.layer),
		Layer.provideMerge(NodeServices.layer),
		Layer.provideMerge(NodeHttpPlatform.layer),
	)
	const { handler, dispose } = HttpRouter.toWebHandler(app as never, { disableLogger: true })
	yield* Effect.addFinalizer(() => Effect.promise(() => dispose()))

	const connect = (userId: UserId) =>
		Effect.promise(async () => {
			const response = await handler(
				new Request(`http://localhost/integrations/${orgId}/craft/api-key`, {
					method: "POST",
					headers: { authorization: `Bearer ${userId}`, "content-type": "application/json" },
					body: JSON.stringify({
						token: "key",
						baseUrl: "https://connect.craft.do/links/link_1/api/v1",
					}),
				}),
				Context.empty() as Context.Context<any>,
			)
			return { status: response.status, body: (await response.json()) as any }
		})
	const disconnect = (userId: UserId, name: string, level?: "organization" | "user") =>
		Effect.promise(async () => {
			const query = level === undefined ? "" : `?level=${level}`
			const response = await handler(
				new Request(`http://localhost/integrations/${orgId}/${name}${query}`, {
					method: "DELETE",
					headers: { authorization: `Bearer ${userId}` },
				}),
				Context.empty() as Context.Context<any>,
			)
			const text = await response.text()
			return { status: response.status, body: text === "" ? null : JSON.parse(text) }
		})
	/** Saves a connection as the callback does; a personal one is `connectedBy`'s own. */
	const save = (name: "linear" | "discord" | "github", connectedBy: UserId, userId: UserId | null = null) =>
		callObject(ConnectIntegrationCall, orgTarget(orgId), {
			provider: name,
			userId,
			connectedBy,
			externalAccountId: "account-1",
			externalAccountName: "Account",
			settings: null,
			metadata: null,
			tokens: { accessToken: "token", refreshToken: null, expiresAt: null, scope: null },
		}).pipe(Effect.provideService(ObjectStubs, objects.stubs))
	const setRole = (userId: UserId, role: "owner" | "admin" | "member") =>
		org.storage.db.prepare(`UPDATE organization_members SET role = ? WHERE userId = ?`).run(role, userId)
	const connections = () =>
		org.storage.db
			.prepare(
				`SELECT provider, userId, connectedBy, status FROM integration_connections WHERE deletedAt IS NULL`,
			)
			.all()
	const tokens = () => org.storage.db.prepare(`SELECT connectionId FROM integration_tokens`).all()
	return { person, connect, disconnect, save, setRole, connections, tokens }
}).pipe(Effect.orDie)

describe("connecting an organization's integration with an API key", () => {
	it.each(["owner", "admin"] as const)("is open to its %ss", (role) =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const caller = yield* world.person(role)
				expect(yield* world.connect(caller)).toMatchObject({
					status: 200,
					body: { connected: true, provider: "craft", externalAccountName: "Docs" },
				})
				expect(world.connections()).toEqual([
					{ provider: "craft", userId: null, connectedBy: caller, status: "active" },
				])
				expect(world.tokens()).toHaveLength(1)
				expect(provider).toEqual(["https://connect.craft.do/links/link_1/api/v1/connection"])
			}),
		),
	)

	it("needs an active admin or owner, before the provider is asked", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const former = yield* world.person("admin", new Date())
				const member = yield* world.person("member")
				for (const caller of [uuid() as UserId, former, member]) {
					expect(yield* world.connect(caller)).toMatchObject({
						status: 401,
						body: { _tag: "UnauthorizedError" },
					})
				}
				expect(provider).toEqual([])
				expect(world.connections()).toEqual([])
				expect(world.tokens()).toEqual([])
			}),
		))

	it("changes nothing when it is refused", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* world.connect(yield* world.person("admin"))
				const before = [world.connections(), world.tokens()]
				for (const caller of [uuid() as UserId, yield* world.person("member")]) {
					expect(yield* world.connect(caller)).toMatchObject({ status: 401 })
				}
				expect([world.connections(), world.tokens()]).toEqual(before)
			}),
		))

	it("uses the role the person has when it is saved", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const caller = yield* world.person("admin")
				onAsked = () => world.setRole(caller, "member")
				expect(yield* world.connect(caller)).toMatchObject({
					status: 401,
					body: { _tag: "UnauthorizedError" },
				})
				expect(provider).toHaveLength(1)
				expect([world.connections(), world.tokens()]).toEqual([[], []])
			}),
		))
})

describe("disconnecting an integration", () => {
	it.each(["owner", "admin"] as const)("of the organization is open to its %ss", (role) =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* world.save("linear", yield* world.person("admin"))
				expect(yield* world.disconnect(yield* world.person(role), "linear")).toMatchObject({
					status: 200,
				})
				expect([world.connections(), world.tokens()]).toEqual([[], []])
			}),
		),
	)

	it.each([undefined, "organization"] as const)("of the organization is not its members' (%s)", (level) =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* world.save("linear", yield* world.person("admin"))
				const before = [world.connections(), world.tokens()]
				expect(yield* world.disconnect(yield* world.person("member"), "linear", level)).toMatchObject(
					{ status: 401, body: { _tag: "UnauthorizedError" } },
				)
				expect([world.connections(), world.tokens()]).toEqual(before)
			}),
		),
	)

	it("of their own is every member's", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const admin = yield* world.person("admin")
				const member = yield* world.person("member")
				yield* world.save("discord", admin)
				yield* world.save("discord", member, member)
				expect(world.connections()).toHaveLength(2)
				expect(yield* world.disconnect(member, "discord", "user")).toMatchObject({ status: 200 })
				expect(world.connections()).toEqual([
					{ provider: "discord", userId: null, connectedBy: admin, status: "active" },
				])
			}),
		))

	it("of a GitHub installation needs an admin at either level", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const caller = yield* world.person("admin")
				yield* world.save("github", caller, caller)
				world.setRole(caller, "member")
				expect(yield* world.disconnect(caller, "github", "user")).toMatchObject({ status: 401 })
				world.setRole(caller, "admin")
				expect(yield* world.disconnect(caller, "github", "user")).toMatchObject({ status: 200 })
				expect(world.connections()).toEqual([])
			}),
		))
})

describe("saving a connection", () => {
	it("of the organization needs an admin or owner, a personal one does not", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const member = yield* world.person("member")
				const former = yield* world.person("owner", new Date())
				for (const refused of [
					world.save("linear", member),
					world.save("linear", former),
					world.save("github", member, member),
				]) {
					expect(yield* Effect.flip(refused)).toMatchObject({ stage: "not_allowed" })
				}
				expect([world.connections(), world.tokens()]).toEqual([[], []])
				yield* world.save("discord", member, member)
				expect(world.connections()).toHaveLength(1)
			}),
		))
})
