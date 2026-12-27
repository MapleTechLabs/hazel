/**
 * The channel source's message window: the snapshot carries the newest messages (plus older pinned
 * ones) and only their dependents; `LoadOlder` pages the rest.
 */
import type { SyncPageCursor } from "@hazel/domain/sync"
import type { ChannelId } from "@hazel/schema"
import { type FakeSocket, makeFakeSocket } from "@hazel/sync-do/testing"
import { Effect, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { channelTarget } from "../kinds"
import { makeTestObjects, type TestObject } from "../testing"
import { MESSAGE_SNAPSHOT_LIMIT, PINNED_SNAPSHOT_LIMIT } from "./channel-source"

const uuid = () => crypto.randomUUID()

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, E>)

type Frame = { readonly _tag: string } & Record<string, any>

const rowsOf = (socket: FakeSocket, table: string): Array<Record<string, any>> =>
	(socket.frames() as Array<Frame>)
		.filter((frame) => frame._tag === "Rows" && frame.table === table)
		.flatMap((frame) => frame.upserts)

/** SQLite's timestamp text for second `n` of a fixed day. */
const at = (n: number) =>
	new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString().replace("T", " ").slice(0, 23)

describe("channel source paging", () => {
	it("snapshots the newest messages with their dependents and pages the rest", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const channelId = uuid() as ChannelId
				const channel = yield* objects.get(channelTarget(channelId))
				const db = channel.storage.db
				const [viewer, orgId] = [uuid(), uuid()]
				db.prepare(
					`INSERT INTO channel_viewers (userId, organizationId, role) VALUES (?, ?, 'member')`,
				).run(viewer, orgId)
				// Messages 0…4 share a timestamp; the snapshot window ends right above them.
				const total = MESSAGE_SNAPSHOT_LIMIT + 5
				const ids = Array.from({ length: total }, () => uuid())
				const insert = db.prepare(
					`INSERT INTO messages (id, channelId, authorId, content, createdAt) VALUES (?, ?, ?, ?, ?)`,
				)
				ids.forEach((id, i) => insert.run(id, channelId, viewer, `m${i}`, at(i < 5 ? 0 : i)))
				const newest = ids[total - 1]!
				const react = db.prepare(
					`INSERT INTO message_reactions (id, messageId, channelId, userId, emoji) VALUES (?, ?, ?, ?, '👍')`,
				)
				react.run("r-old", ids[0], channelId, viewer)
				react.run("r-new", newest, channelId, viewer)
				db.prepare(
					`INSERT INTO pinned_messages (id, channelId, messageId, pinnedBy) VALUES ('p-old', ?, ?, ?)`,
				).run(channelId, ids[1], viewer)
				const attach = db.prepare(
					`INSERT INTO attachments (id, organizationId, channelId, messageId, fileName, fileSize, uploadedBy)
					VALUES (?, ?, ?, ?, 'f.png', 1, ?)`,
				)
				attach.run("a-old", orgId, channelId, ids[2], viewer)
				attach.run("a-new", orgId, channelId, newest, viewer)
				attach.run("a-pending", orgId, channelId, null, viewer)
				// A deleted message is invisible and never counts toward a window.
				insert.run(uuid(), channelId, viewer, "gone", at(total + 1))
				db.prepare(`UPDATE messages SET deletedAt = ? WHERE content = 'gone'`).run(at(total + 2))
				yield* channel.afterCommit

				const socket = makeFakeSocket()
				expect(yield* channel.adopt(socket, { userId: viewer, expiresAt: null } as never)).toBe(
					"accepted",
				)
				yield* channel.onMessage(socket, JSON.stringify({ _tag: "Hello", since: null, paging: true }))

				expect(socket.frames().at(-1)).toMatchObject({ _tag: "Ready", paging: true })
				const begin = socket.frames()[0] as Frame
				const oldest = { createdAt: new Date(`${at(5)}Z`).toISOString(), id: ids[5] }
				expect(begin).toMatchObject({
					_tag: "Begin",
					reset: true,
					windows: [{ table: "messages", oldest, hasMore: true }],
				})
				const sent = rowsOf(socket, "messages").map((row) => row.id)
				// The window, plus the pinned message older than it.
				expect(sent.length).toBe(MESSAGE_SNAPSHOT_LIMIT + 1)
				expect(sent.slice(0, MESSAGE_SNAPSHOT_LIMIT)).toEqual(ids.slice(5).reverse())
				expect(sent.at(-1)).toBe(ids[1])
				expect(rowsOf(socket, "message_reactions").map((row) => row.id)).toEqual(["r-new"])
				expect(rowsOf(socket, "pinned_messages").map((row) => row.id)).toEqual(["p-old"])
				expect(
					rowsOf(socket, "attachments")
						.map((row) => row.id)
						.sort(),
				).toEqual(["a-new", "a-pending"])

				socket.clear()
				yield* channel.onMessage(
					socket,
					JSON.stringify({
						_tag: "LoadOlder",
						requestId: 1,
						table: "messages",
						before: oldest,
						limit: 50,
					}),
				)
				expect(socket.frames()[0]).toMatchObject({
					_tag: "Begin",
					reset: false,
					request: 1,
					windows: [{ table: "messages", hasMore: false }],
				})
				expect(
					rowsOf(socket, "messages")
						.map((row) => row.id)
						.sort(),
				).toEqual(ids.slice(0, 5).sort())
				expect(rowsOf(socket, "message_reactions").map((row) => row.id)).toEqual(["r-old"])
				expect(rowsOf(socket, "attachments").map((row) => row.id)).toEqual(["a-old"])
				expect(rowsOf(socket, "pinned_messages").map((row) => row.id)).toEqual(["p-old"])

				// A reply target past the window, by id, with its dependents; Ready advertised it.
				socket.clear()
				yield* channel.onMessage(
					socket,
					JSON.stringify({
						_tag: "LoadByIds",
						requestId: 2,
						table: "messages",
						ids: [ids[2], uuid()],
					}),
				)
				expect(socket.frames()[0]).toEqual({ _tag: "Begin", reset: false, request: 2 })
				expect(rowsOf(socket, "messages").map((row) => row.id)).toEqual([ids[2]])
				expect(rowsOf(socket, "attachments").map((row) => row.id)).toEqual(["a-old"])
			}),
		))

	it("caps the older pinned messages a snapshot carries but sends every pin row", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const channelId = uuid() as ChannelId
				const channel = yield* objects.get(channelTarget(channelId))
				const db = channel.storage.db
				const viewer = uuid()
				db.prepare(
					`INSERT INTO channel_viewers (userId, organizationId, role) VALUES (?, ?, 'member')`,
				).run(viewer, uuid())
				// Every message older than the window is pinned.
				const older = PINNED_SNAPSHOT_LIMIT + 20
				const total = older + MESSAGE_SNAPSHOT_LIMIT
				const ids = Array.from({ length: total }, () => uuid())
				const insert = db.prepare(
					`INSERT INTO messages (id, channelId, authorId, content, createdAt) VALUES (?, ?, ?, ?, ?)`,
				)
				const pin = db.prepare(
					`INSERT INTO pinned_messages (id, channelId, messageId, pinnedBy) VALUES (?, ?, ?, ?)`,
				)
				ids.forEach((id, i) => {
					insert.run(id, channelId, viewer, `m${i}`, at(i))
					if (i < older) pin.run(uuid(), channelId, id, viewer)
				})
				yield* channel.afterCommit

				const socket = makeFakeSocket()
				yield* channel.adopt(socket, { userId: viewer, expiresAt: null } as never)
				yield* channel.onMessage(socket, JSON.stringify({ _tag: "Hello", since: null, paging: true }))

				const sent = rowsOf(socket, "messages").map((row) => row.id)
				expect(sent.length).toBe(MESSAGE_SNAPSHOT_LIMIT + PINNED_SNAPSHOT_LIMIT)
				// The pins sent are the newest of the older ones.
				expect(new Set(sent.slice(MESSAGE_SNAPSHOT_LIMIT))).toEqual(
					new Set(ids.slice(older - PINNED_SNAPSHOT_LIMIT, older)),
				)
				// Every pin, so the client can load the messages past the cap by id.
				expect(rowsOf(socket, "pinned_messages").length).toBe(older)
			}),
		))
})

/** A channel object with ten viewers, one of them `viewer`. */
const makeChannel = Effect.gen(function* () {
	const objects = yield* makeTestObjects
	const channelId = uuid() as ChannelId
	const channel = yield* objects.get(channelTarget(channelId))
	const viewer = uuid()
	const orgId = uuid()
	const insert = channel.storage.db.prepare(
		`INSERT INTO channel_viewers (userId, organizationId, role) VALUES (?, ?, 'member')`,
	)
	for (const userId of [viewer, ...Array.from({ length: 9 }, uuid)]) insert.run(userId, orgId)
	yield* channel.afterCommit
	return { channel, channelId, viewer }
})

const open = (channel: TestObject, viewer: string) =>
	Effect.gen(function* () {
		const socket = makeFakeSocket()
		yield* channel.adopt(socket, { userId: viewer, expiresAt: null } as never)
		yield* channel.onMessage(socket, JSON.stringify({ _tag: "Hello", since: null, paging: true }))
		return socket
	})

const loadOlder = (channel: TestObject, socket: FakeSocket, before: SyncPageCursor, limit: number) =>
	Effect.suspend(() => {
		socket.clear()
		return channel.onMessage(
			socket,
			JSON.stringify({ _tag: "LoadOlder", requestId: 1, table: "messages", before, limit }),
		)
	})

describe("channel source queries", () => {
	for (const analyzed of [false, true]) {
		it(`reads a page along the createdAt index ${analyzed ? "with" : "without"} ANALYZE statistics`, () =>
			run(
				Effect.gen(function* () {
					const { channel, channelId, viewer } = yield* makeChannel
					const { db, sql } = channel.storage
					const message = db.prepare(
						`INSERT INTO messages (id, channelId, authorId, content, createdAt) VALUES (?, ?, ?, 'm', ?)`,
					)
					const attach = db.prepare(
						`INSERT INTO attachments (id, organizationId, channelId, messageId, fileName, fileSize, uploadedBy)
						VALUES (?, ?, ?, ?, 'f.png', 1, ?)`,
					)
					const link = db.prepare(
						`INSERT INTO chat_sync_message_links (id, channelLinkId, hazelMessageId, externalMessageId)
						VALUES (?, ?, ?, ?)`,
					)
					const linkId = uuid()
					const orgId = uuid()
					for (let i = 0; i < 1000; i++) {
						const id = uuid()
						message.run(id, channelId, viewer, at(i))
						attach.run(uuid(), orgId, channelId, id, viewer)
						link.run(uuid(), linkId, id, `e${i}`)
					}
					yield* channel.afterCommit
					if (analyzed) db.exec("ANALYZE")

					const plans: Array<{ readonly query: string; readonly plan: string }> = []
					const exec = sql.exec
					sql.exec = ((query: string, ...bindings: Array<string>) => {
						if (/^\s*SELECT/.test(query)) {
							const steps = db.prepare(`EXPLAIN QUERY PLAN ${query}`).all(...bindings)
							plans.push({ query, plan: steps.map((step) => String(step.detail)).join("\n") })
						}
						return exec(query, ...bindings)
					}) as typeof exec
					const expectPagePlans = () => {
						const page = plans.filter(({ query }) => /FROM "messages"[^]*LIMIT 81/.test(query))
						expect(page.length).toBe(1)
						// In index order, so it stops at the limit; only messages of the same instant are sorted.
						expect(page[0]!.plan).toMatch(/messages USING INDEX messages_created_at_idx/)
						expect(page[0]!.plan).toMatch(/USE TEMP B-TREE FOR LAST TERM OF ORDER BY/)
						expect(page[0]!.plan).not.toMatch(/MULTI-INDEX OR/)
						// Nor do the page's attachments and links go through every row that is not deleted.
						for (const { plan } of plans) expect(plan).not.toMatch(/deleted_at_idx/)
						plans.splice(0)
					}

					const socket = yield* open(channel, viewer)
					expectPagePlans()
					const before = { createdAt: new Date(`${at(500)}Z`).toISOString(), id: uuid() }
					yield* loadOlder(channel, socket, before, MESSAGE_SNAPSHOT_LIMIT)
					expect(rowsOf(socket, "messages").length).toBe(MESSAGE_SNAPSHOT_LIMIT)
					expectPagePlans()
				}),
			))
	}

	/** The page query as it was before it was written for the planner: the rows and order to keep. */
	const reference = (channel: TestObject, before: SyncPageCursor | null, limit: number, pinned = false) => {
		const text = before === null ? "" : before.createdAt.replace("T", " ").slice(0, 23)
		return channel.storage.db
			.prepare(
				`SELECT id FROM messages WHERE deletedAt IS NULL
				${pinned ? "AND id IN (SELECT messageId FROM pinned_messages)" : ""}
				${before === null ? "" : "AND (createdAt < ? OR (createdAt = ? AND id < ?))"}
				ORDER BY createdAt DESC, id DESC LIMIT ${limit}`,
			)
			.all(...(before === null ? [] : [text, text, before.id]))
			.map((row) => String(row.id))
	}

	const channels = [
		{ name: "empty", total: 0, perInstant: 1, deleted: 0 },
		{ name: "only deleted messages", total: 50, perInstant: 1, deleted: 1 },
		{ name: "exactly one snapshot", total: MESSAGE_SNAPSHOT_LIMIT, perInstant: 1, deleted: 0 },
		{ name: "one more than a snapshot", total: MESSAGE_SNAPSHOT_LIMIT + 1, perInstant: 1, deleted: 0 },
		{ name: "distinct times", total: 400, perInstant: 1, deleted: 0.1 },
		{ name: "shared times", total: 400, perInstant: 7, deleted: 0.3 },
		{ name: "one time for every message", total: 300, perInstant: 300, deleted: 0.1 },
		{ name: "mostly deleted", total: 600, perInstant: 3, deleted: 0.8 },
	]
	for (const { name, total, perInstant, deleted } of channels) {
		it(`pages the same messages in the same order as before: ${name}`, () =>
			run(
				Effect.gen(function* () {
					const { channel, channelId, viewer } = yield* makeChannel
					const { db } = channel.storage
					// A fixed sequence, so a failure repeats.
					let seed = total + perInstant
					const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
					const insert = db.prepare(
						`INSERT INTO messages (id, channelId, authorId, content, createdAt, deletedAt, threadChannelId, replyToMessageId)
						VALUES (?, ?, ?, 'm', ?, ?, ?, ?)`,
					)
					const pin = db.prepare(
						`INSERT INTO pinned_messages (id, channelId, messageId, pinnedBy) VALUES (?, ?, ?, ?)`,
					)
					let previous: string | null = null
					for (let i = 0; i < total; i++) {
						// Random leading digits: ids do not follow the order the messages were written in.
						const id = `${Math.floor(random() * 0xffffffff)
							.toString(16)
							.padStart(8, "0")}-0000-4000-8000-${String(i).padStart(12, "0")}`
						insert.run(
							id,
							channelId,
							viewer,
							at(Math.floor(i / perInstant)),
							random() < deleted ? at(total) : null,
							random() < 0.2 ? uuid() : null,
							random() < 0.2 ? previous : null,
						)
						if (random() < 0.1) pin.run(uuid(), channelId, id, viewer)
						previous = id
					}
					yield* channel.afterCommit

					const socket = yield* open(channel, viewer)
					const all = reference(channel, null, total)
					const window = (socket.frames()[0] as Frame).windows[0]
					const newest = reference(channel, null, MESSAGE_SNAPSHOT_LIMIT)
					const hasMore = all.length > MESSAGE_SNAPSHOT_LIMIT
					const pinned = hasMore
						? reference(channel, window.oldest, PINNED_SNAPSHOT_LIMIT, true)
						: []
					expect(rowsOf(socket, "messages").map((row) => row.id)).toEqual([...newest, ...pinned])
					expect(window.hasMore).toBe(hasMore)

					for (const limit of [37, 200]) {
						// A socket per walk: each may only send so many requests.
						const socket = yield* open(channel, viewer)
						const seen = [...newest]
						let cursor: SyncPageCursor | null = window.oldest
						let more: boolean = window.hasMore
						while (more && cursor !== null) {
							yield* loadOlder(channel, socket, cursor, limit)
							const page = rowsOf(socket, "messages").map((row) => row.id)
							expect(page).toEqual(reference(channel, cursor, limit))
							seen.push(...page)
							const next: Frame = (socket.frames()[0] as Frame).windows[0]
							cursor = next.oldest
							more = next.hasMore
						}
						expect(seen).toEqual(all)
					}
				}),
			))
	}
})
