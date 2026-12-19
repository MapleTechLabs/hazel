import { expect, it } from "vitest"
import { create, type Primitive } from "../../../primitives.ts"

it("keeps the live region mounted without a blank row after the last typer leaves", () => {
	const indicator = create(document, "ts:typingIndicator") as Primitive
	const view = indicator.outer
	document.body.append(view)
	try {
		indicator.set("names", ["Ada"])
		expect(view.getBoundingClientRect().height).toBeGreaterThan(0)
		indicator.set("names", [])
		expect(view.getBoundingClientRect().height).toBe(0)
		expect(view.getAttribute("aria-live")).toBe("polite")
		expect(view.isConnected).toBe(true)
		indicator.set("names", ["Grace"])
		expect(view.textContent).toContain("Grace")
		expect(view.getBoundingClientRect().height).toBeGreaterThan(0)
	} finally {
		view.remove()
	}
})
