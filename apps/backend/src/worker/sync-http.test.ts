/**
 * The sync-only graph (`buildSyncApp`) answers `/sync/*` exactly as the whole graph (`buildApp`)
 * does: every case runs through both, with the real sign-in, session lookup and directory over one
 * D1, and compares the answer, the socket's close code, what the objects were sent and the spans.
 */
import { SYNC_MUX_SUBPROTOCOL, SYNC_SUBPROTOCOL } from "@hazel/domain/sync"
import type { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import type { HttpEffect } from "alchemy/Http"
import { Context, Effect, Layer, Tracer } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { AgentAccess } from "../services/agent-access"
import { Directory } from "../services/directory"
import { makeFetch } from "./fetch"
import { buildApp } from "./http"
import { makeFakeApiEnv } from "./http-testing"
import { OBJECT_ID_HEADER, PRINCIPAL_HEADER, WARM_HEADER } from "./objects/principal"
import { DIRECTORY_DB_BINDING, directoryBinding } from "./platform"
import { buildSyncApp } from "./sync-http"

const api = "https://api.hazel.test"
const appOrigin = "https://app.hazel.test"
const devSecret = "dev-secret-for-tests"
const DAY_MS = 24 * 60 * 60 * 1000

interface SignedInUser {
	readonly userId: UserId
	/** The session credential. */
	readonly session: string
	readonly accessToken: string
}

class FakeSocket extends EventTarget {
	readyState = 1
	readonly sent: Array<string> = []
	closedWith: { readonly code: number; readonly reason: string } | undefined
	accept() {}
	send(data: string) {
		this.sent.push(data)
	}
	close(code = 1000, reason = "") {
		this.readyState = 3
		this.closedWith ??= { code, reason }
	}
	receive(data: string) {
		this.dispatchEvent(new MessageEvent("message", { data }))
	}
}

/** The server ends of the sockets the routes made, in order. */
let servers: Array<FakeSocket> = []
/** What the objects were sent. */
let forwarded: Array<Record<string, unknown>> = []

const namespaceOf = (kind: string) => ({
	getByName: (name: string) => ({
		fetch: (request: Request) => {
			forwarded.push({
				kind,
				name,
				url: request.url,
				principal: request.headers.get(PRINCIPAL_HEADER),
				objectId: request.headers.get(OBJECT_ID_HEADER),
				warm: request.headers.get(WARM_HEADER),
				traced: request.headers.has("traceparent"),
				protocol: request.headers.get("sec-websocket-protocol"),
			})
			return Promise.resolve(Object.assign(new Response("upgraded"), { webSocket: new FakeSocket() }))
		},
	}),
})

const settle = async () => {
	for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 1))
}

/** Runs `request` through `handler` as one event; everything a client, an object or a trace sees of it. */
const observe = async (handler: HttpEffect, request: Request, frames: ReadonlyArray<unknown> = []) => {
	servers = []
	forwarded = []
	const spans: Array<Tracer.NativeSpan> = []
	const tracer = Tracer.make({
		span: (span) => {
			const recorded = new Tracer.NativeSpan(span)
			spans.push(recorded)
			return recorded
		},
	})
	const exit = await Effect.runPromiseExit(
		(handler as Effect.Effect<HttpServerResponse.HttpServerResponse, unknown, never>).pipe(
			Effect.withSpan("http.server"),
			Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(request)),
			Effect.scoped,
			Effect.provideContext(Context.make(Tracer.Tracer, tracer)),
		) as Effect.Effect<HttpServerResponse.HttpServerResponse, unknown>,
	)
	for (const frame of frames) servers.at(-1)?.receive(JSON.stringify(frame))
	await settle()
	const response = exit._tag === "Success" ? HttpServerResponse.toWeb(exit.value) : undefined
	return {
		failure: exit._tag === "Failure" ? String(exit.cause) : undefined,
		status: response?.status,
		headers: response === undefined ? undefined : Object.fromEntries(response.headers),
		body: await response?.text(),
		sockets: servers.map((socket) => ({ sent: [...socket.sent], closed: socket.closedWith })),
		forwarded: [...forwarded].sort((a, b) => String(a.name).localeCompare(String(b.name))),
		route: spans.find((span) => span.name === "http.server")?.attributes.get("http.route"),
		spans: spans.map((span) => span.name).sort(),
	}
}

describe("the sync-only graph", () => {
	let whole: HttpEffect
	let syncOnly: HttpEffect
	let env: Awaited<ReturnType<typeof makeFakeApiEnv>>["env"] & Record<string, unknown>
	let calls: Array<string>
	let user: SignedInUser
	let agentTokens: { readonly customers: string; readonly other: string }
	const ownOrg = crypto.randomUUID() as OrganizationId
	const otherOrg = crypto.randomUUID() as OrganizationId
	const mounted = crypto.randomUUID() as ChannelId
	const host = crypto.randomUUID() as ChannelId

	const stubWorkerd = () => {
		class FakePair {
			0 = {}
			1 = new FakeSocket()
			constructor() {
				servers.push(this[1])
			}
		}
		// Node's Response refuses status 101; workerd's does not.
		class WorkerdResponse extends Response {
			constructor(body?: BodyInit | null, init?: ResponseInit & { webSocket?: unknown }) {
				super(body, init?.status === 101 ? { ...init, status: 200 } : init)
			}
		}
		vi.stubGlobal("WebSocketPair", FakePair)
		vi.stubGlobal("Response", WorkerdResponse)
	}

	beforeAll(async () => {
		const fake = await makeFakeApiEnv()
		calls = fake.calls
		env = {
			...fake.env,
			// The dev sign-in mints the real session the cases use.
			HAZEL_STAGE: "pr",
			DEV_SIGNIN_SECRET: devSecret,
			OrgObject: namespaceOf("org"),
			ChannelObject: namespaceOf("channel"),
			UserObject: namespaceOf("user"),
			CustomersObject: namespaceOf("customers"),
		}
		whole = await Effect.runPromise(buildApp(Context.empty(), env, {} as never, {} as never, {} as never))
		syncOnly = await Effect.runPromise(buildSyncApp(Context.empty(), env))

		const post = async (path: string, bearer: string, body: unknown) => {
			const response = await Effect.runPromise(
				(whole as Effect.Effect<HttpServerResponse.HttpServerResponse, unknown, never>).pipe(
					Effect.provideService(
						HttpServerRequest.HttpServerRequest,
						HttpServerRequest.fromWeb(
							new Request(`${api}${path}`, {
								method: "POST",
								headers: {
									origin: appOrigin,
									authorization: `Bearer ${bearer}`,
									"content-type": "application/json",
									"x-effect-auth-csrf": "1",
								},
								body: JSON.stringify(body),
							}),
						),
					),
					Effect.scoped,
				) as Effect.Effect<HttpServerResponse.HttpServerResponse>,
			)
			const web = HttpServerResponse.toWeb(response)
			expect(web.status, `${path}: ${await web.clone().text()}`).toBe(200)
			return (await web.json()) as Record<string, string>
		}
		const signedIn = await post("/internal/dev/sign-in", devSecret, { email: "ada@example.com" })
		const { token } = await post("/auth/token", signedIn.sessionToken!, { payload: {} })
		user = { userId: signedIn.userId as UserId, session: signedIn.sessionToken!, accessToken: token! }

		agentTokens = await Effect.runPromise(
			Effect.gen(function* () {
				const directory = yield* Directory
				yield* directory.upsertMembership({
					userId: user.userId,
					organizationId: ownOrg,
					deletedAt: null,
				})
				yield* directory.upsertChannel({
					channelId: mounted,
					organizationId: ownOrg,
					hostChannelId: host,
					deletedAt: null,
				})
				const agents = yield* AgentAccess
				const tokenWith = (scopes: Parameters<typeof agents.createPersonalToken>[0]["scopes"]) =>
					Effect.map(
						agents.createPersonalToken({ userId: user.userId, name: "agent", scopes }),
						({ token }) => token,
					)
				return {
					customers: yield* tokenWith(["customers:read"]),
					other: yield* tokenWith(["messages:read"]),
				}
			}).pipe(
				Effect.provide(
					AgentAccess.layer.pipe(Layer.provideMerge(Directory.layerD1(directoryBinding(env)))),
				),
			),
		)

		// First uses do work of their own (the session storage's validation, once per graph; a grant's
		// `lastUsedAt`, once per 5 minutes): done here, so each case compares two graphs in one state.
		stubWorkerd()
		for (const graph of [whole, syncOnly]) {
			await observe(graph, mux(user.session)())
			for (const token of Object.values(agentTokens)) {
				await observe(graph, stream(`customers/${ownOrg}`, token)())
			}
		}
		vi.unstubAllGlobals()
	}, 60_000)

	beforeEach(stubWorkerd)
	afterEach(() => {
		vi.useRealTimers()
		vi.unstubAllGlobals()
	})

	const socket = (path: string, protocols: string | null, origin: string | null = appOrigin) => {
		const headers = new Headers({ upgrade: "websocket" })
		if (protocols !== null) headers.set("sec-websocket-protocol", protocols)
		if (origin !== null) headers.set("origin", origin)
		return () => new Request(`${api}${path}`, { headers })
	}
	const mux = (token: string, origin?: string | null) =>
		socket("/sync/mux", `${SYNC_MUX_SUBPROTOCOL}, ${token}`, origin)
	const stream = (source: string, token: string, origin?: string | null) =>
		socket(`/sync/${source}`, `${SYNC_SUBPROTOCOL}, ${token}`, origin)
	const warm = (query: string, headers: Record<string, string>) => () =>
		new Request(`${api}/sync/warm${query}`, { method: "POST", headers })
	const cookie = (value: string) => `__Host-effect-auth-session=${value}`
	const open = (id: number, kind: string, sourceId: string, token: string) => ({
		_tag: "Open",
		id,
		kind,
		sourceId,
		token,
	})

	/** The same request through both graphs; what they agree on. */
	const both = async (request: () => Request, frames?: ReadonlyArray<unknown>) => {
		const expected = await observe(whole, request(), frames)
		const actual = await observe(syncOnly, request(), frames)
		expect(actual).toEqual(expected)
		return actual
	}

	const reauth = { code: 4001, reason: "invalid_token" }

	it("opens a mux socket for an access token or a session, and its streams", async () => {
		for (const token of [user.accessToken, user.session]) {
			const result = await both(mux(token), [
				open(1, "user", user.userId, token),
				open(2, "channel", mounted, token),
				open(3, "customers", otherOrg, token),
				open(4, "org", ownOrg, "not-a-token"),
			])
			expect(result.sockets).toHaveLength(1)
			expect(result.sockets[0]!.closed).toBeUndefined()
			expect(result.forwarded.map(({ kind }) => kind).sort()).toEqual(["channel", "user"])
			// A mounted channel opens its host's object.
			expect(result.forwarded.find(({ kind }) => kind === "channel")!.name).toBe(host)
			expect(result.route).toBe("/sync/mux")
			expect(result.spans).toContain("SyncRoute.muxUpgrade")
		}
	})

	it("closes a mux socket with 4001 without a good token: missing, foreign, a bot's, an agent's", async () => {
		const forged = `${user.accessToken.slice(0, -4)}AAAA`
		for (const token of ["not-a-session", "hzl_bot_0123456789abcdef", forged, agentTokens.customers]) {
			expect((await both(mux(token))).sockets).toEqual([{ sent: [], closed: reauth }])
		}
		for (const protocols of [null, SYNC_MUX_SUBPROTOCOL, `${SYNC_SUBPROTOCOL}, ${user.accessToken}`]) {
			const { sockets } = await both(socket("/sync/mux", protocols))
			expect(sockets).toEqual([{ sent: [], closed: { code: 4001, reason: "missing_token" } }])
		}
	})

	it("closes with 4001 once the access token or the session has expired", async () => {
		vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 40 * DAY_MS })
		for (const token of [user.accessToken, user.session]) {
			expect((await both(mux(token))).sockets).toEqual([{ sent: [], closed: reauth }])
			expect((await both(stream(`user/${user.userId}`, token))).sockets).toEqual([
				{ sent: [], closed: reauth },
			])
		}
		const cookied = warm("", { origin: appOrigin, cookie: cookie(user.session) })
		expect((await both(cookied)).status).toBe(401)
	})

	it("forwards a source's socket, and refuses an organization the user is not in", async () => {
		const own = await both(stream(`customers/${ownOrg}`, user.accessToken))
		expect(own.forwarded).toHaveLength(1)
		const other = await both(stream(`customers/${otherOrg}`, user.accessToken))
		expect(other.forwarded).toEqual([])
		expect(other.sockets[0]!.closed).toEqual({ code: 4003, reason: "not_a_member" })
	})

	it("opens only the customers source for an agent, and only with its scope", async () => {
		const allowed = async (source: string, token: string) =>
			(await both(stream(source, token))).forwarded.length === 1
		// The agent socket's expiry counts from now: hold it still over the two graphs.
		vi.useFakeTimers({ toFake: ["Date"], now: Date.now() })
		expect(await allowed(`customers/${ownOrg}`, agentTokens.customers)).toBe(true)
		expect(await allowed(`customers/${otherOrg}`, agentTokens.customers)).toBe(false)
		expect(await allowed(`org/${ownOrg}`, agentTokens.customers)).toBe(false)
		expect(await allowed(`customers/${ownOrg}`, agentTokens.other)).toBe(false)
	})

	it("warms for a bearer or a cookie from the app, and refuses the rest", async () => {
		const query = `?org=${ownOrg}&org=${otherOrg}&channel=${mounted}`
		const session = cookie(user.session)
		const cases: ReadonlyArray<readonly [Record<string, string>, number]> = [
			[{ origin: appOrigin, cookie: session }, 204],
			[{ authorization: `Bearer ${user.accessToken}` }, 204],
			[{ authorization: `Bearer ${user.session}` }, 204],
			[{ origin: "https://evil.test", cookie: session }, 401],
			[{ cookie: session }, 401],
			[{ origin: appOrigin, cookie: cookie("gone") }, 401],
			[{ origin: appOrigin }, 401],
			[{ authorization: "Bearer hzl_bot_0123456789abcdef" }, 401],
		]
		for (const [headers, status] of cases) {
			const result = await both(warm(query, headers))
			expect(result.status).toBe(status)
			expect(result.forwarded.map(({ name }) => name).sort()).toEqual(
				status === 204 ? [host, ownOrg, user.userId].sort() : [],
			)
		}
	})

	it("applies the same CORS policy and answers what is not a route the same", async () => {
		for (const origin of [appOrigin, "https://evil.test", null]) {
			await both(mux(user.accessToken, origin))
			await both(stream(`user/${user.userId}`, user.accessToken, origin))
			const headers: Record<string, string> = origin === null ? {} : { origin }
			for (const [method, path] of [
				["GET", "/sync/mux"],
				["GET", `/sync/user/${user.userId}`],
				["HEAD", "/sync/mux"],
				["GET", "/sync/"],
				["GET", "/sync/unknown/x"],
				["POST", "/sync/mux"],
				["DELETE", "/sync/warm"],
				["OPTIONS", "/sync/mux"],
			]) {
				await both(() => new Request(`${api}${path}`, { method, headers }))
			}
		}
	})

	it("loads the session store for the first session credential, not for access tokens", async () => {
		// The auth library's check of its tables, as `calls` labels it.
		const validations = () =>
			calls.filter((call) => call.includes("with requested(relation, name)")).length
		const directoryDb = env[DIRECTORY_DB_BINDING]
		let down = false
		// As D1 fails: when a statement runs, not when it is prepared.
		type Statement = ReturnType<typeof directoryDb.prepare>
		const run = <A>(query: () => Promise<A>) => (down ? Promise.reject(new Error("D1 down")) : query())
		const flakyStatement = (statement: Statement): Statement => ({
			rows: statement.rows,
			bind: (...params) => flakyStatement(statement.bind(...params)),
			all: () => run(statement.all),
			raw: () => run(statement.raw),
		})
		const flaky: typeof directoryDb = {
			prepare: (sql) => flakyStatement(directoryDb.prepare(sql)),
			batch: (statements) => run(() => directoryDb.batch(statements)),
		}
		const graph = await Effect.runPromise(
			buildSyncApp(Context.empty(), { ...env, [DIRECTORY_DB_BINDING]: flaky }),
		)
		const closedWith = async (token: string) => {
			const { sockets, status } = await observe(graph, mux(token)())
			return { status, closed: sockets[0]?.closed }
		}
		const opened = { status: 200, closed: undefined }

		const before = validations()
		expect(await closedWith(user.accessToken)).toEqual(opened)
		expect(validations()).toBe(before)

		// A store that cannot be reached opens nothing, and is tried again.
		down = true
		expect(await closedWith(user.session)).toEqual({
			status: 200,
			closed: { code: 1011, reason: "unavailable" },
		})
		down = false
		expect(await closedWith(user.session)).toEqual(opened)
		const loaded = validations()
		expect(loaded).toBeGreaterThan(before)
		expect(await closedWith(user.session)).toEqual(opened)
		expect(validations()).toBe(loaded)
	})

	it("serves /sync only until the whole graph is built, and nothing else", async () => {
		const named = (name: string): HttpEffect => Effect.succeed(HttpServerResponse.text(name))
		let builds = 0
		const app = Effect.sync(() => {
			builds++
			return named("whole")
		})
		const fetch = makeFetch(app, {}, Effect.succeed(named("sync")))
		const bodyOf = async (path: string) =>
			(await observe(fetch as HttpEffect, new Request(`${api}${path}`))).body
		expect(await bodyOf("/sync/mux")).toBe("sync")
		expect(await bodyOf("/sync/warm?org=x")).toBe("sync")
		expect(builds).toBe(0)
		expect(await bodyOf("/synced")).toBe("whole")
		expect(await bodyOf("/sync/mux")).toBe("whole")
	})
})
