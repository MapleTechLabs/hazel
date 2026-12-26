/**
 * A channel gained or lost reaches the org's open sockets as that channel's rows, not as a snapshot
 * of the whole org. Whatever is sent, a client that applied it must hold exactly what a new
 * connection's snapshot holds: nothing it lost access to, nothing missing.
 */
import { CurrentUser } from "@hazel/domain"
import type { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { type FakeSocket, makeFakeSocket } from "@hazel/sync-do/testing"
import { Cause, Effect, Exit, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { decodeExit, encodePayload, type HazelRpcTag, rpcFor } from "../../rpc/dispatch"
import { orgTarget } from "./kinds"
import { encodeInvokePrincipal } from "./principal"
import { makeOrgSource } from "./sources/org-source"
import { makeTestObjects, type TestObject } from "./testing"

const uuid = () => crypto.randomUUID()

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, E>)

type Mirror = Map<string, Map<string, unknown>>

/** What a client holds after applying every frame it was sent, by table and key. */
const mirrorOf = (org: TestObject, socket: FakeSocket): Mirror => {
	const keyOf = new Map(makeOrgSource(org.storage.sql).tables.map((table) => [table.name, table.key]))
	const mirror: Mirror = new Map()
	for (const frame of socket.frames()) {
		if (frame._tag === "Begin" && frame.reset === true) mirror.clear()
		if (frame._tag !== "Rows") continue
		const table = frame.table as string
		const rows = mirror.get(table) ?? new Map<string, unknown>()
		mirror.set(table, rows)
		for (const row of frame.upserts as Array<Record<string, unknown>>) {
			rows.set(
				keyOf
					.get(table)!
					.map((column) => String(row[column]))
					.join(":"),
				row,
			)
		}
		for (const key of frame.deletes as Array<string>) rows.delete(key)
	}
	for (const [table, rows] of mirror) if (rows.size === 0) mirror.delete(table)
	return mirror
}

const makeWorld = Effect.gen(function* () {
	const objects = yield* makeTestObjects
	const orgId = uuid() as OrganizationId
	const org = yield* objects.get(orgTarget(orgId))
	const db = org.storage.db
	const [owner, member, other, guest] = [uuid(), uuid(), uuid(), uuid()] as [UserId, UserId, UserId, UserId]
	db.prepare(`INSERT INTO organizations (id, name, slug) VALUES (?, 'Acme', 'acme')`).run(orgId)
	for (const id of [owner, member, other, guest]) {
		db.prepare(
			`INSERT INTO users (id, externalId, email, firstName, lastName) VALUES (?, ?, ?, 'First', 'Last')`,
		).run(id, `ext-${id}`, `${id}@example.com`)
		db.prepare(`INSERT INTO user_presence_status (userId, status) VALUES (?, 'online')`).run(id)
		if (id === guest) continue
		db.prepare(`INSERT INTO organization_members (organizationId, userId, role) VALUES (?, ?, ?)`).run(
			orgId,
			id,
			id === owner ? "owner" : "member",
		)
	}

	const call = (tag: HazelRpcTag, payload: unknown, user: UserId = owner) =>
		Effect.gen(function* () {
			const rpc = yield* rpcFor(tag)
			const response = yield* org.invoke({
				objectId: orgId,
				tag,
				payload: yield* encodePayload(rpc, payload),
				principal: yield* encodeInvokePrincipal({
					user: new CurrentUser.Schema({
						id: user,
						role: "member",
						email: `${user}@example.com`,
						isOnboarded: true,
						timezone: null,
						settings: null,
					}),
					botScopes: null,
				}),
			})
			const exit = yield* decodeExit(rpc, structuredClone(response).exit)
			if (Exit.isFailure(exit))
				return yield* Effect.die(new Error(`${tag}: ${Cause.pretty(exit.cause)}`))
			return exit.value as { readonly data: { readonly id: string } }
		})

	const channel = (type: "public" | "private") =>
		Effect.gen(function* () {
			const id = uuid() as ChannelId
			yield* call("channel.create", {
				id,
				name: `${type}-channel`,
				icon: null,
				type,
				organizationId: orgId,
				parentChannelId: null,
				sectionId: null,
			})
			// A row in every table that follows the channel.
			db.prepare(
				`INSERT INTO channel_activity (channelId, organizationId, lastMessageId, lastMessageAt, lastMessageAuthorId) VALUES (?, ?, ?, '2026-01-01 00:00:00.000', ?)`,
			).run(id, orgId, uuid(), owner)
			db.prepare(
				`INSERT INTO voice_participants (channelId, userId, joinedAt) VALUES (?, ?, '2026-01-01 00:00:00.000')`,
			).run(id, owner)
			db.prepare(
				`INSERT INTO channel_customers (channelId, organizationId, accountId, accountName) VALUES (?, ?, ?, 'Customer')`,
			).run(id, orgId, uuid())
			db.prepare(
				`INSERT INTO chat_sync_channel_links (syncConnectionId, hazelChannelId, externalChannelId) VALUES (?, ?, ?)`,
			).run(uuid(), id, uuid())
			yield* org.afterCommit
			return id
		})

	const connect = (userId: UserId) =>
		Effect.gen(function* () {
			const socket = makeFakeSocket()
			expect(yield* org.adopt(socket, { userId, expiresAt: null })).toBe("accepted")
			yield* org.onMessage(socket, JSON.stringify({ _tag: "Hello", since: null }))
			return socket
		})

	/** Each live client holds what a new connection of the same user is sent. */
	const expectCurrent = (live: ReadonlyArray<readonly [UserId, FakeSocket]>) =>
		Effect.forEach(
			live,
			([userId, socket]) =>
				Effect.gen(function* () {
					const fresh = yield* connect(userId)
					expect(mirrorOf(org, socket)).toEqual(mirrorOf(org, fresh))
					fresh.close(1000, "done")
				}),
			{ discard: true },
		)

	return { orgId, org, db, owner, member, other, guest, call, channel, connect, expectCurrent }
})

const resets = (socket: FakeSocket) =>
	socket.frames().filter((frame) => frame._tag === "Begin" && frame.reset === true).length

const channelIdsOf = (org: TestObject, socket: FakeSocket) => [
	...(mirrorOf(org, socket).get("channels") ?? new Map()).keys(),
]

describe("org access deltas", () => {
	it("members get and lose exactly a channel's rows, without a snapshot", () =>
		run(
			Effect.gen(function* () {
				const w = yield* makeWorld
				yield* w.channel("public")
				const secret = yield* w.channel("private")
				const live = [
					[w.owner, yield* w.connect(w.owner)],
					[w.member, yield* w.connect(w.member)],
					[w.other, yield* w.connect(w.other)],
				] as const
				const memberSocket = live[1][1]
				const otherSocket = live[2][1]
				expect(channelIdsOf(w.org, memberSocket)).not.toContain(secret)

				// Everyone gains a new public channel.
				const open = yield* w.channel("public")
				expect(channelIdsOf(w.org, memberSocket)).toContain(open)
				yield* w.expectCurrent(live)

				// One member gains the private channel (rows that existed before), then loses it.
				const joined = yield* w.call("channelMember.create", { channelId: open }, w.member)
				expect(joined.data.id).toBeDefined()
				yield* w.expectCurrent(live)
				w.db
					.prepare(`INSERT INTO channel_members (channelId, userId) VALUES (?, ?)`)
					.run(secret, w.member)
				w.db
					.prepare(
						`INSERT INTO channel_access (userId, channelId, organizationId) VALUES (?, ?, ?)`,
					)
					.run(w.member, secret, w.orgId)
				yield* w.org.afterCommit
				const held = mirrorOf(w.org, memberSocket)
				expect(held.get("channel_customers")!.has(secret)).toBe(true)
				expect(channelIdsOf(w.org, memberSocket)).toContain(secret)
				expect(channelIdsOf(w.org, otherSocket)).not.toContain(secret)
				yield* w.expectCurrent(live)

				w.db
					.prepare(`DELETE FROM channel_access WHERE userId = ? AND channelId = ?`)
					.run(w.member, secret)
				yield* w.org.afterCommit
				const left = mirrorOf(w.org, memberSocket)
				for (const table of [
					"channels",
					"channel_members",
					"channel_activity",
					"channel_customers",
				]) {
					expect(JSON.stringify([...(left.get(table) ?? new Map()).entries()])).not.toContain(
						secret,
					)
				}
				yield* w.expectCurrent(live)

				// A public channel turned private leaves the members who are not in it.
				w.db.prepare(`UPDATE channels SET type = 'private' WHERE id = ?`).run(open)
				w.db
					.prepare(`DELETE FROM channel_access WHERE channelId = ? AND userId = ?`)
					.run(open, w.other)
				yield* w.org.afterCommit
				expect(channelIdsOf(w.org, memberSocket)).toContain(open)
				expect(channelIdsOf(w.org, otherSocket)).not.toContain(open)
				yield* w.expectCurrent(live)
				// An update rewrites the access of everyone who keeps it.
				yield* w.call("channel.update", { id: open, name: "renamed" })
				yield* w.expectCurrent(live)
				yield* w.call("channel.delete", { id: open })
				expect(channelIdsOf(w.org, memberSocket)).not.toContain(open)
				yield* w.expectCurrent(live)

				// None of it reset a socket: each saw only its first snapshot.
				expect(live.map(([, socket]) => resets(socket))).toEqual([1, 1, 1])
			}),
		))

	it("a Connect guest, and a member of a mounted channel, still get a snapshot", () =>
		run(
			Effect.gen(function* () {
				const w = yield* makeWorld
				const host = yield* w.channel("private")
				const conversation = uuid()
				w.db
					.prepare(
						`INSERT INTO connect_conversations (id, hostOrganizationId, hostChannelId, createdBy) VALUES (?, ?, ?, ?)`,
					)
					.run(conversation, w.orgId, host, w.owner)
				w.db
					.prepare(
						`INSERT INTO connect_conversation_channels (conversationId, organizationId, channelId, role) VALUES (?, ?, ?, 'host')`,
					)
					.run(conversation, w.orgId, host)
				w.db
					.prepare(
						`INSERT INTO connect_participants (conversationId, channelId, userId, homeOrganizationId) VALUES (?, ?, ?, ?)`,
					)
					.run(conversation, host, w.guest, uuid())
				yield* w.org.afterCommit
				const live = [
					[w.guest, yield* w.connect(w.guest)],
					[w.member, yield* w.connect(w.member)],
				] as const
				expect(mirrorOf(w.org, live[0][1]).get("users")).toBeUndefined()

				// The guest gains the channel: the users in it and the conversation appear too.
				for (const user of [w.guest, w.member]) {
					w.db
						.prepare(
							`INSERT INTO channel_access (userId, channelId, organizationId) VALUES (?, ?, ?)`,
						)
						.run(user, host, w.orgId)
				}
				yield* w.org.afterCommit
				expect(mirrorOf(w.org, live[0][1]).get("users")!.size).toBeGreaterThan(0)
				expect(mirrorOf(w.org, live[1][1]).get("connect_conversations")!.size).toBe(1)
				expect(live.map(([, socket]) => resets(socket))).toEqual([2, 2])
				yield* w.expectCurrent(live)

				w.db.prepare(`DELETE FROM channel_access WHERE channelId = ?`).run(host)
				yield* w.org.afterCommit
				expect(mirrorOf(w.org, live[0][1]).get("users")).toBeUndefined()
				yield* w.expectCurrent(live)
			}),
		))

	it("a membership change, or very many channels at once, snapshots", () =>
		run(
			Effect.gen(function* () {
				const w = yield* makeWorld
				const member = yield* w.connect(w.member)
				w.db.exec("BEGIN")
				for (let i = 0; i < 101; i++) {
					const id = uuid()
					w.db
						.prepare(
							`INSERT INTO channels (id, name, type, organizationId) VALUES (?, 'c', 'public', ?)`,
						)
						.run(id, w.orgId)
					w.db
						.prepare(
							`INSERT INTO channel_access (userId, channelId, organizationId) VALUES (?, ?, ?)`,
						)
						.run(w.member, id, w.orgId)
				}
				w.db.exec("COMMIT")
				yield* w.org.afterCommit
				expect(resets(member)).toBe(2)
				yield* w.expectCurrent([[w.member, member]])

				w.db.prepare(`UPDATE organization_members SET role = 'admin' WHERE userId = ?`).run(w.member)
				yield* w.org.afterCommit
				expect(resets(member)).toBe(3)
				yield* w.expectCurrent([[w.member, member]])

				// Removed from the org: refused, whatever else changed in the same flush.
				w.db
					.prepare(
						`UPDATE organization_members SET deletedAt = '2026-01-01 00:00:00.000' WHERE userId = ?`,
					)
					.run(w.member)
				w.db.prepare(`DELETE FROM channel_access WHERE userId = ?`).run(w.member)
				yield* w.org.afterCommit
				expect(member.closed?.code).toBe(4003)
			}),
		))

	it("names rows only where it can: a guest's peers, or over 100 channels, mean a snapshot", () =>
		run(
			Effect.gen(function* () {
				const w = yield* makeWorld
				const open = yield* w.channel("public")
				const tables = makeOrgSource(w.org.storage.sql).tables
				const keysOf = (table: string, user: UserId, channels: ReadonlyArray<string>) =>
					tables.find(({ name }) => name === table)!.affectedKeys!(
						channels.map((id) => ({
							tbl: "channel_access",
							pk: `${user}:${id}`,
							op: "insert" as const,
						})),
					)(user)
				for (const table of ["users", "user_presence_status"]) {
					expect(keysOf(table, w.member, [open])).toEqual([])
					expect(keysOf(table, w.guest, [open])).toBe("all")
				}
				const many = Array.from({ length: 100 }, uuid)
				expect(keysOf("channels", w.member, [open, ...many.slice(1)])).toEqual([open])
				expect(keysOf("channels", w.member, [open, ...many])).toBe("all")
			}),
		))
})
