/**
 * Layout in Chromium that happy-dom cannot measure: a short heatmap keeps a year's cell size, a chart's
 * end label gives way before its number, and a stat tile keeps its height when it loads and turns its
 * arrow over for a fall.
 * Runs in Vitest's browser mode only; `vitest run` under Node skips it.
 */
import { Effect, Scope } from "effect"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import type { HeatmapDay } from "../../../../vocabulary/content.ts"
import type { Plain, Primitive } from "../../define.ts"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

let create: typeof import("../../../primitives.ts").create
let iconsScope: Scope.Closeable | undefined

beforeAll(async () => {
	if (!inBrowser) return
	// A desk's width: below 48rem the year scrolls, below 48rem a chart has no end labels.
	const { page } = await import("vitest/browser")
	await page.viewport(1100, 800)
	await import("../../../../style/generated/tokens.css")
	const primitives = await import("../../../primitives.ts")
	create = primitives.create
	const { bindWebIcons, makeWebIcons } = await import("@mapletechlabs/tessera/ui/web/icons")
	const { iconSvgs } = await import("../../../icons.generated.ts")
	iconsScope = Scope.makeUnsafe()
	Effect.runSync(Scope.provide(iconsScope)(bindWebIcons(makeWebIcons(iconSvgs), document)))
})

afterAll(async () => {
	if (iconsScope) await Effect.runPromise(Scope.close(iconsScope, undefined as never))
})

afterEach(() => {
	if (inBrowser) document.body.replaceChildren()
})

/** `tag` with `props`, in a column `width` px wide. */
const mount = (tag: string, props: Readonly<Record<string, Plain>>, width = 900) => {
	const primitive = create(document, `ts:${tag}`) as Primitive
	for (const [name, value] of Object.entries(props)) primitive.set(name, value)
	const frame = document.createElement("div")
	frame.style.width = `${width}px`
	frame.append(primitive.outer)
	document.body.append(frame)
	return { node: primitive.outer, set: primitive.set, frame }
}

const part = (node: Element, name: string) => node.querySelector<HTMLElement>(`[data-ts-part=${name}]`)!
const box = (node: Element) => node.getBoundingClientRect()

const daysFrom = (start: string, count: number): ReadonlyArray<HeatmapDay> =>
	Array.from({ length: count }, (_, index) => ({
		date: new Date(Date.parse(`${start}T00:00:00Z`) + index * 86_400_000).toISOString().slice(0, 10),
		level: (index % 5) as HeatmapDay["level"],
		label: `${index} events`,
	}))

describe.runIf(inBrowser)("heatmap width", () => {
	it("fills its column for a year, and draws 26 days at the same cell size from the left", () => {
		const year = mount("heatmap", { days: daysFrom("2025-11-30", 365) })
		expect(box(part(year.node, "grid")).width).toBeCloseTo(900, 0)
		const cell = box(part(year.node, "day")).width

		const short = mount("heatmap", { days: daysFrom("2026-11-02", 26) })
		const grid = box(part(short.node, "grid"))
		expect(box(part(short.node, "day")).width).toBeCloseTo(cell, 1)
		expect(grid.left).toBeCloseTo(box(short.frame).left, 0)
		expect(grid.width).toBeLessThan(120)
		// The legend sits under the short calendar, not across the column.
		expect(box(part(short.node, "legend")).left).toBeCloseTo(grid.left, 0)
	})
})

describe.runIf(inBrowser)("heatmap tooltip", () => {
	const hover = (node: Element, date: string) => {
		const day = node.querySelector<HTMLElement>(`[data-ts-part=day][data-ts-key="${date}"]`)!
		day.dispatchEvent(new PointerEvent("pointerenter"))
		return { day: box(day), tooltip: box(part(node, "tooltip")) }
	}
	/** Inside the scroller's box, sideways. */
	const inside = (node: Element, tooltip: DOMRect) => {
		const bounds = box(part(node, "scroller"))
		expect(tooltip.left).toBeGreaterThanOrEqual(bounds.left - 0.5)
		expect(tooltip.right).toBeLessThanOrEqual(bounds.right + 0.5)
	}

	it("stays in the column at both ends of a year, and centres on a short range's last week", () => {
		const year = mount("heatmap", { days: daysFrom("2025-11-30", 365) })
		inside(year.node, hover(year.node, "2025-12-03").tooltip)
		inside(year.node, hover(year.node, "2026-11-28").tooltip)

		// A short range has the column's free room after it: its last week's tooltip is centred.
		const short = mount("heatmap", { days: daysFrom("2026-08-03", 120) })
		const last = hover(short.node, "2026-11-28")
		expect((last.tooltip.left + last.tooltip.right) / 2).toBeCloseTo(
			(last.day.left + last.day.right) / 2,
			0,
		)
	})

	it("stays in a phone's scroller for a range of months, at its latest weeks and scrolled back", async () => {
		const { page } = await import("vitest/browser")
		await page.viewport(390, 800)
		try {
			// Six months nearly fill the phone: no free room after the last week, whatever its share of a year.
			const half = mount("heatmap", { days: daysFrom("2026-06-01", 181) }, 358)
			inside(half.node, hover(half.node, "2026-11-28").tooltip)
			inside(half.node, hover(half.node, "2026-06-03").tooltip)

			// Eight months: the grid is wider than the phone and opens on its latest weeks.
			const { node } = mount("heatmap", { days: daysFrom("2026-04-01", 242) }, 358)
			const scroller = part(node, "scroller")
			expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth)
			inside(node, hover(node, "2026-11-28").tooltip)
			scroller.scrollTo({ left: scroller.clientWidth - scroller.scrollWidth })
			inside(node, hover(node, "2026-04-03").tooltip)
		} finally {
			await page.viewport(1100, 800)
		}
	})
})

describe.runIf(inBrowser)("chart end labels", () => {
	it("truncates a long name inside the end column and keeps its number whole", () => {
		const { node } = mount("chart", {
			label: "Users",
			series: [
				{
					key: "a",
					label: "Weekly active users in the workspace",
					tone: "series1",
					values: [1200, 1300, 1482],
				},
			],
			labels: ["Oct 1", "Oct 2", "Oct 3"],
		})
		const axis = box(node.querySelector("[data-axis=end]")!)
		const name = part(node, "tickLabel")
		const value = part(node, "tickValue")
		expect(name.scrollWidth).toBeGreaterThan(name.clientWidth)
		expect(getComputedStyle(name).textOverflow).toBe("ellipsis")
		expect(value.scrollWidth).toBeLessThanOrEqual(value.clientWidth)
		expect(box(value).right).toBeLessThanOrEqual(axis.right + 0.5)
	})

	it("keeps the top y tick inside a chart with no legend", () => {
		const { node } = mount("chart", {
			label: "Users",
			series: [{ key: "a", label: "Users", tone: "series1", values: [1, 2, 3] }],
			labels: ["a", "b", "c"],
		})
		const ticks = [...node.querySelectorAll("[data-axis=y] > [data-ts-part=tick]")]
		const top = Math.min(...ticks.map((tick) => box(tick).top))
		expect(top).toBeGreaterThanOrEqual(box(node).top - 0.5)
	})
})

describe.runIf(inBrowser)("statTile", () => {
	it("is as tall loading as loaded", () => {
		const { node, set } = mount(
			"statTile",
			{ label: "MRR", value: "$48.2k", delta: "4.1%", trend: "up", comparison: "vs previous 30 days" },
			280,
		)
		const loaded = box(node).height
		set("loading", true)
		expect(box(node).height).toBeCloseTo(loaded, 0)
	})

	it("turns the arrow over for a falling delta", () => {
		const { node } = mount("statTile", { label: "MRR", value: "$1", delta: "2%", trend: "down" }, 280)
		const arrow = part(node, "delta").querySelector("svg")!
		expect(arrow.querySelector("path")).not.toBeNull()
		expect(getComputedStyle(arrow).rotate).toBe("180deg")
	})
})

describe.runIf(inBrowser)("badge appearance", () => {
	it("draws an outline without a fill, unlike the default", () => {
		const fill = (props: Readonly<Record<string, Plain>>) =>
			getComputedStyle(mount("badge", { label: "Beta", ...props }).node).backgroundColor
		expect(fill({ appearance: "outline" })).toBe("rgba(0, 0, 0, 0)")
		expect(fill({})).not.toBe("rgba(0, 0, 0, 0)")
	})

	it("draws a large outline as a bordered box", () => {
		const { node } = mount("badge", { label: "Hazel", appearance: "outline", size: "large" })
		expect(getComputedStyle(node).borderTopWidth).toBe("1px")
		expect(getComputedStyle(node).boxShadow).toBe("none")
	})
})
