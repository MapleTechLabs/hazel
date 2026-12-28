// `ts:actionBar`: a toolbar over the bottom edge of its page while `open` (today's customers `bulkBar`): the
// label pill, the `actions` slot, and a close that raises `dismiss`.
import { svg } from "../../icons.ts"
import { onShow } from "@mapletechlabs/tessera/web/motion"
import { definePrimitive, flag, part, type Primitive } from "../define.ts"
import { ensureSheet, fire, hitArea, inOpenLayer, listens, textOf } from "../list/runtime.ts"

const ROOT = '[data-ts="actionBar"]'

// Today: `fixed bottom-6 left-1/2 z-40 -translate-x-1/2`; here over the nearest positioned ancestor
// (a `screen`), so it stays inside the page it acts on. The phone spans the width and wraps.
// Centred with `transform`: the enter motion animates `translate`, and must only move it up.
const css = `
${ROOT} { position: absolute; bottom: var(--ts-space-6); left: 50%; transform: translateX(-50%); z-index: 40; max-width: calc(100% - var(--ts-space-4)); }
${ROOT}[hidden] { display: none; }
${ROOT} > [data-ts-part="label"]:empty { display: none; }
${ROOT} > [data-ts-part="dismiss"] { order: 1; display: inline-flex; align-items: center; justify-content: center; }
${ROOT} > [data-ts-part="dismiss"] > svg { width: var(--ts-space-4); height: var(--ts-space-4); }
${ROOT} > [data-ts-part="dismiss"]:active { background: var(--ts-color-wash); color: var(--ts-color-fg); }
@media (hover: hover) {
	${ROOT} > [data-ts-part="dismiss"]:hover { background: var(--ts-color-wash); color: var(--ts-color-fg); }
}
${ROOT} > [data-ts-part="dismiss"]:focus-visible { outline: 2px solid var(--ts-color-ring); outline-offset: -2px; }
@media (width < 48rem) {
	${ROOT} { left: var(--ts-space-2); right: var(--ts-space-2); bottom: var(--ts-space-4); transform: none; max-width: none; flex-wrap: wrap; justify-content: center; }
}
${hitArea(`${ROOT} > [data-ts-part="dismiss"]`)}
`

export const primitive = definePrimitive("actionBar", ({ document, tag, outer }) => {
	ensureSheet(document, "actionBar", css)
	const node = outer("div")
	node.setAttribute("role", "toolbar")
	node.hidden = true
	onShow(node, "enter")
	const label = part(document, "span", "label")
	label.setAttribute("role", "status")
	const dismiss = part(document, "button", "dismiss")
	dismiss.setAttribute("type", "button")
	dismiss.setAttribute("aria-label", "Clear selection")
	dismiss.innerHTML = svg("close")
	dismiss.addEventListener("click", () => fire(primitive, "dismiss"))
	node.append(label, dismiss)

	// Escape inside the bar is its close, as the dismiss button; not one a control already took, or
	// one for an overlay open inside the bar (this runs before the layer stack's own handler).
	node.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || !listens(primitive, "dismiss")) return
		if (event.defaultPrevented || inOpenLayer(node, event.target)) return
		if (fire(primitive, "dismiss")) event.preventDefault()
	})

	const primitive: Primitive = {
		tag,
		outer: node,
		content: node,
		set: (name, value) => {
			if (name === "open") {
				node.hidden = value !== true
				flag(node, "open", value)
			} else if (name === "label") {
				const text = textOf(value)
				label.textContent = text
				if (text === "") node.removeAttribute("aria-label")
				else node.setAttribute("aria-label", text)
			}
		},
		events: undefined,
	}
	return primitive
})
