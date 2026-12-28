/** The count of GitHub installations (`org/installation-check.ts`): what it counts, and that it changes nothing. */
import type { OrganizationId, UserId } from "@hazel/schema"
import { Effect, Logger } from "effect"
import { describe, expect, it } from "vitest"
import { Directory } from "../../services/directory"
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
import { INSTALLATIONS_PER_STEP } from "./org/installation-check"
import { makeTestObjects, type TestObject } from "./testing"
import { directoryUser, makeOrg, run, uuid } from "./thread-testing"

const COUNT = "installationCheck"

const alarms = (org: TestObject, times: number) =>
	Effect.map(traced(org, times), (spans) => reportsOf(spans, COUNT).map(attributesOf))

interface ConnectionOptions {
	readonly provider?: string
	readonly status?: string
	readonly removed?: boolean
	readonly metadata?: string | null
}

/** An organization that is not counted yet. */
const makeCounted = Effect.gen(function* () {
	const objects = yield* makeTestObjects
	const owner = uuid() as UserId
	yield* directoryUser(objects, owner)
	const { object: org, id } = yield* makeOrg(objects, "acme", owner, [])
	/** A connection of a member, to `installation`. */
	const connect = (installation: string | number, options: ConnectionOptions = {}) =>
		execute(
			org,
			`INSERT INTO integration_connections (id, provider, organizationId, userId, level, status, connectedBy, externalAccountName, metadata, deletedAt) VALUES (?, ?, ?, ?, 'user', ?, ?, 'Account name', ?, ?)`,
			uuid(),
			options.provider ?? "github",
			id,
			uuid(),
			options.status ?? "active",
			owner,
			options.metadata === undefined
				? JSON.stringify({ installationId: installation })
				: options.metadata,
			options.removed === true ? "2026-06-01 00:00:00.000" : null,
		)
	/** The directory has `installation` for `organizationId`. */
	const index = (installation: string, organizationId: OrganizationId = id) =>
		Effect.flatMap(Directory, (directory) =>
			directory.upsertIntegration({ provider: "github", externalId: installation, organizationId }),
		).pipe(Effect.provideContext(objects.directory))
	const indexed = objects.directorySql`SELECT * FROM integration_index ORDER BY externalId`
	/** Settle the rows above: the change log's cursor moves in an alarm, before the count. */
	const planted = Effect.gen(function* () {
		yield* alarms(org, 3)
		clearCount(org, COUNT)
	})
	return { objects, org, connect, index, indexed, planted }
})

const another = () => uuid() as OrganizationId

const totals = (found: {
	readonly own?: number
	readonly other?: number
	readonly missing?: number
	readonly steps?: number
	readonly failed?: number
}) => {
	const { own = 0, other = 0, missing = 0, steps = 1, failed = 0 } = found
	return {
		"installations.failed": failed,
		"installations.steps": steps,
		"installations.connected": own + other + missing,
		"installations.own": own,
		"installations.other": other,
		"installations.missing": missing,
	}
}

describe("the count of GitHub installations", () => {
	it("reports zeros when nothing is connected", () =>
		run(
			Effect.gen(function* () {
				const { org, planted } = yield* makeCounted
				yield* planted
				expect(yield* alarms(org, 3)).toEqual([totals({ steps: 0 })])
			}),
		))

	it.each([
		{ holder: "this organization", found: { own: 1 } },
		{ holder: "another organization", found: { other: 1 } },
		{ holder: "no organization", found: { missing: 1 } },
	])("counts an installation the directory has for $holder", ({ found }) =>
		run(
			Effect.gen(function* () {
				const { org, connect, index, planted } = yield* makeCounted
				connect("101")
				if (found.own === 1) yield* index("101")
				if (found.other === 1) yield* index("101", another())
				yield* planted
				expect(yield* alarms(org, 3)).toEqual([totals(found)])
			}),
		),
	)

	it("counts an installation once, active GitHub connections alone, and changes nothing", () =>
		run(
			Effect.gen(function* () {
				const { org, connect, index, indexed, planted } = yield* makeCounted
				// One installation, as text and as a number.
				connect("101")
				connect("101")
				connect(101)
				connect("102")
				connect("103")
				yield* index("101")
				yield* index("102", another())
				// Not counted.
				connect("104", { removed: true })
				for (const status of ["expired", "revoked", "error", "suspended"])
					connect(`105-${status}`, { status })
				connect("106", { provider: "linear" })
				connect("", { metadata: null })
				connect("", { metadata: "{}" })
				yield* index("107")
				yield* planted

				const before = { tables: dump(org), meta: metaOf(org), indexed: yield* indexed }
				expect(yield* alarms(org, 4)).toEqual([totals({ own: 1, other: 1, missing: 1 })])
				expect(dump(org)).toEqual(before.tables)
				expect(metaOf(org).filter((row) => row.key !== COUNT)).toEqual(before.meta)
				expect(yield* indexed).toEqual(before.indexed)
				// Done: a later wake counts and reports nothing.
				const marker = markerOf(org, COUNT)
				expect(marker).toMatch(/^done:/)
				connect("108")
				const later = yield* traced(org, 3)
				expect(reportsOf(later, COUNT)).toEqual([])
				expect(later.filter((span) => span.name === "Directory.integration")).toEqual([])
				expect(markerOf(org, COUNT)).toBe(marker)
			}),
		))

	it("counts nothing in a deleted organization", () =>
		run(
			Effect.gen(function* () {
				const { org, connect, planted } = yield* makeCounted
				connect("101")
				execute(org, `UPDATE organizations SET deletedAt = '2026-06-01 00:00:00.000'`)
				yield* planted
				expect(yield* alarms(org, 3)).toEqual([totals({ steps: 0 })])
			}),
		))

	it("reports a directory that does not answer as failed", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, connect, planted } = yield* makeCounted
				connect("101")
				yield* planted
				yield* objects.directorySql`ALTER TABLE integration_index RENAME TO integration_index_away`
				expect(yield* alarms(org, 3)).toEqual([])
				expect(yield* alarms(org, 3)).toEqual([totals({ steps: 0, failed: 1 })])
			}),
		))

	it("goes on when the directory answers again", () =>
		run(
			Effect.gen(function* () {
				const { objects, org, connect, index, planted } = yield* makeCounted
				connect("101")
				connect("102")
				yield* index("101")
				yield* planted
				yield* objects.directorySql`ALTER TABLE integration_index RENAME TO integration_index_away`
				yield* alarms(org, 1)
				yield* objects.directorySql`ALTER TABLE integration_index_away RENAME TO integration_index`
				expect(yield* alarms(org, 3)).toEqual([totals({ own: 1, missing: 1 })])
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

	it("puts no id or name in anything it exports, over several steps", () =>
		run(
			Effect.gen(function* () {
				const { org, connect, index, planted } = yield* makeCounted
				for (let i = 0; i < INSTALLATIONS_PER_STEP + 5; i++) connect(`installation-${100 + i}`)
				yield* index("installation-100")
				yield* index("installation-101", another())
				yield* planted
				const logged: Array<unknown> = []
				const logger = Logger.make(({ message, cause }) => logged.push([message, String(cause)]))
				const spans = yield* traced(org, 1).pipe(Effect.provide(Logger.layer([logger])))
				const lookups = () => spans.filter((span) => span.name === "Directory.integration")
				expect(lookups()).toHaveLength(INSTALLATIONS_PER_STEP)
				yield* traced(org, 3, spans).pipe(Effect.provide(Logger.layer([logger])))
				expect(lookups()).toHaveLength(INSTALLATIONS_PER_STEP + 5)
				expect(reportsOf(spans, COUNT).map(attributesOf)).toEqual([
					totals({ own: 1, other: 1, missing: INSTALLATIONS_PER_STEP + 3, steps: 2 }),
				])
				const private_ = /[0-9a-f]{8}-[0-9a-f]{4}-|installation-\d|Account name|@example/
				for (const span of spans) {
					expect(
						`${span.name} ${JSON.stringify([[...span.attributes], span.events, span.links.length])}`,
					).not.toMatch(private_)
				}
				expect(JSON.stringify(logged)).not.toMatch(private_)
				expect(markerOf(org, COUNT)).not.toMatch(private_)
			}),
		))
})
