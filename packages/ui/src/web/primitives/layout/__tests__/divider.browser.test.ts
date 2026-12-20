/**
 * The divider's layout in Chromium: a hairline shares a row with its neighbours, and a labelled one
 * keeps its label centred between two equal lines, inside its column. Sign-in's `or` row was two
 * hairlines around a caption; each took the card's whole width and could not give way, so the row
 * ran off the card and the page scrolled sideways.
 * Runs in Vitest's browser mode only; `vitest run` under Node skips it.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import type { Primitive, WebPrimitive } from "../../define.ts"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

let Divider: typeof import("@mapletechlabs/tessera/ui/web/primitives/layout/divider")
let Stack: typeof import("@mapletechlabs/tessera/ui/web/primitives/layout/stack")

beforeAll(async () => {
	if (!inBrowser) return
	await import("../../../../style/generated/tokens.css")
	Divider = await import("@mapletechlabs/tessera/ui/web/primitives/layout/divider")
	Stack = await import("@mapletechlabs/tessera/ui/web/primitives/layout/stack")
})

afterEach(() => {
	if (inBrowser) document.body.replaceChildren()
})

const make = ({ key, create }: WebPrimitive): Primitive =>
	create({
		document,
		tag: `ts:${key}`,
		outer: (tagName) => {
			const node = document.createElement(tagName)
			node.dataset.ts = key
			return node
		},
		self: (node, set) => ({ tag: `ts:${key}`, outer: node, content: node, set, events: undefined }),
	})

/** A 384px column (the auth card's width) holding `child`. */
const column = (child: HTMLElement) => {
	const frame = document.createElement("div")
	frame.style.width = "384px"
	frame.append(child)
	document.body.append(frame)
	return frame
}

const box = (node: Element) => node.getBoundingClientRect()

describe.runIf(inBrowser)("divider layout", () => {
	it("shares a row with its neighbours instead of overflowing it", () => {
		const row = make(Stack.primitive)
		row.set("axis", "horizontal")
		row.set("align", "center")
		row.set("density", "compact")
		const before = make(Divider.primitive).outer
		const after = make(Divider.primitive).outer
		const word = document.createElement("span")
		word.textContent = "or"
		row.content.append(before, word, after)
		const frame = column(row.outer)

		expect(row.outer.scrollWidth).toBe(row.outer.clientWidth)
		expect(box(after).right).toBeLessThanOrEqual(box(frame).right)
		expect(box(before).width).toBeGreaterThan(100)
		expect(box(before).width).toBeCloseTo(box(after).width, 0)
		expect(box(before).height).toBe(1)
	})

	it("spans a column as a 1px hairline", () => {
		const column_ = make(Stack.primitive)
		const line = make(Divider.primitive).outer
		column_.content.append(line)
		column(column_.outer)
		expect(box(line).width).toBe(384)
		expect(box(line).height).toBe(1)
	})

	it("centres its label between two equal lines, inside its column", () => {
		const divider = make(Divider.primitive)
		divider.set("label", "or")
		const frame = column(divider.outer)
		const part = (name: string) => divider.outer.querySelector(`[data-ts-part="${name}"]`)!
		const [start, label, end] = [part("lineStart"), part("label"), part("lineEnd")].map(box)

		expect(box(divider.outer).width).toBe(384)
		expect(end!.right).toBeLessThanOrEqual(box(frame).right)
		expect(start!.width).toBeCloseTo(end!.width, 0)
		expect(start!.width).toBeGreaterThan(100)
		// The label's centre is the column's.
		expect(label!.left + label!.width / 2).toBeCloseTo(box(frame).left + 192, 0)
		// A 12px gap either side of the label (`gap-3`).
		expect(label!.left - start!.right).toBeCloseTo(12, 0)
	})
})
