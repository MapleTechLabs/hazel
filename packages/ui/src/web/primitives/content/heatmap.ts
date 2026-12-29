// `ts:heatmap`: today's year calendar (`customers/charts/calendar-heatmap.ts`): a square per day shaded by
// level, month and weekday labels, the hovered or selected day's tooltip, one tab stop the arrow keys step,
// and a legend.
import type { HeatmapDay } from "../../../vocabulary/content.ts"
import { definePrimitive, part, type Primitive } from "../define.ts"
import { drawnList } from "../drawn-list.ts"
import { ensureSheet, fire, textOf } from "../list/runtime.ts"
import { registerScroller } from "@mapletechlabs/tessera/web/scroll"
import { toneOf } from "./chart/styles.ts"
import {
	type CalendarLayout,
	calendarLayout,
	formatDayLong,
	stepDay,
	tooltipAnchor,
} from "./heatmap/layout.ts"

const ROOT = '[data-ts="heatmap"]'
const level = (alpha: number) => `color-mix(in oklab, ${toneOf("series-1")} ${alpha}%, transparent)`

/**
 * What the recipe cannot say: positions in the calendar's own space (percent of its box), the level
 * fills (an empty day in `wash-strong`, which `muted` is too close to a dark page for, and mixes of
 * `chart-series-1`, strong enough that the first level still reads in dark), the phone's
 * scrolling year (`min-w-160` below `sm`, opened on the latest weeks by `rtl`), the width a short
 * range keeps (`--ts-heatmap-span`, its share of a year's), the focus ring and the tooltip's placement.
 */
const css = `
${ROOT} { display: flex; flex-direction: column; gap: var(--ts-space-4); min-width: 0; }
${ROOT} > [data-ts-part="scroller"] { min-width: 0; }
/* A short range keeps a year's cell size: it starts at the left (the scroller is \`rtl\`), the legend under its end. */
${ROOT} [data-ts-part="grid"] {
	position: relative; outline: none; border-radius: var(--ts-radius-md);
	max-width: calc(100% * var(--ts-heatmap-span, 1)); margin-inline-end: auto;
}
${ROOT} [data-ts-part="grid"]:focus-visible { box-shadow: 0 0 0 2px var(--ts-color-focus-ring); }
@media (width < 48rem) {
	${ROOT} > [data-ts-part="scroller"] { overflow-x: auto; }
	${ROOT} [data-ts-part="grid"] { min-width: calc(var(--ts-space-16) * 10 * var(--ts-heatmap-span, 1)); }
}
${ROOT} :is([data-ts-part="days"], [data-ts-part="months"], [data-ts-part="weekdays"]) { position: absolute; inset: 0; }
${ROOT} :is([data-ts-part="months"], [data-ts-part="weekdays"]) { pointer-events: none; }
${ROOT} [data-ts-part="day"] { position: absolute; border-radius: 20%; background: var(--ts-color-wash-strong); }
${ROOT} [data-ts-part="day"][data-level="1"] { background: ${level(45)}; }
${ROOT} [data-ts-part="day"][data-level="2"] { background: ${level(65)}; }
${ROOT} [data-ts-part="day"][data-level="3"] { background: ${level(82)}; }
${ROOT} [data-ts-part="day"][data-level="4"] { background: ${level(100)}; }
${ROOT} [data-ts-part="day"][data-active] {
	box-shadow: 0 0 0 0.5px color-mix(in oklab, var(--ts-color-fg) 70%, transparent),
		inset 0 0 0 0.5px color-mix(in oklab, var(--ts-color-fg) 70%, transparent);
}
${ROOT} :is([data-ts-part="month"], [data-ts-part="weekday"]) { position: absolute; white-space: nowrap; }
${ROOT} [data-ts-part="weekday"] { left: 0; translate: 0 -50%; }
${ROOT} [data-ts-part="month"] { top: 0; }
${ROOT} [data-ts-part="tooltip"] { position: absolute; z-index: 10; pointer-events: none; white-space: nowrap; }
${ROOT} [data-ts-part="tooltip"][hidden] { display: none; }
${ROOT} [data-ts-part="legend"] {
	align-self: flex-start; justify-content: flex-end;
	width: calc(100% * var(--ts-heatmap-span, 1)); min-width: max-content; max-width: 100%;
}
${ROOT} [data-ts-part="legendLabel"]:first-child { margin-inline-end: var(--ts-space-1-5); }
${ROOT} [data-ts-part="legendLabel"]:last-child { margin-inline-start: var(--ts-space-1-5); }
${ROOT} [data-ts-part="swatch"][data-level="0"] { background: var(--ts-color-wash-strong); }
${ROOT} [data-ts-part="swatch"][data-level="1"] { background: ${level(45)}; }
${ROOT} [data-ts-part="swatch"][data-level="2"] { background: ${level(65)}; }
${ROOT} [data-ts-part="swatch"][data-level="3"] { background: ${level(82)}; }
${ROOT} [data-ts-part="swatch"][data-level="4"] { background: ${level(100)}; }
${ROOT} [data-ts-part="live"] {
	position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;
}
`

/** Cell size and gap in the calendar's units (today's viewBox), and the room for the labels. */
const CELL = 10
const GAP = 3
const STEP = CELL + GAP
const LEFT = 32
const TOP = 20
/** A year's width (53 week columns): a shorter range takes its share of it, so its cells are no larger. */
const YEAR = LEFT + 53 * STEP - GAP

const WEEKDAYS = [
	[0, "Mon"],
	[2, "Wed"],
	[4, "Fri"],
] as const

const isDay = (value: unknown): value is HeatmapDay =>
	typeof value === "object" &&
	value !== null &&
	"date" in value &&
	typeof value.date === "string" &&
	"level" in value &&
	typeof value.level === "number" &&
	"label" in value &&
	typeof value.label === "string"

export const primitive = definePrimitive("heatmap", ({ document, tag, outer }) => {
	ensureSheet(document, "heatmap", css)
	const node = outer("div")
	// Below `sm` the year scrolls; `rtl` opens it on the latest weeks.
	const scroller = part(document, "div", "scroller")
	scroller.dir = "rtl"
	const grid = part(document, "div", "grid")
	grid.dir = "ltr"
	grid.tabIndex = 0
	grid.setAttribute("role", "group")
	const live = part(document, "span", "live")
	live.setAttribute("aria-live", "polite")
	const days = part(document, "div", "days")
	days.setAttribute("aria-hidden", "true")
	const months = part(document, "div", "months")
	months.setAttribute("aria-hidden", "true")
	const weekdays = part(document, "div", "weekdays")
	weekdays.setAttribute("aria-hidden", "true")
	const tooltip = part(document, "div", "tooltip")
	tooltip.setAttribute("role", "presentation")
	tooltip.hidden = true
	const tooltipValue = part(document, "span", "tooltipValue")
	const tooltipDate = part(document, "span", "tooltipDate")
	tooltip.append(tooltipValue, tooltipDate)
	grid.append(live, days, months, weekdays, tooltip)
	scroller.append(grid)

	const legend = part(document, "div", "legend")
	legend.setAttribute("aria-hidden", "true")
	const legendLabel = (text: string) => {
		const label = part(document, "span", "legendLabel")
		label.textContent = text
		return label
	}
	legend.append(
		legendLabel("Less"),
		...[0, 1, 2, 3, 4].map((step) => {
			const swatch = part(document, "span", "swatch")
			swatch.dataset.level = String(step)
			return swatch
		}),
		legendLabel("More"),
	)
	node.append(scroller, legend)

	let label = ""
	let plan: CalendarLayout = calendarLayout([])
	const drawnDays = drawnList()
	let cells: ReadonlyArray<HTMLElement> = []
	let selected: string | undefined
	let hovered: number | null = null
	let cursor: number | null = null

	const width = () => LEFT + plan.weeks * STEP - GAP
	/** The calendar's share of a year's width: under 1 for a short range, which is drawn that much narrower. */
	const span = () => Math.min(1, width() / YEAR)
	const height = TOP + 7 * STEP - GAP
	const selectedIndex = () => {
		const index = plan.cells.findIndex((cell) => cell.day.date === selected)
		return index < 0 ? null : index
	}
	const active = () => hovered ?? cursor ?? selectedIndex()

	const drawActive = () => {
		const index = active()
		for (const [at, cell] of cells.entries()) {
			if (at === index) cell.dataset.active = ""
			else delete cell.dataset.active
		}
		const cell = index === null ? undefined : plan.cells[index]
		if (cell === undefined) {
			tooltip.hidden = true
			live.textContent = ""
			return
		}
		tooltipValue.textContent = cell.day.label
		tooltipDate.textContent = ` · ${formatDayLong(cell.day.date)}`
		live.textContent = `${cell.day.label}, ${formatDayLong(cell.day.date)}`
		tooltip.hidden = false
		place()
	}

	/**
	 * Puts the tooltip at the active day: under the top rows rather than over the month labels, and
	 * inside the scroller's box, which is the column at a desk and the visible weeks of a phone's
	 * scrolled year. Read from the boxes, so it is right for a year, a short range and a scrolled one.
	 */
	const place = () => {
		const index = active()
		const cell = index === null ? undefined : plan.cells[index]
		const day = index === null ? undefined : cells[index]
		if (cell === undefined || day === undefined || tooltip.hidden) return
		const box = day.getBoundingClientRect()
		const bounds = scroller.getBoundingClientRect()
		const centre = box.left + box.width / 2
		const anchor = tooltipAnchor(centre, bounds.left, bounds.right, tooltip.getBoundingClientRect().width)
		// Anchored by an edge, it reaches a little past the day, but never past the scroller's edge.
		const reach = (room: number) => `min(var(--ts-space-3), ${Math.max(0, Math.floor(room))}px)`
		const across =
			anchor === "end"
				? `calc(-100% + ${reach(bounds.right - centre)})`
				: anchor === "start"
					? `calc(-1 * ${reach(centre - bounds.left)})`
					: "-50%"
		const below = cell.weekday < 3
		tooltip.style.left = `${((LEFT + cell.week * STEP + CELL / 2) / width()) * 100}%`
		tooltip.style.translate = `${across} ${below ? "0" : "-100%"}`
		tooltip.style.top = below
			? `calc(${((TOP + (cell.weekday + 1) * STEP) / height) * 100}% + var(--ts-space-1))`
			: `calc(${((TOP + cell.weekday * STEP) / height) * 100}% - var(--ts-space-1-5))`
	}

	const percent = (value: number, of: number) => `${(value / of) * 100}%`

	const draw = () => {
		const w = width()
		grid.style.aspectRatio = plan.weeks === 0 ? "" : `${w} / ${height}`
		if (plan.weeks === 0 || span() === 1) node.style.removeProperty("--ts-heatmap-span")
		else node.style.setProperty("--ts-heatmap-span", String(span()))
		grid.setAttribute(
			"aria-label",
			label === ""
				? "Use the arrow keys to read each day."
				: `${label}. Use the arrow keys to read each day.`,
		)
		cells = plan.cells.map((cell) => {
			const day = part(document, "span", "day")
			day.dataset.level = String(cell.day.level)
			// What `scrollTo({key})` finds (`list/scroll.ts`): the day's date.
			day.dataset.tsKey = cell.day.date
			day.style.left = percent(LEFT + cell.week * STEP, w)
			day.style.top = percent(TOP + cell.weekday * STEP, height)
			day.style.width = percent(CELL, w)
			day.style.height = percent(CELL, height)
			day.addEventListener("pointerenter", () => {
				hovered = cell.index
				drawActive()
			})
			return day
		})
		days.replaceChildren(...cells)
		months.replaceChildren(
			...plan.months.map((month) => {
				const text = part(document, "span", "month")
				text.style.left = percent(LEFT + month.week * STEP, w)
				text.textContent = month.label
				return text
			}),
		)
		weekdays.replaceChildren(
			...(plan.weeks === 0
				? []
				: WEEKDAYS.map(([weekday, name]) => {
						const text = part(document, "span", "weekday")
						text.style.top = percent(TOP + weekday * STEP + CELL / 2, height)
						text.textContent = name
						return text
					})),
		)
		if (hovered !== null && hovered >= plan.cells.length) hovered = null
		if (cursor !== null && cursor >= plan.cells.length) cursor = null
		drawActive()
	}

	const choose = (index: number) => {
		const cell = plan.cells[index]
		if (cell !== undefined) fire(primitive, "select", { date: cell.day.date })
	}

	grid.addEventListener("pointerleave", () => {
		hovered = null
		drawActive()
	})
	days.addEventListener("click", (event) => {
		const index = cells.findIndex((cell) => cell === event.target)
		if (index < 0) return
		cursor = index
		drawActive()
		choose(index)
	})
	grid.addEventListener("focus", () => {
		cursor = selectedIndex() ?? (plan.cells.length === 0 ? null : plan.cells.length - 1)
		drawActive()
	})
	grid.addEventListener("blur", () => {
		cursor = null
		drawActive()
	})
	grid.addEventListener("keydown", (event) => {
		const next = stepDay(event.key, cursor ?? selectedIndex(), plan.cells.length)
		if (next === undefined) return
		event.preventDefault()
		cursor = next
		hovered = null
		drawActive()
		if (next !== null) {
			cells[next]?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
			choose(next)
		}
	})

	// The boxes `place` reads change when the column does (its first layout too) and as a phone's year scrolls.
	const view = document.defaultView
	if (view?.ResizeObserver !== undefined) new view.ResizeObserver(place).observe(scroller)
	scroller.addEventListener("scroll", place, { passive: true })

	registerScroller(node, {
		toEdge: (edge) => {
			const end = scroller.scrollWidth - scroller.clientWidth
			// `rtl`: the latest weeks are at scroll 0 in Chrome and Safari, the oldest at minus the width.
			scroller.scrollTo({ left: edge === "end" ? 0 : -end })
		},
		rows: () => cells,
		viewport: () => scroller,
	})

	const primitive: Primitive = {
		tag,
		outer: node,
		content: node,
		set: (name, value) => {
			if (name === "label") label = textOf(value)
			else if (name === "days") {
				if (drawnDays.same(value)) return
				const days = drawnDays.take(value)
				plan = calendarLayout(Array.isArray(days) ? days.filter(isDay) : [])
			} else if (name === "selected") {
				selected = typeof value === "string" && value !== "" ? value : undefined
				drawActive()
				return
			} else return
			draw()
		},
		events: undefined,
	}
	draw()
	return primitive
})
