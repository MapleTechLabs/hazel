import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { Schema } from "effect"
import { decodePng, type Image } from "./png.ts"
import { expectedCases, checkMatrix } from "./fixture-matrix.ts"
import { runs, webShotName } from "./shoot.ts"

/**
 * `bun run --cwd packages/ui compare:platforms [--update]`: web against iOS, per conformance case.
 *
 * The web runner (`test:web`) writes each case's shot to `src/conformance/__shots__/<theme>-<size>/`;
 * HazelUI's references are committed in `apps/ios/HazelUI/Tests/HazelUITests/__snapshots__/<tag>/`. Both
 * are 2x. Both hosts draw compact screens at 402pt and regular screens at 820pt. Equal frames
 * keep a shared origin and a single enclosing content region, including background on either side.
 * Inline cases with different host padding have their margins removed. Compare in 4 pt
 * cells (8 px averaged), each matched within one cell (`pairDrift`). Glyph rasterisation, sub-pixel
 * phase and an offset of a cell (4 pt) average out; a missing part, a wrong colour or a moved block does not.
 *
 * The report fails on drift over `tolerance` that `cross-platform-allowlist.json` does not know, and on a
 * known pair drifting `margin` further than recorded. It says which known pairs now match.
 * `--update` records every pair over the tolerance as known (keeping notes) and forgets the fixed.
 */

const root = resolve(import.meta.dirname, "..")

/** Pixels per cell side (4 pt at 2x). */
const CELL = 8
/** A cell drifts when one channel of its average differs by more than this (of 255). */
const CELL_TOLERANCE = 24

const Known = Schema.Struct({ drift: Schema.Finite, note: Schema.optional(Schema.String) })
type Known = typeof Known.Type

const Allowlist = Schema.Struct({
	/** A pair at or under this drift matches. */
	tolerance: Schema.Finite,
	/** How much further a known pair may drift before it fails. */
	margin: Schema.Finite,
	known: Schema.Record(Schema.String, Known),
})
export type Allowlist = typeof Allowlist.Type

const WebReport = Schema.Array(
	Schema.Struct({ run: Schema.String, id: Schema.String, outcome: Schema.String, detail: Schema.String }),
)

/** HazelUI's file name for a case id (`SnapshotTests.fileName`), without the run. */
const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" })
export const iosName = (id: string) =>
	Array.from(graphemes.segment(id.split("/").filter(Boolean).slice(1).join("/")), ({ segment }) =>
		/^[A-Za-z0-9._-]$/.test(segment) ? segment : "_",
	).join("")

/** A shot as RGB over the theme's page, so transparency compares as what shows. */
interface Rgb {
	readonly width: number
	readonly height: number
	readonly data: Float32Array
}

const flatten = (image: Image, base: number): Rgb => {
	const data = new Float32Array(image.width * image.height * 3)
	for (let i = 0; i < image.width * image.height; i++) {
		const alpha = (image.data[i * 4 + 3] ?? 255) / 255
		for (let c = 0; c < 3; c++)
			data[i * 3 + c] = (image.data[i * 4 + c] ?? 0) * alpha + base * (1 - alpha)
	}
	return { width: image.width, height: image.height, data }
}

/** A pixel differs from the margin's colour by more than this: it is content. */
const MARGIN_TOLERANCE = 16

/**
 * The shot without its margin: the rows and columns at the edges that are all the top left pixel's
 * colour (the web's frame pads an inline case, HazelUI's fits it). A shot that is all margin is empty.
 */
const trim = (image: Rgb) => {
	const { width, height, data } = image
	const corner = [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0]
	let top = height
	let bottom = -1
	let left = width
	let right = -1
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const at = (y * width + x) * 3
			const content =
				Math.abs((data[at] ?? 0) - (corner[0] ?? 0)) > MARGIN_TOLERANCE ||
				Math.abs((data[at + 1] ?? 0) - (corner[1] ?? 0)) > MARGIN_TOLERANCE ||
				Math.abs((data[at + 2] ?? 0) - (corner[2] ?? 0)) > MARGIN_TOLERANCE
			if (!content) continue
			top = Math.min(top, y)
			bottom = Math.max(bottom, y)
			left = Math.min(left, x)
			right = Math.max(right, x)
		}
	}
	// All margin: nothing drawn (an empty typing indicator), on either host the same.
	if (bottom < 0) return { width: 0, height: 0, left: 0, top: 0, data: new Float32Array(0) }
	const w = right - left + 1
	const h = bottom - top + 1
	const out = new Float32Array(w * h * 3)
	for (let y = 0; y < h; y++)
		out.set(data.subarray(((top + y) * width + left) * 3, ((top + y) * width + left + w) * 3), y * w * 3)
	return { width: w, height: h, left, top, data: out }
}

/**
 * Whole cells along a side of `pixels`; a side thinner than one cell (a 1 px rule) is one cell of
 * what it has, so a thin shot is compared rather than skipped.
 */
const cellSpan = (pixels: number) => {
	const whole = Math.floor(pixels / CELL)
	return whole === 0 && pixels > 0 ? { cells: 1, size: pixels } : { cells: whole, size: CELL }
}

/** The shot in `CELL`-pixel cells, each its average colour. */
const cellsOf = (image: Rgb) => {
	const across = cellSpan(image.width)
	const down = cellSpan(image.height)
	const columns = across.cells
	const rows = down.cells
	const out = new Float32Array(columns * rows * 3)
	const perCell = across.size * down.size
	for (let y = 0; y < rows * down.size; y++)
		for (let x = 0; x < columns * across.size; x++) {
			const cell = (Math.floor(y / down.size) * columns + Math.floor(x / across.size)) * 3
			const at = (y * image.width + x) * 3
			for (let c = 0; c < 3; c++)
				out[cell + c] = (out[cell + c] ?? 0) + (image.data[at + c] ?? 0) / perCell
		}
	return { columns, rows, data: out }
}

export interface PairDrift {
	readonly drift: number
	readonly cells: number
	readonly web: { readonly width: number; readonly height: number }
	readonly ios: { readonly width: number; readonly height: number }
}

type Grid = ReturnType<typeof cellsOf>

/** Measure both directions so an extra control can't hide in the larger host. */
const mismatches = (web: Grid, ios: Grid, rows: number, columns: number) => {
	let drifting = 0
	for (let row = 0; row < rows; row++) {
		for (let column = 0; column < columns; column++) {
			const at = (row * web.columns + column) * 3
			let matched = false
			for (let dy = -1; dy <= 1 && !matched; dy++)
				for (let dx = -1; dx <= 1; dx++) {
					const r = row + dy
					const k = column + dx
					if (r < 0 || k < 0 || r >= ios.rows || k >= ios.columns) continue
					const other = (r * ios.columns + k) * 3
					if (
						Math.abs((web.data[at] ?? 0) - (ios.data[other] ?? 0)) <= CELL_TOLERANCE &&
						Math.abs((web.data[at + 1] ?? 0) - (ios.data[other + 1] ?? 0)) <= CELL_TOLERANCE &&
						Math.abs((web.data[at + 2] ?? 0) - (ios.data[other + 2] ?? 0)) <= CELL_TOLERANCE
					) {
						matched = true
						break
					}
				}
			if (!matched) drifting++
		}
	}
	return drifting
}

export const pairDrift = (webShot: Image, iosShot: Image, base: number): PairDrift => {
	const a = flatten(webShot, base)
	const b = flatten(iosShot, base)
	const left = trim(a)
	const right = trim(b)
	// Independent crops of equal viewports produce false shifts, e.g. when a muted
	// fill is just above the margin threshold in one renderer and just below it
	// in the other. Compare the union, retaining both sides of any translation.
	// Intrinsic text widths round to physical pixels. Preserve the origin for
	// equal-height controls occupying the same number of whole columns too.
	const shared =
		a.width === b.width || (a.height === b.height && cellSpan(a.width).cells === cellSpan(b.width).cells)
	const x = Math.min(left.left, right.left)
	const y = Math.min(left.top, right.top)
	const w = Math.max(left.left + left.width, right.left + right.width) - x
	const h = Math.max(left.top + left.height, right.top + right.height) - y
	// Include a neighbour in the real outer margin for the last cell's lookup.
	// The margin never contributes to the measured area or dilutes a thin rule.
	const sharedGrid = (image: Rgb) => {
		const width = Math.max(0, Math.min(image.width - x, w < CELL ? w : w + CELL))
		const height = Math.max(0, Math.min(image.height - y, h < CELL ? h : h + CELL))
		const data = new Float32Array(width * height * 3)
		for (let i = 0; i < height; i++) {
			const start = ((y + i) * image.width + x) * 3
			data.set(image.data.subarray(start, start + width * 3), i * width * 3)
		}
		return cellsOf({ width, height, data })
	}
	const web = shared ? sharedGrid(a) : cellsOf(left)
	const ios = shared ? sharedGrid(b) : cellsOf(right)
	const rows = shared ? Math.min(cellSpan(h).cells, web.rows, ios.rows) : Math.min(web.rows, ios.rows)
	const columns = shared
		? Math.min(cellSpan(w).cells, web.columns, ios.columns)
		: Math.min(web.columns, ios.columns)
	const cells = rows * columns
	const drifting = Math.max(mismatches(web, ios, rows, columns), mismatches(ios, web, rows, columns))
	const tallest = shared ? cellSpan(h).cells : Math.max(web.rows, ios.rows)
	const widest = shared ? cellSpan(w).cells : Math.max(web.columns, ios.columns)
	// Keep the existing single-cell offset tolerance. A second missing column counts the entire loss.
	const overlap = widest - columns <= 1 ? columns : widest
	const area = tallest * overlap
	const differentFill = [0, 1, 2].some(
		(c) => Math.abs((a.data[c] ?? 0) - (b.data[c] ?? 0)) > CELL_TOLERANCE,
	)
	const frameLoss =
		shared && Math.max(a.height, b.height) > 0
			? Math.abs(a.height - b.height) / Math.max(a.height, b.height)
			: 0
	const drift = Math.max(
		frameLoss,
		cells === 0 ? (tallest === 0 && !differentFill ? 0 : 1) : 1 - (cells - drifting) / area,
	)

	return {
		drift: Math.round(drift * 1000) / 1000,
		cells,
		web: { width: webShot.width, height: webShot.height },
		ios: { width: iosShot.width, height: iosShot.height },
	}
}

const readAllowlist = (allowlistFile: string): Allowlist =>
	existsSync(allowlistFile)
		? Schema.decodeUnknownSync(Schema.fromJsonString(Allowlist))(readFileSync(allowlistFile, "utf8"))
		: { tolerance: 0.2, margin: 0.05, known: {} }

interface Row extends PairDrift {
	readonly key: string
}

/**
 * The allowlist's pairs after `rows` were measured: each one measured is recorded at its drift, or
 * dropped once it matches; a pair this run did not measure (a `--lane` or `--tags` run) keeps its
 * record.
 */
export const updatedKnown = (
	allowlist: Allowlist,
	rows: ReadonlyArray<{ readonly key: string; readonly drift: number }>,
): Record<string, Known> => {
	const known = { ...allowlist.known }
	for (const row of rows) {
		if (row.drift <= allowlist.tolerance) {
			delete known[row.key]
			continue
		}
		const note = allowlist.known[row.key]?.note
		known[row.key] = note === undefined ? { drift: row.drift } : { drift: row.drift, note }
	}
	return known
}

/**
 * The gate's decision: a pair with no allowlist entry fails past the tolerance, a known one past its
 * drift plus the margin; a known one now within the tolerance can be dropped (`fixed`). No pairs at
 * all fails too: the web shots and the iOS references matched up nothing, so nothing was compared.
 */
/** A drift in thousandths, the precision it is measured and recorded at (`pairDrift`). */
const thousandths = (drift: number) => Math.round(drift * 1000)

export const verdictOf = (
	allowlist: Allowlist,
	rows: ReadonlyArray<{ readonly key: string; readonly drift: number }>,
): { readonly failures: ReadonlyArray<string>; readonly fixed: ReadonlyArray<string> } => {
	const failures: Array<string> = []
	const fixed: Array<string> = []
	if (rows.length === 0)
		failures.push("no pairs: no web shot matched an iOS reference (the shot names drifted?)")
	for (const row of rows) {
		const known = allowlist.known[row.key]
		if (known === undefined) {
			if (thousandths(row.drift) > thousandths(allowlist.tolerance))
				failures.push(`new drift ${row.key}: ${row.drift} (tolerance ${allowlist.tolerance})`)
		} else if (thousandths(row.drift) > thousandths(known.drift) + thousandths(allowlist.margin)) {
			failures.push(`worse ${row.key}: ${row.drift}, known ${known.drift} (margin ${allowlist.margin})`)
		} else if (thousandths(row.drift) <= thousandths(allowlist.tolerance))
			fixed.push(`${row.key}: ${row.drift}, known ${known.drift}`)
	}
	return { failures, fixed }
}

export const comparePlatforms = ({
	webShots,
	capture,
	allowlistFile,
	update,
}: {
	readonly webShots: string
	readonly capture: string | null
	readonly allowlistFile: string
	readonly update: boolean
}) => {
	const iosShots = capture || resolve(root, "../../apps/ios/HazelUI/Tests/HazelUITests/__snapshots__")
	const reportFile = resolve(webShots, "cross-platform.json")
	if (!existsSync(webShots)) {
		console.error(`no web shots at ${webShots}: run \`bun run --cwd packages/ui test:web\` first`)
		return 2
	}
	const allowlist = readAllowlist(allowlistFile)
	const rows: Array<Row> = []
	const webOnly: Array<string> = []
	const scope = Schema.decodeUnknownSync(
		Schema.fromJsonString(
			Schema.Struct({
				lane: Schema.optionalKey(Schema.String),
				tags: Schema.optionalKey(Schema.String),
				capture: Schema.NullOr(Schema.String),
			}),
		),
	)(readFileSync(resolve(webShots, "scope.json"), "utf8"))
	if (scope.capture !== capture) throw new Error("Captures belong to different runs")
	const expected = expectedCases(scope.lane, scope.tags)
	const report = Schema.decodeUnknownSync(Schema.fromJsonString(WebReport))(
		readFileSync(resolve(webShots, "report.json"), "utf8"),
	)
	if (report.some((row) => !runs.some((run) => row.run === run.theme + "-" + run.sizeClass)))
		throw new Error("Unknown profile")
	const pageErrors: Array<(typeof report)[number]> = []
	const pending = new Set(expected.filter((c) => c.pending?.ios).map((c) => c.id))
	for (const run of runs) {
		const name = `${run.theme}-${run.sizeClass}`
		const dir = resolve(webShots, name)
		if (!existsSync(dir)) throw new Error("Missing run " + name)
		const matrix = checkMatrix(
			expected,
			report.filter((row) => row.run === name),
		)
		pageErrors.push(...matrix.pageErrors)
		for (const id of matrix.ids.sort()) {
			const tag = id.split("/")[0] ?? ""
			const iosFile = resolve(iosShots, tag, `${iosName(id)}.${name}.png`)
			const webFile = resolve(dir, webShotName(id))
			if (!existsSync(webFile)) throw new Error(`Missing web shot ${webFile}`)
			if (pending.has(id)) {
				webOnly.push(`${name}/${id}`)
				continue
			}
			if (!existsSync(iosFile)) throw new Error("Missing iOS reference " + iosFile)
			const drift = pairDrift(
				decodePng(readFileSync(webFile)),
				decodePng(readFileSync(iosFile)),
				run.theme === "dark" ? 0 : 255,
			)
			rows.push({ key: `${name}/${id}`, ...drift })
		}
	}

	const { failures, fixed } = verdictOf(allowlist, rows)

	// Per fixture: the worst run.
	const byCase = new Map<string, number>()
	for (const row of rows) {
		const id = row.key.split("/").slice(1).join("/")
		byCase.set(id, Math.max(byCase.get(id) ?? 0, row.drift))
	}
	const drifting = [...byCase]
		.filter(([, drift]) => drift > allowlist.tolerance)
		.sort((a, b) => b[1] - a[1])
	mkdirSync(webShots, { recursive: true })
	writeFileSync(
		reportFile,
		`${JSON.stringify({ tolerance: allowlist.tolerance, pairs: rows, webOnly, pageErrors }, null, "\t")}\n`,
	)
	console.log(
		`${rows.length} pairs over ${byCase.size} cases; ${drifting.length} cases over ${allowlist.tolerance} drift; ${webOnly.length} web shots with no iOS reference`,
	)
	for (const [id, drift] of drifting.slice(0, 40)) console.log(`  ${drift.toFixed(3)} ${id}`)
	if (drifting.length > 40) console.log(`  … ${drifting.length - 40} more in ${reportFile}`)
	for (const line of fixed) console.log(`matches now (drop it from the allowlist): ${line}`)

	// Keep the comparison for diagnosis, but never accept or record a broken run.
	for (const error of pageErrors) console.error(`FAIL ${error.run} (page): ${error.detail}`)
	if (rows.length === 0 || pageErrors.length > 0) {
		for (const failure of failures) console.error(failure)
		return 1
	}
	if (update) {
		const known = updatedKnown(allowlist, rows)
		writeFileSync(allowlistFile, `${JSON.stringify({ ...allowlist, known }, null, "\t")}\n`)
		console.log(`recorded ${Object.keys(known).length} known pairs in ${allowlistFile}`)
		return 0
	}
	for (const failure of failures) console.error(failure)
	if (failures.length > 0) {
		console.error(
			`${failures.length} pairs drift beyond the allowlist: fix the side that is wrong, or record the difference (--update) with a note`,
		)
		return 1
	}
	return 0
}

if (import.meta.main) {
	process.exitCode = comparePlatforms({
		webShots: resolve(root, "src/conformance/__shots__"),
		capture: process.env.HAZELUI_CAPTURE ?? null,
		allowlistFile: resolve(root, "src/conformance/cross-platform-allowlist.json"),
		update: process.argv.includes("--update"),
	})
}
