import { expect, it } from "vitest"
import { userEvent } from "vitest/browser"
import { create, type Primitive } from "../../../primitives.ts"

it.each([true, false])(
	"limits reveal to the current integration field value and page (readOnly %s)",
	async (readOnly) => {
		const field = create(document, "ts:textField") as Primitive
		let copies = 0
		field.events = {
			handlers: { copy: "copy" },
			dispatch: (name) => {
				if (name === "copy") copies++
				return true
			},
		}
		field.set("secret", true)
		field.set("label", "Integration")
		field.set("readOnly", readOnly)
		field.set("copyable", true)
		field.set("value", { text: "synthetic-A", rev: 0, edit: 0 })
		document.body.append(field.outer)
		try {
			const input = field.outer.querySelector("input")!
			const button = (name: string) =>
				field.outer.querySelector<HTMLButtonElement>('[data-ts-part="' + name + '"]')!
			expect(input.type).toBe("password")
			expect(input.readOnly).toBe(readOnly)
			expect(field.outer.textContent?.includes("synthetic")).toBe(false)
			await userEvent.click(button("copy"))
			expect(copies).toBe(1)
			expect(input.type).toBe("password")
			await userEvent.click(button("reveal"))
			expect(input.type).toBe("text")
			expect(button("reveal").getAttribute("aria-pressed")).toBe("true")
			if (readOnly) {
				field.set("value", { text: "synthetic-B", rev: 1, edit: 0 })
				expect(input.value.endsWith("-B")).toBe(true)
			} else {
				window.dispatchEvent(new PageTransitionEvent("pagehide"))
			}
			expect(input.type).toBe("password")
			expect(button("reveal").getAttribute("aria-pressed")).toBe("false")
			expect(copies).toBe(1)
		} finally {
			field.dispose?.()
			field.outer.remove()
		}
	},
)
