// @vitest-environment happy-dom
/** Lane A1's divider: a separator, and with a `label` the label between two hairlines. */
import { describe, expect, it } from "vitest"
import { create, type Primitive } from "../../../primitives.ts"

const mount = () => {
	const primitive = create(document, "hz:divider") as Primitive
	document.body.append(primitive.outer)
	return primitive
}

describe("hz:divider", () => {
	it("is a bare separator without a label", () => {
		const { outer } = mount()
		expect(outer.getAttribute("role")).toBe("separator")
		expect(outer.hasAttribute("data-labelled")).toBe(false)
		expect(outer.hasAttribute("aria-label")).toBe(false)
		expect(outer.childElementCount).toBe(0)
	})

	it("draws its label between two lines and is named by it, and goes back to a bare line", () => {
		const { outer, set } = mount()
		set("label", "or")
		expect(outer.hasAttribute("data-labelled")).toBe(true)
		expect(outer.getAttribute("aria-label")).toBe("or")
		expect([...outer.children].map((child) => (child as HTMLElement).dataset.hzPart)).toEqual([
			"lineStart",
			"label",
			"lineEnd",
		])
		expect(outer.querySelector('[data-hz-part="label"]')?.textContent).toBe("or")
		set("label", null)
		expect(outer.hasAttribute("data-labelled")).toBe(false)
		expect(outer.hasAttribute("aria-label")).toBe(false)
		expect(outer.childElementCount).toBe(0)
	})
})
