// Owned by lane A1 (`docs/hazel-ui.md`, "Phase 2: lanes").
import { glyph } from "../../icons.ts"
import { ensureSheet } from "../list/runtime.ts"
import { definePrimitive, option, part, type Primitive } from "../define.ts"
import { pressable } from "./press.ts"

// A mark's picture is a step larger than the glyph on the 40pt tile (`sourceMark` `md`: `size-6`).
// `fill` is square at its cell's width; pressed, it dims as the people strip's tiles.
const css = `
[data-hz="iconTile"] > img[data-hz-part="icon"] { object-fit: contain; }
[data-hz="iconTile"]:not([data-size]) > img[data-hz-part="icon"] { width: var(--hz-space-6); height: var(--hz-space-6); }
[data-hz="iconTile"][data-size="fill"] { aspect-ratio: 1; height: auto; }
[data-hz="iconTile"][role="button"] { cursor: pointer; transition: opacity var(--hz-duration-micro); }
[data-hz="iconTile"][role="button"]:active { opacity: 0.6; }
`

// Decoration beside a row's text (`activity-icon-tile`): hidden from assistive technology, as the kit's.
// With `press` it is a button named by `label` (a grid cell).
export const primitive = definePrimitive("iconTile", ({ document, tag, outer }) => {
	ensureSheet(document, "iconTile", css)
	const node = outer("span")
	node.setAttribute("aria-hidden", "true")
	let icon: HTMLElement = part(document, "span", "icon")
	node.append(icon)
	let name: string | undefined
	let image: string | undefined
	let label: string | undefined
	let isButton = false
	// The picture, else the glyph, in the one `icon` part.
	const draw = () => {
		const next = part(document, image === undefined ? "span" : "img", "icon")
		if (image === undefined) glyph(next, name)
		else {
			next.setAttribute("src", image)
			next.setAttribute("alt", "")
		}
		icon.replaceWith(next)
		icon = next
	}
	const named = () => {
		if (isButton) {
			node.removeAttribute("aria-hidden")
			if (label === undefined) node.removeAttribute("aria-label")
			else node.setAttribute("aria-label", label)
		} else {
			node.setAttribute("aria-hidden", "true")
			node.removeAttribute("aria-label")
		}
	}
	const primitive: Primitive = {
		tag,
		outer: node,
		content: node,
		set: (prop, value) => {
			const text = typeof value === "string" ? value : undefined
			if (prop === "name") {
				name = text
				draw()
			} else if (prop === "image") {
				image = text
				draw()
			} else if (prop === "label") {
				label = text
				named()
			} else if (prop === "tone" || prop === "size") option(node, prop, value)
		},
		events: undefined,
	}
	return pressable(primitive, node, (on) => {
		isButton = on
		named()
	})
})
