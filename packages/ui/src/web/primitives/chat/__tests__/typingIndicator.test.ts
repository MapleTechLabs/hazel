// @vitest-environment happy-dom
// Lane A5: the typing dots are built once, so their bounce never starts over when the typers change.
import { describe, expect, it } from "vitest"
import { create, type Primitive } from "../../../primitives.ts"

describe("hz:typingIndicator on the web", () => {
	it("keeps its dots across updates and hides them when nobody types", () => {
		const indicator = create(document, "hz:typingIndicator") as Primitive
		document.body.replaceChildren(indicator.outer)
		const dotsOf = () => [...indicator.outer.querySelectorAll<HTMLElement>("[data-hz-part=dot]")]
		const part = (name: string) => indicator.outer.querySelector<HTMLElement>(`[data-hz-part=${name}]`)

		indicator.set("names", ["Ada"])
		const dots = dotsOf()
		expect(dots).toHaveLength(3)
		expect(dots.every((dot) => dot.dataset.motion === "loop")).toBe(true)
		expect(part("dots")?.hidden).toBe(false)
		expect(part("label")?.textContent).toBe("Ada is typing...")

		indicator.set("names", ["Ada", "Grace"])
		expect(dotsOf().every((dot, index) => dot === dots[index])).toBe(true)
		expect(part("label")?.textContent).toBe("Ada and Grace are typing...")

		indicator.set("names", [])
		expect(part("dots")?.hidden).toBe(true)
		expect(part("label")?.hidden).toBe(true)
		expect(part("label")?.textContent).toBe("")

		indicator.set("names", ["Grace"])
		expect(dotsOf().every((dot, index) => dot === dots[index])).toBe(true)
		expect(part("dots")?.hidden).toBe(false)
	})
})
