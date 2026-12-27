/**
 * Connecting an integration at its provider and coming back, through the real routes, providers and
 * org object on node SQLite (`makeTestObjects`). The providers' APIs are behind a fake `fetch`; a
 * browser's session is a cookie naming the person.
 */
import { generateKeyPairSync } from "node:crypto"
import { NodeHttpPlatform, NodeServices } from "@effect/platform-node"
import { CurrentUser, InvalidBearerTokenError } from "@hazel/domain"
import { IntegrationGroup } from "@hazel/domain/http"
import { GitHub } from "@hazel/integrations"
import type { OrganizationId, UserId } from "@hazel/schema"
import {
	ConfigProvider,
	Context,
	Deferred,
	Effect,
	Fiber,
	Layer,
	Option,
	Redacted,
	type Scope,
	type Schema,
} from "effect"
import { Etag, HttpRouter } from "effect/http"
import { HttpApi, HttpApiBuilder } from "effect/http-api"
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ChatSyncInstallations } from "../services/chat-sync/chat-sync-installations"
import { Directory } from "../services/directory"
import { HazelSession } from "../services/hazel-session"
import { OAuthProviderRegistry } from "../services/oauth"
import { generateStateKey, signBrokerState } from "../services/oauth-broker/crypto"
import { callObject } from "../worker/objects/calls"
import { orgTarget } from "../worker/objects/kinds"
import { GitHubInstallationCall } from "../worker/objects/org/github-webhooks"
import { DisconnectIntegrationCall } from "../worker/objects/org/integrations"
import { ObjectStubs } from "../worker/objects/protocol"
import { recordTelemetry } from "../test/recorded-telemetry"
import { makeTestObjects } from "../worker/objects/testing"
import { HttpIntegrationLive } from "./integrations.http"

const API = "https://api.hazel.test"
const WEB = "https://app.hazel.test"
const uuid = () => crypto.randomUUID()

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, E>)

// ─── The providers ───────────────────────────────────────────────────────────

const MINUTE = 60_000
/** When GitHub last changed each installation of the app; it knows no other. */
const installations = new Map<string, Date>()
/** The codes and installations a token was asked for. */
const exchanged: Array<string> = []

const codeOf = (body: string) => {
	exchanged.push(new URLSearchParams(body).get("code") ?? "")
	return body
}
const providers = new Map<string, (request: Request) => Promise<object>>([
	[
		"https://api.linear.app/oauth/token",
		async (request) => {
			codeOf(await request.text())
			return { access_token: "linear-token", token_type: "Bearer", scope: "read,write" }
		},
	],
	[
		"https://api.linear.app/graphql",
		async () => ({
			data: {
				viewer: {
					id: "lin-user",
					name: "Lin",
					email: "lin@example.com",
					organization: { id: "lin-org", name: "Lin Org" },
				},
			},
		}),
	],
	[
		"https://discord.com/api/oauth2/token",
		async (request) => {
			codeOf(await request.text())
			return { access_token: "discord-token", token_type: "Bearer", scope: "identify" }
		},
	],
	[
		"https://discord.com/api/v10/users/@me",
		async () => ({
			id: "dis-user",
			username: "marker-handle",
			discriminator: "0",
			global_name: "Marker Name",
		}),
	],
	[
		"https://slack.com/api/oauth.v2.access",
		async (request) => {
			const code = new URLSearchParams(codeOf(await request.text())).get("code")
			return code === "user-code"
				? { ok: true, authed_user: { id: "U1", access_token: "slack-user", scope: "users:read" } }
				: {
						ok: true,
						access_token: "slack-bot",
						team: { id: "T1", name: "Team" },
						authed_user: { id: "U1" },
					}
		},
	],
	[
		"https://slack.com/api/auth.test",
		async (request) => ({
			ok: true,
			team_id: "T1",
			team: "Team",
			user_id: "U1",
			bot_id: request.headers.get("authorization") === "Bearer slack-bot" ? "B1" : null,
		}),
	],
	["https://api.github.com/installation/repositories", async () => ({ total_count: 0, repositories: [] })],
	["https://api.github.com/app", async () => ({ id: 7, name: "Hazel" })],
])

/** Pages a provider answers with a refusal, and each time one was asked. */
const refusals = new Map<string, () => Response>()
const refused: Array<string> = []
/** Runs whenever a provider is asked. */
let onAsked: () => Promise<void> = async () => {}
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
	const request = new Request(input, init)
	await onAsked()
	if (new URL(request.url).hostname.endsWith("github.com") && !request.headers.get("user-agent"))
		return Response.json({ message: "Request forbidden" }, { status: 403 })
	const refusal = refusals.get(request.url.split("?")[0] ?? "")
	if (refusal !== undefined) {
		refused.push(request.url)
		return refusal()
	}
	const answer = providers.get(request.url.split("?")[0] ?? "")
	if (answer !== undefined) return Response.json(await answer(request))
	const installation = /^https:\/\/api\.github\.com\/app\/installations\/(\d+)(\/access_tokens)?$/.exec(
		request.url,
	)
	const changed = installations.get(installation?.[1] ?? "")
	if (installation === null || changed === undefined)
		return Response.json({ message: `no such page: ${request.url}` }, { status: 404 })
	if (installation[2] === undefined)
		return Response.json({ created_at: new Date(0).toISOString(), updated_at: changed.toISOString() })
	exchanged.push(installation[1] ?? "")
	return Response.json({
		token: "github-token",
		expires_at: new Date(Date.now() + 60 * MINUTE).toISOString(),
	})
})
beforeEach(() => {
	onAsked = async () => {}
	installations.clear()
	refusals.clear()
	refused.length = 0
	exchanged.length = 0
})
afterAll(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

// ─── The install ─────────────────────────────────────────────────────────────

const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
	type: "pkcs8",
	format: "pem",
})
const brokerStateKey = Effect.runSync(generateStateKey)
const config = {
	API_BASE_URL: API,
	FRONTEND_URL: WEB,
	COOKIE_DOMAIN: ".hazel.test",
	INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
	GITHUB_APP_ID: "7",
	GITHUB_APP_SLUG: "hazel",
	GITHUB_APP_PRIVATE_KEY: Buffer.from(privateKey).toString("base64"),
	LINEAR_CLIENT_ID: "linear",
	LINEAR_CLIENT_SECRET: "secret",
	DISCORD_CLIENT_ID: "discord",
	DISCORD_CLIENT_SECRET: "secret",
	SLACK_CLIENT_ID: "slack",
	SLACK_CLIENT_SECRET: "secret",
}

const personOf = (id: string) =>
	new CurrentUser.Schema({
		id: id as UserId,
		role: "member",
		email: "someone@example.com",
		isOnboarded: true,
		timezone: null,
		settings: null,
	})

const signedIn = Layer.succeed(
	CurrentUser.Authorization,
	CurrentUser.Authorization.of({
		bearer: (httpEffect, { credential }) =>
			Effect.provideService(httpEffect, CurrentUser.Context, personOf(Redacted.value(credential))),
	}),
)
/** A browser's session cookie: `session=<person>_<session>`; a lapsed one is refused, as by the real one. */
const sessions = Layer.succeed(HazelSession, {
	sessionFromCookie: (headers: Record<string, string | undefined>) => {
		const [person, sessionId = "first"] =
			/(?:^|; )session=([^;]+)/.exec(headers.cookie ?? "")?.[1]?.split("_") ?? []
		if (person === undefined) return Effect.succeed(Option.none())
		return person === "lapsed"
			? Effect.fail(new InvalidBearerTokenError({ message: "Invalid session", detail: "expired" }))
			: Effect.succeed(Option.some({ user: personOf(person), sessionId, expiresAt: 0 }))
	},
} as never)

/** Two organizations with a member each, and the integration routes under `config`. */
const makeWorld = (env: Record<string, string> = {}, telemetry: Layer.Layer<never> = Layer.empty) =>
	Effect.gen(function* () {
		const objects = yield* makeTestObjects
		const directory = Context.get(objects.directory, Directory)
		const makeOrg = (slug: string) =>
			Effect.gen(function* () {
				const id = uuid() as OrganizationId
				const member = uuid() as UserId
				const object = yield* objects.get(orgTarget(id))
				object.storage.db
					.prepare(`INSERT INTO organizations (id, name, slug) VALUES (?, ?, ?)`)
					.run(id, slug, slug)
				yield* directory.upsertOrg({ id, slug, name: slug, deletedAt: null })
				const setRole = (userId: UserId, role: "owner" | "admin" | "member" | null) =>
					Effect.gen(function* () {
						object.storage.db
							.prepare(`DELETE FROM organization_members WHERE userId = ?`)
							.run(userId)
						if (role !== null)
							object.storage.db
								.prepare(
									`INSERT INTO organization_members (id, organizationId, userId, role) VALUES (?, ?, ?, ?)`,
								)
								.run(uuid(), id, userId, role)
						yield* directory.upsertMembership({
							userId,
							organizationId: id,
							deletedAt: role === null ? new Date() : null,
						})
					})
				yield* setRole(member, "admin")
				const connections = () =>
					object.storage.db
						.prepare(
							`SELECT provider, level, userId, connectedBy, externalAccountId, metadata FROM integration_connections WHERE deletedAt IS NULL`,
						)
						.all()
				const tokens = () =>
					object.storage.db.prepare(`SELECT connectionId FROM integration_tokens`).all()
				return { id, slug, member, object, connections, tokens, setRole }
			})
		const [acme, beta] = [yield* makeOrg("acme"), yield* makeOrg("beta")]

		const environment = ConfigProvider.layer(ConfigProvider.fromUnknown({ ...config, ...env }))
		const routes = HttpIntegrationLive.pipe(
			Layer.provideMerge(OAuthProviderRegistry.layer),
			Layer.provideMerge(ChatSyncInstallations.layer),
			Layer.provideMerge(GitHub.GitHubAppJWTService.layer),
			Layer.provideMerge(Layer.succeedContext(objects.directory)),
			Layer.provideMerge(Layer.succeed(ObjectStubs, objects.stubs)),
			Layer.provideMerge(Layer.mergeAll(signedIn, sessions)),
			Layer.provideMerge(environment),
		)
		const app = HttpApiBuilder.layer(HttpApi.make("HazelApp").add(IntegrationGroup)).pipe(
			Layer.provideMerge(routes),
			Layer.provideMerge(HttpRouter.layer),
			Layer.provideMerge(Etag.layer),
			Layer.provideMerge(NodeServices.layer),
			Layer.provideMerge(NodeHttpPlatform.layer),
			Layer.provideMerge(telemetry),
		)
		const { handler, dispose } = HttpRouter.toWebHandler(app as never, { disableLogger: true })
		yield* Effect.addFinalizer(() => Effect.promise(() => dispose()))
		const get = (path: string, headers: HeadersInit) =>
			Effect.promise(() =>
				handler(new Request(`${API}${path}`, { headers }), Context.empty() as Context.Context<any>),
			)

		/** Start a connection: the `state` the provider is sent, and the cookie the browser keeps. */
		const start = (
			person: UserId,
			org: { readonly id: OrganizationId },
			provider: string,
			level: "organization" | "user" = "organization",
			/** The browser's session; a native app has none, only its credential. */
			session: string | null = person,
		) =>
			Effect.gen(function* () {
				const headers = new Headers({ authorization: `Bearer ${person}` })
				if (session !== null) headers.set("cookie", `session=${session}`)
				const response = yield* get(
					`/integrations/${org.id}/${provider}/oauth?level=${level}`,
					headers,
				)
				if (response.status !== 200) return { status: response.status, state: "", cookie: "" }
				const body = (yield* Effect.promise(() => response.json())) as { authorizationUrl: string }
				const state = new URL(body.authorizationUrl).searchParams.get("state") ?? ""
				return { status: 200, state, cookie: response.headers.get("set-cookie")?.split(";")[0] ?? "" }
			})

		/** The provider sends the browser back; where Hazel sends it next, and the outcome it says. */
		const comeBack = (
			provider: string,
			query: Record<string, string>,
			browser: { readonly session?: string; readonly cookie?: string } = {},
		) =>
			Effect.gen(function* () {
				const cookies = [
					browser.session === undefined ? "" : `session=${browser.session}`,
					browser.cookie ?? "",
				].filter((cookie) => cookie !== "")
				const response = yield* get(
					`/integrations/${provider}/callback?${new URLSearchParams(query)}`,
					cookies.length === 0 ? {} : { cookie: cookies.join("; ") },
				)
				const location = response.headers.get("location")
				if (location === null) {
					const page = response.headers.get("content-type")?.startsWith("text/html")
						? { message: /<p>([^<]+)</.exec(yield* Effect.promise(() => response.text()))?.[1] }
						: {}
					return { status: response.status, ...page }
				}
				const url = new URL(location)
				return {
					status: response.status,
					page: `${url.origin}${url.pathname}`,
					outcome: url.searchParams.get("error_code") ?? url.searchParams.get("connection_status"),
					query: url.searchParams,
				}
			})
		const index = (installationId: string) =>
			Effect.map(directory.integration("github", installationId), (row) =>
				Option.getOrUndefined(Option.map(row, ({ organizationId }) => organizationId)),
			)
		return { objects, acme, beta, directory, start, comeBack, index }
	}).pipe(Effect.orDie)

type World = Effect.Success<ReturnType<typeof makeWorld>>

/** Nothing was asked of a provider, and nothing connected. */
const expectNothing = (world: World) => {
	expect(exchanged).toEqual([])
	expect([...world.acme.connections(), ...world.beta.connections()]).toEqual([])
}

const SIGN_IN = `This connection has to be finished in a browser where you are signed in to Hazel. Open ${WEB} in your browser, sign in, and connect the integration again from Settings.`
const START_AGAIN = "This connection link is invalid or has expired. Start again from Settings in Hazel."

/** The settings page an organization's connection comes back to. */
const settingsOf = (slug: string, provider: string) => `${WEB}/${slug}/settings/integrations/${provider}`

// ─── Tests ───────────────────────────────────────────────────────────────────

describe("coming back from a provider", () => {
	for (const { provider, level, code, account } of [
		{ provider: "linear", level: "organization", code: "code", account: "lin-user" },
		{ provider: "linear", level: "user", code: "code", account: "lin-user" },
		{ provider: "discord", level: "organization", code: "code", account: "dis-user" },
		{ provider: "discord", level: "user", code: "code", account: "dis-user" },
		{ provider: "slack", level: "organization", code: "code", account: "T1" },
		{ provider: "slack", level: "user", code: "user-code", account: "U1" },
	] as const) {
		it(`connects ${provider} for the ${level}, in the session that started it`, () =>
			run(
				Effect.gen(function* () {
					const world = yield* makeWorld()
					const { acme } = world
					const { state } = yield* world.start(acme.member, acme, provider, level)
					const back = yield* world.comeBack(provider, { state, code }, { session: acme.member })
					expect(back).toMatchObject({
						status: 302,
						page:
							level === "user"
								? `${WEB}/acme/my-settings/linked-accounts`
								: settingsOf("acme", provider),
						outcome: "success",
					})
					expect(acme.connections()).toMatchObject([
						{
							provider,
							level,
							userId: level === "user" ? acme.member : null,
							connectedBy: acme.member,
							externalAccountId: account,
						},
					])
				}),
			))
	}

	it("connects only a flow this install issued", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				const written = {
					organizationId: acme.id,
					userId: acme.member,
					level: "organization",
					returnTo: settingsOf("acme", "linear"),
					environment: "production",
				}
				const { state, cookie } = yield* world.start(acme.member, acme, "linear")
				for (const query of [
					// From the release before flows were recorded, and one the organization has no record of.
					{ code: "code", state: JSON.stringify(written) },
					{ code: "code", state: JSON.stringify({ ...written, id: uuid() }) },
				])
					expect(
						yield* world.comeBack("linear", query, { session: acme.member, cookie }),
					).toMatchObject({ page: settingsOf("acme", "linear"), outcome: "invalid_state" })
				// Only GitHub drops the state, so only there does the cookie stand in for it.
				for (const query of [
					{ code: "code", state: "%" },
					{ code: "code", state: "" },
				])
					expect(yield* world.comeBack("linear", query, { session: acme.member, cookie })).toEqual({
						status: 400,
						message: START_AGAIN,
					})
				// Issued, but for another provider.
				expect(
					yield* world.comeBack("discord", { code: "code", state }, { session: acme.member }),
				).toMatchObject({ outcome: "invalid_state" })
				expectNothing(world)
			}),
		))

	it("connects only in the session of the person who started it", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme, beta } = world
				const { state } = yield* world.start(acme.member, acme, "linear")
				// A browser that is signed out, whose session lapsed, or that is someone else's.
				const back = (browser: { readonly session?: string }) =>
					world.comeBack("linear", { code: "code", state }, browser)
				for (const browser of [{}, { session: "lapsed" }])
					expect(yield* back(browser)).toEqual({
						status: 403,
						message: SIGN_IN,
					})
				expect(yield* back({ session: beta.member })).toEqual({ status: 403, message: SIGN_IN })
				// Another member of the same organization.
				yield* acme.setRole(beta.member, "owner")
				expect(yield* back({ session: beta.member })).toMatchObject({
					page: settingsOf("acme", "linear"),
					outcome: "invalid_state",
				})
				expectNothing(world)
			}),
		))

	it("connects in the browser session that started it, or for a native app, any of the person's", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				const web = yield* world.start(acme.member, acme, "linear")
				expect(
					yield* world.comeBack(
						"linear",
						{ code: "code", state: web.state },
						{ session: `${acme.member}_second` },
					),
				).toMatchObject({ outcome: "invalid_state" })
				expectNothing(world)
				const native = yield* world.start(acme.member, acme, "linear", "organization", null)
				expect(
					yield* world.comeBack(
						"linear",
						{ code: "code", state: native.state },
						{ session: `${acme.member}_second` },
					),
				).toMatchObject({ outcome: "success" })
			}),
		))

	it("connects once", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				const { state } = yield* world.start(acme.member, acme, "linear")
				const other = yield* world.start(acme.member, acme, "linear")
				const back = (flow: string) =>
					world.comeBack("linear", { code: "code", state: flow }, { session: acme.member })
				expect(yield* back(state)).toMatchObject({ outcome: "success" })
				expect(yield* back(state)).toMatchObject({ outcome: "invalid_state" })
				expect(exchanged).toHaveLength(1)
				// Another one in flight is its own; connecting again is a new flow.
				expect(yield* back(other.state)).toMatchObject({ outcome: "success" })
				const again = yield* world.start(acme.member, acme, "linear")
				expect(yield* back(again.state)).toMatchObject({ outcome: "success" })
				expect(acme.connections()).toHaveLength(1)
			}),
		))

	it("keeps a person's newest 20 flows, and leaves other people's", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme, beta } = world
				yield* acme.setRole(beta.member, "admin")
				const other = yield* world.start(beta.member, acme, "linear")
				const flows = yield* Effect.forEach(Array.from({ length: 21 }), () =>
					world.start(acme.member, acme, "linear"),
				)
				const back = (flow: { readonly state: string } | undefined, session: UserId) =>
					world.comeBack("linear", { code: "code", state: flow?.state ?? "" }, { session })
				expect(yield* back(flows[0], acme.member)).toMatchObject({ outcome: "invalid_state" })
				expect(yield* back(flows[1], acme.member)).toMatchObject({ outcome: "success" })
				expect(yield* back(other, beta.member)).toMatchObject({ outcome: "success" })
			}),
		))

	it("connects one of two returns at the same moment", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				const { state } = yield* world.start(acme.member, acme, "linear")
				const back = world.comeBack("linear", { code: "code", state }, { session: acme.member })
				const returns = yield* Effect.all([back, back], { concurrency: "unbounded" })
				expect(returns.map(({ outcome }) => outcome).sort()).toEqual(["invalid_state", "success"])
				expect(exchanged).toHaveLength(1)
			}),
		))

	it("connects nothing without a readable record, and starts again after it", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				const { state } = yield* world.start(acme.member, acme, "linear")
				acme.object.storage.db
					.prepare(`UPDATE _object_meta SET value = 'unreadable' WHERE key = 'connectFlows'`)
					.run()
				expect(
					yield* world.comeBack("linear", { code: "code", state }, { session: acme.member }),
				).toMatchObject({ outcome: "invalid_state" })
				expectNothing(world)
				const again = yield* world.start(acme.member, acme, "linear")
				expect(
					yield* world.comeBack(
						"linear",
						{ code: "code", state: again.state },
						{ session: acme.member },
					),
				).toMatchObject({ outcome: "success" })
			}),
		))

	it("connects within 15 minutes", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				const { state } = yield* world.start(acme.member, acme, "linear")
				const now = Date.now()
				const at = (time: number) =>
					Effect.acquireUseRelease(
						Effect.sync(() => vi.spyOn(Date, "now").mockReturnValue(time)),
						() => world.comeBack("linear", { code: "code", state }, { session: acme.member }),
						(clock) => Effect.sync(() => clock.mockRestore()),
					)
				expect(yield* at(now + 16 * MINUTE)).toMatchObject({ outcome: "invalid_state" })
				expectNothing(world)
			}),
		))

	it("connects only what the person's role allows, at the start and on return", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				const back = (state: string) =>
					world.comeBack("linear", { code: "code", state }, { session: acme.member })
				const organization = yield* world.start(acme.member, acme, "linear")
				yield* acme.setRole(acme.member, "member")
				expect(yield* back(organization.state)).toMatchObject({ outcome: "not_allowed" })
				expect(yield* world.start(acme.member, acme, "linear")).toMatchObject({ status: 401 })
				// An installation is the organization's, whatever the level.
				expect(yield* world.start(acme.member, acme, "github", "user")).toMatchObject({ status: 401 })

				const own = yield* world.start(acme.member, acme, "linear", "user")
				yield* acme.setRole(acme.member, null)
				expect(yield* back(own.state)).toMatchObject({ status: 403 })
				expectNothing(world)

				yield* acme.setRole(acme.member, "owner")
				const owner = yield* world.start(acme.member, acme, "linear")
				expect(yield* back(owner.state)).toMatchObject({ outcome: "success" })
			}),
		))

	it.each(["linear", "github"] as const)(
		"saves the organization's connection with the role the person has by then: %s",
		(provider) =>
			run(
				Effect.gen(function* () {
					const world = yield* makeWorld()
					const { acme } = world
					installations.set("42", new Date())
					const code: Record<string, string> =
						provider === "github" ? { installation_id: "42" } : { code: "code" }
					const { state } = yield* world.start(acme.member, acme, provider)
					onAsked = () => Effect.runPromise(acme.setRole(acme.member, "member").pipe(Effect.orDie))
					expect(
						yield* world.comeBack(provider, { ...code, state }, { session: acme.member }),
					).toMatchObject({ page: settingsOf("acme", provider), outcome: "not_allowed" })
					expect([acme.connections(), acme.tokens()]).toEqual([[], []])
					acme.object.storage.db
						.prepare(`UPDATE _outbox SET next_at = 0 WHERE status = 'pending'`)
						.run()
					yield* acme.object.alarm
					expect(yield* world.index("42")).toBeUndefined()
				}),
			),
	)

	it("says so when the person declines at the provider", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				const { state } = yield* world.start(acme.member, acme, "slack")
				expect(
					yield* world.comeBack(
						"slack",
						{ error: "access_denied", state },
						{ session: acme.member },
					),
				).toMatchObject({ page: settingsOf("acme", "slack"), outcome: "invalid_state" })
				expectNothing(world)
			}),
		))
})

describe("coming back without a flow to finish", () => {
	for (const { provider, code } of [
		{ provider: "linear", code: { code: "code" } satisfies Record<string, string> },
		{ provider: "github", code: { installation_id: "42" } satisfies Record<string, string> },
	])
		it(`says to start again: ${provider}`, () =>
			run(
				Effect.gen(function* () {
					const world = yield* makeWorld()
					const { acme } = world
					installations.set("42", new Date())
					const back = ({ state }: { readonly state?: string }) =>
						world.comeBack(provider, state === undefined ? code : { ...code, state }, {
							session: acme.member,
						})
					const startAgain = { page: settingsOf("acme", provider), outcome: "invalid_state" }
					for (const missing of [{}, { state: "" }, { state: "%" }, { state: "{}" }])
						expect(yield* back(missing)).toEqual({ status: 400, message: START_AGAIN })

					const used = yield* world.start(acme.member, acme, provider)
					expect(yield* back(used)).toMatchObject({ outcome: "success" })
					expect(yield* back(used)).toMatchObject({ status: 302, ...startAgain })

					const expired = yield* world.start(acme.member, acme, provider)
					const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 16 * MINUTE)
					const late = yield* back(expired).pipe(
						Effect.ensuring(Effect.sync(() => clock.mockRestore())),
					)
					expect(late).toMatchObject({ status: 302, ...startAgain })
				}),
			))
})

describe("coming back from GitHub", () => {
	const install = { installation_id: "42", setup_action: "install" }
	const update = { installation_id: "42", setup_action: "update" }

	it("connects an installation made during the flow", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				const { state } = yield* world.start(acme.member, acme, "github")
				installations.set("42", new Date())
				expect(
					yield* world.comeBack("github", { ...install, state }, { session: acme.member }),
				).toMatchObject({ page: settingsOf("acme", "github"), outcome: "success" })
				expect(acme.connections()).toMatchObject([
					{ provider: "github", connectedBy: acme.member, metadata: '{"installationId":"42"}' },
				])
				expect(yield* world.index("42")).toBe(acme.id)
			}),
		))

	it("connects by the cookie when GitHub drops the state", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme, beta } = world
				const { cookie } = yield* world.start(acme.member, acme, "github")
				installations.set("42", new Date())
				expect(
					yield* world.comeBack("github", update, { session: beta.member, cookie }),
				).toMatchObject({ status: 403 })
				expectNothing(world)
				expect(
					yield* world.comeBack("github", update, { session: acme.member, cookie }),
				).toMatchObject({ page: settingsOf("acme", "github"), outcome: "success" })
				expect(acme.connections()).toHaveLength(1)
			}),
		))

	it("connects no installation that did not change during the flow, or that is not the app's", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				installations.set("42", new Date(Date.now() - 60 * MINUTE))
				for (const { outcome, ...query } of [
					{ installation_id: "42", outcome: "installation_unchanged" },
					{ installation_id: "43", outcome: "invalid_state" },
					{ installation_id: "42/../43", outcome: "invalid_state" },
					{ code: "42", outcome: "invalid_state" },
				]) {
					const { state } = yield* world.start(acme.member, acme, "github")
					expect(
						yield* world.comeBack("github", { ...query, state }, { session: acme.member }),
					).toMatchObject({ page: settingsOf("acme", "github"), outcome })
				}
				expectNothing(world)
			}),
		))

	it("leaves an installation with the organization that connected it", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme, beta } = world
				const connect = (org: World["acme"]) =>
					Effect.gen(function* () {
						const { state } = yield* world.start(org.member, org, "github")
						return yield* world.comeBack("github", { ...update, state }, { session: org.member })
					})
				installations.set("42", new Date())
				expect(yield* connect(acme)).toMatchObject({ outcome: "success" })
				expect(yield* connect(beta)).toMatchObject({
					page: settingsOf("beta", "github"),
					outcome: "installation_in_use",
				})
				expect(beta.connections()).toEqual([])
				yield* world.directory.upsertIntegration({
					provider: "github",
					externalId: "42",
					organizationId: beta.id,
				})
				expect(yield* world.index("42")).toBe(acme.id)

				// Its own organization connects it again at any time.
				installations.set("42", new Date(Date.now() - 60 * MINUTE))
				expect(yield* connect(acme)).toMatchObject({ outcome: "success" })
				expect(yield* world.index("42")).toBe(acme.id)

				// Until it connects another one instead, or is deleted.
				installations.set("43", new Date())
				const { state } = yield* world.start(acme.member, acme, "github")
				expect(
					yield* world.comeBack(
						"github",
						{ installation_id: "43", state },
						{ session: acme.member },
					),
				).toMatchObject({ outcome: "success" })
				expect(yield* world.index("42")).toBeUndefined()
				expect(yield* connect(acme)).toMatchObject({ outcome: "installation_unchanged" })
				installations.set("42", new Date())
				expect(yield* connect(acme)).toMatchObject({ outcome: "success" })
				installations.set("42", new Date(Date.now() - 60 * MINUTE))

				yield* world.directory.upsertOrg({
					id: acme.id,
					slug: acme.slug,
					name: acme.slug,
					deletedAt: new Date(),
				})
				expect(yield* connect(beta)).toMatchObject({ outcome: "installation_unchanged" })
				installations.set("42", new Date())
				expect(yield* connect(beta)).toMatchObject({ outcome: "success" })
				expect(yield* world.index("42")).toBe(beta.id)
			}),
		))

	it("knows an installation by one spelling of its id", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { beta } = world
				for (const id of ["042", "0", "+42", "42 ", "4.2e1", "0x2a"]) {
					installations.set(id, new Date())
					const { state } = yield* world.start(beta.member, beta, "github")
					expect([
						id,
						yield* world.comeBack(
							"github",
							{ installation_id: id, state },
							{ session: beta.member },
						),
					]).toMatchObject([id, { outcome: "invalid_state" }])
					expect(yield* world.index(id)).toBeUndefined()
				}
				expect(beta.connections()).toEqual([])
				expect(exchanged).toEqual([])
			}),
		))

	it("connects one of two organizations that finish at the same moment", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme, beta } = world
				installations.set("42", new Date())
				const flows = yield* Effect.forEach([acme, beta], (org) =>
					Effect.map(world.start(org.member, org, "github"), ({ state }) => ({ org, state })),
				)
				const returns = yield* Effect.forEach(
					flows,
					({ org, state }) =>
						world.comeBack("github", { ...install, state }, { session: org.member }),
					{ concurrency: "unbounded" },
				)
				// Both were past the first check and had asked GitHub for a token.
				expect(exchanged).toEqual(["42", "42"])
				expect(returns.map(({ outcome }) => outcome).sort()).toEqual([
					"installation_in_use",
					"success",
				])
				const connected = [acme, beta].filter((org) => org.connections().length > 0)
				expect(connected.map(({ id }) => id)).toEqual([yield* world.index("42")])
				expect([...acme.tokens(), ...beta.tokens()]).toHaveLength(1)
			}),
		))

	it("leaves an installation with the brokered install that holds it", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				installations.set("42", new Date())
				yield* world.directory.upsertBrokerRoute({
					provider: "github",
					externalId: "42",
					instanceId: "globex",
				})
				const { state } = yield* world.start(acme.member, acme, "github")
				expect(
					yield* world.comeBack("github", { ...install, state }, { session: acme.member }),
				).toMatchObject({ outcome: "installation_in_use" })
				expectNothing(world)
			}),
		))

	it("leads a member back to the settings when they saved in GitHub, and connects nothing", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme, beta } = world
				yield* world.directory.upsertIntegration({
					provider: "github",
					externalId: "42",
					organizationId: acme.id,
				})
				expect(yield* world.comeBack("github", update, { session: acme.member })).toMatchObject({
					page: settingsOf("acme", "github"),
					outcome: "success",
				})
				for (const browser of [{}, { session: beta.member }])
					expect(yield* world.comeBack("github", update, browser)).toMatchObject({
						page: `${WEB}/`,
						outcome: null,
					})
				expect(
					yield* world.comeBack(
						"github",
						{ ...update, installation_id: "43" },
						{ session: acme.member },
					),
				).toMatchObject({ page: `${WEB}/`, outcome: null })
				// Installed from GitHub's own page: no organization to connect it to.
				expect(yield* world.comeBack("github", install, { session: acme.member })).toEqual({
					status: 400,
					message: START_AGAIN,
				})
				expectNothing(world)
			}),
		))
})

describe("an installation's organization", () => {
	const changed = () => installations.set("42", new Date())
	const row = (org: World["acme"]) => ({ provider: "github", externalId: "42", organizationId: org.id })
	const connect = (
		world: World,
		org: World["acme"],
		level: "organization" | "user" = "organization",
		installationId = "42",
	) =>
		Effect.gen(function* () {
			const { state } = yield* world.start(org.member, org, "github", level)
			const back = yield* world.comeBack(
				"github",
				{ installation_id: installationId, setup_action: "update", state },
				{ session: org.member },
			)
			return back.outcome
		})
	const disconnect = (world: World, org: World["acme"], userId: UserId | null = null) =>
		callObject(DisconnectIntegrationCall, orgTarget(org.id), { provider: "github", userId }).pipe(
			Effect.provideService(ObjectStubs, world.objects.stubs),
			Effect.orDie,
		)
	/** Every new connection of the organization fails to save. */
	const refuseSaves = (org: World["acme"]) =>
		Effect.sync(() =>
			org.object.storage.db.exec(
				`CREATE TRIGGER refuse BEFORE INSERT ON integration_connections BEGIN SELECT RAISE(ABORT, 'refused'); END`,
			),
		)
	/** Delivers what the organization's outbox still holds, whenever it was due. */
	const deliver = (org: World["acme"]) =>
		Effect.gen(function* () {
			org.object.storage.db.prepare(`UPDATE _outbox SET next_at = 0 WHERE status = 'pending'`).run()
			yield* org.object.alarm
		})

	it("is not one whose first connection was not saved", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme, beta } = world
				changed()
				yield* refuseSaves(acme)
				expect(yield* connect(world, acme)).toBe("db_error")
				yield* deliver(acme)
				expect(yield* world.index("42")).toBeUndefined()
				expect(yield* connect(world, beta)).toBe("success")
				expect(yield* world.index("42")).toBe(beta.id)
			}),
		))

	it("stays when a later save fails", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				changed()
				yield* world.directory.upsertIntegration(row(acme))
				yield* refuseSaves(acme)
				expect(yield* connect(world, acme)).toBe("db_error")
				yield* deliver(acme)
				expect(yield* world.index("42")).toBe(acme.id)
			}),
		))

	it("stays when the save went through and its answer was lost", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme, beta } = world
				changed()
				const get = world.objects.stubs.get
				const stubs = vi.spyOn(world.objects.stubs, "get").mockImplementation((target) => {
					const stub = get(target)
					return {
						...stub,
						call: (request) =>
							request.name === "org.connectIntegration"
								? Effect.andThen(stub.call(request), Effect.die("answer lost"))
								: stub.call(request),
					}
				})
				expect(yield* connect(world, acme).pipe(Effect.exit)).not.toMatchObject({ value: "success" })
				stubs.mockRestore()
				yield* deliver(acme)
				expect(acme.connections()).toHaveLength(1)
				expect(yield* world.index("42")).toBe(acme.id)
				expect(yield* connect(world, beta)).toBe("installation_in_use")
			}),
		))

	it("stays when it connects again before an earlier removal is delivered", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme, beta } = world
				changed()
				expect(yield* connect(world, acme)).toBe("success")
				const remove = world.directory.deleteIntegration
				const removal = vi
					.spyOn(world.directory, "deleteIntegration")
					.mockReturnValueOnce(Effect.die("the directory is away"))
				yield* disconnect(world, acme)
				expect(removal).toHaveBeenCalledTimes(1)
				expect(yield* world.index("42")).toBe(acme.id)
				expect(yield* connect(world, acme)).toBe("success")

				// Another organization connects it next.
				removal.mockImplementation((removed) =>
					remove(removed).pipe(
						Effect.andThen(world.directory.claimIntegration(row(beta))),
						Effect.asVoid,
					),
				)
				yield* deliver(acme)
				expect(yield* world.index("42")).toBe(acme.id)
				expect(acme.connections()).toHaveLength(1)
				expect(acme.object.storage.db.prepare(`SELECT kind FROM _outbox`).all()).toEqual([])
			}),
		))

	it("has a connection only while it has the installation, also during a removal", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme, beta } = world
				changed()
				expect(yield* connect(world, acme)).toBe("success")
				const [reached, gate] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
				const remove = world.directory.deleteIntegration
				vi.spyOn(world.directory, "deleteIntegration").mockImplementationOnce((removed) =>
					Deferred.succeed(reached, undefined).pipe(
						Effect.andThen(Deferred.await(gate)),
						Effect.andThen(remove(removed)),
						Effect.andThen(world.directory.claimIntegration(row(beta))),
						Effect.asVoid,
					),
				)
				// Calls answer without waiting for deliveries, as in production, while anything is held.
				const held = world.objects.hold(orgTarget(uuid() as OrganizationId))
				const removing = yield* Effect.forkChild(disconnect(world, acme))
				yield* Deferred.await(reached)
				const connecting = yield* Effect.forkChild(connect(world, acme))
				yield* Effect.sleep("50 millis")
				yield* Deferred.succeed(gate, undefined)
				yield* Fiber.join(removing)
				const outcome = yield* Fiber.join(connecting)
				yield* held.release
				expect(outcome).toBe("installation_in_use")
				yield* deliver(acme)
				expect(yield* world.index("42")).toBe(beta.id)
				expect(acme.connections()).toEqual([])
			}),
		))

	/** `org` disconnects, and the directory takes the removal but does not answer it until `answer`. */
	const disconnectUnanswered = (world: World, org: World["acme"]) =>
		Effect.gen(function* () {
			const [reached, gate] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
			vi.spyOn(world.directory, "deleteIntegration").mockImplementationOnce(() =>
				Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(gate)),
			)
			const held = world.objects.hold(orgTarget(uuid() as OrganizationId))
			const removing = yield* Effect.forkChild(disconnect(world, org))
			yield* Deferred.await(reached)
			return {
				answer: Deferred.succeed(gate, undefined).pipe(
					Effect.andThen(Fiber.join(removing)),
					Effect.andThen(held.release),
				),
			}
		})
	const inTime = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
		effect.pipe(Effect.timeoutOption("2 seconds"), Effect.map(Option.getOrElse(() => "no answer")))

	it("connects while another organization's removal is under way", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme, beta } = world
				changed()
				installations.set("43", new Date())
				expect(yield* connect(world, acme)).toBe("success")
				const removal = yield* disconnectUnanswered(world, acme)
				const outcome = yield* inTime(connect(world, beta, "organization", "43"))
				yield* removal.answer
				expect(outcome).toBe("success")
				expect(yield* world.index("43")).toBe(beta.id)
			}),
		))

	it("connects on a new instance whatever the last one was doing", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				changed()
				expect(yield* connect(world, acme)).toBe("success")
				const removal = yield* disconnectUnanswered(world, acme)
				const object = yield* world.objects.reactivate(orgTarget(acme.id))
				const outcome = yield* inTime(connect(world, acme))
				yield* removal.answer
				expect(outcome).toBe("success")
				yield* deliver({ ...acme, object })
				expect(yield* world.index("42")).toBe(acme.id)
				expect(acme.connections()).toHaveLength(1)
			}),
		))

	it("is none once GitHub says the app was uninstalled, connected or not", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				yield* world.directory.upsertIntegration(row(acme))
				yield* callObject(GitHubInstallationCall, orgTarget(acme.id), {
					action: "deleted",
					installationId: "42",
				}).pipe(Effect.provideService(ObjectStubs, world.objects.stubs), Effect.orDie)
				expect(yield* world.index("42")).toBeUndefined()
			}),
		))

	it("stays until its last connection to it is gone", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld()
				const { acme } = world
				changed()
				expect(yield* connect(world, acme)).toBe("success")
				expect(yield* connect(world, acme, "user")).toBe("success")
				yield* disconnect(world, acme)
				expect(yield* world.index("42")).toBe(acme.id)
				expect(yield* connect(world, acme)).toBe("success")
				yield* disconnect(world, acme, acme.member)
				expect(yield* world.index("42")).toBe(acme.id)
				yield* disconnect(world, acme)
				expect(yield* world.index("42")).toBeUndefined()
			}),
		))
})

describe("a callback for another server", () => {
	it("passes a development server's flow on, and finishes it there", () =>
		run(
			Effect.gen(function* () {
				const local = yield* makeWorld({
					NODE_ENV: "development",
					FRONTEND_URL: "http://localhost:3100",
					INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 8).toString("base64"),
				})
				const deployed = yield* makeWorld()
				const { state } = yield* local.start(local.acme.member, local.acme, "linear")
				const passed = yield* deployed.comeBack("linear", { code: "code", state })
				expect(passed).toMatchObject({
					status: 302,
					page: "http://localhost:3003/integrations/linear/callback",
				})
				expectNothing(deployed)
				expect(
					yield* local.comeBack("linear", Object.fromEntries(passed.query ?? []), {
						session: local.acme.member,
					}),
				).toMatchObject({
					page: "http://localhost:3100/acme/settings/integrations/linear",
					outcome: "success",
				})
				expect(local.acme.connections()).toHaveLength(1)
			}),
		))

	it("leaves a brokered install's flow to the broker", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWorld({
					OAUTH_BROKER_ENABLED: "false",
				})
				const state = yield* signBrokerState(brokerStateKey, {
					i: "globex",
					p: "linear",
					s: "state",
					l: "organization",
				}).pipe(Effect.orDie)
				// The broker is off here, which it answers itself.
				expect(yield* world.comeBack("linear", { code: "code", state })).toEqual({ status: 404 })
				expectNothing(world)
			}),
		))
})

describe("what spans and logs say of a connection", () => {
	const TEXT = "marker-provider-text"
	const LINEAR_TOKEN = "https://api.linear.app/oauth/token"
	const LINEAR_API = "https://api.linear.app/graphql"
	const GITHUB_TOKEN = "https://api.github.com/app/installations/42/access_tokens"
	const json = (body: Schema.JsonObject, status: number) => () => Response.json(body, { status })
	const discordRefusal = json({ message: TEXT, code: 50035 }, 400)

	/** Connects `provider`, which refuses at `page`. */
	const connectRefused = (provider: string, page: string, refusal: () => Response) =>
		Effect.gen(function* () {
			const telemetry = recordTelemetry()
			const world = yield* makeWorld({}, telemetry.layer)
			const person = world.acme.member
			const { state, cookie } = yield* world.start(person, world.acme, provider, "organization")
			installations.set("42", new Date())
			refusals.set(page, refusal)
			const back = yield* world.comeBack(
				provider,
				provider === "github" ? { installation_id: "42", state } : { code: "code", state },
				{ session: person, cookie },
			)
			return { outcome: back.outcome, recorded: telemetry.text(), lines: telemetry.lines.join("\n") }
		})

	it.each([
		[
			"linear",
			LINEAR_TOKEN,
			json({ error: "invalid_grant", error_description: TEXT }, 400),
			"token_exchange_failed",
			["status 400", "invalid_grant"],
		],
		[
			"discord",
			"https://discord.com/api/oauth2/token",
			json({ error: "invalid_grant", error_description: TEXT }, 400),
			"token_exchange_failed",
			["status 400", "invalid_grant"],
		],
		[
			"discord",
			"https://discord.com/api/v10/users/@me",
			discordRefusal,
			"account_info_failed",
			["status 400", "50035"],
		],
		["github", GITHUB_TOKEN, json({ message: TEXT }, 422), "token_exchange_failed", ["422"]],
		[
			"github",
			GITHUB_TOKEN,
			json({ token: { value: TEXT } }, 200),
			"token_exchange_failed",
			["could not be read"],
		],
		[
			"linear",
			LINEAR_API,
			json({ errors: [{ message: TEXT }] }, 200),
			"account_info_failed",
			["Linear refused the request"],
		],
		[
			"linear",
			LINEAR_API,
			json({ data: { viewer: TEXT } }, 200),
			"account_info_failed",
			["Unexpected response format"],
		],
		[
			"slack",
			"https://slack.com/api/oauth.v2.access",
			json({ ok: false, error: "invalid_code", detail: TEXT }, 200),
			"token_exchange_failed",
			["invalid_code"],
		],
		[
			"slack",
			"https://slack.com/api/oauth.v2.access",
			() => new Response(TEXT),
			"token_exchange_failed",
			["not JSON"],
		],
	] as const)("%s refusing at %s: the status or code", (provider, page, refusal, outcome, said) =>
		run(
			Effect.gen(function* () {
				const result = yield* connectRefused(provider, page, refusal)
				expect(result.outcome).toBe(outcome)
				for (const part of said) expect(result.lines).toContain(part)
				expect(result.recorded).not.toContain(TEXT)
			}),
		),
	)

	it.each([
		["a refusal", json({ error: "invalid_grant" }, 400), 1],
		["a rate limit", json({ error: "slow_down" }, 429), 4],
		["an outage", () => new Response(TEXT, { status: 503 }), 4],
		["a refusal that names a timeout", () => new Response(`${TEXT}: Timeout`, { status: 400 }), 4],
		["an unreadable answer", () => new Response(TEXT), 1],
	] as const)("%s of the token is asked as often as before", (_, refusal, times) =>
		run(
			Effect.gen(function* () {
				const result = yield* connectRefused("linear", LINEAR_TOKEN, refusal)
				expect(result.outcome).toBe("token_exchange_failed")
				expect(refused).toHaveLength(times)
				expect(result.recorded).not.toContain(TEXT)
			}),
		),
	)

	it("a finished one names the account by its id", () =>
		run(
			Effect.gen(function* () {
				const telemetry = recordTelemetry()
				const world = yield* makeWorld({}, telemetry.layer)
				const person = world.acme.member
				const { state, cookie } = yield* world.start(person, world.acme, "discord", "user")
				const back = yield* world.comeBack(
					"discord",
					{ code: "code", state },
					{ session: person, cookie },
				)
				expect(back.outcome).toBe("success")
				const line = telemetry.lines.find((entry) => entry.includes("AUDIT: Integration connected"))
				expect(line).toContain("dis-user")
				expect(telemetry.text()).not.toMatch(/marker-handle|Marker Name/)
			}),
		))
})
