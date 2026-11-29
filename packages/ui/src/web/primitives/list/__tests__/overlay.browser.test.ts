/**
 * The list's overlay bar ("new messages") in Chromium, with real layout and sticky days: whatever comes
 * first in the viewport starts under the bar (a day, the skeleton, the top spinner), a day at scroll
 * top rests where it sticks instead of sliding onto the first row, and neither the bar's arrival nor
 * older rows move what is being read, a stuck day or not. Browser mode only.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import type { Plain, Primitive } from "../../define.ts"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

let create: typeof import("../../../primitives.ts").create

beforeAll(async () => {
	if (!inBrowser) return
	await import("../../../../style/generated/tokens.css")
	create = (await import("../../../primitives.ts")).create
})

afterEach(() => {
	if (inBrowser) document.body.replaceChildren()
})

const frames = (count = 3) =>
	new Promise<void>((resolve) => {
		const step = (left: number) => (left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1)))
		step(count)
	})

const make = (tag: string, props: Readonly<Record<string, Plain>> = {}) => {
	const made = create(document, `hz:${tag}`) as Primitive
	for (const [name, value] of Object.entries(props)) made.set(name, value)
	return made
}

const BAR = 32

const row = (text: string) => {
	const node = document.createElement("div")
	// A row the list counts (`rowsOf`), with no recipe of its own.
	node.dataset.hz = "row"
	node.style.height = "44px"
	node.textContent = text
	return node
}

const day = (label: string) => make("listDivider", { kind: "date", label }).outer

/** A list in a 400px pane with an empty overlay slot; `bar()` fills it, `days` of `perDay` rows each. */
const mount = (props: Readonly<Record<string, Plain>>, days: number, perDay: number) => {
	const list = make("list", props)
	const slot = make("slot", { name: "overlay" })
	list.content.append(slot.outer)
	for (let at = 0; at < days; at++) {
		list.content.append(day(`Day ${at}`))
		for (let index = 0; index < perDay; index++) list.content.append(row(`day ${at} row ${index}`))
	}
	const pane = document.createElement("div")
	pane.style.cssText = "display: flex; flex-direction: column; height: 400px; width: 400px"
	pane.append(list.outer)
	document.body.append(pane)
	const part = (name: string) => list.outer.querySelector<HTMLElement>(`[data-hz-part=${name}]`)!
	const bar = document.createElement("button")
	bar.style.cssText = `display: block; height: ${BAR}px; width: 160px`
	return {
		list,
		viewport: part("viewport"),
		part,
		bar,
		show: () => slot.outer.append(bar),
		hide: () => bar.remove(),
		rows: () => [...list.content.querySelectorAll<HTMLElement>('[data-hz="row"]')],
		days: () => [...list.content.querySelectorAll<HTMLElement>('[data-hz="listDivider"]')],
	}
}

const box = (node: Element) => node.getBoundingClientRect()
const atEnd = (viewport: HTMLElement) =>
	viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 2

describe.runIf(inBrowser)("the list's overlay bar", () => {
	it("starts the first day under the bar at scroll top, clear of the first row", async () => {
		const made = mount({}, 3, 12)
		made.show()
		await frames()
		expect(made.viewport.scrollTop).toBe(0)
		const pill = box(made.days()[0]!.querySelector("[data-hz-part=label]")!)
		expect(pill.top).toBeGreaterThanOrEqual(box(made.bar).bottom)
		expect(box(made.days()[0]!).bottom).toBeLessThanOrEqual(box(made.rows()[0]!).top + 0.5)
		// It rests where it sticks: scrolling a little moves the rows under it, not the pill.
		made.viewport.scrollTop = 30
		await frames()
		expect(box(made.days()[0]!.querySelector("[data-hz-part=label]")!).top).toBeCloseTo(pill.top, 0)
	})

	it("keeps a chat of a few rows clear of the bar, and a long one at its end", async () => {
		const few = mount({ anchor: "end", stickToBottom: true }, 1, 3)
		few.show()
		await frames()
		expect(box(few.days()[0]!.querySelector("[data-hz-part=label]")!).top).toBeGreaterThanOrEqual(
			box(few.bar).bottom,
		)
		expect(box(few.days()[0]!).bottom).toBeLessThanOrEqual(box(few.rows()[0]!).top + 0.5)
		expect(atEnd(few.viewport)).toBe(true)
		document.body.replaceChildren()

		const long = mount({ anchor: "end", stickToBottom: true }, 4, 12)
		await frames()
		expect(atEnd(long.viewport)).toBe(true)
		long.show()
		await frames()
		expect(atEnd(long.viewport)).toBe(true)
		// The day stuck over the latest rows sits under the bar.
		const stuck = long.days().find((divider) => divider.hasAttribute("data-stuck"))!
		expect(box(stuck.querySelector("[data-hz-part=label]")!).top).toBeGreaterThanOrEqual(
			box(long.bar).bottom,
		)
	})

	it("starts the skeleton, or else the top spinner, under the bar", async () => {
		const made = mount({ loading: true }, 1, 6)
		made.show()
		await frames()
		expect(box(made.part("skeleton")).top).toBeGreaterThanOrEqual(box(made.bar).bottom)
		expect(box(made.part("skeletonAvatar")).top).toBeGreaterThanOrEqual(box(made.bar).bottom)

		made.list.set("loading", false)
		made.list.set("loadingStart", true)
		await frames()
		const spinner = box(made.part("loadingStart"))
		expect(spinner.top).toBeGreaterThanOrEqual(box(made.bar).bottom)
		// The room is given once: the rows follow the spinner directly.
		const content = box(made.list.content)
		expect(content.top).toBeCloseTo(spinner.bottom, 0)
	})

	it("moves no row when the bar comes and goes, wherever the list is scrolled", async () => {
		const made = mount({ anchor: "end" }, 8, 5)
		await frames()
		const end = made.viewport.scrollHeight - made.viewport.clientHeight
		const moved: Array<string> = []
		for (let step = 1; step <= 24; step++) {
			made.viewport.scrollTop = Math.round((end * step) / 25)
			await frames(2)
			// A row in the middle of the viewport: what is being read.
			const middle = box(made.viewport).top + 200
			const read = made.rows().find((node) => box(node).bottom > middle)!
			const before = box(read).top
			made.show()
			await frames(2)
			if (Math.abs(box(read).top - before) > 0.5) moved.push(`show at ${made.viewport.scrollTop}`)
			made.hide()
			await frames(2)
			if (Math.abs(box(read).top - before) > 0.5) moved.push(`hide at ${made.viewport.scrollTop}`)
		}
		expect(moved).toEqual([])
	})

	it("keeps its place when older rows arrive, a day stuck at the top or not", async () => {
		const made = mount({ anchor: "end" }, 8, 5)
		await frames()
		const moved: Array<number> = []
		for (let step = 1; step <= 24; step++) {
			const end = made.viewport.scrollHeight - made.viewport.clientHeight
			made.viewport.scrollTop = Math.round((end * step) / 25)
			await frames(2)
			const middle = box(made.viewport).top + 200
			const read = made.rows().find((node) => box(node).bottom > middle)!
			const before = box(read).top
			// An older page: rows before everything, the overlay slot aside.
			made.days()[0]!.before(row("older"), row("older"))
			await frames(2)
			if (Math.abs(box(read).top - before) > 0.5) moved.push(step)
		}
		expect(moved).toEqual([])
	})
})
