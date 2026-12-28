import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { resolve } from "node:path"
import { chromium, type BrowserContext, type Page } from "playwright"
import { createServer } from "vite"
import { galleryConfig } from "../src/gallery/vite.config.ts"
import { expectedCases, checkMatrix, tagPages } from "./fixture-matrix.ts"
import { runs, webShotName } from "./shoot.ts"

/**
 * `bun run --cwd packages/ui test:web [--lane A4] [--tags item,section]`: the browser runner.
 * Mounts every conformance case on the real web host in Chromium, in light and dark and both size
 * classes; checks each drawn case's ARIA (the fixture's `aria` roles, and an accessible name on every
 * control); and screenshots it to `src/conformance/__shots__/<theme>-<sizeClass>/`. The full fixture
 * is measured, including siblings outside a kit specimen's target.
 * The cases are spread over pages of whole tags, `--workers` at a time: a screenshot costs more the
 * longer its page is, so one page holding every case spends most of its time on the cases around it.
 * A stub or missing renderer is reported as "not implemented: lane X" and skipped, not failed.
 */

const arg = (name: string) => {
	const at = process.argv.indexOf(`--${name}`)
	return at < 0 ? undefined : process.argv[at + 1]
}
const lane = arg("lane")
const tagsArg = arg("tags")
/** Pages drawn at once, in one Chromium. */
const workers = Number(arg("workers") ?? Math.min(4, availableParallelism()))
if (!Number.isInteger(workers) || workers < 1) throw new Error("--workers takes a whole number from 1")
/** Cases per page. */
const PAGE_CASES = 40
const shotsDir = resolve(import.meta.dirname, "../src/conformance/__shots__")

interface Result {
	readonly run: string
	readonly id: string
	readonly outcome: "pass" | "fail" | "skip"
	readonly detail: string
}

/** Controls with no accessible name: what a screen reader could not announce. */
const unnamedControls = (page: Page, id: string) =>
	page.evaluate((caseId) => {
		const root = document.querySelector(
			`[data-case="${CSS.escape(caseId)}"],[data-interaction="${CSS.escape(caseId)}"]`,
		)
		if (root === null) return ["case not found"]
		const controls = root.querySelectorAll("button, a[href], input, textarea, select, [role=button]")
		return [...controls]
			.filter((node) => {
				const labelled = node.getAttribute("aria-labelledby")
				const named =
					(node.getAttribute("aria-label") ?? "").trim() !== "" ||
					(node.textContent ?? "").trim() !== "" ||
					(labelled !== null && document.getElementById(labelled) !== null) ||
					(node instanceof HTMLInputElement && (node.labels?.length ?? 0) > 0) ||
					(node instanceof HTMLTextAreaElement && (node.labels?.length ?? 0) > 0)
				return !named
			})
			.map((node) => node.localName + " " + (node.getAttribute("data-ts-part") ?? "unnamed"))
	}, id)

/** The gallery drawn and still: transitions finish before a shot. */
const settle = async (page: Page) => {
	await page.waitForSelector("html[data-ready]", { timeout: 120_000 })
	await page.addStyleTag({
		content: "*, *::before, *::after { transition: none !important; }",
	})
}

/**
 * The dev server catches ResizeObserver delivery errors before Playwright's pageerror hook. Capture
 * them at the window too, without filtering failures (`windowErrorsOf`). Before the page's `goto`.
 */
const recordWindowErrors = (page: Page) =>
	page.addInitScript(() => {
		const failures: string[] = []
		Object.defineProperty(window, "__hazelWindowErrors", { value: failures })
		window.addEventListener(
			"error",
			(event) => {
				if (event.message) failures.push(event.message)
			},
			true,
		)
	})

const windowErrorsOf = (page: Page) =>
	page.evaluate(() => (window as Window & { __hazelWindowErrors?: string[] }).__hazelWindowErrors ?? [])

/**
 * The shot of a case larger than the window, on a page of its own. Chromium captures it beyond the
 * viewport, which puts the scrolled tracks on its page back to their start: on the shared page an open
 * viewer would then show its first picture in its own shot.
 */
const shootAlone = async (
	context: BrowserContext,
	gallery: string,
	c: { readonly id: string; readonly tag: string },
	onError: (message: string) => void,
) => {
	const page = await context.newPage()
	page.on("pageerror", (error) => onError(error.message))
	await recordWindowErrors(page)
	try {
		await page.goto(`${gallery}&tags=${c.tag}`)
		await settle(page)
		const shot = await page.locator(`[data-case="${c.id}"]`).screenshot({ animations: "disabled" })
		for (const message of await windowErrorsOf(page)) onError(message)
		return shot
	} finally {
		await page.close()
	}
}

const main = async () => {
	const expected = expectedCases(lane, tagsArg)
	const server = await createServer(galleryConfig())
	await server.listen()
	const base = server.resolvedUrls?.local[0]
	if (base === undefined) throw new Error("the gallery server has no URL")
	const browser = await chromium.launch()
	rmSync(shotsDir, { recursive: true, force: true })
	const results: Array<Result> = []
	const notImplemented = new Map<string, Set<string>>()
	try {
		const draw = async (run: (typeof runs)[number], pageTags: ReadonlyArray<string>) => {
			const name = `${run.theme}-${run.sizeClass}`
			const results: Array<Result> = []
			const viewport =
				run.sizeClass === "compact" ? { width: 402, height: 874 } : { width: 820, height: 1180 }
			const context = await browser.newContext({ viewport, deviceScaleFactor: 2 })
			const page = await context.newPage()
			const errors: Array<string> = []
			await recordWindowErrors(page)
			page.on("pageerror", (error) => errors.push(error.message))
			await page.goto(
				`${base}primitives.html?capture=1&theme=${run.theme}${lane ? `&lane=${lane}` : ""}&tags=${pageTags.join(",")}`,
			)
			await settle(page)
			const outcomes = await page.evaluate(() => window.__hazelCases ?? [])
			const dir = resolve(shotsDir, name)
			mkdirSync(dir, { recursive: true })
			for (const c of outcomes) {
				if (c.status === "stub" || c.status === "missing") {
					for (const owner of c.lanes)
						notImplemented.set(owner, (notImplemented.get(owner) ?? new Set()).add(`ts:${c.tag}`))
					results.push({
						run: name,
						id: c.id,
						outcome: "skip",
						detail: `not implemented: lane ${c.lanes.join(", ")}`,
					})
					continue
				}
				if (c.status === "error") {
					results.push({
						run: name,
						id: c.id,
						outcome: "fail",
						detail: `mount failed: ${c.error ?? ""}`,
					})
					continue
				}
				const problems: Array<string> = []
				const frame = page.locator(`[data-case="${c.id}"],[data-interaction="${c.id}"]`)
				const interactive = (await frame.getAttribute("data-interaction")) !== null
				const tooltip = frame.getByRole("tooltip")
				if (interactive) {
					const trigger = frame.getByRole("button")
					await trigger.hover()
					await tooltip.waitFor({ state: "visible", timeout: 5000 })
					const description = await trigger.getAttribute("aria-describedby")
					const tooltipId = await tooltip.getAttribute("id")
					if (!description || !tooltipId || !description.split(/\s+/).includes(tooltipId))
						problems.push("missing description on tooltip trigger")
					const open = resolve(dir, "interactions")
					mkdirSync(open, { recursive: true })
					await tooltip.screenshot({
						path: resolve(open, webShotName(c.id)),
						animations: "disabled",
					})
				}
				for (const expected of c.aria) {
					const found = await frame
						.getByRole(
							expected.role as Parameters<Page["getByRole"]>[0],
							expected.name === undefined ? {} : { name: expected.name, exact: true },
						)
						.count()
					if (found === 0)
						problems.push(
							`no ${expected.role}${expected.name ? ` named "${expected.name}"` : ""}`,
						)
				}
				for (const html of await unnamedControls(page, c.id))
					problems.push(`control without a name: ${html}`)
				// Off the page: on a small page a case can sit under its corner, and would draw hovered.
				await page.mouse.move(-10, -10)
				if (interactive) await tooltip.waitFor({ state: "hidden", timeout: 5000 })
				if (
					c.kit?.target &&
					c.kit.target !== "frame" &&
					!(await frame.locator(`[data-ts="${c.kit.target}"]`).count())
				)
					problems.push("missing kit target " + c.kit.target)
				// Specimen mode deliberately disables modal presentation. Isolate a
				// real top-layer card so its backdrop cannot cover the remaining cases.
				let shot
				if (run.sizeClass === "compact" && c.compactSheetTitle) {
					const live = await context.newPage()
					live.on("pageerror", (error) => errors.push(error.message))
					try {
						await live.goto(
							`${base}primitives.html?capture=1&theme=${run.theme}&live=${encodeURIComponent(c.id)}`,
						)
						await live.waitForSelector("html[data-ready]", { timeout: 30_000 })
						const dialog = live.getByRole("dialog", { name: c.compactSheetTitle, exact: true })
						await dialog.waitFor({ state: "visible", timeout: 5000 })
						if ((await dialog.getAttribute("aria-modal")) !== "true")
							problems.push("missing modal ownership")
						const close = dialog.getByRole("button", { name: "Close", exact: true })
						await close.click({ trial: true, timeout: 5000 })
						for (const html of await unnamedControls(live, c.id))
							problems.push("unnamed modal control " + html)
						shot = await dialog.screenshot({ animations: "disabled" })
					} finally {
						await live.close()
					}
				} else {
					const box = await frame.boundingBox()
					const fits = box !== null && box.width <= viewport.width && box.height <= viewport.height
					shot = fits
						? await frame.screenshot({ animations: "disabled" })
						: await shootAlone(
								context,
								`${base}primitives.html?capture=1&theme=${run.theme}`,
								c,
								(message) => errors.push(message),
							)
				}
				writeFileSync(resolve(dir, webShotName(c.id)), shot)
				const detail = "drawn"
				results.push(
					problems.length === 0
						? { run: name, id: c.id, outcome: "pass", detail }
						: { run: name, id: c.id, outcome: "fail", detail: problems.join("; ") },
				)
			}
			const windowErrors = await windowErrorsOf(page)
			for (const error of new Set([...errors, ...windowErrors]))
				results.push({
					run: name,
					id: "(page)",
					outcome: "fail",
					detail: `${error} (page of ${pageTags.join(", ")})`,
				})
			await context.close()
			return results
		}
		const pages = runs.flatMap((run) =>
			tagPages(expected, PAGE_CASES).map((pageTags) => ({ run, pageTags })),
		)
		// The first page alone: it warms the dev server's transforms, which the rest then share.
		const drawn: Array<ReadonlyArray<Result>> = []
		const [first, ...rest] = pages.entries()
		if (first !== undefined) drawn[first[0]] = await draw(first[1].run, first[1].pageTags)
		const queue = rest.values()
		await Promise.all(
			Array.from({ length: workers }, async () => {
				for (const [at, { run, pageTags }] of queue) drawn[at] = await draw(run, pageTags)
			}),
		)
		// In page order, so the report reads the same however the pages were scheduled.
		results.push(...drawn.flat())
	} finally {
		await browser.close()
		await server.close()
	}
	mkdirSync(shotsDir, { recursive: true })
	writeFileSync(
		resolve(shotsDir, "scope.json"),
		JSON.stringify({ lane, tags: tagsArg, capture: process.env.HAZELUI_CAPTURE ?? null }),
	)
	writeFileSync(resolve(shotsDir, "report.json"), `${JSON.stringify(results, null, "\t")}\n`)
	for (const row of results)
		if (row.outcome !== "skip")
			console.log(`${row.outcome.toUpperCase()} ${row.run} ${row.id}: ${row.detail}`)
	for (const [owner, missing] of [...notImplemented].sort())
		console.log(`not implemented: lane ${owner} (${[...missing].sort().join(", ")})`)
	const count = (outcome: Result["outcome"]) => results.filter((row) => row.outcome === outcome).length
	console.log(
		`${count("pass")} passed, ${count("fail")} failed, ${count("skip")} skipped (not implemented), over ${runs.length} runs`,
	)
	for (const run of runs)
		checkMatrix(
			expected,
			results.filter((row) => row.run === `${run.theme}-${run.sizeClass}`),
		)
	process.exit(count("fail") === 0 ? 0 : 1)
}

await main()
