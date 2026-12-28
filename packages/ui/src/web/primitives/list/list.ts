// `ts:list`: rows in a scroll viewport.
// Every row stays mounted (the renderer owns them); rows far from the viewport skip layout and paint.
// A list fills the column it sits in, so its viewport, not the page, scrolls.
// The skeleton and edge spinners are renderer-owned (GAPS `skeleton`): their look is here, over tokens.
// `refreshable` (`p5-refresh`): on touch a pull down at the top raises `refresh`, and the spinner shows
// while `refreshing`; a fine pointer draws nothing (`refresh.ts`).
import { loop, onShow } from "@mapletechlabs/tessera/web/motion"
import { definePrimitive, flag, option, part, type Primitive } from "../define.ts"
import { attachRefresh, refreshCss } from "./refresh.ts"
import { attachReorder, reorderCss } from "./reorder.ts"
import { ensureSheet, fire, rowsOf } from "./runtime.ts"
import { registerScroller } from "@mapletechlabs/tessera/web/scroll"

/** Skeleton rows drawn while `loading` (renderer-owned, GAPS `skeleton`). */
const SKELETON_ROWS = 6
/** At the end when this close to it, in px: what stick to bottom keeps. */
const END_SLOP = 2
/** How near an edge raises `reachStart` / `reachEnd`: half a viewport, at least this many px. */
const REACH_MIN = 64
/** Rows further than this many viewports away skip layout and paint (`content-visibility`). */
const RENDER_BAND = 2

const css = `
[data-ts="list"] { position: relative; display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }
[data-ts="list"] > [data-ts-part="viewport"] {
	flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-anchor: none; overscroll-behavior: contain;
}
[data-ts="list"] > [data-ts-part="viewport"] > [data-ts-part="content"] { display: flex; flex-direction: column; }
/* Chat rhythm, today's: 8px above an author group's first row and below its last (no collapsing). */
[data-ts="list"] > [data-ts-part="viewport"] > [data-ts-part="content"] > [data-ts="message"]:not([data-grouped]) {
	margin-top: var(--ts-space-2);
}
[data-ts="list"] > [data-ts-part="viewport"] > [data-ts-part="content"] > [data-ts="message"]:not(:has(+ [data-ts="message"][data-grouped])) {
	margin-bottom: var(--ts-space-2);
}
[data-ts="list"] > [data-ts-part="viewport"] > [data-ts-part="content"] > [data-ts-offscreen] {
	content-visibility: auto; contain-intrinsic-size: auto var(--ts-row-size, var(--ts-space-11));
}
[data-ts="list"][data-loading] > [data-ts-part="viewport"] > [data-ts-part="content"] > :not([data-ts="slot"]) { display: none; }
/* Over the rows and a stuck day (\`z-index: 1\`). The renderer measures it (\`--ts-list-overlay\`: its
   height and the gap under it), and whichever block comes first in the viewport starts below it: the
   skeleton, else the top spinner, else the rows. A margin, not the viewport's padding: a day then
   rests at scroll top exactly where it sticks (\`listDivider.ts\`), so it never slides onto the first row. */
[data-ts="list"] > [data-ts-part="viewport"] > [data-ts-part="content"] > [data-ts-slot="overlay"] {
	position: absolute; inset-inline: 0; top: var(--ts-space-2); z-index: 2;
	display: flex; justify-content: center; pointer-events: none;
}
[data-ts="list"] > [data-ts-part="viewport"] > [data-ts-part="skeleton"],
[data-ts="list"] > [data-ts-part="viewport"] > [data-ts-part="skeleton"][hidden] + [data-ts-part="loadingStart"],
[data-ts="list"] > [data-ts-part="viewport"] > [data-ts-part="skeleton"][hidden] + [data-ts-part="loadingStart"][hidden] + [data-ts-part="content"] {
	margin-top: var(--ts-list-overlay, 0px);
}
[data-ts="list"] > [data-ts-part="viewport"] > [data-ts-part="content"] > [data-ts-slot="overlay"] > * { pointer-events: auto; }
[data-ts="list"] [data-ts-part="skeleton"] {
	display: flex; flex-direction: column; gap: var(--ts-space-5); padding: var(--ts-space-4);
}
[data-ts="list"] [data-ts-part="skeletonRow"] { display: flex; align-items: flex-start; gap: var(--ts-space-3); }
[data-ts="list"] [data-ts-part="skeletonAvatar"] {
	flex: none; width: var(--ts-space-9); height: var(--ts-space-9); border-radius: var(--ts-radius-xl);
	background: var(--ts-color-muted);
}
[data-ts="list"] [data-ts-part="skeletonLines"] {
	display: flex; flex-direction: column; gap: var(--ts-space-2); flex: 1 1 auto; padding-block: var(--ts-space-1);
}
[data-ts="list"] [data-ts-part="skeletonLine"] {
	height: var(--ts-space-3); border-radius: var(--ts-radius-sm); background: var(--ts-color-muted);
}
[data-ts="list"] [data-ts-part="spinner"] {
	display: block; width: var(--ts-space-1-5); height: var(--ts-space-1-5); border-radius: var(--ts-radius-full);
	background: var(--ts-color-fg-2);
}
[data-ts="list"] [data-ts-part="skeletonRow"]:nth-child(3n + 2) [data-ts-part="skeletonLine"]:last-child { width: 40%; }
[data-ts="list"] [data-ts-part="skeletonRow"]:nth-child(3n) [data-ts-part="skeletonLine"]:last-child { width: 85%; }
[data-ts="list"] [data-ts-part="skeletonLine"]:first-child { width: 30%; }
${reorderCss('[data-ts="list"] > [data-ts-part="viewport"] > [data-ts-part="content"]')}
${refreshCss}
`

const skeletonRows = (document: Document) => {
	const skeleton = part(document, "div", "skeleton")
	skeleton.setAttribute("aria-hidden", "true")
	// Fades in after a beat each time it shows, its shapes pulsing (`recipe.motion`, today's skeleton).
	onShow(skeleton, "enter")
	for (let index = 0; index < SKELETON_ROWS; index++) {
		const row = part(document, "div", "skeletonRow")
		const lines = part(document, "div", "skeletonLines")
		const placeholders = [
			part(document, "div", "skeletonAvatar"),
			part(document, "div", "skeletonLine"),
			part(document, "div", "skeletonLine"),
		] as const
		for (const placeholder of placeholders) loop(placeholder, true)
		lines.append(placeholders[1], placeholders[2])
		row.append(placeholders[0], lines)
		skeleton.append(row)
	}
	return skeleton
}

const loadingRow = (document: Document, name: string) => {
	const row = part(document, "div", name)
	row.setAttribute("role", "status")
	row.setAttribute("aria-label", "Loading")
	// The recipe's `spinnerPulse` loop, staggered by the recipe.
	for (let dot = 0; dot < 3; dot++) {
		const spinner = part(document, "span", "spinner")
		loop(spinner, true)
		row.append(spinner)
	}
	row.hidden = true
	return row
}

export const primitive = definePrimitive("list", ({ document, tag, outer }) => {
	ensureSheet(document, "list", css)
	const node = outer("div")
	const viewport = part(document, "div", "viewport")
	const skeleton = skeletonRows(document)
	skeleton.hidden = true
	const start = loadingRow(document, "loadingStart")
	const content = part(document, "div", "content")
	const end = loadingRow(document, "loadingEnd")
	viewport.append(skeleton, start, content, end)
	node.append(viewport)
	const refresh = attachRefresh({ document, viewport, onRefresh: () => fire(primitive, "refresh") })

	const props = {
		anchor: "start",
		stickToBottom: false,
		loading: false,
		loadingStart: false,
		loadingEnd: false,
		reorderable: false,
	}
	const rows = () => rowsOf(content)
	// A divider can be stuck to the viewport's top (a day): its box then follows the viewport, not the
	// rows, so it says nothing about where they went. Anchoring reads the rows between them.
	const anchorRows = () => rows().filter((row) => row.dataset.ts !== "listDivider")

	// What anchoring keeps still: the first row showing, and how far its top sits below the viewport's.
	let anchorRow: HTMLElement | undefined
	let anchorOffset = 0
	// Resting at the end: set on reaching it, cleared only by scrolling up (a resize never clears it).
	let atEnd = true
	let lastTop = 0
	let lastHeight = 0
	// Until the first rows arrive (and loading ends), an `end` list has not been put at its end yet.
	let settled = false
	let armedStart = true
	let armedEnd = true
	let rowCount = 0

	const firstVisible = (list: ReadonlyArray<HTMLElement>, top: number) => {
		let low = 0
		let high = list.length - 1
		let found: HTMLElement | undefined
		while (low <= high) {
			const middle = (low + high) >> 1
			const row = list[middle]
			if (row === undefined) break
			if (row.getBoundingClientRect().bottom > top) {
				found = row
				high = middle - 1
			} else low = middle + 1
		}
		return found
	}

	const laidOut = () => viewport.clientHeight > 0

	const toEnd = () => {
		viewport.scrollTop = viewport.scrollHeight
		atEnd = true
	}

	/** Reads the anchor, whether the list rests at its end, and raises reach events. */
	const record = () => {
		const top = viewport.getBoundingClientRect().top
		anchorRow = firstVisible(anchorRows(), top)
		anchorOffset = anchorRow === undefined ? 0 : anchorRow.getBoundingClientRect().top - top
		const remaining = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight
		if (remaining <= END_SLOP) atEnd = true
		else if (viewport.scrollTop < lastTop && viewport.scrollHeight === lastHeight) atEnd = false
		lastTop = viewport.scrollTop
		lastHeight = viewport.scrollHeight
		if (!settled || props.loading || rowCount === 0 || !laidOut()) return
		const near = Math.max(REACH_MIN, viewport.clientHeight / 2)
		if (viewport.scrollTop > near) armedStart = true
		else if (armedStart && !props.loadingStart) {
			armedStart = false
			fire(primitive, "reachStart")
		}
		if (remaining > near) armedEnd = true
		else if (armedEnd && !props.loadingEnd) {
			armedEnd = false
			fire(primitive, "reachEnd")
		}
	}

	/** After rows or sizes change, before paint: keep the anchor row still, or stay at the end. */
	const adjust = () => {
		const list = rows()
		if (list.length !== rowCount) {
			rowCount = list.length
			armedStart = true
			armedEnd = true
			reorder.sync()
			band()
		}
		// Not laid out (a hidden home, a detached pane): nothing can scroll, so wait for a box.
		if (!laidOut()) return
		if (!settled) {
			if (list.length === 0 || props.loading) return
			settled = true
			if (props.anchor === "end") toEnd()
			return record()
		}
		if (props.stickToBottom && atEnd) toEnd()
		else if (
			anchorRow !== undefined &&
			anchorRow.isConnected &&
			(props.anchor === "end" || viewport.scrollTop > 0)
		) {
			const offset = anchorRow.getBoundingClientRect().top - viewport.getBoundingClientRect().top
			const delta = offset - anchorOffset
			if (delta !== 0) viewport.scrollTop += delta
		}
		record()
	}

	// Far rows skip rendering; the band follows the viewport (an IntersectionObserver per list).
	const win = document.defaultView
	const boxEdges = (row: HTMLElement) => {
		const style = win?.getComputedStyle(row)
		if (style === undefined) return 0
		const px = (value: string) => Number.parseFloat(value) || 0
		return (
			px(style.paddingTop) +
			px(style.paddingBottom) +
			px(style.borderTopWidth) +
			px(style.borderBottomWidth)
		)
	}
	const intersections =
		win?.IntersectionObserver === undefined
			? undefined
			: new win.IntersectionObserver(
					(entries) => {
						// Every read before the first write: a write between two reads restyles the list each time.
						const changes = entries.map((entry) => {
							const row = entry.target as HTMLElement
							// Skipped at its measured height, so leaving the band never moves the rows below it.
							// `contain-intrinsic-size` sizes the content box, so padding and borders come off.
							const height = entry.isIntersecting
								? 0
								: entry.boundingClientRect.height - boxEdges(row)
							return { row, inBand: entry.isIntersecting, height }
						})
						for (const { row, inBand, height } of changes) {
							if (inBand) delete row.dataset.tsOffscreen
							else {
								if (height > 0) row.style.setProperty("--ts-row-size", `${height}px`)
								row.dataset.tsOffscreen = ""
							}
						}
					},
					{ root: viewport, rootMargin: `${RENDER_BAND * 100}% 0px` },
				)
	const observed = new Set<Element>()
	const band = () => {
		if (intersections === undefined) return
		const now = new Set<Element>(rows())
		for (const row of observed) if (!now.has(row)) intersections.unobserve(row)
		for (const row of now) if (!observed.has(row)) intersections.observe(row)
		observed.clear()
		for (const row of now) observed.add(row)
	}

	const reorder = attachReorder({
		container: content,
		rows,
		enabled: () => props.reorderable,
		move: (id, before) => fire(primitive, "move", { id, before }),
	})

	// The overlay slot's room (`--ts-list-overlay`): its height plus the gap under it, none while empty.
	// Changing clearance resizes the viewport that delivered the notification.
	// Keep scroll correction synchronous, but write a changed margin in the
	// next frame, measured against the latest slot rather than the old entry.
	let clearanceFrame: number | undefined
	const resizes =
		win?.ResizeObserver === undefined
			? undefined
			: new win.ResizeObserver(() => {
					adjust()
					if (clearanceFrame !== undefined) return
					clearanceFrame = win.requestAnimationFrame(() => {
						if (clearanceFrame === undefined) return
						clearanceFrame = undefined
						if (clearance()) adjust()
					})
				})
	let overlay: HTMLElement | null = null
	let room = ""
	const clearance = () => {
		const slot = content.querySelector<HTMLElement>(':scope > [data-ts-slot="overlay"]')
		if (slot !== overlay) {
			if (overlay !== null) resizes?.unobserve(overlay)
			if (slot !== null) resizes?.observe(slot)
			overlay = slot
		}
		const height = slot === null || slot.childElementCount === 0 ? 0 : slot.getBoundingClientRect().height
		const next = height > 0 ? `calc(${Math.round(height)}px + var(--ts-space-2))` : "0px"
		if (next === room) return false
		room = next
		node.style.setProperty("--ts-list-overlay", next)
		return true
	}

	viewport.addEventListener("scroll", record, { passive: true })
	const mutations =
		win?.MutationObserver === undefined
			? undefined
			: new win.MutationObserver(() => {
					clearance()
					adjust()
				})
	mutations?.observe(content, { childList: true })
	if (resizes !== undefined) {
		resizes.observe(content)
		resizes.observe(viewport)
		resizes.observe(start)
		resizes.observe(end)
	}

	registerScroller(node, {
		rows,
		viewport: () => viewport,
		toEdge: (edge) => {
			if (edge === "end") toEnd()
			else {
				viewport.scrollTop = 0
				atEnd = false
			}
			record()
		},
	})

	const primitive: Primitive = {
		tag,
		outer: node,
		content,
		set: (name, value) => {
			if (name === "label") {
				if (typeof value === "string") content.setAttribute("aria-label", value)
				else content.removeAttribute("aria-label")
			} else if (name === "role") {
				option(node, "role", value === "listbox" ? "listbox" : undefined)
				if (value === "listbox") content.setAttribute("role", "listbox")
				else content.removeAttribute("role")
				return
			}
			if (name === "anchor") {
				props.anchor = value === "end" ? "end" : "start"
				option(node, "anchor", value)
				// A chat reads as a log: new rows are announced politely.
				if (props.anchor === "end") node.setAttribute("role", "log")
				else node.removeAttribute("role")
				return
			}
			if (name === "refreshable" || name === "refreshing") {
				flag(node, name, value)
				if (name === "refreshable") refresh.setEnabled(value === true)
				else refresh.setRefreshing(value === true)
				return
			}
			if (
				name !== "stickToBottom" &&
				name !== "loading" &&
				name !== "loadingStart" &&
				name !== "loadingEnd" &&
				name !== "reorderable"
			)
				return
			props[name] = value === true
			flag(node, name, value)
			if (name === "loading") {
				skeleton.hidden = value !== true
				if (value === true) node.setAttribute("aria-busy", "true")
				else node.removeAttribute("aria-busy")
				queueMicrotask(adjust)
			} else if (name === "loadingStart") {
				start.hidden = value !== true
				if (value !== true) armedStart = true
				queueMicrotask(adjust)
			} else if (name === "loadingEnd") {
				end.hidden = value !== true
				if (value !== true) armedEnd = true
				queueMicrotask(adjust)
			} else if (name === "reorderable") reorder.sync()
		},
		events: undefined,
		dispose: () => {
			mutations?.disconnect()
			resizes?.disconnect()
			intersections?.disconnect()
			if (clearanceFrame !== undefined) win?.cancelAnimationFrame(clearanceFrame)
			clearanceFrame = undefined
			viewport.removeEventListener("scroll", record)
		},
	}
	return primitive
})
