// `ts:callTile`: one tile of a call. Its children stand in for a picture (an avatar), centred; the `media`
// slot is the picture, over them once `video` says there is one. The name chip sits in the bottom start
// corner, the `marks` in the bottom end one, the `actions` in the top end one (shown on hover or focus;
// always on touch).
//
// What the recipe cannot say is here: the layers, the speaking ring (inside the tile's edge, over
// the picture, so a scrolling strip never clips it; it comes at once and leaves after a hold, as an
// avatar's), the
// 16:9 box of a tile that nothing else sizes, and what a small tile drops (its `detail`).
import { definePrimitive, flag, option, part } from "../define.ts"
import { ensureSheet, textOf } from "../list/runtime.ts"
import { pressable } from "./press.ts"

const ROOT = '[data-ts="callTile"]'
const LABEL = `${ROOT} > [data-ts-part="label"]`
const MEDIA = `${ROOT} > [data-ts-slot="media"]`
const MARKS = `${ROOT} > [data-ts-slot="marks"]`
const ACTIONS = `${ROOT} > [data-ts-slot="actions"]`

const css = `
${ROOT} {
	position: relative; isolation: isolate; overflow: hidden; display: grid; place-items: center;
	width: 100%; aspect-ratio: 16 / 9; min-width: 0; min-height: 0;
	container: ts-call-tile / inline-size;
}
/* The ring is a layer of its own over the picture: an outline would be painted under a video. */
${ROOT}::after {
	content: ""; position: absolute; inset: 0; z-index: 3; border-radius: inherit; pointer-events: none;
	box-shadow: inset 0 0 0 2px var(--ts-call-ring, transparent);
	transition: box-shadow var(--ts-duration-slow) ease-out var(--ts-duration-fast);
}
${ROOT}[data-speaking] { --ts-call-ring: var(--ts-color-success); }
${ROOT}[data-speaking]::after { transition: box-shadow var(--ts-duration-fast) ease-out; }
${ROOT}[role="button"] { cursor: pointer; outline: none; }
${ROOT}[role="button"]:focus-visible { --ts-call-ring: var(--ts-color-focus-ring); }
${ROOT}[role="button"]:focus-visible::after { transition: none; }
@media (hover: hover) {
	${ROOT}[role="button"]:not([data-speaking], :focus-visible):hover { --ts-call-ring: var(--ts-color-border-hover); }
	${ROOT}[role="button"]:not([data-speaking]):hover::after { transition: none; }
}
@media (prefers-reduced-motion: reduce) {
	${ROOT}::after, ${ROOT}[data-speaking]::after { transition-duration: 0s; }
}
/* The stand-in gives way to the picture; the picture's slot takes no room without one. */
${ROOT}[data-video] > :not([data-ts-slot], [data-ts-part]) { visibility: hidden; }
${MEDIA} { position: absolute; inset: 0; z-index: 0; display: none; }
${ROOT}[data-video] > [data-ts-slot="media"] { display: block; }
${MEDIA} :is([data-ts="ext"], [data-ts="ext"] > [data-ts-part="surface"]) { width: 100%; height: 100%; }
/* A picture has no placeholder inset (\`[data-ts=ext]\`'s margin): it is the tile's whole box. */
${MEDIA} [data-ts="ext"] { margin: 0; }
${LABEL} {
	position: absolute; z-index: 1; left: var(--ts-space-2); bottom: var(--ts-space-2);
	max-width: calc(100% - var(--ts-space-4)); min-width: 0;
}
${ROOT}:has(> [data-ts-slot="marks"]:not(:empty)) > [data-ts-part="label"] { max-width: calc(100% - var(--ts-space-16)); }
${LABEL}[hidden], ${LABEL} > [hidden] { display: none; }
${LABEL} > [data-ts-part="name"] { flex-shrink: 1; min-width: 0; }
${LABEL} > [data-ts-part="detail"] { flex-shrink: 2; min-width: 0; }
${MARKS} { position: absolute; z-index: 1; right: var(--ts-space-2); bottom: var(--ts-space-2); }
${MARKS} > [data-ts="icon"] { width: var(--ts-space-3_5); height: var(--ts-space-3_5); flex-shrink: 0; }
${ACTIONS} {
	position: absolute; z-index: 2; right: var(--ts-space-2); top: var(--ts-space-2);
	opacity: 0; transition: opacity var(--ts-duration-fast) var(--ts-ease-out);
}
${ROOT}:is(:hover, :focus-within) > [data-ts-slot="actions"],
${ACTIONS}:has([aria-expanded="true"], [data-open]) { opacity: 1; }
@media (hover: none) { ${ACTIONS} { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { ${ACTIONS} { transition-duration: 0s; } }
:is(${MARKS}, ${ACTIONS}):empty { display: none; }
/* A small tile (a strip's): the name alone, tighter to its corner, and the stand-in over it. */
@container ts-call-tile (width < 14rem) {
	${ROOT} > :not([data-ts-slot], [data-ts-part]) { align-self: start; margin-top: var(--ts-space-1_5); }
	${LABEL} { left: var(--ts-space-1); bottom: var(--ts-space-1); max-width: calc(100% - var(--ts-space-2)); }
	${LABEL} > [data-ts-part="detail"] { display: none; }
	${MARKS} { right: var(--ts-space-1); bottom: var(--ts-space-1); }
	${ACTIONS} { right: var(--ts-space-1); top: var(--ts-space-1); }
}
`

export const primitive = definePrimitive("callTile", ({ document, tag, outer }) => {
	ensureSheet(document, "callTile", css)
	const node = outer("div")
	node.setAttribute("role", "group")
	const label = part(document, "div", "label")
	label.hidden = true
	// Said by the tile's own name (`aria-label`), not twice.
	label.setAttribute("aria-hidden", "true")
	const name = part(document, "span", "name")
	const detail = part(document, "span", "detail")
	detail.hidden = true
	label.append(name, detail)
	node.append(label)
	const describe = () => {
		const said = [name.textContent ?? "", detail.textContent ?? ""].filter((text) => text !== "")
		label.hidden = name.textContent === ""
		detail.hidden = detail.textContent === ""
		if (said.length === 0) node.removeAttribute("aria-label")
		else node.setAttribute("aria-label", said.join(", "))
	}
	return pressable(
		{
			tag,
			outer: node,
			content: node,
			set: (prop, value) => {
				if (prop === "label") {
					name.textContent = textOf(value)
					describe()
				} else if (prop === "detail") {
					detail.textContent = textOf(value)
					describe()
				} else if (prop === "kind") option(node, "kind", value)
				else if (prop === "speaking" || prop === "video") flag(node, prop, value)
			},
			events: undefined,
		},
		node,
		(on) => {
			// `pressable` drops the role with the handler: a tile that is no button is a group again.
			if (!on) node.setAttribute("role", "group")
		},
	)
})
