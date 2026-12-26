/**
 * Who may connect an organization's integration with an API key, through the real route on node
 * SQLite (`makeTestObjects`): its members, as with the group's other endpoints.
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
import { orgTarget } from "../worker/objects/kinds"
import { ObjectStubs } from "../worker/objects/protocol"
import { makeTestObjects } from "../worker/objects/testing"
import { HttpIntegrationLive } from "./integrations.http"

const uuid = () => crypto.randomUUID()

/** The requests the provider received. Its client uses the global `fetch`: none leaves the test. */
const provider: Array<string> = []
vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
	provider.push(input instanceof Request ? input.url : String(input))
	return Response.json({ space: { id: "s1", name: "Docs" } })
})
beforeEach(() => {
	provider.length = 0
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
				.run(uuid(), orgId, userId, role, deletedAt === null ? null : deletedAt.getTime())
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
	const connections = () =>
		org.storage.db
			.prepare(`SELECT provider, userId, connectedBy, status FROM integration_connections`)
			.all()
	const tokens = () => org.storage.db.prepare(`SELECT connectionId FROM integration_tokens`).all()
	return { person, connect, connections, tokens }
}).pipe(Effect.orDie)

describe("connecting an organization's integration with an API key", () => {
	it.each(["owner", "admin", "member"] as const)("is open to its %ss", (role) =>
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

	it("needs an active membership, before the provider is asked", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const former = yield* world.person("admin", new Date())
				for (const caller of [uuid() as UserId, former]) {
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
				const caller = yield* world.person("member")
				yield* world.connect(caller)
				const before = [world.connections(), world.tokens()]
				expect(yield* world.connect(uuid() as UserId)).toMatchObject({ status: 401 })
				expect([world.connections(), world.tokens()]).toEqual(before)
			}),
		))
})
