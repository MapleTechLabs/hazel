/** The check of the stored access rows (`org/access-check.ts`): what it counts, and what it leaves alone. */
import type { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { Effect, Fiber, Logger, Option, Tracer } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { orgTarget } from "./kinds"
import { ATTEMPTS, CHANNELS_PER_STEP } from "./org/access-check"
import { makeTestObjects, type TestObject, type TestObjects } from "./testing"
import { makeWorld, rows, run } from "./thread-testing"

const uuid = () => crypto.randomUUID()

const ENDED = "2026-01-01 00:00:00.000"

const execute = (org: TestObject, query: string, ...params: Array<string | null>) =>
	org.storage.db.prepare(query).run(...params)

/** Every table but the object's own meta, whole. */
const dump = (org: TestObject) =>
	rows<{ name: string }>(
		org,
		`SELECT name FROM sqlite_master WHERE type = 'table' AND name <> '_object_meta' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name`,
	).map(({ name }) => [name, rows(org, `SELECT * FROM "${name}"`)])

const meta = (org: TestObject) =>
	rows<{ key: string; value: string }>(org, `SELECT key, value FROM _object_meta ORDER BY key`)
const marker = (org: TestObject) => meta(org).find((row) => row.key === "accessCheck")?.value

/** As an object created before the check existed. */
const makeUnchecked = (org: TestObject) => execute(org, `DELETE FROM _object_meta WHERE key = 'accessCheck'`)

/** Run the alarm `times`; every span of it, as they are recorded. */
const traced = (org: TestObject, times: number, spans: Array<Tracer.NativeSpan> = []) =>
	Effect.gen(function* () {
		const tracer = Tracer.make({
			span: (options) => {
				const span = new Tracer.NativeSpan(options)
				spans.push(span)
				return span
			},
		})
		for (let i = 0; i < times; i++) yield* org.alarm.pipe(Effect.withTracer(tracer))
		return spans
	})

const reportsOf = (spans: ReadonlyArray<Tracer.NativeSpan>) =>
	spans.filter((span) => span.name === "OrgObject.accessCheck")

/** Run the alarm `times`; the reports made. */
const alarms = (org: TestObject, times: number) => Effect.map(traced(org, times), reportsOf)

/** An alarm that the platform stops once the step has started and its writes are kept. */
const stopped = (org: TestObject, spans: Array<Tracer.NativeSpan> = []) =>
	Effect.gen(function* () {
		let start = () => {}
		const started = new Promise<void>((resolve) => {
			start = resolve
		})
		Object.assign(org.storage, {
			sync: () => {
				start()
				return new Promise<void>(() => {})
			},
		})
		const fiber = yield* Effect.forkChild(traced(org, 1, spans))
		yield* Effect.raceFirst(
			Effect.promise(() => started),
			Fiber.join(fiber),
		)
		yield* Fiber.interrupt(fiber)
		Object.assign(org.storage, { sync: () => Promise.resolve() })
	})

const attributesOf = (span: Tracer.NativeSpan | undefined) => Object.fromEntries(span?.attributes ?? [])

const give = (org: TestObject, orgId: string, channelId: string, userId: string) =>
	execute(
		org,
		`INSERT INTO channel_access (userId, channelId, organizationId) VALUES (?, ?, ?)`,
		userId,
		channelId,
		orgId,
	)
const take = (org: TestObject, channelId: string, userId: string) =>
	execute(org, `DELETE FROM channel_access WHERE channelId = ? AND userId = ?`, channelId, userId)

/** An organization of `members` people and `channels` public channels, everyone's rows `stored`. */
const makePlain = (objects: TestObjects, members: number, channels: number, stored = true) =>
	Effect.gen(function* () {
		const orgId = uuid() as OrganizationId
		const org = yield* objects.get(orgTarget(orgId))
		execute(org, `INSERT INTO organizations (id, name) VALUES (?, 'Organization name')`, orgId)
		for (let i = 0; i < members; i++) {
			execute(
				org,
				`INSERT INTO organization_members (id, organizationId, userId, role) VALUES (?, ?, ?, 'member')`,
				uuid(),
				orgId,
				uuid(),
			)
		}
		for (let i = 0; i < channels; i++) {
			execute(
				org,
				`INSERT INTO channels (id, name, type, organizationId) VALUES (?, 'Channel name', 'public', ?)`,
				uuid(),
				orgId,
			)
		}
		if (stored) {
			execute(
				org,
				`INSERT INTO channel_access (userId, channelId, organizationId) SELECT m.userId, c.id, c.organizationId FROM organization_members m, channels c`,
			)
		}
		makeUnchecked(org)
		return { org, orgId }
	})

afterEach(() => {
	vi.useRealTimers()
})

describe("the check of the stored access rows", () => {
	it("reports correct rows as such, once, and changes nothing but its marker", () =>
		run(
			Effect.gen(function* () {
				const { org } = yield* makeWorld()
				makeUnchecked(org.object)
				const before = { tables: dump(org.object), meta: meta(org.object) }
				const reports = yield* alarms(org.object, 5)
				expect(reports).toHaveLength(1)
				expect(attributesOf(reports[0])).toMatchObject({
					"access.thread_rows": 3,
					"access.thread_rows_denied": 0,
					"access.thread_rows_missing": 0,
					"access.channel_rows_denied": 0,
					"access.channel_rows_missing": 0,
					"access.threads_affected": 0,
					"access.channels_affected": 0,
				})
				expect(dump(org.object)).toEqual(before.tables)
				expect(meta(org.object).filter((row) => row.key !== "accessCheck")).toEqual(before.meta)
				expect(marker(org.object)).toMatch(/^done:/)
			}),
		))

	it("counts the rows the rules do not give and the ones that are missing, and leaves them", () =>
		run(
			Effect.gen(function* () {
				const { org, owner, follower, other, parentId, threadId } = yield* makeWorld()
				const { object, id: orgId } = org
				const guest = uuid() as UserId
				const deleted = uuid() as ChannelId
				// `other` leaves the channel: their stored rows stay, on it and on the thread.
				execute(
					object,
					`DELETE FROM channel_members WHERE channelId = ? AND userId = ?`,
					parentId,
					other,
				)
				// The channel is shared with another organization, whose reader reads no thread.
				const conversationId = uuid()
				execute(
					object,
					`INSERT INTO connect_conversation_channels (id, conversationId, organizationId, channelId, role) VALUES (?, ?, ?, ?, 'host')`,
					uuid(),
					conversationId,
					orgId,
					parentId,
				)
				execute(
					object,
					`INSERT INTO connect_participants (id, conversationId, channelId, userId, homeOrganizationId, isExternal) VALUES (?, ?, ?, ?, ?, 1)`,
					uuid(),
					conversationId,
					uuid(),
					guest,
					uuid(),
				)
				give(object, orgId, parentId, guest)
				give(object, orgId, threadId, guest)
				// `follower` lacks the thread, and a deleted thread kept a row.
				take(object, threadId, follower)
				execute(
					object,
					`INSERT INTO channels (id, name, type, organizationId, parentChannelId, deletedAt) VALUES (?, 't', 'thread', ?, ?, ?)`,
					deleted,
					orgId,
					parentId,
					ENDED,
				)
				give(object, orgId, deleted, owner)
				// The rows above are in the change log; an alarm without the check settles its cursor.
				yield* alarms(object, 1)
				makeUnchecked(object)

				const stored = dump(object)
				const channels = rows(object, `SELECT id FROM channels WHERE type <> 'thread'`).length
				const [report, ...more] = yield* alarms(object, 4)
				expect(more).toEqual([])
				expect(attributesOf(report)).toEqual({
					"access.failed": 0,
					"access.steps": 1,
					"access.channels": channels,
					"access.channel_rows": expect.any(Number),
					"access.channel_rows_denied": 1,
					"access.channel_rows_missing": 0,
					"access.channels_affected": 1,
					"access.threads": 2,
					"access.thread_rows": 4,
					"access.thread_rows_denied": 3,
					"access.thread_rows_missing": 1,
					"access.threads_affected": 2,
					// No participant of this organization: both rules agree.
					"access.by_participant.channel_rows_denied": 1,
					"access.by_participant.channel_rows_missing": 0,
					"access.by_participant.channels_affected": 1,
					"access.by_participant.thread_rows_denied": 3,
					"access.by_participant.thread_rows_missing": 1,
					"access.by_participant.threads_affected": 2,
				})
				expect(dump(object)).toEqual(stored)
			}),
		))

	it("counts a participant of this organization who is not in the channel by each rule", () =>
		run(
			Effect.gen(function* () {
				const { org, other, parentId } = yield* makeWorld()
				const { object, id: orgId } = org
				// `other` is out of the channel, and still listed as this organization's participant.
				execute(
					object,
					`DELETE FROM channel_members WHERE channelId = ? AND userId = ?`,
					parentId,
					other,
				)
				const conversationId = uuid()
				execute(
					object,
					`INSERT INTO connect_conversation_channels (id, conversationId, organizationId, channelId, role) VALUES (?, ?, ?, ?, 'host')`,
					uuid(),
					conversationId,
					orgId,
					parentId,
				)
				execute(
					object,
					`INSERT INTO connect_participants (id, conversationId, channelId, userId, homeOrganizationId) VALUES (?, ?, ?, ?, ?)`,
					uuid(),
					conversationId,
					parentId,
					other,
					orgId,
				)
				makeUnchecked(object)
				const [report] = yield* alarms(object, 3)
				expect(attributesOf(report)).toMatchObject({
					"access.by_participant.channel_rows_denied": 0,
					"access.by_participant.channel_rows_missing": 0,
					"access.by_participant.thread_rows_denied": 0,
					"access.by_participant.thread_rows_missing": 0,
					"access.channel_rows_denied": 1,
					"access.thread_rows_denied": 1,
				})
			}),
		))

	it("expects a private channel under another one to be read by its own members", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const { org, orgId } = yield* makePlain(objects, 3, 1)
				const [parent] = rows<{ id: string }>(org, `SELECT id FROM channels`)
				const [member] = rows<{ userId: string }>(org, `SELECT userId FROM organization_members`)
				const nested = uuid()
				execute(
					org,
					`INSERT INTO channels (id, name, type, organizationId, parentChannelId) VALUES (?, 'n', 'private', ?, ?)`,
					nested,
					orgId,
					parent!.id,
				)
				execute(
					org,
					`INSERT INTO channel_members (id, channelId, userId) VALUES (?, ?, ?)`,
					uuid(),
					nested,
					member!.userId,
				)
				give(org, orgId, nested, member!.userId)
				const [report] = yield* alarms(org, 3)
				expect(attributesOf(report)).toMatchObject({
					"access.channels": 2,
					"access.channel_rows": 4,
					"access.channel_rows_denied": 0,
					"access.channel_rows_missing": 0,
				})
			}),
		))

	it("expects no rows for a thread without a parent", () =>
		run(
			Effect.gen(function* () {
				const { org, follower, threadId } = yield* makeWorld()
				execute(org.object, `UPDATE channels SET parentChannelId = NULL WHERE id = ?`, threadId)
				take(org.object, threadId, follower)
				makeUnchecked(org.object)
				const [report] = yield* alarms(org.object, 3)
				expect(attributesOf(report)).toMatchObject({
					"access.thread_rows": 2,
					"access.thread_rows_denied": 2,
					"access.thread_rows_missing": 0,
				})
			}),
		))

	it("reports numbers in a trace of its own, without an id from its context", () =>
		run(
			Effect.gen(function* () {
				const { org } = yield* makeWorld()
				makeUnchecked(org.object)
				const [report] = yield* alarms(org.object, 3).pipe(
					Effect.withSpan("ObjectRpc.invoke", { attributes: { "object.id": org.id } }),
				)
				expect(report?.parent).toEqual(Option.none())
				expect(report?.links).toEqual([])
				expect(
					[...(report?.attributes.values() ?? [])].every((value) => typeof value === "number"),
				).toBe(true)
				expect(marker(org.object)).not.toMatch(/[0-9a-f]{8}-/)
			}),
		))

	it("puts no id and no name in anything it exports, over several steps", () =>
		run(
			Effect.gen(function* () {
				const { org } = yield* makePlain(yield* makeTestObjects, 3, 2 * CHANNELS_PER_STEP + 50)
				const logged: Array<unknown> = []
				const logger = Logger.make(({ message, cause }) => logged.push([message, String(cause)]))
				const spans = yield* traced(org, 5).pipe(Effect.provide(Logger.layer([logger])))
				expect(reportsOf(spans).map((span) => span.attributes.get("access.steps"))).toEqual([3])
				const exported = spans.map(
					(span) =>
						`${span.name} ${JSON.stringify([[...span.attributes], span.events, span.links.length])}`,
				)
				// The page after a position was read, and is among them.
				expect(
					exported.filter((text) => /\"channels\\*\"\.\\*\"id\\*\" > \?/.test(text)),
				).not.toEqual([])
				for (const text of [...exported, JSON.stringify(logged)]) {
					expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|(Organization|Channel) name/)
				}
			}),
		))

	it("keeps little between steps, whatever the number of people", () =>
		run(
			Effect.gen(function* () {
				// Everyone lacks a row, in every channel.
				const { org } = yield* makePlain(yield* makeTestObjects, 1_000, 110, false)
				expect(rows(org, `SELECT userId FROM channel_access LIMIT 1`)).toEqual([])
				yield* alarms(org, 2)
				const kept = marker(org) ?? ""
				expect(kept).toContain('"steps":2')
				expect(kept.length).toBeLessThan(1_000)
				// The last channel taken, and no other id.
				expect(kept.match(/[0-9a-f]{8}-/g)).toHaveLength(1)
			}),
		))

	it("starts a step that never ends a few times, then ends for good with what it counted", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const { org, orgId } = yield* makePlain(objects, 3, CHANNELS_PER_STEP + 10)
				yield* alarms(org, 1)
				let object = org
				for (let i = 0; i < ATTEMPTS; i++) {
					yield* stopped(object)
					expect(marker(object)).toContain(`"attempts":${i + 1}`)
					object = yield* objects.reactivate(orgTarget(orgId))
				}
				const reports = yield* alarms(object, 3)
				expect(reports.map(attributesOf)).toEqual([
					expect.objectContaining({
						"access.failed": 1,
						"access.steps": 1,
						"access.channels": CHANNELS_PER_STEP,
					}),
				])
				expect(marker(object)).toMatch(/^done:/)
				expect(marker(object)).not.toMatch(/[0-9a-f]{8}-/)
			}),
		))

	it("goes on after a stopped step, counting nothing twice", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const count = CHANNELS_PER_STEP + 10
				const { org, orgId } = yield* makePlain(objects, 3, count)
				let object = org
				// One stop before each step: progress starts the count of attempts again.
				for (let i = 0; i < 2; i++) {
					yield* stopped(object)
					object = yield* objects.reactivate(orgTarget(orgId))
					yield* alarms(object, 1)
					expect(marker(object)).toContain('"attempts":0')
				}
				const reports = yield* alarms(object, 3)
				expect(reports.map(attributesOf)).toEqual([
					expect.objectContaining({
						"access.failed": 0,
						"access.steps": 2,
						"access.channels": count,
					}),
				])
			}),
		))

	it("starts after the outbox had its turn and the next alarm is armed", () =>
		run(
			Effect.gen(function* () {
				const { org } = yield* makeWorld()
				makeUnchecked(org.object)
				execute(
					org.object,
					`INSERT INTO _outbox (id, target, kind, payload, next_at, created_at) VALUES ('retry', 'nowhere', 'unknown', '{}', 0, 0)`,
				)
				yield* Effect.promise(() => org.object.storage.deleteAlarm())
				yield* stopped(org.object)
				const [retry] = rows<{ attempts: number }>(
					org.object,
					`SELECT attempts FROM _outbox WHERE id = 'retry'`,
				)
				expect(retry?.attempts ?? 1).toBe(1)
				expect(org.object.storage.alarm()).not.toBeNull()
			}),
		))

	it.each([
		{ write: "first", refused: "1", failed: 0 },
		// Each start is kept, so the check ends as failed once it can write that.
		{ write: "last", refused: "NEW.value LIKE 'done:%'", failed: 1 },
	])("waits longer after each start whose $write write is refused", ({ refused, failed }) =>
		run(
			Effect.gen(function* () {
				const { org, owner, parentId, threadId } = yield* makeWorld()
				const { storage } = org.object
				makeUnchecked(org.object)
				storage.db.exec(
					`CREATE TRIGGER full BEFORE INSERT ON _object_meta WHEN NEW.key = 'accessCheck' AND ${refused}
					BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END`,
				)
				vi.useFakeTimers({ toFake: ["Date"] })
				const logged: Array<unknown> = []
				const refusals: Array<number> = []
				const logger = Logger.make(({ message }) => {
					logged.push(message)
					if (JSON.stringify(message).includes('"timer":"accessCheck"')) refusals.push(Date.now())
				})
				/** The alarm as the platform runs it: cleared, at the time it was armed for. */
				const fire = Effect.gen(function* () {
					const at = storage.alarm()
					if (at !== null) vi.setSystemTime(at)
					yield* Effect.promise(() => storage.deleteAlarm())
					return yield* alarms(org.object, 1)
				}).pipe(Effect.provide(Logger.layer([logger])))

				for (let i = 0; i < 40 && refusals.length < 9; i++) expect(yield* fire).toEqual([])
				const waits = refusals.slice(1).map((at, i) => at - refusals[i]!)
				expect(waits).toEqual([5, 10, 20, 40, 80, 160, 320, 600].map((seconds) => seconds * 1_000))
				for (const id of [org.id, owner, parentId, threadId]) {
					expect(JSON.stringify(logged)).not.toContain(id)
				}

				storage.db.exec(`DROP TRIGGER full`)
				const reports = []
				for (let i = 0; i < 5; i++) reports.push(...(yield* fire))
				expect(reports.map((report) => report.attributes.get("access.failed"))).toEqual([failed])
			}),
		),
	)

	it("starts a count that fails a few times, then ends as failed", () =>
		run(
			Effect.gen(function* () {
				const { org } = yield* makeWorld()
				makeUnchecked(org.object)
				org.object.storage.db.exec(`ALTER TABLE channel_access RENAME TO moved`)
				const logged: Array<unknown> = []
				const logger = Logger.make(({ message }) => logged.push(message))
				const counted = yield* alarms(org.object, ATTEMPTS).pipe(
					Effect.provide(Logger.layer([logger])),
				)
				expect(counted).toEqual([])
				expect(marker(org.object)).toContain(`"attempts":${ATTEMPTS}`)
				expect(JSON.stringify(logged).match(/Access check step failed/g)).toHaveLength(ATTEMPTS)
				const reports = yield* alarms(org.object, 2)
				expect(reports.map((report) => report.attributes.get("access.failed"))).toEqual([1])
			}),
		))

	it("takes a larger organization in steps, goes on after a restart, and reports once at the end", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const count = 2 * CHANNELS_PER_STEP + 10
				const { org, orgId } = yield* makePlain(objects, 3, count)
				const [first] = rows<{ userId: string; channelId: string }>(
					org,
					`SELECT userId, channelId FROM channel_access ORDER BY channelId LIMIT 1`,
				)
				const [last] = rows<{ userId: string; channelId: string }>(
					org,
					`SELECT userId, channelId FROM channel_access WHERE userId = '${first!.userId}' ORDER BY channelId DESC LIMIT 1`,
				)
				take(org, first!.channelId, first!.userId)
				take(org, last!.channelId, last!.userId)

				expect(yield* alarms(org, 1)).toEqual([])
				expect(marker(org)).toContain('"steps":1')
				const restarted = yield* objects.reactivate(orgTarget(orgId))
				const reports = yield* alarms(restarted, 5)
				expect(reports.map(attributesOf)).toEqual([
					expect.objectContaining({
						"access.steps": 3,
						"access.channels": count,
						"access.channel_rows": 3 * count - 2,
						"access.channel_rows_missing": 2,
						"access.channels_affected": 2,
					}),
				])
			}),
		))

	it("takes fewer channels in a step the more members there are", () =>
		run(
			Effect.gen(function* () {
				const { org } = yield* makePlain(yield* makeTestObjects, 1_000, 60, false)
				yield* alarms(org, 1)
				expect(marker(org)).toContain('"today":{"channels":{"channels":50,')
			}),
		))

	it("reports the totals it kept again when asked to, without counting", () =>
		run(
			Effect.gen(function* () {
				const { org } = yield* makeWorld()
				execute(
					org.object,
					`UPDATE _object_meta SET value = 'done:0:{"access.thread_rows":7}' WHERE key = 'accessCheck'`,
				)
				const reports = yield* alarms(org.object, 3)
				expect(reports.map(attributesOf)).toEqual([{ "access.thread_rows": 7 }])
			}),
		))

	it("leaves an object created now alone", () =>
		run(
			Effect.gen(function* () {
				const { org } = yield* makeWorld()
				expect(marker(org.object)).toMatch(/^done:/)
				expect(yield* alarms(org.object, 2)).toEqual([])
			}),
		))

	it("ends as failed when it cannot go on, and the object goes on", () =>
		run(
			Effect.gen(function* () {
				const { org, owner, parentId } = yield* makeWorld()
				execute(org.object, `UPDATE _object_meta SET value = 'unreadable' WHERE key = 'accessCheck'`)
				const logged: Array<unknown> = []
				const logger = Logger.make(({ message }) => logged.push(message))
				const reports = yield* alarms(org.object, 3).pipe(Effect.provide(Logger.layer([logger])))
				expect(reports.map(attributesOf)).toEqual([
					expect.objectContaining({ "access.failed": 1, "access.steps": 0 }),
				])
				expect(JSON.stringify(logged)).toContain("Access check step failed")
				expect(JSON.stringify(logged)).not.toContain("unreadable")
				expect(marker(org.object)).toMatch(/^done:/)
				yield* org.as(owner, "channel.update", { id: parentId, name: "renamed" })
			}),
		))
})
