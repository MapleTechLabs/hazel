// Owned by lane A4 (`docs/hazel-ui.md`, "Phase 2: lanes"). `hz:listDivider`: a labelled rule between
// rows, a day (`date`, the label centred) or where unread begins (`unread`, the label at the end).
import { definePrimitive, option, part } from "../define.ts"
import { ensureSheet } from "./runtime.ts"

/** Frames a divider waits to reach the page before it stops asking (as `whenConnected`). */
const CONNECT_TRIES = 30

// The unread rule runs up to its label at the end; a recipe cannot drop a part. A day sticks to the
// list's top with its pill where today's stuck one sits (`top-0` in a `py-2` list, `my-2`), under the
// list's overlay bar when it has one (`--hz-list-overlay`, `list/list.ts`, which starts its first block
// that far down too, so the first day rests where it sticks). The full-width box takes no pointer (it
// has no controls), so the rows beside a stuck pill still hover and press.
const css = `[data-hz="listDivider"] { pointer-events: none; }
[data-hz="listDivider"][data-kind="unread"] > [data-hz-part="lineEnd"] { display: none; }
[data-hz="listDivider"]:not([data-kind="unread"]) {
	position: sticky; top: calc(var(--hz-space-2) + var(--hz-list-overlay, 0px)); z-index: 1;
}
[data-hz="listDivider"][data-stuck] > :is([data-hz-part="lineStart"], [data-hz-part="lineEnd"]) { visibility: hidden; }`

/** The nearest scrolling ancestor, which a sticky day sticks to. */
const scrollerOf = (node: HTMLElement): HTMLElement | null => {
	const view = node.ownerDocument.defaultView
	for (let at = node.parentElement; at !== null; at = at.parentElement) {
		const overflow = view?.getComputedStyle(at).overflowY
		if (overflow === "auto" || overflow === "scroll") return at
	}
	return null
}

/**
 * While a day is stuck to the list's top it drops its rule (`divider-stuck-line`, today's `isStuck`):
 * stuck is cut by a root 1px under the sticky offset, with its top at or above the root's. The offset
 * moves with the list's overlay bar, so it is read again when the list's variable changes.
 */
const watchStuck = (node: HTMLElement) => {
	const view = node.ownerDocument.defaultView
	if (view === null || typeof view.IntersectionObserver !== "function") return undefined
	let observer: IntersectionObserver | undefined
	let styles: MutationObserver | undefined
	let frame: number | undefined
	let tries = 0
	let offset = 0
	const observe = () => {
		const next = Number.parseFloat(view.getComputedStyle(node).top) || 0
		if (observer !== undefined && next === offset) return
		offset = next
		observer?.disconnect()
		observer = new view.IntersectionObserver(
			([entry]) => {
				if (entry === undefined || entry.rootBounds === null) return
				const stuck =
					node.dataset.kind !== "unread" &&
					entry.intersectionRatio < 1 &&
					entry.boundingClientRect.top <= entry.rootBounds.top + 0.5
				if (stuck) node.setAttribute("data-stuck", "")
				else node.removeAttribute("data-stuck")
			},
			{ root: scrollerOf(node), rootMargin: `-${offset + 1}px 0px 0px 0px`, threshold: [1] },
		)
		observer.observe(node)
	}
	const start = () => {
		frame = undefined
		if (!node.isConnected) {
			tries += 1
			if (tries < CONNECT_TRIES) frame = view.requestAnimationFrame(start)
			return
		}
		observe()
		const list = node.closest('[data-hz="list"]')
		if (list === null || typeof view.MutationObserver !== "function") return
		styles = new view.MutationObserver(observe)
		styles.observe(list, { attributes: true, attributeFilter: ["style"] })
	}
	return {
		/** Starts watching once the divider is in the page; a no-op while it waits or watches. */
		arm: () => {
			if (observer !== undefined || frame !== undefined) return
			tries = 0
			frame = view.requestAnimationFrame(start)
		},
		stop: () => {
			if (frame !== undefined) view.cancelAnimationFrame(frame)
			frame = undefined
			observer?.disconnect()
			styles?.disconnect()
		},
	}
}

export const primitive = definePrimitive("listDivider", ({ document, tag, outer }) => {
	ensureSheet(document, "listDivider", css)
	const node = outer("div")
	node.setAttribute("role", "separator")
	const before = part(document, "span", "lineStart")
	const label = part(document, "span", "label")
	const after = part(document, "span", "lineEnd")
	label.hidden = true
	node.append(before, label, after)
	const stuck = watchStuck(node)
	stuck?.arm()
	return {
		tag,
		outer: node,
		content: node,
		set: (name, value) => {
			// A divider that gave up waiting for the page (a pane kept detached) asks again on its next prop.
			stuck?.arm()
			if (name === "kind") option(node, "kind", value)
			else if (name === "label") {
				const text = typeof value === "string" ? value : ""
				label.textContent = text
				label.hidden = text === ""
				if (text === "") node.removeAttribute("aria-label")
				else node.setAttribute("aria-label", text)
			}
		},
		events: undefined,
		dispose: () => stuck?.stop(),
	}
})
