/** The count of permissions bots hold (`org/bot-permission-check.ts`): what it counts, and that it changes nothing. */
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
import { MEMBERS_PER_STEP } from "./org/bot-permission-check"
import { makeTestObjects, type TestObject } from "./testing"
import { directoryUser, makeOrg, run, uuid } from "./thread-testing"

const alarms = (org: TestObject, times: number) =>
	Effect.map(traced(org, times), (spans) => reportsOf(spans, "botPermissionCheck").map(attributesOf))

/** An organization with one person, its owner, not counted yet. */
const makeCounted = Effect.gen(function* () {
	const objects = yield* makeTestObjects
	const owner = uuid() as UserId
	yield* directoryUser(objects, owner)
	const { object: org, id } = yield* makeOrg(objects, "acme", owner, [])
	const add = (
		role: "owner" | "admin" | "member",
		scopes: ReadonlyArray<string> | null,
		options: { readonly left?: boolean; readonly deleted?: boolean; readonly unlisted?: boolean } = {},
	) => {
		const userId = uuid()
		const removedAt = "2026-06-01 00:00:00.000"
		execute(
			org,
			`INSERT INTO users (id, externalId, email, firstName, lastName, userType) VALUES (?, ?, ?, 'Bot name', '', 'machine')`,
			userId,
			`ext-${userId}`,
			`${userId}@example.com`,
		)
		if (options.unlisted !== true)
			execute(
				org,
				`INSERT INTO bots (id, userId, createdBy, name, apiTokenHash, scopes, deletedAt) VALUES (?, ?, ?, 'Bot name', '', ?, ?)`,
				uuid(),
				userId,
				owner,
				scopes === null ? null : JSON.stringify(scopes),
				options.deleted === true ? removedAt : null,
			)
		execute(
			org,
			`INSERT INTO organization_members (id, organizationId, userId, role, deletedAt) VALUES (?, ?, ?, ?, ?)`,
			uuid(),
			id,
			userId,
			role,
			options.left === true ? removedAt : null,
		)
	}
	/** Settle the rows above: the change log's cursor moves in an alarm, before the count. */
	const planted = Effect.gen(function* () {
		yield* alarms(org, 3)
		clearCount(org, "botPermissionCheck")
	})
	return { org, add, planted }
})

const NONE = {
	"bots.failed": 0,
	"bots.steps": 1,
	"bots.admins": 0,
	"bots.admins.unlisted": 0,
	"bots.members": 0,
	"bots.members.unlisted": 0,
}

describe("the count of permissions bots hold", () => {
	it("counts bots by role and permission, and changes nothing", () =>
		run(
			Effect.gen(function* () {
				const { org, add, planted } = yield* makeCounted
				add("owner", ["messages:read", "channels:write"])
				add("admin", ["messages:read"])
				add("member", ["messages:read", "messages:read", "messages:write", "something else"])
				add("member", null)
				add("member", [])
				// No longer a member, and deleted.
				add("admin", ["messages:read"], { left: true })
				add("member", ["messages:read"], { deleted: true })
				// Machine users without a bot's row.
				add("owner", null, { unlisted: true })
				add("member", null, { unlisted: true })
				add("member", null, { unlisted: true })
				yield* planted

				const before = { tables: dump(org), meta: metaOf(org) }
				expect(yield* alarms(org, 4)).toEqual([
					{
						...NONE,
						"bots.admins": 2,
						"bots.admins.unlisted": 1,
						"bots.admins.messages:read": 2,
						"bots.admins.channels:write": 1,
						"bots.members": 3,
						"bots.members.unlisted": 2,
						"bots.members.messages:read": 1,
						"bots.members.messages:write": 1,
					},
				])
				expect(dump(org)).toEqual(before.tables)
				expect(metaOf(org).filter((row) => row.key !== "botPermissionCheck")).toEqual(before.meta)
				expect(markerOf(org, "botPermissionCheck")).toMatch(/^done:/)
			}),
		))

	it("reports none for an organization without bots", () =>
		run(
			Effect.gen(function* () {
				const { org, planted } = yield* makeCounted
				yield* planted
				expect(yield* alarms(org, 3)).toEqual([NONE])
			}),
		))

	it("counts nothing in a deleted organization", () =>
		run(
			Effect.gen(function* () {
				const { org, add, planted } = yield* makeCounted
				add("admin", ["messages:read"])
				execute(org, `UPDATE organizations SET deletedAt = '2026-06-01 00:00:00.000'`)
				yield* planted
				expect(yield* alarms(org, 3)).toEqual([{ ...NONE, "bots.steps": 0 }])
			}),
		))

	it("leaves an object created now alone", () =>
		run(
			Effect.gen(function* () {
				const { org } = yield* makeCounted
				expect(markerOf(org, "botPermissionCheck")).toMatch(/^done:/)
				expect(yield* alarms(org, 2)).toEqual([])
			}),
		))

	it("puts no id or name in anything it exports, over several steps", () =>
		run(
			Effect.gen(function* () {
				const { org, add, planted } = yield* makeCounted
				for (let i = 0; i < MEMBERS_PER_STEP + 5; i++) add("member", ["users:read"])
				yield* planted
				const logged: Array<unknown> = []
				const logger = Logger.make(({ message, cause }) => logged.push([message, String(cause)]))
				const spans = yield* traced(org, 1).pipe(Effect.provide(Logger.layer([logger])))
				// The last membership taken, and no other id.
				expect(markerOf(org, "botPermissionCheck")?.match(/[0-9a-f]{8}-/g)).toHaveLength(1)
				yield* traced(org, 3, spans).pipe(Effect.provide(Logger.layer([logger])))
				expect(reportsOf(spans, "botPermissionCheck").map(attributesOf)).toEqual([
					{
						...NONE,
						"bots.steps": 2,
						"bots.members": MEMBERS_PER_STEP + 5,
						"bots.members.users:read": MEMBERS_PER_STEP + 5,
					},
				])
				const private_ = /[0-9a-f]{8}-[0-9a-f]{4}-|Bot name|@example/
				for (const span of spans) {
					expect(
						`${span.name} ${JSON.stringify([[...span.attributes], span.events, span.links.length])}`,
					).not.toMatch(private_)
				}
				expect(JSON.stringify(logged)).not.toMatch(private_)
				expect(markerOf(org, "botPermissionCheck")).not.toMatch(private_)
			}),
		))
})
