/** The one-time totals about ended shares (`org/share-check.ts`): what they count, and that nothing is removed. */
import type { ChannelId, ConnectConversationId } from "@hazel/schema"
import { Effect, Logger } from "effect"
import { describe, expect, it } from "vitest"
import { makeSharedWorld } from "./access-testing"
import {
	attributesOf,
	clearCount,
	dump,
	execute,
	markerOf,
	metaOf,
	reportsOf,
	traced,
} from "./one-time-count-testing"
import { MESSAGES_PER_STEP, SHARES_PER_STEP } from "./org/share-check"
import type { TestObject } from "./testing"
import { firstRow, run, uuid } from "./thread-testing"

const START = Date.parse("2026-01-01T00:00:00.000Z")
const DAY = 24 * 60 * 60_000
const stored = (time: number) => new Date(time).toISOString().replace("T", " ").replace("Z", "")

const alarms = (org: TestObject, times: number) =>
	Effect.map(traced(org, times), (spans) => reportsOf(spans, "shareCheck").map(attributesOf))

/** The guest organization of a shared channel, not counted yet. */
const makeGuest = Effect.gen(function* () {
	const { beta, guestOwner, mountId } = yield* makeSharedWorld
	const org = beta.object
	clearCount(org, "shareCheck")

	/** A share of `conversationId` that ended a day after it began, `days` in, with its channel. */
	const addEnded = (options: {
		readonly conversationId: string
		readonly days?: number
		readonly read?: boolean
		readonly channelDeleted?: boolean
	}) => {
		const channelId = uuid() as ChannelId
		const from = START + (options.days ?? 0) * DAY
		execute(
			org,
			`INSERT INTO channels (id, name, type, organizationId, deletedAt) VALUES (?, 'Channel name', 'private', ?, ?)`,
			channelId,
			beta.id,
			options.channelDeleted === true ? stored(from + DAY) : null,
		)
		execute(
			org,
			`INSERT INTO connect_conversation_channels (id, conversationId, organizationId, channelId, role, isActive, createdAt, deletedAt) VALUES (?, ?, ?, ?, 'guest', 0, ?, ?)`,
			uuid(),
			options.conversationId,
			beta.id,
			channelId,
			stored(from),
			stored(from + DAY),
		)
		if (options.read !== false) {
			execute(
				org,
				`INSERT INTO channel_access (userId, channelId, organizationId) VALUES (?, ?, ?)`,
				guestOwner,
				channelId,
				beta.id,
			)
		}
		return { channelId, end: from + DAY }
	}
	const index = (channelId: ChannelId, createdAt: number) =>
		execute(
			org,
			`INSERT INTO message_search (messageId, channelId, authorId, createdAt, content) VALUES (?, ?, ?, ?, 'Message text')`,
			uuid(),
			channelId,
			guestOwner,
			createdAt,
		)
	/** Settle the rows above: the change log's cursor moves in an alarm, before the count. */
	const planted = Effect.gen(function* () {
		yield* alarms(org, 3)
		clearCount(org, "shareCheck")
	})
	return { org, mountId, addEnded, index, planted }
})

describe("the totals about ended shares", () => {
	it("counts ended shares, their index entries and the ones mounted again, and removes nothing", () =>
		run(
			Effect.gen(function* () {
				const { org, mountId, addEnded, index, planted } = yield* makeGuest
				const [once, twice] = [uuid(), uuid()]
				// Mounted once each.
				addEnded({ conversationId: once })
				addEnded({ conversationId: twice })
				// Mounted again, with index entries up to its end.
				const again = addEnded({ conversationId: twice, days: 2 })
				for (const at of [again.end - DAY * 30, again.end - 1, again.end]) index(again.channelId, at)
				// A later entry does not count.
				index(again.channelId, again.end + 1)
				// Mounted again, without entries.
				addEnded({ conversationId: twice, days: 4 })
				// Nobody reads these.
				addEnded({ conversationId: twice, days: 6, read: false })
				const gone = addEnded({ conversationId: twice, days: 8, channelDeleted: true })
				index(gone.channelId, gone.end - 1)
				// An active share does not count.
				index(mountId, START)
				yield* planted

				const before = { tables: dump(org), meta: metaOf(org) }
				expect(yield* alarms(org, 4)).toEqual([
					{
						"share.failed": 0,
						"share.steps": 1,
						"share.ended": 6,
						"share.indexed": 2,
						"share.indexed_messages": 4,
						"share.remounted": 2,
						"share.remounted_indexed": 1,
						"share.without_index": 0,
					},
				])
				expect(dump(org)).toEqual(before.tables)
				expect(metaOf(org).filter((row) => row.key !== "shareCheck")).toEqual(before.meta)
				expect(markerOf(org, "shareCheck")).toMatch(/^done:/)
			}),
		))

	it("tells shares it could not look up in the index from shares without entries", () =>
		run(
			Effect.gen(function* () {
				const { org, addEnded, index, planted } = yield* makeGuest
				const share = addEnded({ conversationId: uuid() })
				index(share.channelId, share.end - 1)
				addEnded({ conversationId: uuid() })
				yield* planted
				// As in an object whose optional index migration failed.
				execute(org, `ALTER TABLE message_search_backfill RENAME TO not_there`)
				expect(yield* alarms(org, 3)).toEqual([
					expect.objectContaining({
						"share.failed": 0,
						"share.ended": 2,
						"share.indexed": 0,
						"share.without_index": 2,
					}),
				])
			}),
		))

	it("counts nothing in the organization that shared the channel", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeSharedWorld
				const conversationId = firstRow<{ id: ConnectConversationId }>(
					world.org.object,
					`SELECT id FROM connect_conversations`,
				).id
				yield* world.org.as(world.owner, "connectShare.organization.disconnect", {
					conversationId,
					organizationId: world.beta.id,
				})
				clearCount(world.org.object, "shareCheck")
				expect(yield* alarms(world.org.object, 3)).toEqual([
					expect.objectContaining({ "share.ended": 0, "share.indexed_messages": 0 }),
				])
			}),
		))

	it(
		"goes on within a share that is larger than a step, and counts each message once",
		{ timeout: 60_000 },
		() =>
			run(
				Effect.gen(function* () {
					const { org, addEnded, planted } = yield* makeGuest
					const conversationId = uuid()
					const share = addEnded({ conversationId })
					const count = MESSAGES_PER_STEP + 1_000
					// Seven at a time share their time, so a step ends among equals.
					execute(
						org,
						`INSERT INTO message_search (messageId, channelId, authorId, createdAt, content)
					WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
					SELECT 'm' || i, ?, 'author', ? - i / 7, 'x' FROM n`,
						count - 1,
						share.channelId,
						share.end,
					)
					yield* planted
					yield* alarms(org, 1)
					expect(markerOf(org, "shareCheck")).toContain('"steps":1')
					expect(markerOf(org, "shareCheck")).toContain('"ended":0')
					expect(yield* alarms(org, 4)).toEqual([
						expect.objectContaining({
							"share.steps": 2,
							"share.ended": 1,
							"share.indexed": 1,
							"share.indexed_messages": count,
						}),
					])
				}),
			),
	)

	it("starts a share again when another one comes before it between two steps", { timeout: 60_000 }, () =>
		run(
			Effect.gen(function* () {
				const { org, addEnded, index, planted } = yield* makeGuest
				const share = addEnded({ conversationId: uuid() })
				const count = MESSAGES_PER_STEP + 1_000
				execute(
					org,
					`INSERT INTO message_search (messageId, channelId, authorId, createdAt, content)
					WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
					SELECT 'm' || i, ?, 'author', ? - i, 'x' FROM n`,
					count - 1,
					share.channelId,
					share.end,
				)
				yield* planted
				yield* alarms(org, 1)
				expect(markerOf(org, "shareCheck")).toContain('"ended":0')
				const first = addEnded({ conversationId: uuid() })
				index(first.channelId, first.end - DAY / 2)
				execute(
					org,
					`UPDATE connect_conversation_channels SET id = '00000000-0000-4000-8000-000000000000' WHERE channelId = ?`,
					first.channelId,
				)
				expect(yield* alarms(org, 6)).toEqual([
					expect.objectContaining({
						"share.ended": 2,
						"share.indexed": 2,
						"share.indexed_messages": count + 1,
					}),
				])
			}),
		),
	)

	it("puts no id, name or text in anything it exports, over several steps", () =>
		run(
			Effect.gen(function* () {
				const { org, addEnded, index, planted } = yield* makeGuest
				const conversationId = uuid()
				for (let i = 0; i < SHARES_PER_STEP + 5; i++) {
					const share = addEnded({ conversationId, days: 2 * i })
					index(share.channelId, share.end)
				}
				yield* planted
				const logged: Array<unknown> = []
				const logger = Logger.make(({ message, cause }) => logged.push([message, String(cause)]))
				const spans = yield* traced(org, 1).pipe(Effect.provide(Logger.layer([logger])))
				// The last share taken, and no other id.
				expect(markerOf(org, "shareCheck")?.match(/[0-9a-f]{8}-/g)).toHaveLength(1)
				yield* traced(org, 3, spans).pipe(Effect.provide(Logger.layer([logger])))
				expect(reportsOf(spans, "shareCheck").map(attributesOf)).toEqual([
					expect.objectContaining({
						"share.steps": 2,
						"share.indexed_messages": SHARES_PER_STEP + 5,
						"share.remounted_indexed": SHARES_PER_STEP + 4,
					}),
				])
				expect(spans.length).toBeGreaterThan(SHARES_PER_STEP)
				for (const span of spans) {
					const exported = `${span.name} ${JSON.stringify([[...span.attributes], span.events, span.links.length])}`
					expect(exported).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|(Channel|Message) (name|text)/)
				}
				expect(JSON.stringify(logged)).not.toMatch(
					/[0-9a-f]{8}-[0-9a-f]{4}-|(Channel|Message) (name|text)/,
				)
			}),
		))
})
