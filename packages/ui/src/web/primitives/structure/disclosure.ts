// `ts:disclosure`: a header button that shows or hides the children (customers' `disclosure`,
// `ui/thought-line.ts`). The view owns `open`; a press raises `toggle {open}`.
import { glyph, svg } from "../../icons.ts"
import { loop } from "@mapletechlabs/tessera/web/motion"
import { definePrimitive, flag, option, part, type Primitive } from "../define.ts"
import { ensureSheet, fire, hitArea, textOf } from "../list/runtime.ts"
import { uniqueId } from "../../unique-id.ts"

const ROOT = '[data-ts="disclosure"]'
const BODY = `${ROOT} > [data-ts-part="body"]`
const HEADER = `${ROOT} > [data-ts-part="header"]`

// The body is `contents`: the trailing slot ends the header's line, every other child takes a line
// of its own and is hidden while closed. The chevron turns a quarter when open.
const css = `
${BODY} > [data-ts]:not([data-ts-slot]) { flex: 1 0 100%; min-width: 0; }
${ROOT}:not([data-open]) > [data-ts-part="body"] > [data-ts]:not([data-ts-slot]) { display: none; }
${BODY} > [data-ts-slot="trailing"] { margin-inline-start: auto; }
${BODY} > [data-ts-slot="trailing"]:empty { display: none; }
${HEADER} { min-width: 0; cursor: pointer; }
${HEADER}:active { color: var(--ts-color-fg); }
${HEADER}:active > [data-ts-part="chevron"] { opacity: 1; }
@media (hover: hover) {
	${HEADER}:hover { color: var(--ts-color-fg); }
	${HEADER}:hover > [data-ts-part="chevron"] { opacity: 1; }
}
${ROOT} > [data-ts-part="header"]:focus-visible { outline: 2px solid var(--ts-color-ring); outline-offset: 2px; }
${ROOT} > [data-ts-part="header"] > [data-ts-part="chevron"] > svg { display: block; width: 100%; height: 100%; }
${ROOT} > [data-ts-part="header"] > [data-ts-part="chevron"] { transition-property: transform, opacity; }
${ROOT}[data-open] > [data-ts-part="header"] > [data-ts-part="chevron"] { transform: rotate(90deg); }
${ROOT} > [data-ts-part="header"] > [data-ts-part="subtitle"]:empty { display: none; }
${ROOT} > [data-ts-part="header"] > [data-ts-part="icon"]:empty { display: none; }
/* With a glyph (the thought line), the chevron trails the title. */
${ROOT}[data-icon] > [data-ts-part="header"] > [data-ts-part="chevron"] { order: 1; }
${ROOT}[data-tone="danger"] > [data-ts-part="header"]:active { color: var(--ts-color-danger-subtle-fg); }
@media (hover: hover) {
	${ROOT}[data-tone="danger"] > [data-ts-part="header"]:hover { color: var(--ts-color-danger-subtle-fg); }
}
${hitArea(HEADER)}
`

export const primitive = definePrimitive("disclosure", ({ document, tag, outer }) => {
	ensureSheet(document, "disclosure", css)
	const node = outer("div")
	const header = part(document, "button", "header")
	header.setAttribute("type", "button")
	header.setAttribute("aria-expanded", "false")
	const chevron = part(document, "span", "chevron")
	chevron.setAttribute("aria-hidden", "true")
	chevron.innerHTML = svg("chevron-right")
	const title = part(document, "span", "title")
	const subtitle = part(document, "span", "subtitle")
	const icon = part(document, "span", "icon")
	icon.setAttribute("aria-hidden", "true")
	header.append(icon, chevron, title, subtitle)
	const body = part(document, "div", "body")
	body.id = uniqueId("disclosure")
	header.setAttribute("aria-controls", body.id)
	node.append(header, body)

	let open = false
	header.addEventListener("click", () => fire(primitive, "toggle", { open: !open }))

	const primitive: Primitive = {
		tag,
		outer: node,
		content: body,
		set: (name, value) => {
			if (name === "title") title.textContent = textOf(value)
			else if (name === "subtitle") subtitle.textContent = textOf(value)
			else if (name === "icon") {
				glyph(icon, typeof value === "string" ? value : undefined)
				flag(node, "icon", typeof value === "string")
			} else if (name === "tone") option(node, "tone", value)
			else if (name === "open") {
				open = value === true
				flag(node, "open", value)
				header.setAttribute("aria-expanded", String(open))
			} else if (name === "running") {
				flag(node, "running", value)
				// The recipe's loop plays on the title.
				loop(title, value === true)
				if (value === true) header.setAttribute("aria-busy", "true")
				else header.removeAttribute("aria-busy")
			}
		},
		events: undefined,
	}
	return primitive
})
