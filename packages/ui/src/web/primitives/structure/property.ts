// `ts:property`: a label and its value (the children), as today's customer sidebar row (`property`).
// A group named by its label.
import { definePrimitive, flag, option, part, type Primitive } from "../define.ts"
import { ensureSheet, textOf } from "../list/runtime.ts"
import { uniqueId } from "../../unique-id.ts"

// `grid-cols-[7rem_1fr] items-center`: a fixed label column, so rows in a frame align; the
// description sits under the label, and the value spans both lines when there is one.
const css = `
[data-ts="property"] {
	display: grid; grid-template-columns: calc(var(--ts-space-7) * 4) minmax(0, 1fr); align-items: center;
}
[data-ts="property"] > [data-ts-part="label"] { grid-column: 1; grid-row: 1; min-width: 0; }
[data-ts="property"] > [data-ts-part="description"] { grid-column: 1; grid-row: 2; }
[data-ts="property"] > [data-ts-part="description"]:empty { display: none; }
[data-ts="property"] > [data-ts-part="value"] { grid-column: 2; grid-row: 1; min-width: 0; }
[data-ts="property"][data-described] > [data-ts-part="value"] { grid-row: 1 / span 2; }
[data-ts="property"][data-style="justified"] { display: flex; align-items: baseline; justify-content: space-between; }
[data-ts="property"][data-style="justified"] > [data-ts-part="value"] { justify-content: flex-end; text-align: end; }
`

export const primitive = definePrimitive("property", ({ document, tag, outer }) => {
	ensureSheet(document, "property", css)
	const node = outer("div")
	node.setAttribute("role", "group")
	const label = part(document, "span", "label")
	label.id = uniqueId("property")
	node.setAttribute("aria-labelledby", label.id)
	const description = part(document, "span", "description")
	const value = part(document, "div", "value")
	node.append(label, description, value)
	const primitive: Primitive = {
		tag,
		outer: node,
		content: value,
		set: (name, input) => {
			if (name === "label") label.textContent = textOf(input)
			else if (name === "appearance" || name === "style") option(node, "style", input)
			else if (name === "description") {
				description.textContent = textOf(input)
				flag(node, "described", textOf(input) !== "")
			}
		},
		events: undefined,
	}
	return primitive
})
