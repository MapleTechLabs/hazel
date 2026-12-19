import { expect, it } from "vitest"
import { userEvent } from "vitest/browser"
import { create, type Primitive } from "../../../primitives.ts"
import "../../../../style/generated/tokens.css"

it("uses the caption's own tracking and keeps the remove mark separate inside a tracked parent", async () => {
	const parent = document.createElement("div")
	const tag = create(document, "ts:button") as Primitive
	const events: string[] = []
	tag.events = {
		handlers: { remove: "remove" },
		dispatch: (event) => {
			events.push(event)
			return true
		},
	}
	tag.outer.addEventListener("click", () => events.push("press"))
	tag.set("variant", "tag")
	tag.set("label", "enterprise")
	tag.set("removable", true)
	parent.append(tag.outer)
	document.body.append(parent)
	try {
		const label = tag.outer.querySelector<HTMLElement>('[data-ts-part="label"]')!
		const remove = tag.outer.querySelector<HTMLElement>('[data-ts-part="remove"]')!
		const width = label.getBoundingClientRect().width
		for (const tracking of ["-0.176px", "-0.084px"]) {
			parent.style.letterSpacing = tracking
			expect(getComputedStyle(label).letterSpacing).toBe("normal")
			const text = label.getBoundingClientRect()
			const mark = remove.getBoundingClientRect()
			expect(text.width).toBe(width)
			expect(mark.left - text.right).toBe(4)
			expect(mark.width).toBe(10)
		}
		await userEvent.click(label)
		await userEvent.click(remove)
		expect(events).toEqual(["press", "remove"])
		tag.outer.focus()
		await userEvent.keyboard("{Delete}")
		expect(events).toEqual(["press", "remove", "remove"])
	} finally {
		tag.dispose?.()
		parent.remove()
	}
})
