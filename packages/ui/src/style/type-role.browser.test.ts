/**
 * Line heights in Chromium at a desk's width. A rule's type role brings its own line height, also
 * when an earlier rule, or the part around it, has an explicit one. Runs in Vitest's browser mode
 * only; `vitest run` under Node skips it.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

beforeAll(async () => {
	if (!inBrowser) return
	await import("./generated/tokens.css")
	await (await import("vitest/browser")).page.viewport(1200, 800)
})

afterEach(() => {
	if (inBrowser) document.body.replaceChildren()
})

const lineHeight = (html: string) => {
	document.body.innerHTML = html
	return getComputedStyle(document.body.querySelector("[data-measured]")!).lineHeight
}

const roleLineHeight = (role: string) =>
	getComputedStyle(document.documentElement).getPropertyValue(`--ts-text-lh-${role}`)

describe.runIf(inBrowser)("a type role's line height", () => {
	it.each([
		["a quiet button", "caption", `<button data-ts="button" data-variant="quiet" data-measured>Later</button>`],
		["an extra small button", "caption", `<button data-ts="button" data-size="xsmall" data-measured>Add</button>`],
		[
			"a monospace field",
			"code",
			`<div data-ts="textField" data-monospace><label data-ts-part="label"><span data-ts-part="control">
				<input data-ts-part="input" data-measured></span></label></div>`,
		],
		[
			"a page tab",
			"label",
			`<div data-ts="tabBar" data-style="page"><div data-ts-part="bar"><button data-ts-part="tab" data-measured>
				Members</button></div></div>`,
		],
	])("wins over the explicit one of an earlier rule: %s", (_name, role, html) => {
		expect(lineHeight(html)).toBe(roleLineHeight(role))
	})

	it("wins over the explicit one of the part around it: a command's description", () => {
		const html = `<div data-ts="commandPalette"><div data-ts-part="panel"><div data-ts-part="results">
			<div data-ts-part="group"><div data-ts-part="item"><span data-ts-part="itemDescription" data-measured>
			Opens the settings</span></div></div></div></div></div>`
		expect(lineHeight(html)).toBe(roleLineHeight("label"))
	})
})
