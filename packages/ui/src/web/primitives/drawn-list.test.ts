// @vitest-environment happy-dom
import { Renderer, UiSchema } from "@effect/ui"
import { Effect, Schema } from "effect"
import { afterEach, describe, expect, it } from "vitest"
import { Tessera as UI, TextField } from "../../vocabulary/index.ts"
import { layer as webHostLayer } from "../host.ts"
import { registry } from "../primitives.ts"
import { drawnList } from "./drawn-list.ts"

afterEach(() => document.body.replaceChildren())

/** A mounted control; `sent` holds every event it raises, which no Model answers. */
const mount = (key: string, props: Readonly<Record<string, unknown>> = {}) => {
	const primitive = registry.create(document, `ts:${key}`)!
	const sent: Array<unknown> = []
	const event = () => {}
	primitive.events = {
		handlers: { change: event, select: event, move: event, hover: event },
		dispatch: (_name, _handler, payload) => {
			sent.push(payload)
			return true
		},
	}
	const set = (name: string, value: unknown) => primitive.set(name, value as never)
	for (const [name, value] of Object.entries(props)) set(name, value)
	document.body.append(primitive.outer)
	const all = (selector: string) => [...primitive.outer.querySelectorAll<HTMLElement>(selector)]
	return { set, all, sent, outer: primitive.outer }
}

const press = (node: Element, key: string) =>
	node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))

/** Each control that keeps its nodes: its list prop, one item, what it draws and the field that shows. */
const cases = [
	["select", "options", { value: "a", label: "First" }, "option:not([hidden])", "label"],
	["choiceGroup", "options", { value: "a", label: "First" }, "[role=radio]", "label"],
	["tabBar", "tabs", { id: "a", label: "First" }, "[role=tab]", "label"],
	[
		"chart",
		"series",
		{ key: "a", label: "First", tone: "accent", values: [1, 2] },
		"[data-ts-part=legend] > *",
		"label",
	],
	["heatmap", "days", { date: "2026-01-05", level: 1, label: "One" }, "[data-ts-part=day]", "date"],
	["menu", "entries", { entries: [{ id: "a", label: "First" }] }, "[data-ts-part=group]", "title"],
	["contextMenu", "entries", { entries: [{ id: "a", label: "First" }] }, "[data-ts-part=group]", "title"],
] as const

describe.each(cases)("%s %s", (key, prop, item, selector, field) => {
	const next = field === "date" ? "2026-02-09" : "Second"
	const setup = () => {
		const control = mount(key, { [prop]: [structuredClone(item)] })
		const drawn = control.all(selector)
		expect(drawn).toHaveLength(1)
		const kept = () => {
			const now = control.all(selector)
			return now.length === drawn.length && now.every((node, index) => node === drawn[index])
		}
		return { ...control, kept }
	}

	it("keeps its nodes for an equal list and draws a changed one", () => {
		const { set, kept, outer } = setup()
		const before = outer.outerHTML
		set(prop, [structuredClone(item)])
		expect(kept()).toBe(true)
		expect(outer.outerHTML).toBe(before)
		set(prop, [{ ...structuredClone(item), [field]: next }])
		expect(kept()).toBe(false)
		expect(outer.outerHTML).toContain(next)
	})

	it("draws an item that was changed in place inside a new list", () => {
		// Drawn from the very item that changes: remembering that item would see no difference.
		const shared: Record<string, unknown> = structuredClone(item)
		const { set, outer } = mount(key, { [prop]: [shared] })
		shared[field] = next
		set(prop, [shared])
		expect(outer.outerHTML).toContain(next)
	})

	it("keeps what it drew when an item changes in place and an equal list follows", () => {
		const shared: Record<string, unknown> = structuredClone(item)
		const { set, outer } = mount(key, { [prop]: [shared] })
		const before = outer.outerHTML
		shared[field] = next
		set(prop, [structuredClone(item)])
		expect(outer.outerHTML).toBe(before)
	})

	it("draws every time when an item is not plain data", () => {
		class Item {
			constructor() {
				Object.assign(this, structuredClone(item))
			}
		}
		for (const other of [
			() => new Item(),
			() => ({ ...item, run: () => {} }),
			() => ({ ...item, node: document.createElement("i") }),
			() => ({ ...item, at: new Date(0) }),
		]) {
			const { set, kept } = setup()
			set(prop, [other()])
			expect(kept()).toBe(false)
			const control = mount(key, { [prop]: [other()] })
			const first = control.all(selector)[0]
			set(prop, [other()])
			control.set(prop, [other()])
			expect(control.all(selector)[0]).not.toBe(first)
		}
	})

	it("draws again after the list was taken away", () => {
		const { set, all } = setup()
		set(prop, undefined)
		expect(all(selector)).toHaveLength(0)
		set(prop, [structuredClone(item)])
		expect(all(selector)).toHaveLength(1)
	})
})

describe("drawnList", () => {
	const same = (drawn: unknown, value: unknown) => {
		const list = drawnList()
		list.take(drawn)
		return list.same(value)
	}

	it("compares values, not identity, key order or left-out fields", () => {
		expect(same([{ a: 1, b: [null, "x"] }], [{ b: [null, "x"], a: 1 }])).toBe(true)
		expect(same([{ a: 1 }], [{ a: 1, b: undefined }])).toBe(true)
		expect(same([{ a: 1, b: undefined }], [{ a: 1 }])).toBe(true)
		expect(same([], [])).toBe(true)
	})

	it.each([
		[[1], [2]],
		[[1], [1, 2]],
		[[1, 2], [1]],
		[[1], ["1"]],
		[[null], [0]],
		[[{ a: 1 }], [{ a: 1, b: 2 }]],
		[[{ a: 1, b: 2 }], [{ a: 1 }]],
		[[[]], [{}]],
		[[{}], [[]]],
		[[{}], [null]],
	])("tells %j from %j", (a, b) => expect(same(a, b)).toBe(false))

	it("gives up on a cycle", () => {
		const rows: Array<unknown> = []
		for (let index = 0; index < 200; index++) rows.push({ rows })
		expect(same(rows, rows)).toBe(false)
	})
})

describe("select", () => {
	const options = () => [
		{ value: "a", label: "A" },
		{ value: "b", label: "B" },
	]
	const native = (control: ReturnType<typeof mount>) => control.outer.querySelector("select")!

	it.each([
		["a value the Model keeps", "a", "a"],
		["no value", undefined, ""],
	])("puts a refused choice back with %s", (_name, value, shown) => {
		const control = mount("select", { options: options(), value })
		const nodes = control.all("option")
		native(control).value = "b"
		native(control).dispatchEvent(new Event("change", { bubbles: true }))
		expect(control.sent).toEqual([{ value: "b" }])
		control.set("options", options())
		expect(native(control).value).toBe(shown)
		expect(control.all("option").every((node, index) => node === nodes[index])).toBe(true)
	})

	it("shows a new value, and the placeholder only while nothing is chosen", () => {
		const control = mount("select", { options: options(), placeholder: "Pick", value: "a" })
		control.set("value", "b")
		expect(native(control).value).toBe("b")
		expect(control.all("option")).toHaveLength(2)
		control.set("value", undefined)
		expect(control.all("option").map((each) => each.textContent)).toEqual(["Pick", "A", "B"])
		expect(control.outer.hasAttribute("data-placeholder")).toBe(true)
		control.set("placeholder", "Choose")
		expect(control.all("option")[0]?.textContent).toBe("Choose")
		control.set("value", "a")
		expect(control.all("option")).toHaveLength(2)
		expect(control.outer.hasAttribute("data-placeholder")).toBe(false)
	})

	it("marks the placeholder again after a switch to a combo box and back", () => {
		const control = mount("select", { options: options(), placeholder: "Pick" })
		expect(control.outer.hasAttribute("data-placeholder")).toBe(true)
		control.set("searchable", true)
		control.set("searchable", false)
		expect(control.outer.hasAttribute("data-placeholder")).toBe(true)
	})

	it("draws the options it was given while it was a combo box", () => {
		const control = mount("select", { options: options(), value: "a" })
		control.set("searchable", true)
		control.set("options", [{ value: "a", label: "Other" }])
		control.set("searchable", false)
		expect(control.all("option").map((each) => each.textContent)).toEqual(["Other"])
		control.set("options", options())
		expect(control.all("option").map((each) => each.textContent)).toEqual(["A", "B"])
	})
})

it("puts a refused choice in a collapsed tab bar back", () => {
	const tabs = () => [
		{ id: "a", label: "A" },
		{ id: "b", label: "B" },
	]
	const control = mount("tabBar", { tabs: tabs(), collapse: true })
	const select = control.outer.querySelector("select")!
	select.value = "b"
	control.set("tabs", tabs())
	expect(select.value).toBe("a")
})

it("sends the value a choice group shows, not one changed in place since", () => {
	const shared = { value: "a", label: "A" }
	const control = mount("choiceGroup", { options: [shared] })
	shared.value = "other"
	control.set("options", [{ value: "a", label: "A" }])
	control.all("[role=radio]")[0]!.click()
	expect(control.sent).toEqual([{ selected: ["a"] }])
})

it("sends the choices a group shows when several can be chosen", () => {
	const shared = { value: "a", label: "A" }
	const control = mount("choiceGroup", { multiple: true, options: [shared, { value: "b", label: "B" }] })
	shared.value = "other"
	control.set("options", [
		{ value: "a", label: "A" },
		{ value: "b", label: "B" },
	])
	control.all("[role=checkbox]")[0]!.click()
	expect(control.sent).toEqual([{ selected: ["a"] }])
})

it("keeps the focused option of a choice group and moves the tab stop to it", () => {
	const options = () => ["a", "b", "c"].map((value) => ({ value, label: value }))
	const control = mount("choiceGroup", { multiple: true, options: options() })
	const second = control.all("[role=checkbox]")[1]!
	second.focus()
	control.set("options", options())
	expect(document.activeElement).toBe(second)
	expect(control.all("[role=checkbox]").map((each) => each.tabIndex)).toEqual([-1, 0, -1])
})

it("keeps the active day of a heatmap", () => {
	const days = () => [5, 6, 7].map((day) => ({ date: `2026-01-0${day}`, level: 1, label: `Day ${day}` }))
	const control = mount("heatmap", { days: days() })
	const grid = control.all("[data-ts-part=grid]")[0]!
	grid.focus()
	press(grid, "ArrowUp")
	const active = control.all("[data-active]")
	expect(active.map((day) => day.dataset.tsKey)).toEqual(["2026-01-06"])
	control.set("days", days())
	expect(control.all("[data-active]")).toHaveLength(1)
	expect(control.all("[data-active]")[0]).toBe(active[0])
})

describe("menu", () => {
	const rows = () => control.all("[data-ts-part=item]")
	let control: ReturnType<typeof mount>

	it("keeps the focused entry of an open menu", async () => {
		const entries = () => [{ entries: ["a", "b", "c"].map((id) => ({ id, label: id })) }]
		control = mount("menu", { label: "More", entries: entries() })
		control.outer.querySelector("button")!.click()
		// It opens once its node is in the document.
		await Promise.resolve()
		press(document.activeElement!, "ArrowDown")
		expect(document.activeElement).toBe(rows()[1])
		control.set("entries", entries())
		expect(document.activeElement).toBe(rows()[1])
		expect(rows()[1]?.hasAttribute("data-highlighted")).toBe(true)
	})

	it("puts a refused slider move back", async () => {
		const range = { value: 50, min: 0, max: 100, step: 10 }
		const entries = () => [{ entries: [{ id: "volume", label: "Volume", range }] }]
		control = mount("menu", { label: "More", entries: entries() })
		control.outer.querySelector("button")!.click()
		// It opens once its node is in the document.
		await Promise.resolve()
		press(rows()[0]!, "ArrowRight")
		control.set("entries", entries())
		press(rows()[0]!, "ArrowRight")
		// Both steps start at 50: the Model never took the first.
		expect(control.sent).toEqual([
			{ id: "volume", value: 60 },
			{ id: "volume", value: 60 },
		])
	})
})

it("types in one field without redrawing the lists beside it", async () => {
	const Message = UiSchema.TaggedEnum({ Edit: TextField.ChangePayload.fields, Refuse: {} })
	const Form = UI.component({
		name: "Form",
		props: Schema.Struct({}),
		model: Schema.Struct({ name: TextField.State, renders: Schema.Int }),
		message: Message,
	}).make({
		init: () => ({ name: TextField.empty, renders: 0 }),
		update: {
			Edit: ($, { value, rev, edit }) => $.evolve({ name: () => ({ text: value, rev, edit }) }),
			Refuse: ($) => $.evolve({ renders: (count) => count + 1 }),
		},
		view: (h, model) =>
			h.stack.children(
				h.textField
					.label("Name")
					.value(model.name)
					.on("change", (change) => Message.Edit(change)),
				h.text.children(`${model.name.text} ${model.renders}`),
				h.select
					.label("Plan")
					.options([
						{ value: "a", label: "A" },
						{ value: "b", label: "B" },
					])
					.value("a")
					.on("change", () => Message.Refuse()),
				h.tabBar.tabs([{ id: "a", label: "A" }]).selected("a"),
			),
	})
	const root = document.createElement("main")
	document.body.append(root)
	await Effect.gen(function* () {
		yield* Renderer.mount(Form, {}, root)
		yield* Effect.sleep("30 millis")
		const drawn = () => [...root.querySelectorAll("[data-ts=select] option, [role=tab]")]
		const before = drawn()
		expect(before).toHaveLength(3)
		const input = root.querySelector("input")!
		input.value = "x"
		input.dispatchEvent(new InputEvent("input", { bubbles: true }))
		yield* Effect.sleep("30 millis")
		expect(root.querySelector("[data-ts=text]")?.textContent).toBe("x 0")
		const select = root.querySelector<HTMLSelectElement>("[data-ts=select] select")!
		select.value = "b"
		select.dispatchEvent(new Event("change", { bubbles: true }))
		yield* Effect.sleep("30 millis")
		expect(root.querySelector("[data-ts=text]")?.textContent).toBe("x 1")
		expect(select.value).toBe("a")
		expect(drawn().every((node, index) => node === before[index])).toBe(true)
	}).pipe(Effect.provide(webHostLayer()), Effect.scoped, Effect.runPromise)
})
