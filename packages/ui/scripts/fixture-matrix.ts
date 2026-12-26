import { readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { Schema } from "effect"
import { expand, Fixture, type FixtureCase } from "../src/conformance/schema.ts"
import { tags, isTagKey } from "../src/vocabulary/spec.ts"

// Enumerate the requested set outside Chromium. A broken mount, page reload,
// missing renderer or filter returning nothing must not shrink the expected set.
export const expectedCases = (lane?: string, selected?: string): readonly FixtureCase[] => {
	const dir = resolve(import.meta.dirname, "../src/conformance/fixtures")
	const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Fixture))
	const only = selected?.split(",")
	const cases = readdirSync(dir).flatMap((tag) => {
		if (
			!isTagKey(tag) ||
			(only && !only.includes(tag)) ||
			(lane && tags[tag].ios !== lane && tags[tag].web !== lane)
		)
			return []
		return readdirSync(resolve(dir, tag))
			.filter((file) => file.endsWith(".json"))
			.flatMap((file) =>
				expand(tag, file.slice(0, -5), decode(readFileSync(resolve(dir, tag, file), "utf8"))),
			)
	})
	if (!cases.length) throw new Error("No matching fixtures")
	return cases
}

/**
 * The cases' tags cut into pages of about `size` cases, in order. A tag stays whole (the gallery
 * selects by tag), so one with more cases than `size` gets a page to itself.
 */
export const tagPages = (
	cases: readonly { readonly tag: string }[],
	size: number,
): ReadonlyArray<ReadonlyArray<string>> => {
	const counts = new Map<string, number>()
	for (const { tag } of cases) counts.set(tag, (counts.get(tag) ?? 0) + 1)
	const pages: Array<{ readonly tags: Array<string>; cases: number }> = []
	for (const [tag, count] of counts) {
		const last = pages.at(-1)
		if (last === undefined || last.cases + count > size) pages.push({ tags: [tag], cases: count })
		else {
			last.tags.push(tag)
			last.cases += count
		}
	}
	return pages.map((page) => page.tags)
}

/** Page failures are diagnostics for a whole run. They never satisfy a case or name a screenshot. */
export function checkMatrix<Row extends { readonly id: string; readonly outcome: string }>(
	expected: readonly FixtureCase[],
	rows: readonly Row[],
) {
	const ids: string[] = []
	const pageErrors: Row[] = []
	const seen = new Set<string>()
	const byId = new Map(expected.map((c) => [c.id, c]))
	for (const row of rows) {
		if (row.id === "(page)" && row.outcome === "fail") {
			pageErrors.push(row)
			continue
		}
		const fixture = byId.get(row.id)
		if (!fixture || seen.has(row.id)) throw new Error("Unexpected or duplicate case " + row.id)
		if (row.outcome !== (fixture.pending?.web ? "skip" : "pass"))
			throw new Error("Unexpected outcome for " + row.id + ": " + row.outcome)
		seen.add(row.id)
		if (row.outcome === "pass") ids.push(row.id)
	}
	const missing = expected.filter((c) => !seen.has(c.id))
	if (missing.length) throw new Error("Undelivered cases: " + missing.map((c) => c.id).join(", "))
	if (!ids.length) throw new Error("No runnable fixtures")
	return { ids, pageErrors }
}
