/** For the tests of the one-time counts (`org/one-time-count.ts`): the alarm's spans, and what is stored. */
import { Effect, Tracer } from "effect"
import type { TestObject } from "./testing"
import { rows } from "./thread-testing"

export const execute = (org: TestObject, query: string, ...params: Array<string | number | null>) =>
	org.storage.db.prepare(query).run(...params)

/** Every table but the object's own meta, whole. */
export const dump = (org: TestObject) =>
	rows<{ name: string }>(
		org,
		`SELECT name FROM sqlite_master WHERE type = 'table' AND name <> '_object_meta' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name`,
	).map(({ name }) => [name, rows(org, `SELECT * FROM "${name}"`)])

export const metaOf = (org: TestObject) =>
	rows<{ key: string; value: string }>(org, `SELECT key, value FROM _object_meta ORDER BY key`)
export const markerOf = (org: TestObject, count: string) =>
	metaOf(org).find((row) => row.key === count)?.value

/** As an object created before the count existed. */
export const clearCount = (org: TestObject, count: string) =>
	execute(org, `DELETE FROM _object_meta WHERE key = ?`, count)

/** Run the alarm `times`; every span of it, as they are recorded. */
export const traced = (org: TestObject, times: number, spans: Array<Tracer.NativeSpan> = []) =>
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

export const reportsOf = (spans: ReadonlyArray<Tracer.NativeSpan>, count: string) =>
	spans.filter((span) => span.name === `OrgObject.${count}`)

export const attributesOf = (span: Tracer.NativeSpan | undefined) =>
	Object.fromEntries(span?.attributes ?? [])
