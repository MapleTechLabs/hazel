// `ts:statTile`: today's KPI tile (`customers/ui/kpi-tile.ts`): a label that explains itself, the value, a
// delta and comparison, a sparkline in `chart`; loading skeletons, an empty tile with its `action`, a
// whole-tile link.
import { svg } from "../../icons.ts"
import { loop } from "@mapletechlabs/tessera/web/motion"
import { definePrimitive, flag, option, part, type Primitive } from "../define.ts"
import { ensureSheet, textOf } from "../list/runtime.ts"
import { uniqueId } from "../../unique-id.ts"

const ROOT = '[data-ts="statTile"]'

/**
 * What the recipe cannot say: the stretched link and its focus ring, the definition card's hover and
 * focus reveal (a fixed card on a phone, `max-md`), the row the chart slot shares with the value,
 * skeleton blocks, and the empty tile's dashed edge.
 */
// Child chains only: the `chart` slot holds another primitive whose parts must not match.
const LABEL = `${ROOT} > [data-ts-part="label"]`
const TERM = `${LABEL} > [data-ts-part="term"]`
const DEFINITION = `${LABEL} > [data-ts-part="definition"]`
const ROW = `${ROOT} > [data-ts-part="row"]`
const FIGURE = `${ROW} > [data-ts-part="figure"]`
const FOOTER = `${ROOT} > [data-ts-part="footer"]`
const PLACEHOLDER = `${ROOT} > [data-ts-part="placeholder"]`
const SKELETON = `${PLACEHOLDER} > [data-ts-part="skeletons"] > [data-ts-part="skeleton"]`

const css = `
${ROOT} { position: relative; display: flex; flex-direction: column; min-width: 0; }
${ROOT}[data-linked] { transition: background-color var(--ts-duration-fast) var(--ts-easing-out); }
@media (hover: hover) {
	${ROOT}[data-linked]:hover { background: var(--ts-color-wash); }
}
${ROOT}[data-empty] { border-style: dashed; box-shadow: none; }
${ROOT} > [data-ts-part="link"] { position: absolute; inset: 0; border-radius: inherit; outline: none; }
${ROOT} > [data-ts-part="link"]:focus-visible { box-shadow: 0 0 0 2px var(--ts-color-focus-ring); }
${LABEL} { display: inline-flex; min-width: 0; }
${ROOT}[data-linked] > [data-ts-part="label"] { position: relative; z-index: 10; align-self: flex-start; }
${LABEL}:has(> [data-ts-part="term"]) { position: relative; }
${TERM} {
	min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left;
	padding: 0; border: 0; background: none; font: inherit; color: inherit; cursor: help; outline: none;
}
${TERM}:is(:hover, :focus-visible) { color: var(--ts-color-fg); }
${DEFINITION} {
	position: absolute; top: 100%; left: 0; z-index: 20; width: calc(var(--ts-space-16) * 4);
	margin-top: var(--ts-space-2); pointer-events: none; visibility: hidden; opacity: 0;
	transition: opacity var(--ts-duration-fast) var(--ts-easing-out);
}
${LABEL}:is(:hover, :focus-within) > [data-ts-part="definition"] { visibility: visible; opacity: 1; }
@media (width < 48rem) {
	/* A phone: out of the layout until the label is tapped, then a card above the tab bar. */
	${DEFINITION} {
		display: none; position: fixed; inset-inline: var(--ts-space-4); top: auto; width: auto; margin-top: 0;
		bottom: calc(env(safe-area-inset-bottom) + var(--ts-space-16) + var(--ts-space-2));
	}
	${LABEL}:is(:hover, :focus-within) > [data-ts-part="definition"] { display: block; }
}
${ROW} {
	display: flex; flex-wrap: wrap; align-items: flex-end; min-width: 0;
	column-gap: var(--ts-space-4); row-gap: var(--ts-space-1-5);
}
/* A narrow tile wraps the detail under the value; the value keeps its width and the chart gives way. */
${FIGURE} {
	display: flex; flex-wrap: wrap; align-items: baseline; flex: none; min-width: 0; max-width: 100%;
	column-gap: var(--ts-space-2);
}
${FIGURE} > [data-ts-part="value"] { flex: none; }
${ROOT}[data-empty] > [data-ts-part="row"] > [data-ts-part="figure"] > [data-ts-part="value"] { color: var(--ts-color-muted-fg); }
${FIGURE} > [data-ts-part="detail"]:empty { display: none; }
${ROW} > [data-ts-slot="chart"] { display: flex; flex: 1 1 0; justify-content: flex-end; min-width: 0; }
${ROW} > [data-ts-slot="chart"] > * { min-width: 0; flex-shrink: 1; }
${ROW} > [data-ts-slot="action"] { flex: 1 0 100%; position: relative; z-index: 10; }
${FOOTER} { margin: 0; min-width: 0; }
${FOOTER}:not(:has(> :not(:empty))) { display: none; }
${FOOTER} > [data-ts-part="delta"] > svg { display: block; width: var(--ts-space-3-5); height: var(--ts-space-3-5); }
/* One arrow glyph: a fall is the rise turned over. */
${ROOT}[data-trend="down"] > [data-ts-part="footer"] > [data-ts-part="delta"] > svg { rotate: 180deg; }
${FOOTER} > :is([data-ts-part="delta"], [data-ts-part="comparison"]):empty { display: none; }
${ROOT}:is([data-empty], [data-loading]) > [data-ts-part="footer"],
${ROOT}:is([data-empty], [data-loading]) > [data-ts-part="row"] > :is([data-ts-part="figure"] > [data-ts-part="detail"], [data-ts-slot="chart"]) { display: none; }
${ROOT}:not([data-empty]) > [data-ts-part="row"] > [data-ts-slot="action"] { display: none; }
${ROOT}[data-loading] > [data-ts-part="row"] { display: none; }
${PLACEHOLDER} { display: contents; }
${ROOT}:not([data-loading]) > [data-ts-part="placeholder"] { display: none; }
${PLACEHOLDER} > [data-ts-part="skeletons"] {
	display: flex; align-items: flex-end; justify-content: space-between; column-gap: var(--ts-space-4);
}
${SKELETON}, ${PLACEHOLDER} > [data-ts-part="skeletonLine"] { display: block; height: var(--ts-space-4); }
${SKELETON}[data-block="value"] { height: var(--ts-space-8); width: var(--ts-space-24); }
${SKELETON}[data-block="trend"] { width: var(--ts-space-20); border-radius: var(--ts-radius-sm); }
/* The line stands in for the footer's 20px row, so the tile keeps its height when it loads. */
${PLACEHOLDER} > [data-ts-part="skeletonLine"] { width: calc(var(--ts-space-12) * 3); margin-block: var(--ts-space-0-5); }
${ROOT} > [data-ts-part="loadingText"] {
	position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;
}
`

/** The trends that draw the delta's arrow (`down` turns it over in CSS); `none` has none (today's flat delta). */
const arrowed: ReadonlySet<string> = new Set(["up", "down"])

/** The value line's dash, today's empty tile and a tile with no value yet. */
const DASH = String.fromCharCode(0x2014)

export const primitive = definePrimitive("statTile", ({ document, tag, outer }) => {
	ensureSheet(document, "statTile", css)
	const node = outer("div")
	const id = uniqueId("stat")
	const link = part(document, "a", "link")
	const label = part(document, "span", "label")
	const term = part(document, "button", "term")
	term.setAttribute("type", "button")
	term.setAttribute("aria-describedby", `${id}-definition`)
	// An inner control: the host keeps its click from raising the tile's `press` (`host.ts`).
	term.dataset.tsInner = ""
	const definition = part(document, "span", "definition")
	definition.id = `${id}-definition`
	definition.setAttribute("role", "tooltip")

	// The value's row: the `chart` and `action` slots land here, the renderer's children.
	const row = part(document, "div", "row")
	const figure = part(document, "div", "figure")
	const value = part(document, "span", "value")
	const detail = part(document, "span", "detail")
	figure.append(value, detail)
	row.append(figure)

	const footer = part(document, "p", "footer")
	const delta = part(document, "span", "delta")
	const comparison = part(document, "span", "comparison")
	footer.append(delta, comparison)

	const placeholder = part(document, "div", "placeholder")
	placeholder.setAttribute("aria-hidden", "true")
	const placeholderOf = (name: string, partName = "skeleton") => {
		const skeleton = part(document, "span", partName)
		skeleton.dataset.block = name
		return skeleton
	}
	const skeletons = part(document, "div", "skeletons")
	const blocks = [
		placeholderOf("value"),
		placeholderOf("trend"),
		placeholderOf("line", "skeletonLine"),
	] as const
	skeletons.append(blocks[0], blocks[1])
	placeholder.append(skeletons, blocks[2])
	const loadingText = part(document, "span", "loadingText")
	node.append(label, row, footer, placeholder)

	let labelText = ""
	let definitionText = ""
	let valueText = ""
	let deltaText = ""
	let trend = "none"
	let href: string | undefined
	let loading = false

	const drawLabel = () => {
		if (definitionText === "") {
			label.replaceChildren(labelText)
			return
		}
		term.textContent = labelText
		definition.textContent = definitionText
		label.replaceChildren(term, definition)
	}
	const drawValue = () => {
		const empty = valueText === "" && !loading
		flag(node, "empty", empty)
		value.textContent = valueText === "" ? DASH : valueText
	}
	const drawDelta = () => {
		delta.innerHTML = deltaText === "" || !arrowed.has(trend) ? "" : svg("arrow-up")
		if (deltaText !== "") delta.append(deltaText)
	}
	const drawLink = () => {
		flag(node, "linked", href !== undefined)
		if (href === undefined) {
			link.remove()
			return
		}
		link.setAttribute("href", href)
		link.setAttribute("aria-label", `${labelText}: details`)
		if (link.parentNode !== node) node.prepend(link)
	}
	const drawLoading = () => {
		flag(node, "loading", loading)
		if (loading) {
			node.setAttribute("aria-busy", "true")
			loadingText.textContent = "Loading"
			placeholder.after(loadingText)
		} else {
			node.removeAttribute("aria-busy")
			loadingText.remove()
		}
		for (const skeleton of blocks) loop(skeleton, loading)
		drawValue()
	}

	const primitive: Primitive = {
		tag,
		outer: node,
		content: row,
		set: (name, next) => {
			if (name === "label") {
				labelText = textOf(next)
				drawLabel()
				drawLink()
			} else if (name === "definition") {
				definitionText = textOf(next)
				drawLabel()
			} else if (name === "value") {
				valueText = textOf(next)
				drawValue()
			} else if (name === "detail") detail.textContent = textOf(next)
			else if (name === "delta") {
				deltaText = textOf(next)
				drawDelta()
			} else if (name === "trend") {
				trend = typeof next === "string" ? next : "none"
				option(node, "trend", next)
				drawDelta()
			} else if (name === "deltaTone") option(node, "delta-tone", next)
			else if (name === "comparison") comparison.textContent = textOf(next)
			else if (name === "href") {
				href = typeof next === "string" && next !== "" ? next : undefined
				drawLink()
			} else if (name === "loading") {
				loading = next === true
				drawLoading()
			}
		},
		events: undefined,
	}
	drawValue()
	return primitive
})
