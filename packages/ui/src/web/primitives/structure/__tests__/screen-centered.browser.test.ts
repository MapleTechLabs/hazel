/**
 * The `centered` screen's two layouts in Chromium: below `CENTERED_ASIDE_FROM` one column with the
 * `aside` as a bar in the top start corner and the card centred under it; from it the `aside` fills
 * the start half and the card centres in the end half, a gutter clear of the seam at every width.
 * Runs in Vitest's browser mode only; `vitest run` under Node skips it.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import type { Primitive } from "../../define.ts"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

let Screen: typeof import("@mapletechlabs/tessera/ui/web/primitives/structure/screen")
let viewport: (width: number, height: number) => Promise<void>

beforeAll(async () => {
	if (!inBrowser) return
	await import("../../../../style/generated/tokens.css")
	const { page } = await import("vitest/browser")
	viewport = (width, height) => page.viewport(width, height)
	Screen = await import("@mapletechlabs/tessera/ui/web/primitives/structure/screen")
})

afterEach(() => {
	if (inBrowser) document.body.replaceChildren()
})

/** A centred screen filling the viewport: an `aside` holding a 32px mark, and one row in the card. */
const mount = () => {
	const made: Primitive = Screen.primitive.create({
		document,
		tag: "ts:screen",
		outer: (tagName) => {
			const node = document.createElement(tagName)
			node.dataset.ts = "screen"
			return node
		},
		self: (node, set) => ({ tag: "ts:screen", outer: node, content: node, set, events: undefined }),
	})
	made.set("surface", "centered")
	made.set("title", "Sign in to Hazel")
	made.set("subtitle", "Welcome back.")
	const aside = document.createElement("span")
	aside.dataset.ts = "slot"
	aside.dataset.tsSlot = "aside"
	const mark = document.createElement("div")
	mark.style.cssText = "width: 96px; height: 32px; flex: 1 1 auto;"
	aside.append(mark)
	const row = document.createElement("div")
	row.dataset.ts = "stack"
	row.style.height = "120px"
	made.content.append(aside, row)
	const frame = document.createElement("div")
	frame.style.cssText = "position: fixed; inset: 0; overflow: auto;"
	frame.append(made.outer)
	document.body.append(frame)
	return {
		screen: made.outer,
		aside,
		row,
		header: made.outer.querySelector<HTMLElement>('[data-ts-part="header"]')!,
	}
}

const box = (node: Element) => node.getBoundingClientRect()

describe.runIf(inBrowser)("centered screen", () => {
	it("from 64rem puts the aside in the start half and centres the card in the end half", async () => {
		for (const width of [1024, 1180, 1440]) {
			await viewport(width, 900)
			const { aside, row, header } = mount()
			expect(box(aside).left, `${width}`).toBe(0)
			expect(box(aside).width, `${width}`).toBe(width / 2)
			expect(box(aside).height, `${width}`).toBe(900)
			// The card keeps its 384px and sits in the middle of the end half.
			expect(box(row).width, `${width}`).toBe(384)
			expect(box(row).left + 192, `${width}`).toBeCloseTo(width * 0.75, 0)
			expect(box(header).left, `${width}`).toBe(box(row).left)
			// A gutter between the panel and the card.
			expect(box(row).left - box(aside).right, `${width}`).toBeGreaterThanOrEqual(48)
			document.body.replaceChildren()
		}
	})

	it("below 64rem centres the card in one column under the aside's bar", async () => {
		for (const [width, gutter] of [
			[390, 24],
			[835, 48],
			[1023, 48],
		] as const) {
			await viewport(width, 844)
			const { aside, row, header } = mount()
			expect(box(aside).left, `${width}`).toBe(gutter)
			expect(box(aside).top, `${width}`).toBe(gutter)
			expect(box(aside).height, `${width}`).toBe(32)
			expect(box(row).width, `${width}`).toBe(Math.min(384, width - gutter * 2))
			expect(box(row).left + box(row).width / 2, `${width}`).toBeCloseTo(width / 2, 0)
			// The card starts under the bar, 32px clear of it at least.
			expect(box(header).top - box(aside).bottom, `${width}`).toBeGreaterThanOrEqual(32)
			document.body.replaceChildren()
		}
	})

	it("keeps the card clear of the bar when the card is taller than the screen", async () => {
		await viewport(390, 500)
		const { aside, row, header } = mount()
		row.style.height = "800px"
		expect(box(header).top - box(aside).bottom).toBe(32)
	})

	it("reserves no room for a bar without an aside", async () => {
		await viewport(390, 844)
		const { screen, aside } = mount()
		const withBar = Number.parseFloat(getComputedStyle(screen).paddingTop)
		aside.remove()
		expect(Number.parseFloat(getComputedStyle(screen).paddingTop)).toBe(withBar - 64)
	})
})
