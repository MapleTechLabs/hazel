import { expectedCases, checkMatrix } from "../../scripts/fixture-matrix.ts"
import { webShotName } from "../../scripts/shoot.ts"
import { Renderer } from "@effect/ui"
import { Effect, Result } from "effect"
import { describe, expect, it } from "vitest"
import {
	NativeHost,
	nativeHostTestLayer,
	NativeTestHarness,
	profileFrom,
	obligations,
} from "../native/host.ts"
import { Tree } from "../native/tree.ts"
import type { Batch } from "@mapletechlabs/tessera/native/wire"
import { isTagKey, tagKeys, tags } from "../vocabulary/spec.ts"
import { isImplemented } from "../web/primitives.ts"
import { compile } from "./compile.ts"
import { cases, fixtures } from "./fixtures.ts"
import { coverageGaps, nodeProblems, nodesOf, propProblems } from "./validate.ts"
import { FixtureView } from "./view.ts"

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

/** A tree's outline with node ids taken out: structure, props, text and events only. */
const outlineOf = (batches: ReadonlyArray<Batch>) => {
	const tree = new Tree()
	for (const batch of batches) Result.getOrThrow(tree.applyResult(batch))
	return tree.outline().map((line) => line.replace(/#\d+/, ""))
}

/** What the native host really sends for a case's tree, mounted through Effect UI. */
const hosted = (root: (typeof cases)[number]["root"]) =>
	Effect.gen(function* () {
		const native = yield* NativeHost
		const harness = yield* NativeTestHarness
		yield* Renderer.mount(FixtureView, { root }, native.container)
		yield* Effect.promise(settle)
		return yield* harness.peekBatches
	}).pipe(
		Effect.provide(nativeHostTestLayer({ profile: profileFrom(Object.keys(obligations)) })),
		Effect.scoped,
		Effect.runPromise,
	)

describe("conformance fixtures", () => {
	it("exist for every public tag and ext, in a folder named for the tag", () => {
		const folders = new Set(fixtures.map((f) => f.tag))
		const wanted = tagKeys.filter((key) => key !== "slot" && key !== "action")
		expect(wanted.filter((key) => !folders.has(key))).toEqual([])
		expect([...folders].filter((tag) => !isTagKey(tag))).toEqual([])
	})

	it("say only what spec.ts declares, with no defaults", () => {
		const problems = fixtures.flatMap(({ path, fixture }) => {
			const own = nodeProblems(fixture.root).map((p) => `${path}: ${p}`)
			const root = fixture.root.tag
			const axes = isTagKey(root)
				? (fixture.axes ?? []).flatMap((axis) =>
						axis.values
							.filter((value) => value !== null)
							.flatMap((value) =>
								propProblems(root, axis.prop, value).map((p) => `${path}: axis ${p}`),
							),
					)
				: []
			const kit = fixture.kit
			const target =
				kit !== undefined && kit.target !== "frame" && !isTagKey(kit.target)
					? [`${path}: kit target ${kit.target} is neither frame nor a tag`]
					: []
			return [...own, ...axes, ...target]
		})
		expect(problems).toEqual([])
	})

	it("draw their folder's tag in every case", () => {
		const missing = cases
			.filter((c) => !nodesOf(c.root).some((node) => node.tag === c.tag))
			.map((c) => c.id)
		expect(missing).toEqual([])
	})

	it("have unique case ids", () => {
		const ids = cases.map((c) => c.id)
		expect(ids.length).toBe(new Set(ids).size)
	})

	it("compile to exactly what the native host sends (the rule Swift mirrors)", async () => {
		for (const c of cases) {
			const sent = await hosted(c.root)
			expect(outlineOf([compile(c.root)]), c.id).toEqual(outlineOf(sent))
		}
	}, 30_000)

	it("cover every option value and flag of each tag the web draws", () => {
		const gaps = tagKeys
			.filter((key) => tags[key].group !== "internal" && isImplemented(key))
			.flatMap((key) =>
				coverageGaps(
					key,
					cases.filter((c) => c.tag === key),
				).map((gap) => `ts:${key} ${gap}`),
			)
		expect(gaps).toEqual([])
	})
})

it("accounts for every shipped case without giving pending fixtures credit", () => {
	const expected = expectedCases()
	expect(expected.map((c) => c.id).sort()).toEqual(cases.map((c) => c.id).sort())
	expect(new Set(expected.map((c) => webShotName(c.id))).size).toBe(expected.length)
	const native = expected.filter((c) => !c.pending?.ios)
	expect(native.length).toBeGreaterThanOrEqual(602)
	expect(expected.length - native.length).toBeLessThanOrEqual(140)
	for (const id of [
		"textField/phase4",
		"toggle/phase4",
		"toggle/phase4.indeterminate",
		"banner/default",
		"composer/context",
		"composer/context.editing",
	]) {
		expect(native.some((c) => c.id === id)).toBe(true)
	}
	const rows = expected.map((c) => ({ id: c.id, outcome: c.pending?.web ? "skip" : "pass" }))
	checkMatrix(expected, rows)
	expect(() => checkMatrix(expected, rows.slice(1))).toThrow()
	expect(() => checkMatrix(expected, [...rows, ...rows])).toThrow()
	expect(() =>
		checkMatrix(
			expected,
			rows.map((row) => ({ ...row, outcome: "skip" })),
		),
	).toThrow()
	expect(() => expectedCases(undefined, "not-a-tag")).toThrow()
})

it("separates page failures without counting them as fixtures", () => {
	const expected = expectedCases(undefined, "typingIndicator")
	const rows = expected.map(({ id }) => ({ id, outcome: "pass", detail: "drawn" }))
	const page = { id: "(page)", outcome: "fail", detail: "uncaught page error" }
	const second = { ...page, detail: "another page error" }
	const result = checkMatrix(expected, [page, ...rows, second])
	expect(result.ids).toEqual(expected.map(({ id }) => id))
	expect(result.pageErrors).toEqual([page, second])
	expect(() => checkMatrix(expected, [page, ...rows.slice(1)])).toThrow("Undelivered cases")
	expect(() => checkMatrix(expected, [page, ...rows, ...rows])).toThrow("duplicate case")
	for (const outcome of ["pass", "skip"])
		expect(() => checkMatrix(expected, [...rows, { ...page, outcome }])).toThrow()
	expect(() => checkMatrix(expected, [...rows, { ...page, id: "unknown" }])).toThrow("Unexpected")
	expect(() => checkMatrix(expected, [page, ...rows.map((row) => ({ ...row, outcome: "fail" }))])).toThrow(
		"Unexpected outcome",
	)
})
