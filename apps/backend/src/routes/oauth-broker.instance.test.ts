/**
 * The OAuth broker's hand-back on an instance, with its real org object and directory on node SQLite
 * (`makeTestObjects`): the POST keeps it, the person's browser finishes it.
 */
import { GitHub } from "@hazel/integrations"
import type { OrganizationId, UserId } from "@hazel/schema"
import { ConfigProvider, Context, Effect, Layer, Option, type Scope } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { describe, expect, it } from "vitest"
import { ChatSyncInstallations } from "../services/chat-sync/chat-sync-installations"
import { Directory } from "../services/directory"
import { HazelSession } from "../services/hazel-session"
import { OAuthProviderRegistry } from "../services/oauth"
import {
	generateBrokerSigningKey,
	generateInstanceKeys,
	seal,
	signCustomerState,
} from "../services/oauth-broker/crypto"
import { callObject } from "../worker/objects/calls"
import { orgTarget } from "../worker/objects/kinds"
import { StartConnectFlowCall } from "../worker/objects/org/connect-flows"
import { ObjectStubs } from "../worker/objects/protocol"
import { makeTestObjects } from "../worker/objects/testing"
import { handleBrokerCallbackRoute, handleBrokerFinishRoute } from "./oauth-broker.http"

const APP = "https://app.acme.test"
const API = "https://api.acme.test"
const uuid = () => crypto.randomUUID()
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, E>)

const makeWorld = Effect.gen(function* () {
	const broker = yield* generateBrokerSigningKey
	const instance = yield* generateInstanceKeys
	const objects = yield* makeTestObjects
	const directory = Context.get(objects.directory, Directory)
	const organizationId = uuid() as OrganizationId
	const object = yield* objects.get(orgTarget(organizationId))
	object.storage.db
		.prepare(`INSERT INTO organizations (id, name, slug) VALUES (?, 'Acme', 'acme')`)
		.run(organizationId)
	yield* directory.upsertOrg({ id: organizationId, slug: "acme", name: "Acme", deletedAt: null })
	const setRole = (userId: UserId, role: "admin" | "member") =>
		Effect.gen(function* () {
			object.storage.db.prepare(`DELETE FROM organization_members WHERE userId = ?`).run(userId)
			object.storage.db
				.prepare(
					`INSERT INTO organization_members (id, organizationId, userId, role) VALUES (?, ?, ?, ?)`,
				)
				.run(uuid(), organizationId, userId, role)
			yield* directory.upsertMembership({ userId, organizationId, deletedAt: null })
		})
	const [admin, colleague] = [uuid() as UserId, uuid() as UserId]
	yield* setRole(admin, "admin")
	yield* setRole(colleague, "admin")

	const services = Layer.mergeAll(
		Layer.succeedContext(objects.directory),
		Layer.succeed(ObjectStubs, objects.stubs),
		Layer.succeed(ChatSyncInstallations, { save: () => Effect.void } as never),
		Layer.succeed(GitHub.GitHubAppJWTService, {} as never),
		Layer.succeed(OAuthProviderRegistry, {
			getAccountInfoReader: () =>
				Option.some(() =>
					Effect.succeed({ externalAccountId: "account", externalAccountName: "Account" }),
				),
		} as never),
		// `session=<person>`
		Layer.succeed(HazelSession, {
			sessionFromCookie: (headers: Record<string, string | undefined>) =>
				Effect.succeed(
					Option.map(Option.fromNullishOr(headers.cookie?.split("=")[1]), (id) => ({
						user: { id },
						sessionId: `session of ${id}`,
					})),
				),
		} as never),
		ConfigProvider.layer(
			ConfigProvider.fromUnknown({
				FRONTEND_URL: APP,
				OAUTH_BROKER_URL: "https://api.hazel.test",
				OAUTH_BROKER_INSTANCE_ID: "acme",
				OAUTH_BROKER_PRIVATE_KEY: JSON.stringify(instance.privateKey),
				OAUTH_BROKER_PUBLIC_KEY: JSON.stringify(broker.publicKey),
			}),
		),
	)

	/** What the broker's page posts at the end of a flow `admin` started. */
	const handBack = (provider: "linear" | "github", installationId?: string) =>
		Effect.gen(function* () {
			const flow = yield* callObject(StartConnectFlowCall, orgTarget(organizationId), {
				provider,
				userId: admin,
				level: "organization",
				sessionId: `session of ${admin}`,
			})
			const state = yield* signCustomerState(instance.privateKey.sig, {
				instance: "acme",
				provider,
				organizationId,
				userId: admin,
				level: "organization",
				returnTo: `${APP}/acme/settings/integrations/${provider}`,
				flow: flow.id,
			})
			return yield* seal({
				instanceId: "acme",
				instanceEncKey: instance.publicKey.enc,
				brokerSigningKey: broker.privateKey,
				provider,
				kind: "connect",
				state,
				data: { tokens: { accessToken: "token", tokenType: "Bearer" }, installationId },
			})
		}).pipe(Effect.provide(services))

	const answer = (response: HttpServerResponse.HttpServerResponse) => {
		const web = HttpServerResponse.toWeb(response)
		const location = new URL(web.headers.get("location") ?? "about:blank", API)
		return { status: web.status, location, code: location.searchParams.get("error_code") }
	}
	const post = (provider: string, payload: string) =>
		handleBrokerCallbackRoute.pipe(
			Effect.provideService(
				HttpServerRequest.HttpServerRequest,
				HttpServerRequest.fromWeb(
					new Request(`${API}/integrations/${provider}/broker-callback`, {
						method: "POST",
						body: new URLSearchParams({ payload }),
					}),
				),
			),
			Effect.provide(services),
			Effect.map(answer),
		)
	const follow = (location: URL, session?: UserId) =>
		handleBrokerFinishRoute.pipe(
			Effect.provideService(
				HttpServerRequest.HttpServerRequest,
				HttpServerRequest.fromWeb(
					new Request(location, {
						headers: session === undefined ? {} : { cookie: `session=${session}` },
					}),
				),
			),
			Effect.provide(services),
			Effect.map(answer),
		)
	const connections = () =>
		object.storage.db
			.prepare(
				`SELECT provider, connectedBy, metadata FROM integration_connections WHERE deletedAt IS NULL`,
			)
			.all()
	return { admin, colleague, directory, setRole, handBack, post, follow, connections }
}).pipe(Effect.orDie)

describe("the broker's hand-back on an instance", () => {
	it("is finished once, in the session of the person who started it", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const payload = yield* world.handBack("linear")
				const { status, location } = yield* world.post("linear", payload)
				expect(status).toBe(303)
				expect(location.href).not.toContain(payload.slice(0, 40))
				expect(world.connections()).toEqual([])

				expect(yield* world.follow(location)).toMatchObject({ status: 403 })
				expect(yield* world.follow(location, uuid() as UserId)).toMatchObject({ status: 403 })
				expect(yield* world.follow(location, world.colleague)).toMatchObject({
					code: "invalid_state",
				})
				expect(world.connections()).toEqual([])

				const done = yield* world.follow(location, world.admin)
				expect(done.location.pathname).toBe("/acme/settings/integrations/linear")
				expect(done.location.searchParams.get("connection_status")).toBe("success")
				expect(world.connections()).toEqual([
					{ provider: "linear", connectedBy: world.admin, metadata: '{"brokered":true}' },
				])
				expect(yield* world.follow(location, world.admin)).toMatchObject({ code: "invalid_state" })
				expect(yield* world.post("linear", payload)).toMatchObject({ code: "invalid_state" })
			}),
		))

	it("needs the role on return, and a link that names a flow", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const { location } = yield* world.post("linear", yield* world.handBack("linear"))
				yield* world.setRole(world.admin, "member")
				expect(yield* world.follow(location, world.admin)).toMatchObject({ code: "not_allowed" })
				const bare = new URL(`${API}/integrations/linear/broker-callback`)
				expect(yield* world.follow(bare, world.admin)).toMatchObject({ status: 400 })
				expect(world.connections()).toEqual([])
			}),
		))

	it("leaves an installation with the organization that connected it", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const other = uuid() as OrganizationId
				yield* world.directory.upsertOrg({ id: other, slug: "o", name: "O", deletedAt: null })
				yield* world.directory.upsertIntegration({
					provider: "github",
					externalId: "42",
					organizationId: other,
				})
				for (const [installation, code] of [
					["42", "installation_in_use"],
					["43", null],
				] as const) {
					const { location } = yield* world.post(
						"github",
						yield* world.handBack("github", installation),
					)
					expect(yield* world.follow(location, world.admin)).toMatchObject({ code })
				}
				expect(world.connections()).toMatchObject([
					{ metadata: '{"installationId":"43","brokered":true}' },
				])
			}),
		))
})
