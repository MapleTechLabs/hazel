// Owned by lane A4 (phase 4, W8). What `table`, `tableRow` and `tableCell` share: the layout sheet,
// the select column's checkbox (the toggle's own renderer), and the click guard for it. Not a
// primitive (no `primitive` export, so the glob registry skips it).
import { primitive as toggleRenderer } from "../controls/toggle.ts"
import type { Plain } from "../define.ts"
import { ensureSheet, hitArea } from "./runtime.ts"

const T = '[data-hz="table"]'
const GRID = `${T} > [data-hz-part="grid"]`
const HEAD_ROW = `${GRID} > [data-hz-part="head"] > [data-hz-part="headRow"]`
const BODY = `${GRID} > [data-hz-part="body"]`
const SKELETON_ROW = `${GRID} > [data-hz-part="skeleton"] > [data-hz-part="skeletonRow"]`
const R = '[data-hz="tableRow"]'
const ROW = `${BODY} > ${R}`
const CELL = '[data-hz="tableCell"]'
const ACTIONS = '[data-hz-slot="actions"]'
/** A cell of the data columns, wherever it sits: head, body or skeleton. */
const COLUMN_CELL = `:is(${CELL}, [data-hz-part="headCell"], [data-hz-part="skeletonCell"])`
const first = (of: string) => `:nth-child(1 of ${of})`
const last = (of: string) => `:nth-last-child(1 of ${of})`
const hidden =
	"position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;"
const SORT = `${HEAD_ROW} > [data-hz-part="headCell"] > [data-hz-part="sortLine"] > [data-hz-part="sort"]`

/** The body rows of the tables matching `table`. */
const bodyRows = (table: string) => `${table} > [data-hz-part="grid"] > [data-hz-part="body"] > ${R}`
/** The cells a row's actions take the place of: the last one, and `trailing` every one after the fill column. */
const LAST_CELL = `${CELL}${last(CELL)}`
const TRAILING_CELLS = `:is(${LAST_CELL}, ${CELL}[data-width="fill"] ~ ${CELL})`
/** Not while focus is in one of `cells`: a control focused there keeps its cell, with no actions over it. */
const focusOutside = (cells: string) => `:not(:has(> ${cells} :focus))`
const LAST_ROW = `${bodyRows(`${T}:not([data-row-actions="trailing"])`)}${focusOutside(LAST_CELL)}`
const TRAILING_ROW = `${bodyRows(`${T}[data-row-actions="trailing"]`)}${focusOutside(TRAILING_CELLS)}`

/**
 * `row`s in `state` show their actions, which take the place of `cells`. The cells go clear, not
 * `visibility: hidden`: a control in one stays in Tab's order (focused, it brings its cell back), and
 * focus moving between two of them, when the row is `:focus-within` with nothing focused, still lands.
 */
const swap = (row: string, state: string, cells: string) => `
${row}${state} > ${ACTIONS} { visibility: visible; }
${row}${state}:has(> ${ACTIONS} > *) > ${cells} > * { opacity: 0; pointer-events: none; }
`
/** The swap for every row in `state`, over each table's own cells. */
const actionsIn = (state: string) =>
	`${swap(LAST_ROW, state, LAST_CELL)}${swap(TRAILING_ROW, state, TRAILING_CELLS)}`

// Today's `ui/data-table.ts` layout over a CSS grid, not table layout: an absolutely placed child of a
// table row (the actions slot) gets an anonymous cell in some engines. The table sets its column
// tracks (`--hz-table-columns`, `columnTracks`); its row groups and rows are subgrids of them.
const css = `
${T} { display: block; overflow-x: auto; }
${T}[data-sticky-header] { overflow: visible; }
${GRID} { display: grid; grid-template-columns: var(--hz-table-columns); }
@media (width < 48rem) { ${GRID} { grid-template-columns: var(--hz-table-columns-compact); } }
${GRID} > *, ${GRID} > * > * { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; }
${T} :is([data-hz-part="headCell"], [data-hz-part="selectCell"], [data-hz-part="heading"], [data-hz-part="skeletonCell"], ${CELL}) {
	display: grid; grid-template-columns: 1fr; align-content: center; text-align: start;
}
${HEAD_ROW} > * { min-height: var(--hz-space-9); }
${T}[data-sticky-header] ${GRID} > [data-hz-part="head"] { position: sticky; top: 0; z-index: 10; background-color: var(--hz-cutout, var(--hz-color-bg)); }
${ROW} > *, ${SKELETON_ROW} > * { min-height: calc(var(--hz-space-1) * 13); }
${ROW}[data-footer] > * { min-height: var(--hz-space-11); }
${ROW}[data-footer] > ${CELL} { font-weight: var(--hz-weight-strong); }
${T}:not([data-selectable]) :is([data-hz-part="selectCell"]) { display: none; }
${ROW}:is([data-group], [data-footer]) > [data-hz-part="selectCell"] > * { display: none; }
${ROW}[data-group] > [data-hz-part="selectCell"] { display: none; }
${ROW}[data-group] > [data-hz-part="heading"] { grid-column: 1 / -1; min-height: 0; }
${ROW}:not([data-group]) > [data-hz-part="heading"] { display: none; }
${T} [data-hz-part="selectCell"] > [data-hz="toggle"] > [data-hz-part="text"] { ${hidden} }
/* A label-less checkbox: the box alone, centred in its cell as the row's text is. */
${T} [data-hz-part="selectCell"] > [data-hz="toggle"] > [data-hz-part="control"] { min-height: 0; }

/* Hairlines: under the head, and between body rows (\`tr+tr>td\`), the footer's too. */
${ROW} + ${R} > :is(${CELL}, [data-hz-part="selectCell"], [data-hz-part="heading"]),
${SKELETON_ROW} + [data-hz-part="skeletonRow"] > * { border-top: 1px solid var(--hz-color-border); }

/* \`first:pl-4 last:pr-4\` over the data columns; the select column is the first when it shows. */
${T}:not([data-selectable]) :is(${HEAD_ROW}, ${ROW}, ${SKELETON_ROW}) > ${COLUMN_CELL}${first(COLUMN_CELL)} {
	padding-inline-start: var(--hz-space-4);
}
${T} :is(${HEAD_ROW}, ${ROW}, ${SKELETON_ROW}) > ${COLUMN_CELL}${last(COLUMN_CELL)} { padding-inline-end: var(--hz-space-4); }

/* An end column puts its content at the end, a control or a badge narrower than the column too. */
${T} ${COLUMN_CELL}[data-align="end"] { text-align: end; justify-items: end; }
/* A badge keeps its own width in a column wider than it. */
${T} ${CELL}:not([data-align="end"]) > [data-hz="badge"] { justify-self: start; }
/* Not stretched, a child still stays inside its cell: a long value truncates rather than spills over. */
${T} ${COLUMN_CELL}[data-align="end"] > *, ${T} ${CELL} > [data-hz="badge"] { max-inline-size: 100%; }
/* \`frame\` (\`table-frame\`): a card clips its rows to its corners; a band keeps only the hairlines above and below. */
/* It still scrolls sideways: a row wider than a phone is reached, not cut off at the card's edge. */
${T}[data-frame="card"] { overflow-x: auto; overflow-y: hidden; }
${T}[data-frame="band"] { border-block: 1px solid var(--hz-color-border); }
${T} ${COLUMN_CELL}[data-width="fill"] { grid-template-columns: minmax(0, 1fr); }
${T} ${COLUMN_CELL}[data-width="fill"] > * { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (width < 48rem) { ${T} ${COLUMN_CELL}[data-optional] { display: none; } }

/* The sort control: the chevron on the inner side, so the label lines up with the cells. */
/* In a line box of its own, as in today's cell: a reversed control's baseline is its chevron well's. */
${HEAD_ROW} > [data-hz-part="headCell"] > [data-hz-part="sortLine"] { display: block; }
/* An end column's reversed control is a flex item, not a line box: its label stays on the heads' line. */
${HEAD_ROW} > [data-hz-part="headCell"][data-align="end"] > [data-hz-part="sortLine"] { display: flex; justify-content: flex-end; }
${SORT} { cursor: pointer; }
${HEAD_ROW} > [data-hz-part="headCell"][data-align="end"] > [data-hz-part="sortLine"] > [data-hz-part="sort"] { flex-direction: row-reverse; }
${SORT}:is(:active, [data-sorted]) { color: var(--hz-color-fg); }
@media (hover: hover) { ${SORT}:hover { color: var(--hz-color-fg); } }
${SORT}:focus-visible { outline: 2px solid var(--hz-color-ring); outline-offset: 0; }
${SORT}:not([data-sorted]) > [data-hz-part="sortMark"] { visibility: hidden; }
${SORT} > [data-hz-part="sortMark"] > svg { width: var(--hz-space-3); height: var(--hz-space-3); }
${SORT}[data-sorted="ascending"] > [data-hz-part="sortMark"] > svg { rotate: 180deg; }
${hitArea(SORT)}
/* The touch target stays inside the head's row, so it never gives an empty table a scroll range. */
@media (pointer: coarse) { ${HEAD_ROW} { overflow: clip; } }

/* Skeleton bars: \`h-3.5 w-3/4\`, an end column's \`ml-auto w-12\`, the checkbox's \`size-4\` well. */
${SKELETON_ROW} > [data-hz-part="skeletonCell"] > [data-hz-part="skeletonBar"] { display: block; height: var(--hz-space-3_5); width: 75%; }
${SKELETON_ROW} > [data-hz-part="skeletonCell"][data-align="end"] > [data-hz-part="skeletonBar"] { width: var(--hz-space-12); margin-inline-start: auto; }
${SKELETON_ROW} > [data-hz-part="selectCell"] { padding-inline-start: var(--hz-space-4); }
${SKELETON_ROW} > [data-hz-part="selectCell"] > [data-hz-part="skeletonBar"] {
	display: block; width: var(--hz-space-4); height: var(--hz-space-4);
	border-radius: var(--hz-radius-sm); background-color: var(--hz-color-secondary);
}
${T}[data-loading] > [data-hz-part="grid"] > [data-hz-part="body"] { display: none; }

/* Rows: pressable ones point; a disabled row takes no pointer; a group heading never washes. */
${ROW} { position: relative; }
${ROW}[data-pressable] { cursor: pointer; }
${ROW}[data-disabled] { pointer-events: none; }
${ROW}[data-group]:is(:hover, :active) { background-color: transparent; }
${ROW}:focus-visible { outline: 2px solid var(--hz-color-ring); outline-offset: -2px; }

/* Row actions over the last cell while the row is hovered, focused or current (today's \`rowActions\`);
   \`trailing\` (\`pk0-queue-actions-swap\`) over every cell after the fill column. Never over a cell
   that holds focus. Without hover they wait for the row's focus (a tap) or \`current\`: always shown,
   they would hide a column of every row. */
${ROW} > ${ACTIONS} { position: absolute; inset-block: 0; inset-inline-end: var(--hz-space-2); visibility: hidden; }
${actionsIn(":is(:focus-within, [data-current])")}
@media (hover: hover) {${actionsIn(":hover")}}
`

export const ensureTableSheet = (document: Document) => ensureSheet(document, "table", css)

/** A column's layout, as the table hands it to its cells (`data-align`, `data-width`, `data-optional`). */
export interface ColumnLayout {
	readonly key: string
	readonly align: "start" | "end"
	readonly width: string
	readonly optional: boolean
}

const fixed = {
	narrow: "var(--hz-space-24)",
	regular: "calc(var(--hz-space-8) * 4)",
	wide: "calc(var(--hz-space-11) * 4)",
} as const

const fixedTrack = (width: string) =>
	width === "narrow" || width === "regular" || width === "wide" ? fixed[width] : undefined

/** Beside a `fill` column: up to the column's width while there is room, never under its content's narrowest. */
const fixedOrContent = (width: string) => {
	const track = fixedTrack(width)
	return track === undefined ? "min-content" : `minmax(min-content, ${track})`
}

/**
 * The grid's column tracks. With a `fill` column (the rest, down to w-40, w-24 on compact) a `narrow`, `regular` or
 * `wide` column grows to its width (w-24, w-32, w-44) when the row has room and gives way to its
 * content's narrowest only when it has not, so a short value ("3 hours ago", "Nov 29, 2026") stays on
 * one line instead of wrapping word by word; on compact, where the `fill` column needs every pixel,
 * they take their content's width, as `auto` columns always do. Without one,
 * the widths are fixed, the select column is w-10, and `auto` columns share the rest. On compact the
 * `optional` columns go.
 */
export const columnTracks = (columns: ReadonlyArray<ColumnLayout>, selectable: boolean, compact: boolean) => {
	const shown = compact ? columns.filter((column) => !column.optional) : columns
	const fills = shown.some((column) => column.width === "fill")
	const tracks = shown.map((column) =>
		column.width === "fill"
			? compact
				? "minmax(var(--hz-space-24), 1fr)"
				: "minmax(calc(var(--hz-space-10) * 4), 1fr)"
			: fills
				? compact
					? "min-content"
					: fixedOrContent(column.width)
				: (fixedTrack(column.width) ?? "minmax(max-content, 1fr)"),
	)
	const select = fills ? "min-content" : "var(--hz-space-10)"
	return [...(selectable ? [select] : []), ...tracks].join(" ") || "minmax(0, 1fr)"
}

export const applyColumn = (cell: HTMLElement, column: ColumnLayout | undefined) => {
	if (column === undefined) {
		cell.removeAttribute("data-align")
		cell.removeAttribute("data-width")
		cell.removeAttribute("data-optional")
		return
	}
	if (column.align === "end") cell.setAttribute("data-align", "end")
	else cell.removeAttribute("data-align")
	if (column.width === "auto") cell.removeAttribute("data-width")
	else cell.setAttribute("data-width", column.width)
	if (column.optional) cell.setAttribute("data-optional", "")
	else cell.removeAttribute("data-optional")
}

/**
 * The select column's checkbox: the toggle's renderer in `checkbox` style, its label read only by
 * assistive tech. `change` reports the next value (mixed goes to checked).
 */
export const checkbox = (document: Document, label: string, onChange: (selected: boolean) => void) => {
	const made = toggleRenderer.create({
		document,
		tag: "hz:toggle",
		outer: (tagName) => {
			const node = document.createElement(tagName)
			node.dataset.hz = "toggle"
			return node
		},
		self: (node, set) => ({ tag: "hz:toggle", outer: node, content: node, set, events: undefined }),
	})
	made.set("style", "checkbox")
	made.set("label", label)
	made.events = {
		handlers: { change: true },
		dispatch: (_event, _handler, payload: Plain) => {
			const checked = typeof payload === "object" && payload !== null && "checked" in payload
			onChange(checked && (payload as { readonly checked: unknown }).checked === true)
			return true
		},
	}
	return made
}

/** Each row's own select handler, for the guard below. */
const rowSelect = new WeakMap<Element, () => void>()

export const onRowSelect = (row: Element, select: () => void) => rowSelect.set(row, select)

const guarded = new WeakSet<Document>()

/**
 * A row's checkbox sits inside the row, and the host delivers `press` from a capture listener at the
 * document root, so its click would press the row too (today's `stopsClickPropagation`). One capture
 * listener on the window, which runs first, takes that click for the row's `select` and stops it.
 */
export const guardRowChecks = (document: Document) => {
	const view = document.defaultView
	if (view === null || guarded.has(document)) return
	guarded.add(document)
	view.addEventListener(
		"click",
		(event) => {
			const target = event.target
			if (!(target instanceof Element)) return
			const check = target.closest(`${R} > [data-hz-part="selectCell"] > [data-hz="toggle"]`)
			const row = check?.parentElement?.parentElement
			const select = row === null || row === undefined ? undefined : rowSelect.get(row)
			if (select === undefined) return
			event.stopImmediatePropagation()
			event.preventDefault()
			select()
		},
		true,
	)
}

/** The rows a table's keyboard moves through: not group, footer or disabled rows. */
export const focusableRows = (body: Element): ReadonlyArray<HTMLElement> =>
	[...body.children].filter(
		(row): row is HTMLElement =>
			row instanceof HTMLElement &&
			row.dataset.hz === "tableRow" &&
			!row.hasAttribute("data-group") &&
			!row.hasAttribute("data-footer") &&
			!row.hasAttribute("data-disabled"),
	)
