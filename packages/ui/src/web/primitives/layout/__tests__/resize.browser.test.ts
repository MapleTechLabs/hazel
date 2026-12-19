import { afterEach, beforeAll, expect, it } from "vitest"
import { create, type Primitive } from "../../../primitives.ts"

beforeAll(async () => {
	await import("../../../../style/generated/tokens.css")
})
afterEach(() => document.body.replaceChildren())

const frames = async () => {
	for (let i = 0; i < 5; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
}

const resize = async (run: () => Promise<void>) => {
	const errors: string[] = []
	const observe = (event: ErrorEvent) => errors.push(event.message)
	window.addEventListener("error", observe, true)
	try {
		await run()
		expect(errors).toEqual([])
	} finally {
		window.removeEventListener("error", observe, true)
	}
}

it("reserves the new overlay height in an auto-sized list without resize feedback", async () => {
	const list = create(document, "ts:list") as Primitive
	const slot = create(document, "ts:slot") as Primitive
	slot.set("name", "overlay")
	const bar = document.createElement("button")
	bar.style.height = "24px"
	slot.content.append(bar)
	const row = document.createElement("div")
	row.textContent = "First row"
	row.dataset.ts = "row"
	list.content.append(slot.outer, row)
	document.body.append(list.outer)
	try {
		await frames()
		await resize(async () => {
			for (const height of [64, 32]) {
				bar.style.height = height + "px"
				await frames()
				expect(bar.getBoundingClientRect().height).toBe(height)
				// The list keeps its 8px block padding below the overlay at both heights.
				expect(row.getBoundingClientRect().top - bar.getBoundingClientRect().bottom).toBe(8)
			}
		})
	} finally {
		list.dispose?.()
	}
})

it("fits call tiles after a collapsed pane reopens without resize feedback", async () => {
	const stage = create(document, "ts:callStage") as Primitive
	const tiles = create(document, "ts:slot") as Primitive
	tiles.set("name", "tiles")
	for (let i = 0; i < 4; i++) {
		const tile = document.createElement("div")
		tile.dataset.ts = "callTile"
		tiles.content.append(tile)
	}
	const pane = document.createElement("div")
	pane.style.width = "820px"
	stage.content.append(tiles.outer)
	pane.append(stage.outer)
	document.body.append(pane)
	try {
		await frames()
		await resize(async () => {
			const tile = tiles.content.firstElementChild!
			const original = tile.getBoundingClientRect()
			pane.style.width = "402px"
			await frames()
			expect(tile.getBoundingClientRect().width).toBeLessThan(original.width)
			pane.style.width = "1px"
			await frames()
			expect(tiles.outer.style.getPropertyValue("--ts-call-tile-width")).toBe("")
			expect(tiles.outer.style.getPropertyValue("--ts-call-tile-height")).toBe("")
			pane.style.width = "820px"
			await frames()
			const box = tiles.outer.getBoundingClientRect()
			const restored = tile.getBoundingClientRect()
			expect(restored.width).toBe(original.width)
			expect(restored.height).toBe(original.height)
			expect(restored.width).toBeGreaterThan(144)
			expect(restored.right).toBeLessThanOrEqual(box.right)
			expect(restored.height).toBeGreaterThan(0)
		})
	} finally {
		stage.dispose?.()
	}
})
