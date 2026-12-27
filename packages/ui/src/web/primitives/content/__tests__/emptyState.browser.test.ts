/**
 * The empty state's picture in Chromium: square where the column's limit makes it narrower than the
 * recipe's size, too. Runs in Vitest's browser mode only; `vitest run` under Node skips it.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

let EmptyState: typeof import("../emptyState.ts")

beforeAll(async () => {
	if (!inBrowser) return
	await import("../../../../style/generated/tokens.css")
	await (await import("vitest/browser")).page.viewport(1200, 1000)
	EmptyState = await import("../emptyState.ts")
})

afterEach(() => {
	if (inBrowser) document.body.replaceChildren()
})

describe.runIf(inBrowser)("the empty state's picture", () => {
	it.each([800, 300])("is square, and no wider than a column of %i px", (width) => {
		const made = EmptyState.primitive.create({
			document,
			tag: "ts:emptyState",
			outer: (tagName) => {
				const node = document.createElement(tagName)
				node.dataset.ts = "emptyState"
				return node
			},
			self: (node, set) => ({
				tag: "ts:emptyState",
				outer: node,
				content: node,
				set,
				events: undefined,
			}),
		})
		made.set("title", "Nothing here")
		made.set("illustration", "squirrel")
		const column = document.createElement("div")
		column.style.width = `${width}px`
		column.append(made.outer)
		document.body.append(column)
		const picture = made.outer.querySelector<HTMLElement>('[data-ts-part="illustration"]')!
		expect(picture.offsetWidth).toBeGreaterThan(0)
		expect(picture.offsetWidth).toBeLessThanOrEqual(width)
		expect(picture.offsetHeight).toBe(picture.offsetWidth)
	})
})
