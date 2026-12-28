/** The count of memberships by period (`org/member-check.ts`): what it counts, and that it changes nothing. */
import type { UserId } from "@hazel/schema"
import { Effect, Logger } from "effect"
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
import { MEMBERS_PER_STEP } from "./org/member-check"
import { makeTestObjects, type TestObject } from "./testing"
import { directoryUser, makeOrg, run, uuid } from "./thread-testing"

const alarms = (org: TestObject, times: number) =>
	Effect.map(traced(org, times), (spans) => reportsOf(spans, "memberCheck").map(attributesOf))

/** An organization with its owner from the start of 2026, not counted yet. */
const makeCounted = Effect.gen(function* () {
	const objects = yield* makeTestObjects
	const owner = uuid() as UserId
	yield* directoryUser(objects, owner)
	const { object: org, id } = yield* makeOrg(objects, "acme", owner, [])
	execute(org, `UPDATE organizations SET createdAt = '2026-01-01 00:00:00.000'`)
	execute(org, `UPDATE organization_members SET createdAt = '2026-01-01 00:00:01.000'`)
	const add = (
		role: "owner" | "admin" | "member",
		createdAt: string,
		options: { readonly removed?: boolean; readonly machine?: boolean; readonly copied?: boolean } = {},
	) => {
		const userId = uuid()
		if (options.copied !== false) {
			execute(
				org,
				`INSERT INTO users (id, externalId, email, firstName, lastName, userType) VALUES (?, ?, ?, 'Person name', 'L', ?)`,
				userId,
				`ext-${userId}`,
				`${userId}@example.com`,
				options.machine === true ? "machine" : "user",
			)
		}
		execute(
			org,
			`INSERT INTO organization_members (id, organizationId, userId, role, createdAt, deletedAt) VALUES (?, ?, ?, ?, ?, ?)`,
			uuid(),
			id,
			userId,
			role,
			createdAt,
			options.removed === true ? "2026-06-01 00:00:00.000" : null,
		)
	}
	/** Settle the rows above: the change log's cursor moves in an alarm, before the count. */
	const planted = Effect.gen(function* () {
		yield* alarms(org, 3)
		clearCount(org, "memberCheck")
	})
	return { org, owner, add, planted }
})

const ZERO = {
	"members.failed": 0,
	"members.steps": 1,
	"members.early.owners": 0,
	"members.early.admins": 0,
	"members.early.members": 0,
	"members.later.owners": 0,
	"members.later.admins": 0,
}

describe("the count of memberships by period", () => {
	it("counts people by role and period, without the one it began with and machines, and changes nothing", () =>
		run(
			Effect.gen(function* () {
				const { org, add, planted } = yield* makeCounted
				add("owner", "2026-02-01 00:00:00.000")
				add("admin", "2026-03-17 23:59:59.999")
				add("member", "2026-03-01 00:00:00.000")
				add("member", "2026-03-01 00:00:00.000", { copied: false })
				add("admin", "2026-03-18 00:00:00.000")
				add("owner", "2026-10-31 23:59:59.999")
				// Not of a role and period that count.
				add("member", "2026-05-01 00:00:00.000")
				add("owner", "2026-11-01 00:00:00.000")
				// Removed, and machines.
				add("admin", "2026-02-01 00:00:00.000", { removed: true })
				add("member", "2026-04-01 00:00:00.000", { removed: true })
				add("admin", "2026-02-01 00:00:00.000", { machine: true })
				yield* planted

				const before = { tables: dump(org), meta: metaOf(org) }
				expect(yield* alarms(org, 4)).toEqual([
					{
						...ZERO,
						"members.early.owners": 1,
						"members.early.admins": 1,
						"members.early.members": 2,
						"members.later.owners": 1,
						"members.later.admins": 1,
					},
				])
				expect(dump(org)).toEqual(before.tables)
				expect(metaOf(org).filter((row) => row.key !== "memberCheck")).toEqual(before.meta)
				expect(markerOf(org, "memberCheck")).toMatch(/^done:/)
			}),
		))

	it.each([
		{ first: "is a member today", change: `role = 'member'`, others: 1 },
		{ first: "was removed", change: `deletedAt = '2026-06-01 00:00:00.000'`, others: 1 },
		{ first: "began long after it", change: `createdAt = '2026-01-15 00:00:00.000'`, others: 2 },
		{
			first: "began with others",
			change: `createdAt = '2026-01-01 00:00:00.000'`,
			others: 3,
			together: true,
		},
	])("leaves out nobody else when the first owner $first", ({ change, others, together }) =>
		run(
			Effect.gen(function* () {
				const { org, owner, add, planted } = yield* makeCounted
				add("owner", "2026-02-01 00:00:00.000")
				if (together === true) add("owner", "2026-01-01 00:00:00.000")
				execute(org, `UPDATE organization_members SET ${change} WHERE userId = ?`, owner)
				yield* planted
				expect(yield* alarms(org, 3)).toEqual([{ ...ZERO, "members.early.owners": others }])
			}),
		),
	)

	it("counts every owner when the row of the first one is gone", () =>
		run(
			Effect.gen(function* () {
				const { org, owner, add, planted } = yield* makeCounted
				add("owner", "2026-01-01 00:03:00.000")
				execute(org, `DELETE FROM organization_members WHERE userId = ?`, owner)
				yield* planted
				expect(yield* alarms(org, 3)).toEqual([{ ...ZERO, "members.early.owners": 1 }])
			}),
		))

	it("counts nothing in a deleted organization", () =>
		run(
			Effect.gen(function* () {
				const { org, add, planted } = yield* makeCounted
				add("admin", "2026-02-01 00:00:00.000")
				execute(org, `UPDATE organizations SET deletedAt = '2026-06-01 00:00:00.000'`)
				yield* planted
				expect(yield* alarms(org, 3)).toEqual([{ ...ZERO, "members.steps": 0 }])
			}),
		))

	it("leaves an object created now alone", () =>
		run(
			Effect.gen(function* () {
				const { org } = yield* makeCounted
				expect(markerOf(org, "memberCheck")).toMatch(/^done:/)
				expect(yield* alarms(org, 2)).toEqual([])
			}),
		))

	it("keeps the alarm armed until it is done", () =>
		run(
			Effect.gen(function* () {
				const { org, planted } = yield* makeCounted
				yield* planted
				yield* Effect.promise(() => org.storage.deleteAlarm())
				yield* alarms(org, 1)
				expect(markerOf(org, "memberCheck")).not.toMatch(/^done:/)
				// The next step, and not some later work of the object.
				expect(org.storage.alarm()).toBeLessThanOrEqual(Date.now() + 5_000)
			}),
		))

	it("puts no id, name or address in anything it exports, over several steps", () =>
		run(
			Effect.gen(function* () {
				const { org, add, planted } = yield* makeCounted
				for (let i = 0; i < MEMBERS_PER_STEP + 5; i++) add("member", "2026-02-01 00:00:00.000")
				yield* planted
				const logged: Array<unknown> = []
				const logger = Logger.make(({ message, cause }) => logged.push([message, String(cause)]))
				const spans = yield* traced(org, 1).pipe(Effect.provide(Logger.layer([logger])))
				// The last membership taken, and no other id.
				expect(markerOf(org, "memberCheck")?.match(/[0-9a-f]{8}-/g)).toHaveLength(1)
				yield* traced(org, 3, spans).pipe(Effect.provide(Logger.layer([logger])))
				expect(reportsOf(spans, "memberCheck").map(attributesOf)).toEqual([
					{
						...ZERO,
						"members.steps": 2,
						"members.early.members": MEMBERS_PER_STEP + 5,
					},
				])
				const private_ = /[0-9a-f]{8}-[0-9a-f]{4}-|Person name|@example/
				for (const span of spans) {
					expect(
						`${span.name} ${JSON.stringify([[...span.attributes], span.events, span.links.length])}`,
					).not.toMatch(private_)
				}
				expect(JSON.stringify(logged)).not.toMatch(private_)
				expect(markerOf(org, "memberCheck")).not.toMatch(private_)
			}),
		))
})
