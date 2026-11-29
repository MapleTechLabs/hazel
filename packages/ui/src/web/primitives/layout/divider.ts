// Owned by lane A1 (`docs/hazel-ui.md`, "Phase 2: lanes").
import { definePrimitive, flag, part } from "../define.ts"

/**
 * `hz:divider`: a separator to assistive technology; the recipe draws its hairline. With a `label`
 * (sign-in's `or`) it is the label between two hairlines, and the label names the separator.
 */
export const primitive = definePrimitive("divider", ({ document, outer, self }) => {
	const node = outer("div")
	node.setAttribute("role", "separator")
	const before = part(document, "span", "lineStart")
	const label = part(document, "span", "label")
	const after = part(document, "span", "lineEnd")
	return self(node, (name, value) => {
		if (name !== "label") return
		const text = typeof value === "string" ? value : ""
		flag(node, "labelled", text !== "")
		label.textContent = text
		if (text === "") {
			node.removeAttribute("aria-label")
			node.replaceChildren()
		} else {
			node.setAttribute("aria-label", text)
			node.replaceChildren(before, label, after)
		}
	})
})
