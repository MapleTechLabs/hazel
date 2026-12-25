/**
 * What creating a public channel costs an org with many members connected: every one of them gains
 * the channel. Run with `BENCH=1 bunx vitest run --silent=false src/worker/objects/org-fanout.bench.test.ts`.
 *
 * Node on a laptop, so the absolute times are not a Worker's; how they grow is what matters.
 */
import { CurrentUser } from "@hazel/domain"
import type { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { type FakeSocket, makeFakeSocket } from "@hazel/sync-do/testing"
import { Effect, type Scope } from "effect"
import { describe, it } from "vitest"
import { encodePayload, rpcFor } from "../../rpc/dispatch"
import { orgTarget } from "./kinds"
import { encodeInvokePrincipal } from "./principal"
import { makeTestObjects } from "./testing"

/** Members (half of them connected) and channels. */
const SIZES = (process.env.BENCH_SIZES ?? "50x40,200x150,500x400")
	.split(",")
	.map((size) => size.split("x").map(Number) as [number, number])
const RUNS = Number(process.env.BENCH_RUNS ?? 3)

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, E>)

const median = (values: ReadonlyArray<number>) =>
	[...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!

describe.skipIf(!process.env.BENCH)("org access fan-out", () => {
	it("times channel.create", { timeout: 600_000 }, () =>
		run(
			Effect.gen(function* () {
				const rows: Array<Record<string, unknown>> = []
				for (const [memberCount, channelCount] of SIZES) {
					const objects = yield* makeTestObjects
					const orgId = crypto.randomUUID() as OrganizationId
					const org = yield* objects.get(orgTarget(orgId))
					const db = org.storage.db
					const members = Array.from({ length: memberCount }, () => crypto.randomUUID() as UserId)
					db.exec("BEGIN")
					db.prepare(`INSERT INTO organizations (id, name, slug) VALUES (?, 'Acme', 'acme')`).run(
						orgId,
					)
					members.forEach((id, i) => {
						db.prepare(
							`INSERT INTO users (id, externalId, email, firstName, lastName) VALUES (?, ?, ?, 'First', 'Last')`,
						).run(id, `ext-${id}`, `${id}@example.com`)
						db.prepare(
							`INSERT INTO organization_members (organizationId, userId, role) VALUES (?, ?, ?)`,
						).run(orgId, id, i === 0 ? "owner" : "member")
					})
					const access = db.prepare(
						`INSERT INTO channel_access (userId, channelId, organizationId) VALUES (?, ?, ?)`,
					)
					const joined = db.prepare(`INSERT INTO channel_members (channelId, userId) VALUES (?, ?)`)
					for (let c = 0; c < channelCount; c++) {
						const id = crypto.randomUUID() as ChannelId
						db.prepare(
							`INSERT INTO channels (id, name, type, organizationId) VALUES (?, ?, 'public', ?)`,
						).run(id, `channel-${c}`, orgId)
						members.forEach((member, m) => {
							access.run(member, id, orgId)
							// Everyone joined five channels and a tenth of the rest.
							if (c < 5 || (c + m) % 10 === 0) joined.run(id, member)
						})
					}
					db.exec("COMMIT")
					yield* org.afterCommit

					const sockets: Array<FakeSocket> = []
					for (const userId of members.slice(0, memberCount / 2)) {
						const socket = makeFakeSocket()
						yield* org.adopt(socket, { userId, expiresAt: null })
						yield* org.onMessage(
							socket,
							JSON.stringify({ _tag: "Hello", since: org.synced.sync.headSeq() }),
						)
						socket.clear()
						sockets.push(socket)
					}
					const rpc = yield* rpcFor("channel.create")
					const times: Array<number> = []
					let sent = 0
					for (let i = 0; i < RUNS; i++) {
						const request = {
							objectId: orgId,
							tag: "channel.create" as const,
							payload: yield* encodePayload(rpc, {
								name: `new-${i}`,
								icon: null,
								type: "public",
								organizationId: orgId,
								parentChannelId: null,
								sectionId: null,
							}),
							principal: yield* encodeInvokePrincipal({
								user: new CurrentUser.Schema({
									id: members[0]!,
									role: "member",
									email: "owner@example.com",
									isOnboarded: true,
									timezone: null,
									settings: null,
								}),
								botScopes: null,
							}),
						}
						const startedAt = performance.now()
						yield* org.invoke(request)
						times.push(performance.now() - startedAt)
						sent = 0
						for (const socket of sockets) {
							for (const frame of socket.sent) sent += frame.length
							socket.clear()
						}
					}
					rows.push({
						members: memberCount,
						connected: sockets.length,
						channels: channelCount,
						"channel.create, median ms": Number(median(times).toFixed(1)),
						"sent to sockets, kB": Math.round(sent / 1000),
					})
				}
				console.table(rows)
			}),
		),
	)
})
