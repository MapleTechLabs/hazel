/**
 * The GIF picker's panel in Chromium: a one-line search field with a small glyph, and a state (the
 * spinner, a failure) that covers the results only, never the field above them. Runs in Vitest's
 * browser mode only; `vitest run` under Node skips it.
 */
import { Effect } from "effect"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import type { Plain } from "../../define.ts"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

let extensions: import("../../../extensions.ts").WebExtensionsRegistry
let viewport: (width: number, height: number) => Promise<void>
let surface: HTMLElement | undefined

beforeAll(async () => {
	if (!inBrowser) return
	await import("../../../../style/generated/tokens.css")
	const { hazelExtensions } = await import("../../../primitives.ts")
	const { makeWebExtensions } = await import("../../../extensions.ts")
	extensions = await Effect.runPromise(makeWebExtensions(hazelExtensions))
	const { page } = await import("vitest/browser")
	viewport = (width, height) => page.viewport(width, height)
})

afterEach(() => {
	if (surface !== undefined) extensions.dispose(surface)
	surface = undefined
	if (inBrowser) document.body.replaceChildren()
})

const categories = ["Trending", "Happy", "Sad"].map((label) => ({ label, query: label }))

const mount = async (props: { readonly [name: string]: Plain }) => {
	const ext = document.createElement("div")
	ext.dataset.ts = "ext"
	ext.dataset.ext = "GifPicker"
	surface = document.createElement("div")
	surface.dataset.tsPart = "surface"
	ext.append(surface)
	document.body.append(ext)
	extensions.mount(surface, "GifPicker", { open: true, categories, ...props }, () => false)
	const part = (name: string) => document.querySelector<HTMLElement>(`[data-ts-part="${name}"]`)!
	// The panel is shown, and placed, after the frame that opened it.
	await expect.poll(() => part("gifPanel").hasAttribute("data-open")).toBe(true)
	return { ext, part }
}

const box = (node: Element) => node.getBoundingClientRect()

describe.runIf(inBrowser)("the GIF picker", () => {
	it.each([1280, 390])("draws a 16px glyph in a one-line search field at %i px", async (width) => {
		await viewport(width, 844)
		const { part } = await mount({ status: "loading" })
		expect([box(part("gifSearchIcon")).width, box(part("gifSearchIcon")).height]).toEqual([16, 16])
		expect(box(part("gifSearchBox")).height).toBe(36)
	})

	it.each([
		["the spinner", { status: "loading" }],
		[
			"a failure",
			{ status: "failed", failure: { title: "GIFs are unavailable", description: "Try again." } },
		],
		["no results", { status: "ready", gifs: [] }],
	])("keeps %s inside the results, clear of the search field and the chips", async (_, props) => {
		await viewport(1280, 844)
		const { part } = await mount(props)
		const results = box(part("gifResults"))
		const state = box(part("gifState"))
		expect([state.top, state.left, state.width, state.height]).toEqual([
			results.top,
			results.left,
			results.width,
			results.height,
		])
		for (const name of ["search", "gifChip"]) {
			const { left, top, width, height } = box(part(name))
			expect(document.elementFromPoint(left + width / 2, top + height / 2)).toBe(part(name))
		}
	})

	it("shows the search field's focus on its box, and takes no room under the composer", async () => {
		await viewport(1280, 844)
		const { ext, part } = await mount({ status: "loading" })
		part("search").focus()
		expect(getComputedStyle(part("search")).outlineStyle).toBe("none")
		expect(getComputedStyle(ext).marginBottom).toBe("0px")
	})
})
