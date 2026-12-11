#!/usr/bin/env bun
/**
 * `bun scripts/effect-ratchet.ts [--update]`: counts, per package, the patterns the code is moving away
 * from (`docs/effect-first-platform-plan.md`) and compares them with `scripts/effect-ratchet.json`.
 *
 * A count above its baseline fails: new code does not add to the debt. A count below it passes and
 * says so; `--update` rewrites the baseline to the current counts, which only ever go down (it refuses
 * to raise one unless `--allow-increase` is passed, for a new metric landing, never for new code).
 *
 * Only source counts: `src/` trees and the phone's script, without tests, fixtures, benches or
 * generated files.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { join, relative } from "node:path"

const root = join(import.meta.dir, "..")
const baselineFile = join(root, "scripts/effect-ratchet.json")
const update = process.argv.includes("--update")
const allowIncrease = process.argv.includes("--allow-increase")

/** A file over this many lines counts as `bigFile`: split it by concern. */
const BIG_FILE_LINES = 800

/** Each metric: what it matches, and why it is debt. */
const METRICS: ReadonlyArray<{ readonly name: string; readonly pattern: RegExp; readonly why: string }> = [
	{ name: "asAny", pattern: /\bas any\b/g, why: "erases the type" },
	{ name: "asUnknownAs", pattern: /\bas unknown as\b/g, why: "erases the type" },
	{ name: "asNever", pattern: /\bas never\b/g, why: "erases the type" },
	{ name: "orDie", pattern: /\borDie\b/g, why: "turns a typed failure into a defect" },
	{
		name: "effectPromise",
		pattern: /\bEffect\.promise\(/g,
		why: "a rejection becomes a defect: tryPromise",
	},
	{ name: "catchCause", pattern: /\bcatchCause\b/g, why: "swallows defects and interrupts: catchTags" },
	{ name: "jsonParse", pattern: /\bJSON\.parse\(/g, why: "untyped: Schema.fromJsonString" },
	{ name: "webStorage", pattern: /\b(?:localStorage|sessionStorage)\b/g, why: "KeyValueStore" },
	{ name: "processEnv", pattern: /\bprocess\.env\b/g, why: "Config" },
	{ name: "moduleLet", pattern: /^let /gm, why: "module state: a service or a Ref" },
	{ name: "switch", pattern: /\bswitch \(/g, why: "Match on literal unions" },
	{ name: "stringId", pattern: /\b[a-z]\w*Id\??: string\b/g, why: "branded ids from @hazel/schema" },
	{ name: "notYet", pattern: /\bnotYet\(/g, why: "a feature missing on one host" },
	{ name: "tryCatch", pattern: /\btry \{/g, why: "Effect.try / tryPromise outside the edges" },
	{ name: "newPromise", pattern: /\bnew Promise\b/g, why: "Deferred / Effect.callback" },
]

const SKIP = [
	/\/node_modules\//,
	/\.d\.ts$/,
	/\.(?:test|spec|testing|bench|typetest|browser\.test)\.ts$/,
	/\.generated\.ts$/,
	/\/(?:test|tests|__tests__|fixtures?|testing)\//,
]

const isSource = (path: string) =>
	(path.includes("/src/") || path.startsWith("apps/ios/script/")) && !SKIP.some((skip) => skip.test(path))

/** `apps/web/src/...` → `apps/web`. */
const packageOf = (path: string) => path.split("/").slice(0, 2).join("/")

type Counts = Record<string, Record<string, number>>

const count = (): Counts => {
	const counts: Counts = {}
	const glob = new Bun.Glob("{apps,packages,libs,bots}/**/*.ts")
	for (const absolute of glob.scanSync({ cwd: root, absolute: true })) {
		const path = relative(root, absolute)
		if (!isSource(path)) continue
		const text = readFileSync(absolute, "utf8")
		const into = (counts[packageOf(path)] ??= {})
		for (const metric of METRICS) {
			const found = text.match(metric.pattern)?.length ?? 0
			if (found > 0) into[metric.name] = (into[metric.name] ?? 0) + found
		}
		if (text.split("\n").length > BIG_FILE_LINES) into.bigFile = (into.bigFile ?? 0) + 1
	}
	return sorted(counts)
}

const sorted = (counts: Counts): Counts =>
	Object.fromEntries(
		Object.entries(counts)
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([pkg, metrics]) => [
				pkg,
				Object.fromEntries(Object.entries(metrics).sort(([a], [b]) => a.localeCompare(b))),
			]),
	)

const readBaseline = (): Counts => {
	try {
		// SAFETY: the file is this script's own output (`--update`), a `Counts` written by `JSON.stringify`.
		return JSON.parse(readFileSync(baselineFile, "utf8")) as Counts
	} catch {
		return {}
	}
}

const current = count()
const baseline = readBaseline()
const increases: Array<string> = []
const decreases: Array<string> = []

for (const pkg of new Set([...Object.keys(current), ...Object.keys(baseline)])) {
	for (const name of new Set([...Object.keys(current[pkg] ?? {}), ...Object.keys(baseline[pkg] ?? {})])) {
		const now = current[pkg]?.[name] ?? 0
		const was = baseline[pkg]?.[name] ?? 0
		const why =
			name === "bigFile" ? `over ${BIG_FILE_LINES} lines` : METRICS.find((m) => m.name === name)?.why
		if (now > was) increases.push(`  ${pkg} ${name}: ${was} → ${now} (${why})`)
		if (now < was) decreases.push(`  ${pkg} ${name}: ${was} → ${now}`)
	}
}

if (update) {
	if (increases.length > 0 && !allowIncrease) {
		console.error(`effect-ratchet: refusing to raise the baseline:\n${increases.join("\n")}`)
		process.exit(1)
	}
	writeFileSync(baselineFile, `${JSON.stringify(current, null, "\t")}\n`)
	console.log(`effect-ratchet: baseline written (${decreases.length} lower, ${increases.length} higher)`)
	process.exit(0)
}

if (decreases.length > 0) {
	console.log(
		`effect-ratchet: lower than the baseline (run with --update to lock it in):\n${decreases.join("\n")}`,
	)
}
if (increases.length > 0) {
	console.error(
		`effect-ratchet: new debt (docs/effect-first-platform-plan.md, "Rules"):\n${increases.join("\n")}\n` +
			"Write it the Effect way instead; the baseline only goes down.",
	)
	process.exit(1)
}
console.log("effect-ratchet: ok")
