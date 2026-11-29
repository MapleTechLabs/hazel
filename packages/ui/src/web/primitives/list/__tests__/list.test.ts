// @vitest-environment happy-dom
// `hz:list` and `hz:listDivider` on their own (no host): the room the list keeps for its overlay bar,
// and a divider's wait for the page. Where the bar, the spinner and a stuck day then sit is layout,
// checked in Chromium (`test:web --tags list`).
import { afterEach, describe, expect, it, vi } from "vitest"
import { tagName, type TagKey } from "../../../../vocabulary/spec.ts"
import { create } from "../../../primitives.ts"

const make = (key: TagKey) => {
	const made = create(document, tagName(key))
	if (made === undefined) throw new Error(`no renderer for ${key}`)
	return made
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

afterEach(() => {
	document.body.replaceChildren()
	vi.restoreAllMocks()
})

describe("hz:list: the overlay bar's room", () => {
	it("measures the overlay slot into --hz-list-overlay, and clears it when the bar goes", async () => {
		const list = make("list")
		document.body.append(list.outer)
		const room = () => list.outer.style.getPropertyValue("--hz-list-overlay")
		expect(room()).toBe("")

		const slot = document.createElement("div")
		slot.dataset.hz = "slot"
		slot.dataset.hzSlot = "overlay"
		slot.append(document.createElement("button"))
		slot.getBoundingClientRect = () => new DOMRect(0, 8, 320, 40)
		list.content.append(slot)
		await settle()
		expect(room()).toBe("calc(40px + var(--hz-space-2))")

		slot.remove()
		await settle()
		expect(room()).toBe("0px")
	})

	it("keeps no room for an empty overlay slot", async () => {
		const list = make("list")
		document.body.append(list.outer)
		const slot = document.createElement("div")
		slot.dataset.hz = "slot"
		slot.dataset.hzSlot = "overlay"
		slot.getBoundingClientRect = () => new DOMRect(0, 8, 320, 40)
		list.content.append(slot)
		await settle()
		expect(list.outer.style.getPropertyValue("--hz-list-overlay")).toBe("0px")
	})
})

describe("hz:listDivider: waiting for the page", () => {
	/** Frames run by hand: each callback the divider asks for, until it stops asking. */
	const frames = () => {
		const queue: Array<FrameRequestCallback> = []
		const request = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
			queue.push(callback)
			return queue.length
		})
		const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {})
		const run = () => {
			for (let turn = 0; turn < 200 && queue.length > 0; turn++) queue.shift()?.(0)
		}
		return { request, cancel, run }
	}

	it("stops asking for frames when it never reaches the page, and asks again on its next prop", () => {
		const { request, run } = frames()
		const divider = make("listDivider")
		run()
		expect(request).toHaveBeenCalledTimes(30)
		divider.set("label", "Today")
		run()
		expect(request).toHaveBeenCalledTimes(60)
	})

	it("reads its sticky offset again when the list's overlay room changes", async () => {
		const { run } = frames()
		const margins: Array<string | undefined> = []
		const real = window.IntersectionObserver
		window.IntersectionObserver = class {
			constructor(_callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
				// The divider's observer has a threshold; the list's own (its render band) has none.
				if (options?.threshold !== undefined) margins.push(options.rootMargin)
			}
			observe() {}
			disconnect() {}
		} as never
		let top = "8px"
		vi.spyOn(window, "getComputedStyle").mockImplementation(
			() => ({ top, overflowY: "visible" }) as CSSStyleDeclaration,
		)
		try {
			const list = make("list")
			document.body.append(list.outer)
			const divider = make("listDivider")
			list.content.append(divider.outer)
			run()
			expect(margins).toEqual(["-9px 0px 0px 0px"])

			top = "56px"
			list.outer.style.setProperty("--hz-list-overlay", "calc(40px + var(--hz-space-2))")
			await settle()
			expect(margins).toEqual(["-9px 0px 0px 0px", "-57px 0px 0px 0px"])
			// The same offset again builds no new observer.
			list.outer.style.setProperty("--hz-list-overlay", "calc(40px + var(--hz-space-2) + 0px)")
			await settle()
			expect(margins).toHaveLength(2)
			divider.dispose?.()
		} finally {
			window.IntersectionObserver = real
		}
	})

	it("cancels its pending frame when disposed", () => {
		const { request, cancel } = frames()
		const divider = make("listDivider")
		expect(request).toHaveBeenCalledTimes(1)
		divider.dispose?.()
		expect(cancel).toHaveBeenCalledTimes(1)
	})
})
