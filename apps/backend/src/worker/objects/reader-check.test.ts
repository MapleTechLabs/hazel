/** The count of who reads an organization's channels (`org/reader-check.ts`): what it counts, and that it changes nothing. */
import type { UserId } from "@hazel/schema"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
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
import { READERS_PER_STEP } from "./org/reader-check"
import { makeTestObjects, type TestObject } from "./testing"
import { directoryUser, makeOrg, run, uuid } from "./thread-testing"

const COUNT = "readerCheck"

const alarms = (org: TestObject, times: number) =>
	Effect.map(traced(org, times), (spans) => reportsOf(spans, COUNT).map(attributesOf))

/** An organization without readers, not counted yet. */
const makeCounted = Effect.gen(function* () {
	const objects = yield* makeTestObjects
	const owner = uuid() as UserId
	yield* directoryUser(objects, owner)
	const { object: org, id } = yield* makeOrg(objects, "acme", owner, [])
	execute(org, `DELETE FROM channel_access`)
	/** Someone who reads `channels` channels; `membership` is their row here, if any. */
	const add = (channels: number, membership: "active" | "left" | "none", userId: string = uuid()) => {
		for (let i = 0; i < channels; i++)
			execute(
				org,
				`INSERT INTO channel_access (userId, channelId, organizationId) VALUES (?, ?, ?)`,
				userId,
				uuid(),
				id,
			)
		if (membership !== "none")
			execute(
				org,
				`INSERT INTO organization_members (id, organizationId, userId, role, deletedAt) VALUES (?, ?, ?, 'member', ?)`,
				uuid(),
				id,
				userId,
				membership === "left" ? "2026-06-01 00:00:00.000" : null,
			)
	}
	/** Settle the rows above: the change log's cursor moves in an alarm, before the count. */
	const planted = Effect.gen(function* () {
		yield* alarms(org, 3)
		clearCount(org, COUNT)
	})
	return { org, add, planted }
})

const totals = (found: {
	readonly members?: readonly [people: number, rows: number]
	readonly guests?: readonly [people: number, rows: number]
	readonly steps?: number
}) => ({
	"readers.failed": 0,
	"readers.steps": found.steps ?? 1,
	"readers.members": found.members?.[0] ?? 0,
	"readers.member_rows": found.members?.[1] ?? 0,
	"readers.guests": found.guests?.[0] ?? 0,
	"readers.guest_rows": found.guests?.[1] ?? 0,
})

describe("the count of who reads an organization's channels", () => {
	it("counts members and guests with their rows, once, and changes nothing", () =>
		run(
			Effect.gen(function* () {
				const { org, add, planted } = yield* makeCounted
				add(3, "active")
				add(2, "active")
				add(0, "active")
				add(2, "none")
				// Someone who left the organization and still reads a channel is a guest.
				add(1, "left")
				yield* planted

				const before = { tables: dump(org), meta: metaOf(org) }
				expect(yield* alarms(org, 4)).toEqual([totals({ members: [2, 5], guests: [2, 3] })])
				expect(dump(org)).toEqual(before.tables)
				expect(metaOf(org).filter((row) => row.key !== COUNT)).toEqual(before.meta)
				// Done: a later wake counts and reports nothing.
				expect(markerOf(org, COUNT)).toMatch(/^done:/)
				add(1, "none")
				expect(yield* alarms(org, 3)).toEqual([])
			}),
		))

	it("takes them in steps", () =>
		run(
			Effect.gen(function* () {
				const { org, add, planted } = yield* makeCounted
				for (let i = 0; i < READERS_PER_STEP + 5; i++) add(2, i % 2 === 0 ? "none" : "active")
				yield* planted
				const half = READERS_PER_STEP / 2
				expect(yield* alarms(org, 1)).toEqual([])
				expect(yield* alarms(org, 4)).toEqual([
					totals({
						members: [half + 2, 2 * (half + 2)],
						guests: [half + 3, 2 * (half + 3)],
						steps: 2,
					}),
				])
			}),
		))

	it("goes on after a reader whose id is no UUID", () =>
		run(
			Effect.gen(function* () {
				const { org, add, planted } = yield* makeCounted
				add(1, "none", "0-imported")
				yield* planted
				expect(yield* alarms(org, 4)).toEqual([totals({ guests: [1, 1] })])
			}),
		))

	it("reads the rows of a step's readers, not everyone's", () =>
		run(
			Effect.gen(function* () {
				const { org, planted } = yield* makeCounted
				yield* planted
				const statements: Array<string> = []
				const { db } = org.storage
				const prepare = db.prepare.bind(db)
				db.prepare = (sql) => {
					if (/GROUP BY/i.test(sql) && /channel_access/.test(sql)) statements.push(sql)
					return prepare(sql)
				}
				yield* alarms(org, 3)
				db.prepare = prepare
				expect(statements).not.toEqual([])
				const [sql = ""] = statements
				const placeholders = sql.split("?").length - 1
				const plan = prepare(`EXPLAIN QUERY PLAN ${sql}`).all(
					...Array.from({ length: placeholders }, () => 1),
				)
				expect(JSON.stringify(plan)).not.toContain("TEMP B-TREE")
			}),
		))

	it("counts nothing in a deleted organization", () =>
		run(
			Effect.gen(function* () {
				const { org, add, planted } = yield* makeCounted
				add(1, "none")
				execute(org, `UPDATE organizations SET deletedAt = '2026-06-01 00:00:00.000'`)
				yield* planted
				expect(yield* alarms(org, 3)).toEqual([totals({ steps: 0 })])
			}),
		))

	it("leaves an object created now alone", () =>
		run(
			Effect.gen(function* () {
				const { org } = yield* makeCounted
				expect(markerOf(org, COUNT)).toMatch(/^done:/)
				expect(yield* alarms(org, 2)).toEqual([])
			}),
		))
})
