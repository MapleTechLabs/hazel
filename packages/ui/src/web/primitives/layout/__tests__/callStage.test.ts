// @vitest-environment happy-dom
/** Lane A1's call stage: how big a gallery's tiles are for the room there is. */
import { describe, expect, it } from "vitest"
import { create, type Primitive } from "../../../primitives.ts"
import { fitTiles, MAX_TILE_WIDTH, MIN_TILE_WIDTH } from "../callStage.ts"

const GAP = 12

describe("fitTiles", () => {
	it("has nothing to say without tiles or without room", () => {
		expect(fitTiles(0, 800, 600, GAP)).toBeNull()
		expect(fitTiles(3, 0, 600, GAP)).toBeNull()
		expect(fitTiles(3, 800, 0, GAP)).toBeNull()
	})

	it("gives one person a tile that fits the room, and no wider than a tile should be", () => {
		expect(fitTiles(1, 852, 560, GAP)).toEqual({ columns: 1, width: 852, height: 560, crowded: false })
		expect(fitTiles(1, 2400, 1300, GAP)?.width).toBe(MAX_TILE_WIDTH)
	})

	it("puts two people side by side in a wide room, and one over the other in an upright one", () => {
		expect(fitTiles(2, 852, 560, GAP)?.columns).toBe(2)
		expect(fitTiles(2, 366, 620, GAP)?.columns).toBe(1)
	})

	it("picks the columns that make the tiles largest (the wider layout on a near tie), and they all fit", () => {
		for (const [count, width, height] of [
			[3, 852, 560],
			[4, 852, 560],
			[6, 852, 560],
			[8, 852, 560],
			[9, 1400, 800],
			[5, 366, 620],
		] as const) {
			const fit = fitTiles(count, width, height, GAP)
			if (fit === null) throw new Error("no fit")
			const rows = Math.ceil(count / fit.columns)
			expect(fit.crowded).toBe(false)
			expect(fit.columns * fit.width + (fit.columns - 1) * GAP).toBeLessThanOrEqual(width)
			expect(rows * fit.height + (rows - 1) * GAP).toBeLessThanOrEqual(height)
		}
		expect(fitTiles(3, 852, 560, GAP)?.columns).toBe(2)
		expect(fitTiles(4, 852, 560, GAP)?.columns).toBe(2)
		expect(fitTiles(6, 852, 560, GAP)?.columns).toBe(3)
		expect(fitTiles(8, 852, 560, GAP)?.columns).toBe(3)
	})

	it("never draws a tile wider than 16:9 lets its cell be, nor taller than 4:3 in a wide room", () => {
		const fit = fitTiles(2, 1200, 900, GAP)
		if (fit === null) throw new Error("no fit")
		expect(fit.height).toBeLessThanOrEqual(Math.ceil(fit.width * 0.75))
		expect(fit.height).toBeGreaterThanOrEqual(Math.floor((fit.width * 9) / 16))
	})

	it("keeps a crowd's tiles at a readable width and says the stage scrolls", () => {
		const fit = fitTiles(40, 852, 560, GAP)
		expect(fit?.crowded).toBe(true)
		expect(fit?.width).toBeGreaterThanOrEqual(MIN_TILE_WIDTH)
		expect(fit?.columns).toBe(5)
		expect(fit?.height).toBe(Math.floor(((fit?.width ?? 0) * 9) / 16))
	})
})

describe("hz:callStage", () => {
	const mount = () => {
		const primitive = create(document, "hz:callStage") as Primitive
		document.body.append(primitive.outer)
		return primitive
	}

	it("is a region named by its label, in the layout it is given", () => {
		const { outer, set } = mount()
		expect(outer.tagName).toBe("SECTION")
		set("label", "Call in general")
		expect(outer.getAttribute("aria-label")).toBe("Call in general")
		set("layout", "spotlight")
		expect(outer.getAttribute("data-layout")).toBe("spotlight")
		set("label", null)
		expect(outer.hasAttribute("aria-label")).toBe(false)
	})
})
