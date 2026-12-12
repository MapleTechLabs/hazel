#!/usr/bin/env bun
/**
 * `bun scripts/host-lines.ts [--update]`: how much of the app's UI and logic both hosts run
 * (`docs/effect-first-platform-plan.md`, phase 8). Lines of code, without blanks, comments, tests or
 * generated files, in three buckets:
 *
 * - **shared**: a TypeScript file both hosts load.
 * - **web**: a file only the web app loads.
 * - **phone**: a file only the phone loads, and the app's own Swift (everything under `apps/ios` but
 *   HazelUI, the renderers both hosts' screens are drawn by, and generated files).
 *
 * Who loads a file is read from the import graph, not from its folder: from the web's entry
 * (`apps/web/src/entry.ts`) and the phone's (`apps/ios/script/entry.ts`), every static and dynamic
 * import is followed through the counted trees (`apps/shared-screens/src`, `apps/web/src`,
 * `apps/ios/script`, `packages/client-data/src`), type-only ones too (a host's bundle needs no
 * `import type`, but the file is still that host's code). A file in them neither entry reaches is
 * listed as unreached and not counted.
 *
 * The shared share is compared with `scripts/host-lines.json`, as the ratio its counts give (not the
 * rounded percent): lower fails. `--update` writes the current numbers, and refuses to lower the share.
 * A counted tree or an entry that is gone fails too: the script names it, rather than counting less.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { Schema } from "effect"

const root = join(import.meta.dir, "..")
const baselineFile = join(root, "scripts/host-lines.json")

/** The trees whose TypeScript is counted, by who loads each file. */
const TREES = ["apps/shared-screens/src", "apps/web/src", "apps/ios/script", "packages/client-data/src"]
const ENTRIES = { web: "apps/web/src/entry.ts", phone: "apps/ios/script/entry.ts" } as const
/** The `~/` alias both hosts' bundles resolve to the web's core (`apps/web/tsconfig.json`, `apps/ios/tsconfig.json`). */
const TILDE = "apps/web/src/core"
/**
 * The app's Swift, phone only: everything under `apps/ios` but HazelUI (both hosts' renderers), test
 * targets, the build tooling (`scripts`, a package's `Package.swift`) and build output, so a new
 * target counts the day it lands.
 */
const SWIFT_ROOT = "apps/ios"
const SWIFT_OUT = [
	/^apps\/ios\/HazelUI\//,
	/^apps\/ios\/scripts\//,
	/\/[^/]*tests?\//i,
	/(?:^|\/)Package\.swift$/,
	/\/(?:node_modules|\.build|build|DerivedData)\//,
]
/** Ruled out everywhere: tests, fixtures, generated files. */
const SKIP = [
	/\.(?:test|spec|bench|browser\.test)\.ts$/,
	/\.generated\.(?:ts|swift)$/,
	/\.d\.ts$/,
	/\/(?:test|tests|__tests__|fixtures?|testing)\//,
	// What the tests build their state from.
	/(?:^|\/|\.)(?:test-support|testing|test-rows|fake-bridge)\.ts$/,
]

const counted = (path: string) =>
	TREES.some((tree) => path.startsWith(`${tree}/`)) && !SKIP.some((skip) => skip.test(path))

/** Lines that are code: no blanks, no comment-only lines (code after a block comment closes counts). */
const codeLines = (text: string) => {
	let block = false
	let count = 0
	for (const raw of text.split("\n")) {
		let line = raw.trim()
		// Peel leading comments off the line: what remains after them, if anything, is code.
		while (true) {
			if (block) {
				const end = line.indexOf("*/")
				if (end === -1) break
				block = false
				line = line.slice(end + 2).trim()
			} else if (line.startsWith("/*")) {
				block = true
				line = line.slice(2)
			} else break
		}
		if (block || line === "" || line.startsWith("//")) continue
		count++
	}
	return count
}

const transpiler = new Bun.Transpiler({ loader: "ts" })

const resolveImport = (specifier: string, from: string): string | undefined => {
	// A bundler query (`./denoise.worklet.ts?worker&url`) still names the file it loads.
	const path = specifier.replace(/\?.*$/, "")
	const target = path.startsWith("~/") ? join(root, TILDE, path.slice(2)) : path
	try {
		return relative(root, Bun.resolveSync(target, dirname(join(root, from))))
	} catch {
		return undefined
	}
}

/**
 * What a file imports, type-only imports included: `scanImports` drops `import type`,
 * `export type … from` and `import { type X }`, so the source is scanned again with those spelled as
 * value imports, and the two unioned.
 */
const importsOf = (source: string, file: string): Set<string> => {
	const asValues = source
		// Comments between `import`/`export` and `type` (`import /* note */ type { B }`, or a `// note`
		// ending the line) go; no other comment is touched, so a `/*` inside a string stays as it is.
		.replace(/\b(import|export)((?:\s*(?:\/\*[\s\S]*?\*\/|\/\/[^\n]*))+)\s*type\b/g, "$1 type")
		// `import type from "./a"` names a default binding `type`: it stays.
		.replace(/\bimport\s+type(?!\s*from\b)\s+/g, "import ")
		.replace(/\bexport\s+type\s*([{*])/g, "export $1")
		.replace(/([{,]\s*)type\s+(?=[A-Za-z_$][\w$]*\s*(?:[,}]|as\b))/g, "$1")
	const scan = (text: string) => transpiler.scanImports(text).map(({ path }) => path)
	const typeOnly = (() => {
		try {
			return scan(asValues)
		} catch (error) {
			// The rewrite should not break a file; if it does, say so rather than lose its edges quietly.
			console.warn(`host-lines: ${file}: type-only imports not scanned (${String(error)})`)
			return []
		}
	})()
	return new Set([...scan(source), ...typeOnly])
}

/** Every counted file `entry` reaches. */
const reach = (entry: string): Set<string> => {
	const seen = new Set<string>()
	const queue = [entry]
	while (queue.length > 0) {
		const file = queue.pop()
		if (file === undefined || seen.has(file)) continue
		seen.add(file)
		for (const path of importsOf(readFileSync(join(root, file), "utf8"), file)) {
			const next = resolveImport(path, file)
			if (
				next !== undefined &&
				next.endsWith(".ts") &&
				!next.includes("node_modules") &&
				!seen.has(next)
			)
				queue.push(next)
		}
	}
	return new Set([...seen].filter(counted))
}

/** A tree or an entry the script names that is gone: renamed or moved without the script knowing. */
const missing = (paths: ReadonlyArray<string>) => paths.filter((path) => !existsSync(join(root, path)))

const files = (dirs: ReadonlyArray<string>, pattern: string) =>
	dirs.flatMap((dir) =>
		[...new Bun.Glob(pattern).scanSync({ cwd: join(root, dir) })].map((path) => `${dir}/${path}`),
	)

interface Report {
	readonly shared: number
	readonly web: number
	readonly phone: number
	/** shared / (shared + web + phone), in percent, one decimal. */
	readonly sharedPercent: number
	readonly byTree: Readonly<Record<string, { shared: number; web: number; phone: number }>>
	readonly unreached: ReadonlyArray<string>
}

const measure = (): Report => {
	const web = reach(ENTRIES.web)
	const phone = reach(ENTRIES.phone)
	const totals = { shared: 0, web: 0, phone: 0 }
	const byTree: Record<string, { shared: number; web: number; phone: number }> = {}
	const add = (tree: string, bucket: "shared" | "web" | "phone", lines: number) => {
		totals[bucket] += lines
		const row = (byTree[tree] ??= { shared: 0, web: 0, phone: 0 })
		row[bucket] += lines
	}
	const unreached: Array<string> = []
	for (const file of files(TREES, "**/*.ts").filter(counted).sort()) {
		const tree = TREES.find((t) => file.startsWith(`${t}/`)) ?? ""
		const lines = codeLines(readFileSync(join(root, file), "utf8"))
		const inWeb = web.has(file)
		const inPhone = phone.has(file)
		if (inWeb && inPhone) add(tree, "shared", lines)
		else if (inWeb) add(tree, "web", lines)
		else if (inPhone) add(tree, "phone", lines)
		else unreached.push(file)
	}
	const swift = files([SWIFT_ROOT], "**/*.swift").filter(
		(path) => !SWIFT_OUT.some((out) => out.test(path)) && !SKIP.some((skip) => skip.test(path)),
	)
	for (const file of swift) {
		add("apps/ios (Swift)", "phone", codeLines(readFileSync(join(root, file), "utf8")))
	}
	const all = totals.shared + totals.web + totals.phone
	return {
		...totals,
		sharedPercent: all === 0 ? 0 : Math.round((totals.shared / all) * 1000) / 10,
		byTree,
		unreached,
	}
}

const pad = (value: string | number, width: number) => String(value).padStart(width)

interface Counts {
	readonly shared: number
	readonly web: number
	readonly phone: number
}

/** Whether `a`'s shared share is below `b`'s, from the counts (exact, where the percents round). */
export const sharesLess = (a: Counts, b: Counts): boolean =>
	a.shared * (b.shared + b.web + b.phone) < b.shared * (a.shared + a.web + a.phone)

/** The shared share in percent, to two decimals: enough to show a fall the one-decimal figure hides. */
const percentOf = (c: Counts) => {
	const all = c.shared + c.web + c.phone
	return all === 0 ? "0" : ((c.shared / all) * 100).toFixed(2)
}

const main = () => {
	const gone = missing([...TREES, ...Object.values(ENTRIES), SWIFT_ROOT])
	if (gone.length > 0) {
		console.error(
			`host-lines: ${gone.join(", ")} no longer exist${gone.length === 1 ? "s" : ""}: update TREES, ENTRIES or SWIFT_ROOT in scripts/host-lines.ts`,
		)
		process.exit(1)
	}
	const report = measure()
	console.log("host-only lines (code lines, no tests or generated files)\n")
	console.log(`${"".padEnd(28)}${pad("shared", 9)}${pad("web", 9)}${pad("phone", 9)}`)
	for (const [tree, row] of Object.entries(report.byTree).sort())
		console.log(`${tree.padEnd(28)}${pad(row.shared, 9)}${pad(row.web, 9)}${pad(row.phone, 9)}`)
	console.log(`${"total".padEnd(28)}${pad(report.shared, 9)}${pad(report.web, 9)}${pad(report.phone, 9)}`)
	console.log(`\nshared: ${report.sharedPercent}% (target 90%)`)
	if (report.unreached.length > 0) {
		console.log(`unreached by either entry (not counted): ${report.unreached.length} files`)
		if (process.argv.includes("--verbose")) for (const file of report.unreached) console.log(`  ${file}`)
	}

	// No file is a first run (`--update` writes one); a file that does not read is an error, never
	// a reason to skip the no-lowering check.
	const baseline = existsSync(baselineFile)
		? Schema.decodeUnknownSync(Schema.fromJsonString(Baseline))(readFileSync(baselineFile, "utf8"))
		: undefined
	const current = {
		sharedPercent: report.sharedPercent,
		shared: report.shared,
		web: report.web,
		phone: report.phone,
	}
	if (process.argv.includes("--update")) {
		if (baseline !== undefined && sharesLess(report, baseline)) {
			console.error(
				`refusing to lower the baseline from ${percentOf(baseline)}% to ${percentOf(report)}%`,
			)
			process.exit(1)
		}
		writeFileSync(baselineFile, `${JSON.stringify(current, null, "\t")}\n`)
		console.log(`wrote ${relative(root, baselineFile)}`)
		return
	}
	if (baseline === undefined) {
		console.error(`no baseline at ${relative(root, baselineFile)}: run with --update`)
		process.exit(1)
	}
	if (sharesLess(report, baseline)) {
		console.error(
			`the shared share fell from ${percentOf(baseline)}% to ${percentOf(report)}%: move host-only code behind a service or a primitive (plan rule 2)`,
		)
		process.exit(1)
	}
	if (sharesLess(baseline, report))
		console.log(`up from ${percentOf(baseline)}%: run \`bun run host-lines:update\` to keep it`)
}

const Baseline = Schema.Struct({
	sharedPercent: Schema.Finite,
	shared: Schema.Finite,
	web: Schema.Finite,
	phone: Schema.Finite,
})

if (import.meta.main) main()
