/**
 * A table row's actions in Chromium, where `:has` and focus are real: they take the place of the row's
 * last cells while the row is focused or current, never of a cell that holds focus, whose controls
 * stay in Tab's reach; and a row at rest keeps its cells whatever the pointer is.
 * Runs in Vitest's browser mode only; `vitest run` under Node skips it.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import type { Plain, Primitive } from "../../define.ts"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

let create: typeof import("../../../primitives.ts").create

beforeAll(async () => {
	if (!inBrowser) return
	await import("../../../../style/generated/tokens.css")
	create = (await import("../../../primitives.ts")).create
})

afterEach(() => {
	if (inBrowser) document.body.replaceChildren()
})

const make = (tag: string, props: Readonly<Record<string, Plain>> = {}) => {
	const made = create(document, `hz:${tag}`) as Primitive
	for (const [name, value] of Object.entries(props)) made.set(name, value)
	return made
}

const columns = [
	{ key: "name", label: "Customer", width: "fill" },
	{ key: "plan", label: "Plan", width: "narrow" },
	{ key: "mrr", label: "MRR", width: "regular" },
]

/** A table of one pressable row: a button in each cell, and an action in the row's `actions` slot. */
const mount = async (props: Readonly<Record<string, Plain>> = {}) => {
	const table = make("table", { label: "Customers", columns, ...props })
	const row = make("tableRow")
	row.events = { handlers: { press: "press" }, dispatch: () => true }
	const actions = make("slot", { name: "actions" })
	const action = document.createElement("button")
	action.textContent = "Open"
	actions.outer.append(action)
	row.content.append(actions.outer)
	const controls = columns.map((column) => {
		const cell = make("tableCell", { column: column.key })
		const control = document.createElement("button")
		control.textContent = column.label
		cell.outer.append(control)
		row.content.append(cell.outer)
		return control
	})
	table.content.append(row.outer)
	const frame = document.createElement("div")
	frame.style.width = "720px"
	frame.append(table.outer)
	document.body.append(frame)
	// The table lays its rows out once it has seen them: their cells' columns, and the tab stop.
	await new Promise((resolve) => requestAnimationFrame(resolve))
	const shown = (node: Element) => {
		const style = getComputedStyle(node)
		return style.visibility === "visible" && style.opacity === "1"
	}
	return {
		row,
		action,
		controls,
		/** Which of the cells' controls show, then whether the action does. */
		state: () => [...controls.map(shown), shown(action)],
	}
}

describe.runIf(inBrowser)("table row actions", () => {
	it("keeps a row at rest whole, and swaps the last cell for the actions on the row's focus or current", async () => {
		const { row, state } = await mount()
		// At rest, on every pointer: no always-on rule hides the last column of a touch table.
		expect(state()).toEqual([true, true, true, false])
		row.outer.focus()
		expect(state()).toEqual([true, true, false, true])
		row.outer.blur()
		row.set("current", true)
		expect(state()).toEqual([true, true, false, true])
	})

	it("leaves a cell that holds focus alone, so Tab reaches its control", async () => {
		const { row, action, controls, state } = await mount()
		const [first, , last] = controls
		last!.focus()
		expect(document.activeElement).toBe(last)
		expect(state()).toEqual([true, true, true, false])
		// Current too: the focused control is never hidden from under the keyboard.
		row.set("current", true)
		expect(document.activeElement).toBe(last)
		expect(state()).toEqual([true, true, true, false])
		row.set("current", false)
		// Focus in a cell the actions do not cover, or in the actions themselves, swaps as the row's does.
		first!.focus()
		expect(state()).toEqual([true, true, false, true])
		action.focus()
		expect(document.activeElement).toBe(action)
		expect(state()).toEqual([true, true, false, true])
		// And from there on to the covered cell's control, which brings its cell back.
		last!.focus()
		expect(document.activeElement).toBe(last)
		expect(state()).toEqual([true, true, true, false])
	})

	it("swaps every cell after the fill column on a `trailing` table, but none that holds focus", async () => {
		const { row, controls, state } = await mount({ rowActions: "trailing" })
		const [first, middle, last] = controls
		expect(state()).toEqual([true, true, true, false])
		row.outer.focus()
		expect(state()).toEqual([true, false, false, true])
		// Tab's path: from the row into a swapped cell, then from that cell to the next.
		for (const control of [middle!, last!]) {
			control.focus()
			expect(document.activeElement).toBe(control)
			expect(state()).toEqual([true, true, true, false])
		}
		first!.focus()
		expect(state()).toEqual([true, false, false, true])
	})
})

describe.runIf(inBrowser)("table column widths", () => {
	it("keeps a badge its own width in a column wider than it, and a short time on one line", async () => {
		// A desk's width: on compact the columns take their content's width.
		const { page } = await import("vitest/browser")
		await page.viewport(1100, 800)
		const table = make("table", {
			label: "Invitations",
			columns: [
				{ key: "email", label: "Email", width: "fill" },
				{ key: "status", label: "Status", width: "regular" },
				{ key: "sent", label: "Sent", width: "regular" },
				{ key: "actions", label: "Actions", width: "wide", align: "end" },
			],
		})
		const row = make("tableRow")
		const cell = (column: string, child: Primitive) => {
			const made = make("tableCell", { column })
			made.content.append(child.outer)
			row.content.append(made.outer)
		}
		const email = make("text")
		email.content.append("teammate@acme.com")
		cell("email", email)
		const badge = make("badge", { label: "Pending", tone: "warning" })
		cell("status", badge)
		const sent = make("text", { role: "label" })
		sent.content.append("Nov 29, 2026")
		cell("sent", sent)
		const action = make("badge", { label: "Revoke" })
		cell("actions", action)
		table.content.append(row.outer)
		const frame = document.createElement("div")
		frame.style.width = "640px"
		frame.append(table.outer)
		document.body.append(frame)
		await new Promise((resolve) => requestAnimationFrame(resolve))
		const statusCell = badge.outer.parentElement!.getBoundingClientRect()
		expect(badge.outer.getBoundingClientRect().width).toBeLessThan(statusCell.width / 1.5)
		// The end column's control keeps its own width, at the row's end under its right-aligned header.
		const actionsCell = action.outer.parentElement!.getBoundingClientRect()
		const actionBox = action.outer.getBoundingClientRect()
		expect(actionBox.width).toBeLessThan(actionsCell.width / 1.5)
		expect(actionBox.right).toBeGreaterThan(actionsCell.right - 20)
		const lineHeight = parseFloat(getComputedStyle(sent.outer).lineHeight)
		expect(sent.outer.getBoundingClientRect().height).toBeLessThan(lineHeight * 1.5)
	})
})
