// Owned by lane A1 (`docs/hazel-ui.md`, "Phase 2: lanes"). `hz:callStage`: a call's full view. Its
// four slots are its rows: the `header`, the `tiles` (all the room the bars leave), the `strip` and
// the `controls`. What a recipe cannot say is here: the rows, and how big the tiles are.
//
// `gallery` sizes every tile alike, as large as the room holds them all (`fitTiles`), and centres
// them, a short last row included; with more people than fit at a readable size the tiles keep that
// size and scroll. `spotlight` gives the tiles the whole room, side by side, over the strip, which
// scrolls sideways at a fixed tile size.
//
// The view covers a page without being a dialog, so it looks after the focus itself: it takes it
// when it appears (a screen reader says its name, and Tab goes on inside it, not into the page
// under it), and gives it back to where it came from when it goes, unless the user has put it
// somewhere else meanwhile.
import { isSpecimen, whenConnected } from "../../focus/surface.ts"
import { definePrimitive, option, type Primitive } from "../define.ts"
import { ensureSheet } from "../list/runtime.ts"

const ROOT = '[data-hz="callStage"]'
const TILES = `${ROOT} > [data-hz-slot="tiles"]`
const STRIP = `${ROOT} > [data-hz-slot="strip"]`
/** A tile wrapped in its right-click menu: the menu's two boxes pass the tile's size through. */
const MENU = ':is([data-hz-slot="tiles"], [data-hz-slot="strip"]) > [data-hz="contextMenu"]'

const css = `
${ROOT} {
	display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) auto auto;
	width: 100%; height: 100%; overflow: hidden; outline: none;
	/* Where nothing gives it a height (a gallery frame), it still has room for a row of tiles. */
	min-height: calc(var(--hz-space-16) * 6);
}
/* Its hairline is inside its height, as a page's bar: the two end on one line. */
${ROOT} > [data-hz-slot="header"] { grid-row: 1; min-width: 0; box-sizing: border-box; }
${TILES} {
	grid-row: 2; min-width: 0; min-height: 0; overflow: hidden;
	display: flex; flex-wrap: wrap; justify-content: center; align-content: center;
}
${TILES} > * {
	flex: none; min-width: 0;
	width: var(--hz-call-tile-width, 100%); height: var(--hz-call-tile-height, auto);
}
${ROOT}[data-crowded] > [data-hz-slot="tiles"] { overflow-y: auto; align-content: flex-start; }
${ROOT}[data-layout="spotlight"] > [data-hz-slot="tiles"] { flex-wrap: nowrap; align-items: stretch; }
${ROOT}[data-layout="spotlight"] > [data-hz-slot="tiles"] > * { flex: 1 1 0; width: auto; height: 100%; aspect-ratio: auto; }
${STRIP} { grid-row: 3; min-width: 0; justify-content: safe center; scrollbar-width: none; }
${STRIP}:empty { display: none; }
${STRIP} > * { flex: none; width: calc(var(--hz-space-4) * 8); aspect-ratio: 16 / 9; }
@media (width >= 48rem) {
	${STRIP} > * { width: calc(var(--hz-space-4) * 10); }
}
/* A tile inside its right-click menu fills the menu's box, which is sized as a bare tile is. */
${ROOT} > ${MENU}, ${ROOT} > ${MENU} > [data-hz-part="content"] { display: grid; min-width: 0; min-height: 0; }
${ROOT} > ${MENU} > [data-hz-part="content"] > [data-hz="callTile"] { width: 100%; height: 100%; aspect-ratio: auto; }
${ROOT} > [data-hz-slot="controls"] { grid-row: 4; min-width: 0; }
`

/** A gallery tile is never narrower than this; below it the tiles scroll instead of shrinking. */
export const MIN_TILE_WIDTH = 144
/** Nor wider: one person alone is a tile, not a wall. */
export const MAX_TILE_WIDTH = 960
/**
 * A camera's own shape, and how much taller a tile may be where the room has the height: 4:3 in a
 * wide room, 4:5 in an upright one (a phone), where a 16:9 tile would leave most of the screen empty.
 */
const WIDE = 9 / 16
const TALLEST = 3 / 4
const TALLEST_UPRIGHT = 5 / 4

export interface TileFit {
	readonly columns: number
	readonly width: number
	readonly height: number
	/** More tiles than fit at `MIN_TILE_WIDTH`: they keep that floor and the stage scrolls. */
	readonly crowded: boolean
}

/** In a wide room, a layout this close to the largest tiles is as good, and the wider one is used. */
const NEAR_BEST = 0.9

/**
 * The size at which `count` tiles fill a `width` by `height` room best, `gap` apart: every column
 * count is tried for the largest tiles. A tile is as wide as its cell lets a 16:9 picture be, and
 * taller than that where the cell has the height (`TALLEST`). In a wide room, of the layouts whose
 * tiles are nearly the largest, the one with the fewest rows wins: two people sit side by side, not
 * one over the other for a few pixels more. Null with nothing to lay out.
 */
export const fitTiles = (count: number, width: number, height: number, gap: number): TileFit | null => {
	if (count <= 0 || width <= 0 || height <= 0) return null
	const isUpright = height > width
	const tallest = isUpright ? TALLEST_UPRIGHT : TALLEST
	const fits: Array<TileFit> = []
	for (let columns = 1; columns <= count; columns++) {
		const rows = Math.ceil(count / columns)
		const cellWidth = (width - gap * (columns - 1)) / columns
		const cellHeight = (height - gap * (rows - 1)) / rows
		if (cellWidth <= 0 || cellHeight <= 0) continue
		const tileWidth = Math.min(cellWidth, cellHeight / WIDE, MAX_TILE_WIDTH)
		fits.push({
			columns,
			width: tileWidth,
			height: Math.min(cellHeight, tileWidth * tallest),
			crowded: false,
		})
	}
	const area = (fit: TileFit) => fit.width * fit.height
	const largest = Math.max(0, ...fits.map(area))
	// Ascending columns: the first near-best is the largest outright in an upright room, and the
	// last near-best (the fewest rows) in a wide one.
	const near = fits.filter((fit) => area(fit) >= largest * (isUpright ? 1 : NEAR_BEST))
	const best = isUpright ? near[0] : near.at(-1)
	if (best !== undefined && (best.width >= MIN_TILE_WIDTH || count === 1))
		return { ...best, width: Math.floor(best.width), height: Math.floor(best.height) }
	const columns = Math.max(1, Math.floor((width + gap) / (MIN_TILE_WIDTH + gap)))
	const tileWidth = Math.floor((width - gap * (columns - 1)) / columns)
	return { columns, width: tileWidth, height: Math.floor(tileWidth * WIDE), crowded: true }
}

const pixels = (value: string) => {
	const parsed = Number.parseFloat(value)
	return Number.isFinite(parsed) ? parsed : 0
}

export const primitive = definePrimitive("callStage", ({ document, tag, outer }) => {
	ensureSheet(document, "callStage", css)
	const node = outer("section")
	const win = document.defaultView
	let tiles: HTMLElement | null = null

	const clear = () => {
		node.removeAttribute("data-crowded")
		tiles?.style.removeProperty("--hz-call-tile-width")
		tiles?.style.removeProperty("--hz-call-tile-height")
	}
	/** The gallery's tile size for the room there is now; a spotlight's tiles fill it by CSS. */
	const fit = () => {
		if (tiles === null || win == null) return
		if (node.getAttribute("data-layout") === "spotlight") return clear()
		const style = win.getComputedStyle(tiles)
		const width = tiles.clientWidth - pixels(style.paddingLeft) - pixels(style.paddingRight)
		const height = tiles.clientHeight - pixels(style.paddingTop) - pixels(style.paddingBottom)
		const fitted = fitTiles(tiles.childElementCount, width, height, pixels(style.columnGap))
		if (fitted === null) return clear()
		if (fitted.crowded) node.setAttribute("data-crowded", "")
		else node.removeAttribute("data-crowded")
		tiles.style.setProperty("--hz-call-tile-width", `${fitted.width}px`)
		tiles.style.setProperty("--hz-call-tile-height", `${fitted.height}px`)
	}

	const sizes = win?.ResizeObserver === undefined ? undefined : new win.ResizeObserver(() => fit())
	const counts = win?.MutationObserver === undefined ? undefined : new win.MutationObserver(() => fit())
	/** The `tiles` slot arrives as a child after the stage is created, and may be replaced. */
	const follow = () => {
		const next = node.querySelector<HTMLElement>(':scope > [data-hz-slot="tiles"]')
		if (next === tiles) return
		if (tiles !== null) sizes?.unobserve(tiles)
		counts?.disconnect()
		tiles = next
		if (tiles !== null) {
			sizes?.observe(tiles)
			counts?.observe(tiles, { childList: true })
		}
		fit()
	}
	// A slot is named after it is created, so its name is watched as well as its arrival.
	const slots = win?.MutationObserver === undefined ? undefined : new win.MutationObserver(() => follow())
	const names = win?.MutationObserver === undefined ? undefined : new win.MutationObserver(() => follow())
	slots?.observe(node, { childList: true })
	names?.observe(node, { attributes: true, subtree: true, attributeFilter: ["data-hz-slot"] })

	// Focusable by the view only, never a Tab stop of its own.
	node.tabIndex = -1
	const before = document.activeElement instanceof HTMLElement ? document.activeElement : null
	whenConnected(node)(() => {
		// A gallery draws many at once, in place: none of them takes the focus.
		if (isSpecimen(node) || node.contains(document.activeElement)) return
		node.focus({ preventScroll: true })
	})
	const giveBack = () => {
		const now = document.activeElement
		// Still the view's (or nobody's, once it is gone): back to where it came from.
		if (now !== null && now !== document.body && !node.contains(now)) return
		if (before !== null && before.isConnected) before.focus({ preventScroll: true })
	}

	const primitive: Primitive = {
		tag,
		outer: node,
		content: node,
		set: (name, value) => {
			if (name === "layout") {
				option(node, "layout", value)
				fit()
			} else if (name === "label") {
				if (typeof value === "string" && value !== "") node.setAttribute("aria-label", value)
				else node.removeAttribute("aria-label")
			}
		},
		events: undefined,
		dispose: () => {
			// Once the view is out of the page, not before: what opened it may be something the view
			// covered (a phone's call bar), which its shell keeps out of reach while the view is drawn.
			const leave = (tries: number) => {
				if (node.isConnected && tries < 5 && win != null)
					win.requestAnimationFrame(() => leave(tries + 1))
				else giveBack()
			}
			queueMicrotask(() => leave(0))
			sizes?.disconnect()
			counts?.disconnect()
			slots?.disconnect()
			names?.disconnect()
		},
	}
	return primitive
})
