/**
 * Phase 5's size-class behaviour in Chromium, at a phone's width and a desk's: a button that is its
 * icon alone on a phone, text and buttons drawn only from the regular size class, a compact-only
 * stack, and a popover that is a bottom sheet on a phone. Runs in Vitest's browser mode only.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import type { Plain } from "./primitives/define.ts"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

let primitives: typeof import("./primitives.ts")
let viewport: (width: number, height: number) => Promise<void>

beforeAll(async () => {
	if (!inBrowser) return
	await import("../style/generated/tokens.css")
	primitives = await import("./primitives.ts")
	const { page } = await import("vitest/browser")
	viewport = (width, height) => page.viewport(width, height)
})

afterEach(() => {
	if (inBrowser) document.body.replaceChildren()
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

const mount = (tag: string, props: Readonly<Record<string, Plain>>, on: ReadonlyArray<string> = []) => {
	const made = primitives.create(document, `hz:${tag}`)!
	const fired: Array<string> = []
	made.events = {
		handlers: Object.fromEntries(on.map((name) => [name, name])),
		dispatch: (event, _handler, payload) => {
			fired.push(`${event} ${JSON.stringify(payload)}`)
			return true
		},
	}
	for (const [name, value] of Object.entries(props)) made.set(name, value)
	document.body.append(made.outer)
	return { ...made, fired }
}

const shown = (element: Element) => getComputedStyle(element).display !== "none"

describe.runIf(inBrowser)("phase 5 size classes", () => {
	it("draws a compactIconOnly button square with its label out of sight on a phone, labelled from regular", async () => {
		await viewport(375, 700)
		const button = mount("button", {
			label: "Export",
			icon: "download",
			variant: "outline",
			compactIconOnly: true,
		})
		await settle()
		const box = button.outer.getBoundingClientRect()
		expect(box.width).toBe(box.height)
		const label = button.outer.querySelector<HTMLElement>("[data-hz-part=label]")!
		expect(label.getBoundingClientRect().width).toBeLessThanOrEqual(1)

		await viewport(1024, 700)
		await settle()
		const wide = button.outer.getBoundingClientRect()
		expect(wide.width).toBeGreaterThan(wide.height)
		expect(label.getBoundingClientRect().width).toBeGreaterThan(20)
	})

	it("hides regularOnly text, badges and buttons on a phone and shows them in their own display from regular", async () => {
		await viewport(375, 700)
		const text = mount("text", { regularOnly: true })
		text.outer.textContent = "Press / to search"
		const kbd = mount("text", { role: "kbd", regularOnly: true })
		kbd.outer.textContent = "K"
		const badge = mount("badge", { label: "Trial", regularOnly: true })
		const button = mount("button", { label: "Share", regularOnly: true })
		const phoneOnly = mount("stack", { compactOnly: true })
		await settle()
		for (const each of [text, kbd, badge, button]) expect(shown(each.outer)).toBe(false)
		expect(shown(phoneOnly.outer)).toBe(true)

		await viewport(1024, 700)
		await settle()
		expect(getComputedStyle(text.outer).display).toBe("inline")
		expect(getComputedStyle(kbd.outer).display).toBe("inline-flex")
		expect(getComputedStyle(badge.outer).display).toBe("inline-flex")
		expect(getComputedStyle(button.outer).display).toBe("inline-flex")
		expect(shown(phoneOnly.outer)).toBe(false)
	})

	it("leaves out a splitView slot that holds only what the size class hides", async () => {
		const split = mount("splitView", {})
		const slot = (name: string, flagName: string) => {
			const made = document.createElement("div")
			made.dataset.hz = "slot"
			made.dataset.hzSlot = name
			const child = mount("stack", { [flagName]: true })
			made.append(child.outer)
			split.content.append(made)
			return made
		}
		const detail = slot("detail", "regularOnly")
		const sidebar = slot("sidebar", "compactOnly")
		await viewport(375, 700)
		await settle()
		expect(shown(detail)).toBe(false)
		expect(shown(sidebar)).toBe(true)
		await viewport(1024, 700)
		await settle()
		expect(shown(detail)).toBe(true)
		expect(shown(sidebar)).toBe(false)
	})

	it("opens a compactSheet popover as a bottom sheet on a phone", async () => {
		await viewport(375, 700)
		const popover = mount("popover", { compactSheet: true, title: "Maya Chen" }, ["dismiss"])
		const anchor = document.createElement("span")
		anchor.dataset.hzSlot = "anchor"
		anchor.append(Object.assign(document.createElement("button"), { textContent: "Maya" }))
		const card = document.createElement("p")
		card.textContent = "Design lead, Berlin"
		popover.content.append(anchor, card)
		popover.set("open", true)
		await settle()
		const panel = popover.outer.querySelector<HTMLElement>("[data-hz-part=panel]")!
		expect(popover.outer.hasAttribute("data-sheet")).toBe(true)
		const box = panel.getBoundingClientRect()
		// 8px from the sides, resting on the bottom edge's 8px.
		expect(Math.round(box.left)).toBe(8)
		expect(Math.round(375 - box.right)).toBe(8)
		expect(Math.round(700 - box.bottom)).toBe(8)
		expect(shown(popover.outer.querySelector("[data-hz-part=sheetHeader]")!)).toBe(true)
		popover.set("open", false)
	})
})
