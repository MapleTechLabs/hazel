/**
 * `ts:contextMenu` on the web: its children are the region; a right click, a long press
 * (touch), Shift+F10 or the ContextMenu key inside it opens the entries at the pointer or the focused
 * element (`menu-list.ts`). A pick raises `select`; a slider entry raises `change {id, value}` and stays open. In a gallery frame it draws open in place.
 */
import type { Rect } from "../../../vocabulary/Tessera.ts"
import { measureNode } from "@mapletechlabs/tessera/web/focus/measure"
import { isSpecimen, whenConnected } from "../../focus/surface.ts"
import { definePrimitive, part, type Primitive } from "../define.ts"
import { ensureSheet } from "../list/runtime.ts"
import { asGroups, createMenuList } from "./menu-list.ts"
import { fire } from "./overlay.ts"

const LONG_PRESS_MS = 500
const SLOP = 8

// On a touch screen a long press is the menu's, not Safari's callout or a text selection.
const css = `
@media (pointer: coarse) {
	[data-ts="contextMenu"] > [data-ts-part="content"] { -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
}
`

export const primitive = definePrimitive("contextMenu", ({ document, tag, outer }) => {
	const node = outer("div")
	const content = part(document, "div", "content")
	node.append(content)
	const list = createMenuList(
		document,
		node,
		(id) => fire(primitive, "select", { id }),
		(id, value) => fire(primitive, "change", { id, value }),
	)

	const openAt = (rect: Rect) => {
		list.close(false)
		list.open({
			anchor: () => rect,
			placement: { side: "bottom", align: "start", gap: 2 },
			focus: "first",
		})
	}
	content.addEventListener("contextmenu", (event) => {
		event.preventDefault()
		openAt({ x: event.clientX, y: event.clientY, width: 0, height: 0 })
	})
	content.addEventListener("keydown", (event) => {
		if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return
		event.preventDefault()
		openAt(event.target instanceof Node ? measureNode(event.target) : measureNode(content))
	})

	// Touch: a still press held for LONG_PRESS_MS opens it where the finger is. The finger's release
	// is then not a press of the row under it (a channel row would open), and the region draws no
	// system callout (Safari's link preview) or text selection of its own.
	ensureSheet(document, "contextMenu", css)
	// Window capture runs before Effect UI's document delegation, so the row's press never fires. The
	// release lands wherever the finger is, the menu's first entry included, so that click goes too.
	const swallowNextClick = () => {
		const view = document.defaultView
		const swallow = (click: Event) => {
			click.preventDefault()
			click.stopPropagation()
		}
		view?.addEventListener("click", swallow, { capture: true, once: true })
		setTimeout(() => view?.removeEventListener("click", swallow, { capture: true }), 800)
	}
	let timer: ReturnType<typeof setTimeout> | undefined
	let start: { readonly x: number; readonly y: number } | undefined
	const cancel = () => {
		if (timer !== undefined) clearTimeout(timer)
		timer = undefined
		start = undefined
	}
	content.addEventListener("pointerdown", (event) => {
		if (event.pointerType !== "touch") return
		cancel()
		const at = { x: event.clientX, y: event.clientY }
		start = at
		timer = setTimeout(() => {
			cancel()
			swallowNextClick()
			openAt({ ...at, width: 0, height: 0 })
		}, LONG_PRESS_MS)
	})
	content.addEventListener("pointermove", (event) => {
		if (start !== undefined && Math.hypot(event.clientX - start.x, event.clientY - start.y) > SLOP)
			cancel()
	})
	content.addEventListener("pointerup", cancel)
	content.addEventListener("pointercancel", cancel)

	whenConnected(node)(() => {
		if (isSpecimen(node)) openAt(measureNode(content))
	})

	const primitive: Primitive = {
		tag,
		outer: node,
		content,
		set: (name, value) => {
			if (name === "entries") list.setEntries(asGroups(value))
		},
		events: undefined,
		dispose: () => {
			cancel()
			list.dispose()
		},
	}
	return primitive
})
