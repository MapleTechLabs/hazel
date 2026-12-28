// @vitest-environment happy-dom
import { expect, it, vi } from "vitest"
import { primitive } from "../list.ts"

it("defers overlay clearance changes out of resize delivery and remeasures the current bar", () => {
	const view = document.defaultView!
	const frames: FrameRequestCallback[] = []
	let notify: (() => void) | undefined
	const resize = view.ResizeObserver
	class Observer {
		constructor(callback: ResizeObserverCallback) {
			notify = () => callback([], this)
		}
		observe() {}
		unobserve() {}
		disconnect() {}
	}
	view.ResizeObserver = Observer
	const frame = vi
		.spyOn(view, "requestAnimationFrame")
		.mockImplementation((callback) => frames.push(callback))
	try {
		const list = primitive.create({
			document,
			tag: "ts:list",
			outer: (tag) => document.createElement(tag),
			self: () => {
				throw new Error("unexpected self")
			},
		})
		document.body.append(list.outer)
		const slot = document.createElement("div")
		slot.dataset.tsSlot = "overlay"
		slot.append(document.createElement("button"))
		list.content.append(slot)
		let height = 24
		slot.getBoundingClientRect = () => new DOMRect(0, 0, 300, height)
		const room = () => list.outer.style.getPropertyValue("--ts-list-overlay")
		expect(notify).toBeDefined()
		const previous = room()
		notify!()
		notify!()
		expect(room()).toBe(previous)
		expect(frames).toHaveLength(1)
		height = 48
		frames.shift()!(0)
		expect(room()).toBe("calc(48px + var(--ts-space-2))")
		notify!()
		list.dispose?.()
		slot.replaceChildren()
		for (const deliver of frames) deliver(1)
		expect(room()).toBe("calc(48px + var(--ts-space-2))")
	} finally {
		frame.mockRestore()
		view.ResizeObserver = resize
		document.body.replaceChildren()
	}
})

type Entry = readonly [row: HTMLElement, isIntersecting: boolean, height: number]

/** A list with `count` rows, and a function that delivers intersection entries to it. */
const banded = (
	count: number,
	run: (rows: HTMLElement[], deliver: (...entries: Entry[]) => void) => void,
) => {
	const view = document.defaultView!
	const intersection = view.IntersectionObserver
	let notify:
		| ((
				entries: readonly Pick<
					IntersectionObserverEntry,
					"target" | "isIntersecting" | "boundingClientRect"
				>[],
		  ) => void)
		| undefined
	class Observer {
		constructor(callback: NonNullable<typeof notify>) {
			notify = callback
		}
		observe() {}
		unobserve() {}
		disconnect() {}
	}
	Object.defineProperty(view, "IntersectionObserver", {
		configurable: true,
		writable: true,
		value: Observer,
	})
	let list: ReturnType<typeof primitive.create> | undefined
	try {
		list = primitive.create({
			document,
			tag: "ts:list",
			outer: (tag) => document.createElement(tag),
			self: () => {
				throw new Error("unexpected self")
			},
		})
		document.body.append(list.outer)
		const rows = Array.from({ length: count }, () => {
			const row = document.createElement("div")
			row.style.cssText =
				"padding-top: 3px; padding-bottom: 5px; border-top: 1px solid; border-bottom: 1px solid"
			return row
		})
		list.content.append(...rows)
		run(rows, (...entries) =>
			notify!(
				entries.map(([target, isIntersecting, height]) => ({
					target,
					isIntersecting,
					boundingClientRect: new DOMRect(0, 0, 300, height),
				})),
			),
		)
	} finally {
		list?.dispose?.()
		view.IntersectionObserver = intersection
		document.body.replaceChildren()
	}
}
const banding = (row: HTMLElement) => [
	row.hasAttribute("data-ts-offscreen"),
	row.style.getPropertyValue("--ts-row-size"),
]

it("reads every row leaving the band before it changes one", () => {
	banded(3, (rows, deliver) => {
		const view = document.defaultView!
		const read = view.getComputedStyle.bind(view)
		// Rows already changed at each read: any at all makes the browser restyle the list again.
		const changed: number[] = []
		const spy = vi.spyOn(view, "getComputedStyle").mockImplementation((...args) => {
			changed.push(rows.filter((row) => banding(row).some(Boolean)).length)
			return read(...args)
		})
		try {
			deliver(...rows.map((row): Entry => [row, false, 50]))
		} finally {
			spy.mockRestore()
		}
		expect(changed).toEqual([0, 0, 0])
		expect(rows.map(banding)).toEqual(rows.map(() => [true, "40px"]))
	})
})

it("keeps the measured height of rows outside the band, the last entry of a row deciding", () => {
	banded(5, (rows, deliver) => {
		const [left, stayed, returned, leftAgain, empty] = rows as [
			HTMLElement,
			HTMLElement,
			HTMLElement,
			HTMLElement,
			HTMLElement,
		]
		deliver(
			[left, false, 50],
			[stayed, true, 50],
			[returned, false, 60],
			[leftAgain, false, 70],
			[empty, false, 0],
			[returned, true, 60],
			[leftAgain, true, 70],
			[leftAgain, false, 80],
		)
		expect(rows.map(banding)).toEqual([
			[true, "40px"],
			[false, ""],
			[false, "50px"],
			[true, "70px"],
			[true, ""],
		])
		deliver([left, true, 50], [stayed, false, 90])
		expect([left, stayed].map(banding)).toEqual([
			[false, "40px"],
			[true, "80px"],
		])
	})
})
