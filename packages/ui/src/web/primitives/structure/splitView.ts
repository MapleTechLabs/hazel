// `ts:splitView`: today's app shell row (`ui/sidebar.ts`, `shell/app-shell.ts`) and side panel
// (`ui/split-panel.ts`): rail, sidebar, the content, then the detail panel. Slots never move: flex order
// places them.
import { definePrimitive, flag, part, type Primitive } from "../define.ts"
import { ensureSheet, fire, inOpenLayer } from "../list/runtime.ts"

/**
 * The panel's limits when the view names none (`detailMin`, `detailMax`, `contentMin`, `p4-split-limits`):
 * today's thread is 360 over a 400 floor, the assistant 320 over 480; keys stop at 1200 and 960.
 */
const MIN_DETAIL = 320
const MIN_CONTENT = 400
/** Arrow keys have no layout to read, so they stop here (today's `MAX_KEYBOARD_WIDTH`). */
const MAX_DETAIL = 1200
/** Today's thread panel opens at 480px (`DEFAULT_THREAD_PANEL_WIDTH`). */
const DEFAULT_DETAIL = 480
/** The px an arrow key moves the focused edge (`split-panel.ts` `KEYBOARD_STEP`). */
const STEP = 24
/** A swipe toward the trailing edge this far closes the compact detail (today's `SwipeCloses`). */
const SWIPE_CLOSE = 80

const R = `[data-ts="splitView"]`
const RAIL = `${R} > [data-ts-slot="rail"]`
const SIDEBAR = `${R} > [data-ts-slot="sidebar"]`
const DETAIL = `${R} > [data-ts-slot="detail"]`
const EDGE = `${R} > [data-ts-part="edge"]`
const CONTENT = `${R} > :not([data-ts-slot], [data-ts-part="edge"])`
const tint = (percent: number) => `color-mix(in oklab, var(--ts-color-primary) ${percent}%, transparent)`

// Regular from 48rem, today's `md` (the dock's `md:flex`, the panels' `max-md:` cover, `MOBILE_QUERY`).
// The dock is 350px wide (`sidebarProvider` width) with a 3.25rem rail (`--sidebar-width-dock`) and its border.
const css = `
${R} {
	--ts-split-dock: 350px; --ts-split-rail: calc(var(--ts-space-12) + var(--ts-space-1) + var(--ts-space-px));
	position: relative; display: flex; flex-direction: column; min-height: 0; overflow: hidden;
}
${R} > [data-ts-slot] { box-sizing: border-box; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
/* A slot that holds only what the size class hides (\`regularOnly\`, \`compactOnly\`, \`p5-adaptive\`) is not drawn
   either: its own box (the compact detail covers the content) would stand empty. */
@media (width < 48rem) {
	${R} > [data-ts-slot]:has(> [data-regular-only]):not(:has(> :not([data-regular-only]))) { display: none; }
}
@media (width >= 48rem) {
	${R} > [data-ts-slot]:has(> [data-compact-only]):not(:has(> :not([data-compact-only]))) { display: none; }
}
${RAIL} { display: none; }
${SIDEBAR} { order: -1; }
${R}[data-sidebar-collapsed] > [data-ts-slot="sidebar"] { display: none; }
/* \`sidebarSheet\` (\`p4-split-compact-sidebar\`): compact, the sidebar is a leading sheet over a scrim, shown
   while \`sidebarOpen\` (today's \`mobileSidebarSheet\`); a scrim tap, a swipe or Escape raise \`dismissSidebar\`. */
${R} > [data-ts-part="scrim"] { display: none; }
@media (width < 48rem) {
	${R}[data-sidebar-sheet] > [data-ts-slot="sidebar"] {
		display: flex; position: absolute; inset-block: 0; inset-inline-start: 0; z-index: 31;
		width: min(85%, calc(var(--ts-space-20) * 4)); background: var(--ts-color-sidebar); color: var(--ts-color-sidebar-fg);
		border-inline-end: 1px solid var(--ts-color-sidebar-border); padding-block: env(safe-area-inset-top) env(safe-area-inset-bottom);
		animation: ts-split-sidebar var(--ts-duration-normal) var(--ts-easing-out);
	}
	${R}[data-sidebar-sheet]:dir(rtl) > [data-ts-slot="sidebar"] { animation-name: ts-split-sheet; }
	${R}[data-sidebar-sheet]:not([data-sidebar-open]) > [data-ts-slot="sidebar"] { display: none; }
	${R}[data-sidebar-sheet][data-sidebar-open] > [data-ts-part="scrim"] {
		display: block; position: absolute; inset: 0; z-index: 30; background: var(--ts-color-scrim);
		animation: ts-split-scrim var(--ts-duration-normal) var(--ts-easing-out);
	}
}
@keyframes ts-split-sidebar { from { transform: translateX(-100%); } }
@keyframes ts-split-scrim { from { opacity: 0; } }
${CONTENT} { flex: 1 1 auto; min-width: 0; min-height: 0; }
${EDGE} { display: none; }
/* Compact: the detail covers the content, full width, from the trailing edge (today's thread panel);
   a swipe toward that edge or Escape raises \`dismissDetail\` (\`p4-split-sheet-dismiss\`). */
${DETAIL} {
	position: absolute; inset: 0; z-index: 20; overflow: hidden; background: var(--ts-color-bg);
	padding-block: env(safe-area-inset-top) env(safe-area-inset-bottom);
	animation: ts-split-sheet var(--ts-duration-normal) var(--ts-easing-out);
}
${R}:dir(rtl) > [data-ts-slot="detail"] { animation-name: ts-split-sheet-rtl; }
@keyframes ts-split-sheet { from { transform: translateX(100%); } }
@keyframes ts-split-sheet-rtl { from { transform: translateX(-100%); } }
@media (width >= 48rem) {
	${R} { flex-direction: row; }
	${RAIL} {
		display: flex; order: -2; flex: none; width: var(--ts-split-rail); overflow: hidden; align-items: center;
		background: var(--ts-color-sidebar); color: var(--ts-color-sidebar-fg);
		border-inline-end: 1px solid var(--ts-color-sidebar-border);
	}
	${SIDEBAR} {
		flex: none; width: var(--ts-split-dock); overflow: hidden; color: var(--ts-color-sidebar-fg);
		border-inline-end: 1px solid var(--ts-color-sidebar-border);
		transition: width var(--ts-duration-normal) var(--ts-easing-out);
	}
	${R}:has(> [data-ts-slot="rail"]) > [data-ts-slot="sidebar"] { width: calc(var(--ts-split-dock) - var(--ts-split-rail)); }
	/* Collapsed: the dock keeps only its rail (today's \`collapsible="dock"\`). */
	${R}[data-sidebar-collapsed] > [data-ts-slot="sidebar"] {
		display: flex; width: 0; border-inline-end-width: 0; visibility: hidden;
		transition: width var(--ts-duration-normal) var(--ts-easing-out), visibility 0s var(--ts-duration-normal);
	}
	${DETAIL} {
		position: relative; inset: auto; z-index: auto; order: 2; flex: 0 1 auto; padding-block: 0; animation: none;
		width: var(--ts-split-detail, ${DEFAULT_DETAIL}px); min-width: min(var(--ts-split-detail-min, ${MIN_DETAIL}px), 50%);
		border-inline-start: 1px solid var(--ts-color-border);
	}
	${R}[data-resizable]:has(> [data-ts-slot="detail"]) > [data-ts-part="edge"] {
		display: block; order: 1; flex: none; position: relative; z-index: 10; width: 0;
	}
}
/* The edge: a 6px strip centred on the panel's border, and a pill that shows on hover and focus. */
${EDGE} > [data-ts-part="handle"] {
	position: absolute; inset-block: 0; inset-inline-start: calc(var(--ts-space-1-5) / -2); width: var(--ts-space-1-5);
	cursor: col-resize; touch-action: none; background: transparent; outline: none;
	transition: background-color var(--ts-duration-fast) var(--ts-easing-out);
}
@media (hover: hover) { ${EDGE} > [data-ts-part="handle"]:hover { background: ${tint(20)}; } }
${EDGE} > [data-ts-part="handle"]:focus-visible { background: ${tint(30)}; box-shadow: inset 0 0 0 2px var(--ts-color-ring); }
${EDGE} > [data-ts-part="handle"]:active, ${R}[data-resizing] ${EDGE} > [data-ts-part="handle"] { background: ${tint(40)}; }
${EDGE} [data-ts-part="grip"] {
	position: absolute; top: 50%; inset-inline-start: 0; width: var(--ts-space-1); height: var(--ts-space-8);
	transform: translateY(-50%); border-radius: var(--ts-radius-full); background: var(--ts-color-border); opacity: 0;
	transition: opacity var(--ts-duration-fast) var(--ts-easing-out);
}
${EDGE} > [data-ts-part="handle"]:focus-visible > [data-ts-part="grip"] { opacity: 1; }
@media (hover: hover) { ${EDGE} > [data-ts-part="handle"]:hover > [data-ts-part="grip"] { opacity: 1; } }
${R}[data-resizing] ${EDGE} [data-ts-part="grip"] { opacity: 1; background: var(--ts-color-primary); }
/* While the edge is dragged: no text selection, and frames never take the pointer (today's shell). */
${R}[data-resizing] { cursor: col-resize; user-select: none; }
${R}[data-resizing] iframe { pointer-events: none; }
@media (prefers-reduced-motion: reduce) {
	${SIDEBAR}, ${EDGE} > [data-ts-part="handle"], ${EDGE} [data-ts-part="grip"] { transition: none; }
	${DETAIL}, ${SIDEBAR}, ${R} > [data-ts-part="scrim"] { animation: none; }
}
`

const slotOf = (node: HTMLElement, name: string) =>
	Array.from(node.children).find((child) => (child as HTMLElement).dataset.tsSlot === name) as
		| HTMLElement
		| undefined

export const primitive = definePrimitive("splitView", ({ document, tag, outer }) => {
	ensureSheet(document, "splitView", css)
	const node = outer("div")
	const edge = part(document, "div", "edge")
	const handle = part(document, "div", "handle")
	const grip = part(document, "span", "grip")
	handle.append(grip)
	edge.append(handle)
	// Named by the view (`resizeLabel`, today's "Resize thread panel"), else generically.
	handle.setAttribute("aria-label", "Resize panel")
	handle.setAttribute("role", "separator")
	handle.setAttribute("aria-orientation", "vertical")
	handle.setAttribute("aria-valuemin", String(MIN_DETAIL))
	handle.setAttribute("aria-valuemax", String(MAX_DETAIL))
	handle.tabIndex = 0
	const scrim = part(document, "div", "scrim")
	scrim.setAttribute("aria-hidden", "true")
	node.append(edge, scrim)

	let minDetail = MIN_DETAIL
	let maxDetail = MAX_DETAIL
	let minContent = MIN_CONTENT
	let sheet = false
	let sidebarOpen = false
	const compact = () => document.defaultView?.matchMedia("(width < 48rem)").matches ?? false
	scrim.addEventListener("click", () => fire(primitive, "dismissSidebar", {}))
	// Not an Escape a control already took (the composer's), or one for an overlay open inside a pane:
	// this runs before the layer stack's own handler.
	node.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || !compact()) return
		if (event.defaultPrevented || inOpenLayer(node, event.target)) return
		if (sheet && sidebarOpen) fire(primitive, "dismissSidebar", {})
		else if (slotOf(node, "detail") !== undefined) fire(primitive, "dismissDetail", {})
		else return
		event.preventDefault()
	})
	// A horizontal swipe: toward the trailing edge on the detail, toward the leading edge on the sidebar.
	let swipe:
		| { readonly id: number; readonly x: number; readonly y: number; readonly on: "detail" | "sidebar" }
		| undefined
	node.addEventListener("pointerdown", (event) => {
		if (event.pointerType === "mouse" || !compact() || !(event.target instanceof Element)) return
		const slot = event.target.closest<HTMLElement>("[data-ts-slot]")
		const on = slot?.parentElement === node ? slot.dataset.tsSlot : undefined
		if (on === "detail" || (on === "sidebar" && sheet && sidebarOpen))
			swipe = { id: event.pointerId, x: event.clientX, y: event.clientY, on }
	})
	node.addEventListener("pointerup", (event) => {
		const started = swipe
		swipe = undefined
		if (started === undefined || event.pointerId !== started.id) return
		const dx = (event.clientX - started.x) * (isRtl() ? -1 : 1)
		if (Math.abs(event.clientY - started.y) > Math.abs(dx)) return
		if (started.on === "detail" && dx > SWIPE_CLOSE) fire(primitive, "dismissDetail", {})
		if (started.on === "sidebar" && dx < -SWIPE_CLOSE) fire(primitive, "dismissSidebar", {})
	})
	node.addEventListener("pointercancel", () => {
		swipe = undefined
	})

	let width = DEFAULT_DETAIL
	let drag:
		| { readonly id: number; readonly x: number; readonly start: number; readonly max: number }
		| undefined

	const show = (next: number) => {
		width = next
		node.style.setProperty("--ts-split-detail", `${next}px`)
		handle.setAttribute("aria-valuenow", String(next))
	}
	show(DEFAULT_DETAIL)

	const isRtl = () => document.defaultView?.getComputedStyle(node).direction === "rtl"
	// The room the content leaves: everything but the rail, sidebar and the content's floor.
	const roomFor = (detail: HTMLElement | undefined) => {
		const total = node.getBoundingClientRect().width
		if (total === 0 || detail === undefined) return maxDetail
		const docked = ["rail", "sidebar"].reduce(
			(sum, name) => sum + (slotOf(node, name)?.getBoundingClientRect().width ?? 0),
			0,
		)
		return Math.min(maxDetail, Math.max(minDetail, total - docked - minContent))
	}
	const clamp = (next: number, max: number) => Math.round(Math.max(minDetail, Math.min(next, max)))
	const limits = () => {
		handle.setAttribute("aria-valuemin", String(minDetail))
		handle.setAttribute("aria-valuemax", String(maxDetail))
		node.style.setProperty("--ts-split-detail-min", `${minDetail}px`)
	}
	const countOf = (value: unknown, fallback: number) =>
		typeof value === "number" && value > 0 ? Math.round(value) : fallback

	handle.addEventListener("pointerdown", (event) => {
		if (event.button !== 0) return
		event.preventDefault()
		const detail = slotOf(node, "detail")
		const start = detail?.getBoundingClientRect().width || width
		drag = { id: event.pointerId, x: event.clientX, start, max: roomFor(detail) }
		handle.setPointerCapture?.(event.pointerId)
		node.setAttribute("data-resizing", "")
	})
	handle.addEventListener("pointermove", (event) => {
		if (drag === undefined || event.pointerId !== drag.id) return
		const moved = isRtl() ? event.clientX - drag.x : drag.x - event.clientX
		show(clamp(drag.start + moved, drag.max))
	})
	const release = (event: PointerEvent) => {
		if (drag === undefined || event.pointerId !== drag.id) return
		drag = undefined
		handle.releasePointerCapture?.(event.pointerId)
		node.removeAttribute("data-resizing")
		fire(primitive, "resize", { width })
	}
	handle.addEventListener("pointerup", release)
	handle.addEventListener("pointercancel", release)
	handle.addEventListener("dblclick", () => {
		fire(primitive, "resetEdge", {})
	})
	handle.addEventListener("keydown", (event) => {
		const grow = isRtl() ? "ArrowRight" : "ArrowLeft"
		const shrink = isRtl() ? "ArrowLeft" : "ArrowRight"
		if (event.key !== grow && event.key !== shrink) return
		event.preventDefault()
		const next = clamp(width + (event.key === grow ? STEP : -STEP), maxDetail)
		if (next === width) return
		show(next)
		fire(primitive, "resize", { width: next })
	})

	const primitive: Primitive = {
		tag,
		outer: node,
		content: node,
		set: (name, value) => {
			if (name === "sidebarCollapsed") flag(node, "sidebar-collapsed", value)
			else if (name === "resizeLabel")
				handle.setAttribute(
					"aria-label",
					typeof value === "string" && value !== "" ? value : "Resize panel",
				)
			else if (name === "detailMin" || name === "detailMax" || name === "contentMin") {
				if (name === "detailMin") minDetail = countOf(value, MIN_DETAIL)
				else if (name === "detailMax") maxDetail = countOf(value, MAX_DETAIL)
				else minContent = countOf(value, MIN_CONTENT)
				limits()
				if (drag === undefined) show(clamp(width, maxDetail))
			} else if (name === "sidebarSheet") {
				sheet = value === true
				flag(node, "sidebar-sheet", value)
			} else if (name === "sidebarOpen") {
				sidebarOpen = value === true
				flag(node, "sidebar-open", value)
			} else if (name === "resizable") flag(node, "resizable", value)
			// A drag in progress keeps its own width until it is released.
			else if (name === "detailWidth" && drag === undefined)
				show(typeof value === "number" && value > 0 ? clamp(value, maxDetail) : DEFAULT_DETAIL)
		},
		events: undefined,
	}
	return primitive
})
