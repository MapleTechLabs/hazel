import { spawnSync } from "node:child_process"
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * The repo's own lint rules against planted files: `hazel/no-raw-escape`
 * (`scripts/oxlint-plugins/hazel.mjs`) in a shared screen, the token rules
 * (`scripts/oxlint-plugins/hazel-ui.mjs`) in the web app. Then the gap ledger: every marker has a row.
 */
const root = resolve(import.meta.dirname, "../../..")
const lint = (path: string) =>
	spawnSync("bunx", ["oxlint", "--disable-nested-config", "--quiet", path], { cwd: root, encoding: "utf8" })

const plantIn = (dir: string) => (name: string, source: string) => {
	const path = resolve(root, dir, name)
	writeFileSync(path, source)
	return path
}
const plant = plantIn("apps/shared-screens/src")
const plantInWeb = plantIn("apps/web/src")

/** The lines of a lint run that report `rule` (`hazel-ui(no-raw-color)`). */
const hitsOf = (stdout: string, rule: string) => stdout.split("\n").filter((line) => line.includes(rule))

describe("hazel/no-raw-escape", () => {
	it("fails on each raw escape planted in a shared screen", () => {
		const path = plant(
			"__planted_escape__.ts",
			[
				'import { Html } from "@effect/ui/html"',
				'import { Tessera } from "@hazel/ui/vocabulary/index"',
				"export const planted = (h: any) => [",
				'\th.item.attr("class", "p-4"),',
				'\th.item.attrs({ style: "color: red" }),',
				'\th.item.prop("color", "red"),',
				'\th.el("div"),',
				"\tTessera.extension({} as never),",
				"\tHtml,",
				"]",
				"",
			].join("\n"),
		)
		try {
			const result = lint(path)
			expect(result.status).not.toBe(0)
			const hits = result.stdout.split("\n").filter((line) => line.includes("hazel(no-raw-escape)"))
			expect(hits).toHaveLength(6)
		} finally {
			rmSync(path)
		}
	}, 30_000)

	it("passes a screen that uses only typed props", () => {
		const path = plant(
			"__planted_clean__.ts",
			'import type { Tessera } from "@hazel/ui/vocabulary/index"\nexport const ok = (h: Tessera.H<"m">) => h.item.title("x").badge(2)\n',
		)
		try {
			expect(lint(path).status).toBe(0)
		} finally {
			rmSync(path)
		}
	}, 30_000)
})

describe("hazel/no-device-branch", () => {
	it("fails on each device flag and viewport read planted in a shared screen", () => {
		const path = plant(
			"__planted_device__.ts",
			[
				"export const planted = (props: { isMobile: boolean; isNative: boolean }) => [",
				"\tprops.isMobile,",
				"\tprops.isNative,",
				"\tglobalThis.matchMedia,",
				"\twindow.innerWidth,",
				"]",
				"export const isTablet = false",
				"",
			].join("\n"),
		)
		try {
			const result = lint(path)
			expect(result.status).not.toBe(0)
			// The two props' declarations and reads, the viewport reads and the export.
			expect(hitsOf(result.stdout, "hazel(no-device-branch)")).toHaveLength(7)
		} finally {
			rmSync(path)
		}
	}, 30_000)

	it("lets a shared screen's test name the layouts it checks", () => {
		const path = plant("__planted_device__.test.ts", "export const isMobile = true\n")
		try {
			expect(hitsOf(lint(path).stdout, "hazel(no-device-branch)")).toHaveLength(0)
		} finally {
			rmSync(path)
		}
	}, 30_000)
})

describe("hazel-ui token rules", () => {
	it("reports a raw colour in an arbitrary property and a shadow off the elevation scale", () => {
		const path = plantInWeb(
			"__planted_tokens__.ts",
			[
				"export const planted = [",
				'\t"[color:#fff]",',
				'\t"[--planted:#6938ef]",',
				'\t"hover:[background:rgb(0_0_0)]",',
				'\t"shadow-2xs",',
				'\t"shadow-2xl",',
				'\t"dark:shadow-inner",',
				"]",
				"",
			].join("\n"),
		)
		try {
			const result = lint(path)
			expect(result.status).not.toBe(0)
			expect(hitsOf(result.stdout, "hazel-ui(no-raw-color)")).toHaveLength(3)
			expect(hitsOf(result.stdout, "hazel-ui(no-raw-shadow)")).toHaveLength(3)
		} finally {
			rmSync(path)
		}
	}, 30_000)

	it("passes arbitrary properties on tokens, the elevation scale and a selector with a hash", () => {
		const path = plantInWeb(
			"__planted_tokens_clean__.ts",
			[
				"export const planted = [",
				'\t"[color:var(--color-fg)]",',
				'\t"[--planted:1px]",',
				"\t\"[&_a[href='#abc']]:underline\",",
				"\t\"[href='#abc']\",",
				'\t"shadow-xs shadow-sm shadow-md shadow-lg shadow-xl shadow-none shadow-control",',
				"]",
				"",
			].join("\n"),
		)
		try {
			const result = lint(path)
			// A clean run may still print its summary line (it does on CI), so look for reports, not for silence.
			expect(hitsOf(result.stdout, "hazel-ui(")).toHaveLength(0)
			expect(result.status).toBe(0)
		} finally {
			rmSync(path)
		}
	}, 30_000)
})

/** Where screens and renderers mark a gap: `// HAZEL-GAP(<id>): <need>` (`LANES.md`, step 7). */
const MARKED = ["apps/shared-screens/src", "apps/web/src", "packages/ui/src"]

describe("HAZEL-GAP markers", () => {
	it("each has a row in GAPS.md", () => {
		// oxlint-disable-next-line test-slop/no-source-text-assertions -- the ledger is this Markdown file: the check compares ids, not spelling
		const ledger = readFileSync(resolve(root, "packages/ui/GAPS.md"), "utf8")
		// A row's id is its first cell, in any table: a gap listed as resolved but still marked passes.
		const rows = new Set(Array.from(ledger.matchAll(/^\|\s*`([^`]+)`/gm), ([, id]) => id))
		const unlisted: Array<string> = []
		for (const dir of MARKED)
			for (const file of readdirSync(resolve(root, dir), { recursive: true, encoding: "utf8" })) {
				if (!/\.(ts|tsx|css)$/.test(file)) continue
				// oxlint-disable-next-line test-slop/no-source-text-assertions -- a marker is a comment naming a ledger id; only the id is read
				const source = readFileSync(resolve(root, dir, file), "utf8")
				// One marker may name several ids: `HAZEL-GAP(a, b)`.
				for (const [, ids = ""] of source.matchAll(/HAZEL-GAP\(([^)]*)\)/g))
					for (const id of ids.split(",").map((part) => part.trim()))
						if (!rows.has(id)) unlisted.push(`${dir}/${file}: ${id}`)
			}
		expect(unlisted).toEqual([])
	})
})
