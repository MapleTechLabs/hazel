/**
 * The search field's key cap in Chromium: hidden on a phone, shown at a desk's width. Runs in
 * Vitest's browser mode only; `vitest run` under Node skips it.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

let viewport: (width: number, height: number) => Promise<void>

beforeAll(async () => {
	if (!inBrowser) return
	await import("./generated/tokens.css")
	const { page } = await import("vitest/browser")
	viewport = (width, height) => page.viewport(width, height)
})

afterEach(() => {
	if (inBrowser) document.body.replaceChildren()
})

describe.runIf(inBrowser)("a search field's key cap", () => {
	it.each([
		["shows at a desk's width", 1200, "inline-flex"],
		["is hidden on a phone", 402, "none"],
	])("%s", async (_name, width, display) => {
		await viewport(width, 800)
		document.body.innerHTML = `<div data-ts="searchField"><kbd data-ts-part="shortcut">/</kbd></div>`
		const shown = getComputedStyle(document.body.querySelector("kbd")!).display
		expect(shown.replace(/^flex$/, "inline-flex")).toBe(display)
	})
})
