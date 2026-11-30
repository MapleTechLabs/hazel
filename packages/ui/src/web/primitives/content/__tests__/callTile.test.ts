// @vitest-environment happy-dom
/** Lane A1's call tile: what it says of itself, and when it is a button. */
import { describe, expect, it } from "vitest"
import { create, type Primitive } from "../../../primitives.ts"

const mount = () => {
	const primitive = create(document, "hz:callTile") as Primitive
	document.body.append(primitive.outer)
	return primitive
}
const part = (node: Element, name: string) => node.querySelector<HTMLElement>(`[data-hz-part=${name}]`)

describe("hz:callTile", () => {
	it("is a group named by its label and its state, said once", () => {
		const { outer, set } = mount()
		expect(outer.getAttribute("role")).toBe("group")
		expect(part(outer, "label")?.hidden).toBe(true)
		set("label", "Grace Hopper")
		expect(outer.getAttribute("aria-label")).toBe("Grace Hopper")
		set("detail", "Speaking")
		expect(outer.getAttribute("aria-label")).toBe("Grace Hopper, Speaking")
		// The chip repeats the name for the eye only.
		expect(part(outer, "label")?.getAttribute("aria-hidden")).toBe("true")
		expect(part(outer, "name")?.textContent).toBe("Grace Hopper")
		expect(part(outer, "detail")?.textContent).toBe("Speaking")
		set("detail", null)
		expect(part(outer, "detail")?.hidden).toBe(true)
		expect(outer.getAttribute("aria-label")).toBe("Grace Hopper")
	})

	it("says its state as data: a ring while speaking, a picture, a screen", () => {
		const { outer, set } = mount()
		set("speaking", true)
		set("video", true)
		set("kind", "screen")
		expect(outer.hasAttribute("data-speaking")).toBe(true)
		expect(outer.hasAttribute("data-video")).toBe(true)
		expect(outer.getAttribute("data-kind")).toBe("screen")
		set("speaking", false)
		set("video", false)
		expect(outer.hasAttribute("data-speaking")).toBe(false)
		expect(outer.hasAttribute("data-video")).toBe(false)
	})

	it("is a button while its press is handled, and a group again after", () => {
		const primitive = mount()
		primitive.events = { handlers: { press: {} }, dispatch: () => true }
		expect(primitive.outer.getAttribute("role")).toBe("button")
		expect(primitive.outer.tabIndex).toBe(0)
		primitive.events = undefined
		expect(primitive.outer.getAttribute("role")).toBe("group")
		expect(primitive.outer.hasAttribute("tabindex")).toBe(false)
	})
})
