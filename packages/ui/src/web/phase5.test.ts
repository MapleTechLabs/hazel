// @vitest-environment happy-dom
/**
 * Phase 5 on the web (`GAPS.md` "Phase 5"): a row's actions (hover buttons, the right-click and
 * keyboard menu, swipes), a button that is its icon alone on a phone, a popover that is a sheet
 * there, a sheet that ignores outside requests, the keyboard's return key, pull to refresh and a
 * screen's back button where screens stack. Layout is checked in Chromium (`phase5.browser.test.ts`).
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Plain } from "./primitives/define.ts"
import { ariaKeys } from "./primitives/aria-keys.ts"
import { attachSheetDrag, isDismissal } from "./primitives/overlays/sheet-drag.ts"
import { create, type Primitive } from "./primitives.ts"

const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

/** A primitive with `props` set and every event in `on` recorded as `event payload`. */
const mount = (tag: string, props: Readonly<Record<string, Plain>>, on: ReadonlyArray<string> = []) => {
	const primitive = create(document, `hz:${tag}`) as Primitive
	const fired: Array<string> = []
	primitive.events = {
		handlers: Object.fromEntries(on.map((name) => [name, name])),
		dispatch: (event, _handler, payload) => {
			fired.push(`${event} ${JSON.stringify(payload)}`)
			return true
		},
	}
	for (const [name, value] of Object.entries(props)) primitive.set(name, value)
	document.body.append(primitive.outer)
	return { node: primitive.outer, fired, set: primitive.set, content: primitive.content }
}

const part = <E extends Element = HTMLElement>(node: Element, name: string) =>
	node.querySelector(`[data-hz-part=${name}]`) as E

/** Answers the media queries as a phone (`compact`, a coarse pointer) or a desk would. */
const device = (kind: "phone" | "desk") => {
	const phone = kind === "phone"
	const matches = (query: string) =>
		query.includes("width < 48rem") || query.includes("pointer: coarse") || query.includes("hover: none")
			? phone
			: query.includes("pointer: fine")
				? !phone
				: false
	vi.spyOn(window, "matchMedia").mockImplementation((query: string) => {
		const list = new EventTarget()
		return Object.assign(list, {
			matches: matches(query),
			media: query,
			onchange: null,
			addListener: () => {},
			removeListener: () => {},
		})
	})
}

afterEach(() => {
	vi.restoreAllMocks()
	document.body.innerHTML = ""
})

const rowActions: Plain = [
	{ id: "read", label: "Mark as read", icon: "check", primary: true, edge: "leading", shortcut: "U" },
	{ id: "pin", label: "Pin", icon: "pin", edge: "leading" },
	{ id: "mute", label: "Mute", icon: "bell-off", shortcut: "M" },
	{ id: "delete", label: "Delete", icon: "trash", primary: true, edge: "trailing", destructive: true },
]

describe("item.rowActions", () => {
	it("draws the primary actions as named buttons that raise `action`, not the row's press", () => {
		const { node, fired } = mount("item", { title: "Maya Chen", rowActions }, ["press", "action"])
		const buttons = [...part(node, "rowActions").querySelectorAll("button")]
		expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["Mark as read", "Delete"])
		expect(buttons[1]?.hasAttribute("data-destructive")).toBe(true)
		buttons[1]?.click()
		expect(fired).toEqual(['action {"id":"delete"}'])
	})

	it("lists every action in a menu on right click and Shift+F10, with danger ink and key hints", async () => {
		const { node, fired } = mount("item", { title: "Maya Chen", rowActions }, ["press", "action"])
		const control = part(node, "control")
		const allowed = control.dispatchEvent(
			new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 10 }),
		)
		expect(allowed).toBe(false)
		await settle()
		const menu = node.querySelector<HTMLElement>("[data-hz=contextMenu] [role=menu]")!
		expect(menu.hasAttribute("data-open")).toBe(true)
		const items = [...menu.querySelectorAll<HTMLElement>("[role=menuitem]")]
		expect(items.map((item) => part(item, "itemLabel").textContent)).toEqual([
			"Mark as read",
			"Pin",
			"Mute",
			"Delete",
		])
		expect(items.map((item) => item.hasAttribute("data-destructive"))).toEqual([
			false,
			false,
			false,
			true,
		])
		expect(part(items[0]!, "itemShortcut").textContent).toBe("U")
		expect(items[2]?.getAttribute("aria-keyshortcuts")).toBe("M")

		items[2]?.click()
		expect(fired).toEqual(['action {"id":"mute"}'])
		expect(menu.hasAttribute("data-open")).toBe(false)

		control.dispatchEvent(
			new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }),
		)
		await settle()
		expect(menu.hasAttribute("data-open")).toBe(true)
	})

	it("leaves the browser's menu to a row with no actions", () => {
		const { node } = mount("item", { title: "general" }, ["press"])
		const allowed = part(node, "control").dispatchEvent(
			new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
		)
		expect(allowed).toBe(true)
		expect(node.querySelector("[data-hz=contextMenu]")).toBeNull()
	})

	it("uncovers an edge's actions under a swipe on touch, and runs the first on a full swipe", () => {
		const { node, fired } = mount("item", { title: "Maya Chen", rowActions }, ["press", "action"])
		node.getBoundingClientRect = () => ({ width: 300, height: 48 }) as DOMRect
		const swipe = (from: number, to: number) => {
			const at = (type: string, x: number) =>
				node.dispatchEvent(
					new PointerEvent(type, {
						pointerType: "touch",
						pointerId: 1,
						clientX: x,
						clientY: 20,
						bubbles: true,
					}),
				)
			at("pointerdown", from)
			at("pointermove", from + (to - from) / 2)
			at("pointermove", to)
			at("pointerup", to)
		}
		expect(node.hasAttribute("data-swipe")).toBe(true)
		expect(part(node, "swipeLeading").textContent).toBe("Mark as readPin")
		// Past half the leading pane: it stays open at its width (two actions, 144px).
		swipe(20, 130)
		expect(node.hasAttribute("data-swiped")).toBe(true)
		expect(node.style.getPropertyValue("--hz-swipe")).toBe("144px")
		expect(fired).toEqual([])
		// A tap puts it back.
		node.dispatchEvent(
			new PointerEvent("pointerdown", { pointerType: "touch", pointerId: 2, bubbles: true }),
		)
		node.dispatchEvent(
			new PointerEvent("pointerup", { pointerType: "touch", pointerId: 2, bubbles: true }),
		)
		expect(node.hasAttribute("data-swiped")).toBe(false)
		// Most of the row's width towards the end: the trailing edge's first action runs.
		swipe(280, 20)
		expect(fired).toEqual(['action {"id":"delete"}'])
		expect(node.hasAttribute("data-swiped")).toBe(false)
	})

	it("puts the first trailing action at the outer edge, and runs nothing once the row is disabled", () => {
		const trailingTwo: Plain = [
			{ id: "archive", label: "Archive", edge: "trailing" },
			{ id: "delete", label: "Delete", edge: "trailing", destructive: true },
		]
		const { node, fired, set } = mount("item", { title: "Maya Chen", rowActions: trailingTwo }, [
			"action",
		])
		node.getBoundingClientRect = () => ({ width: 300, height: 48 }) as DOMRect
		// Drawn end-aligned: the last child sits at the edge, the one a full swipe runs.
		expect(part(node, "swipeTrailing").lastElementChild?.textContent).toBe("Archive")
		// The outer one is drawn in the brand: Archive, not the inner Delete.
		expect(part(node, "swipeTrailing").lastElementChild?.hasAttribute("data-outer")).toBe(true)
		expect(part(node, "swipeTrailing").firstElementChild?.hasAttribute("data-outer")).toBe(false)
		const at = (type: string, x: number) =>
			node.dispatchEvent(
				new PointerEvent(type, {
					pointerType: "touch",
					pointerId: 3,
					clientX: x,
					clientY: 20,
					bubbles: true,
				}),
			)
		at("pointerdown", 280)
		at("pointermove", 150)
		at("pointermove", 20)
		set("disabled", true)
		at("pointerup", 20)
		expect(fired).toEqual([])
	})

	it("keeps a swipe with its first finger when a second one presses the row", () => {
		const { node, fired } = mount("item", { title: "Maya Chen", rowActions }, ["action"])
		node.getBoundingClientRect = () => ({ width: 300, height: 48 }) as DOMRect
		const at = (type: string, id: number, x: number) =>
			node.dispatchEvent(
				new PointerEvent(type, {
					pointerType: "touch",
					pointerId: id,
					clientX: x,
					clientY: 20,
					bubbles: true,
				}),
			)
		at("pointerdown", 5, 280)
		at("pointermove", 5, 150)
		at("pointerdown", 6, 100)
		at("pointerup", 6, 100)
		at("pointermove", 5, 20)
		at("pointerup", 5, 20)
		expect(fired).toEqual(['action {"id":"delete"}'])
		expect(node.style.getPropertyValue("--hz-swipe")).toBe("")
	})

	it("swallows a reset swipe's click however late the finger lifts, but keeps a tap's", async () => {
		const { node, set } = mount("item", { title: "Maya Chen", rowActions }, ["action"])
		node.getBoundingClientRect = () => ({ width: 300, height: 48 }) as DOMRect
		const at = (type: string, id: number, x: number) =>
			node.dispatchEvent(
				new PointerEvent(type, {
					pointerType: "touch",
					pointerId: id,
					clientX: x,
					clientY: 20,
					bubbles: true,
				}),
			)
		const click = () => {
			const event = new MouseEvent("click", { bubbles: true, cancelable: true })
			node.dispatchEvent(event)
			return event.defaultPrevented
		}
		at("pointerdown", 7, 280)
		at("pointermove", 7, 200)
		set("rowActions", [{ id: "archive", label: "Archive", edge: "trailing" }])
		// Long after the reset (past the old 800 ms window), the release's click is still no press.
		await settle(900)
		at("pointerup", 7, 200)
		expect(click()).toBe(true)
		// A tap under the slop when the actions change keeps its press.
		at("pointerdown", 8, 100)
		set("rowActions", rowActions)
		at("pointerup", 8, 100)
		expect(click()).toBe(false)
	})

	it("starts over on a new primary press when a swipe's release was lost", () => {
		const { node, fired } = mount("item", { title: "Maya Chen", rowActions }, ["action"])
		node.getBoundingClientRect = () => ({ width: 300, height: 48 }) as DOMRect
		const at = (type: string, id: number, x: number, isPrimary: boolean) =>
			node.dispatchEvent(
				new PointerEvent(type, {
					pointerType: "touch",
					pointerId: id,
					clientX: x,
					clientY: 20,
					bubbles: true,
					isPrimary,
				}),
			)
		at("pointerdown", 9, 280, true)
		at("pointermove", 9, 200, true)
		// Its pointerup never arrives; the next touch is primary and swipes as usual.
		at("pointerdown", 10, 280, true)
		at("pointermove", 10, 150, true)
		at("pointermove", 10, 20, true)
		at("pointerup", 10, 20, true)
		expect(fired).toEqual(['action {"id":"delete"}'])
	})

	it("puts an open swipe back when its edges' actions change", () => {
		const { node, set } = mount("item", { title: "Maya Chen", rowActions }, ["action"])
		node.getBoundingClientRect = () => ({ width: 300, height: 48 }) as DOMRect
		const at = (type: string, x: number) =>
			node.dispatchEvent(
				new PointerEvent(type, {
					pointerType: "touch",
					pointerId: 4,
					clientX: x,
					clientY: 20,
					bubbles: true,
				}),
			)
		at("pointerdown", 20)
		at("pointermove", 75)
		at("pointermove", 130)
		at("pointerup", 130)
		expect(node.hasAttribute("data-swiped")).toBe(true)
		set("rowActions", [{ id: "delete", label: "Delete", edge: "trailing" }])
		expect(node.hasAttribute("data-swiped")).toBe(false)
		expect(node.style.getPropertyValue("--hz-swipe")).toBe("")
	})
})

describe("item.rowActions on touch", () => {
	it("leaves an edge's primary actions to the swipe, and keeps the others at rest", () => {
		device("phone")
		const { node } = mount("item", { title: "Maya Chen", rowActions }, ["action"])
		expect(part(node, "rowActions")).toBeNull()
		const { node: other } = mount(
			"item",
			{ title: "Ops", rowActions: [{ id: "call", label: "Call", icon: "phone", primary: true }] },
			["action"],
		)
		const buttons = [...part(other, "rowActions").querySelectorAll("button")]
		expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["Call"])
	})
})

describe("an anchored overlay in a copy the size class hides", () => {
	it("does not open a popover whose anchor is not drawn", async () => {
		const hidden = document.createElement("div")
		hidden.style.display = "none"
		document.body.append(hidden)
		const twin = mount("popover", { open: true }, ["dismiss"])
		const copy = mount("popover", { open: true }, ["dismiss"])
		hidden.append(copy.node)
		await settle()
		expect(part(twin.node, "panel").hasAttribute("data-open")).toBe(true)
		expect(part(copy.node, "panel").hasAttribute("data-open")).toBe(false)
	})

	it("does not open a menu that is not drawn", async () => {
		const hidden = document.createElement("div")
		hidden.style.display = "none"
		document.body.append(hidden)
		const menu = mount("menu", {
			label: "Sort",
			entries: [{ entries: [{ id: "new", label: "Newest" }] }],
		})
		hidden.append(menu.node)
		part<HTMLButtonElement>(menu.node, "button").click()
		await settle()
		expect(menu.node.querySelector("[role=menu]")?.hasAttribute("data-open")).toBe(false)
		expect(part(menu.node, "button").getAttribute("aria-expanded")).toBe("false")
	})
})

describe("button.compactIconOnly", () => {
	it("keeps its label in the button as its name, and marks itself for the phone's square", () => {
		const { node } = mount("button", { label: "Export", icon: "download", compactIconOnly: true })
		expect(node.hasAttribute("data-compact-icon-only")).toBe(true)
		expect(part(node, "label").textContent).toBe("Export")
		expect(part(node, "icon")).not.toBeNull()
		// Named by its content, not an `aria-label` the regular size class would not need.
		expect(node.hasAttribute("aria-label")).toBe(false)
	})

	it("keeps its label on a phone when it has no icon to show", () => {
		const { node, set } = mount("button", { label: "Export", compactIconOnly: true })
		expect(node.hasAttribute("data-compact-icon-only")).toBe(false)
		set("icon", "download")
		expect(node.hasAttribute("data-compact-icon-only")).toBe(true)
	})
})

/** A hover card with `compactSheet`, its anchor a button. */
const compactCard = () => {
	const mounted = mount(
		"popover",
		{ open: true, trigger: "hover", compactSheet: true, title: "Maya Chen" },
		["dismiss"],
	)
	const anchor = document.createElement("span")
	anchor.dataset.hzSlot = "anchor"
	const control = document.createElement("button")
	anchor.append(control)
	const card = document.createElement("div")
	card.append("Design lead, Berlin")
	mounted.content.append(anchor, card)
	return { ...mounted, panel: part(mounted.node, "panel"), control }
}

describe("popover.compactSheet", () => {
	it("opens on a press at the compact size class as a titled sheet that its close button dismisses", async () => {
		device("phone")
		const { node, fired, panel, control } = compactCard()
		await settle()
		expect(panel.hasAttribute("data-open")).toBe(false)
		control.click()
		await settle()
		expect(panel.hasAttribute("data-open")).toBe(true)
		expect(node.hasAttribute("data-sheet")).toBe(true)
		expect(panel.getAttribute("role")).toBe("dialog")
		expect(part(node, "sheetTitle").textContent).toBe("Maya Chen")
		expect(panel.getAttribute("aria-labelledby")).toBe(part(node, "sheetTitle").id)
		// Its scrim shields the page: a modal dialog, and focus goes back to the anchor on close.
		expect(panel.getAttribute("aria-modal")).toBe("true")
		// A touch leaving as the finger lifts does not close it.
		node.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "touch" }))
		await settle()
		expect(panel.hasAttribute("data-open")).toBe(true)

		part<HTMLButtonElement>(node, "sheetClose").click()
		await settle()
		expect(fired).toEqual(["dismiss {}"])
		expect(panel.hasAttribute("data-open")).toBe(false)
		expect(node.hasAttribute("data-sheet")).toBe(false)
		expect(panel.hasAttribute("aria-modal")).toBe(false)
	})

	it("stays a hover card at the regular size class", async () => {
		device("desk")
		const { node, panel, control } = compactCard()
		await settle()
		control.click()
		await settle()
		expect(panel.hasAttribute("data-open")).toBe(false)
		expect(node.hasAttribute("data-sheet")).toBe(false)
		expect(panel.getAttribute("role")).toBe("tooltip")
	})
})

describe("sheet.persistent and detent", () => {
	it("ignores the platform's close request and Escape, but its close button still asks", async () => {
		const { node, fired } = mount(
			"sheet",
			{ open: true, title: "Edit", persistent: true, detent: "medium" },
			["dismiss"],
		)
		await settle()
		expect(node.getAttribute("data-detent")).toBe("medium")
		const panel = part<HTMLDialogElement>(node, "panel")
		panel.dispatchEvent(new Event("cancel", { cancelable: true }))
		panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
		expect(fired).toEqual([])
		part<HTMLButtonElement>(node, "close").click()
		expect(fired).toEqual(["dismiss {}"])
	})

	it("closes on a pull down its header at the compact size class unless persistent", async () => {
		device("phone")
		const { node, fired, set } = mount("sheet", { open: true, title: "Filters" }, ["dismiss"])
		await settle()
		const header = part(node, "header")
		const pull = () => {
			const at = (type: string, y: number) =>
				header.dispatchEvent(
					new PointerEvent(type, {
						pointerId: 1,
						button: 0,
						clientY: y,
						bubbles: true,
						isPrimary: true,
					}),
				)
			at("pointerdown", 100)
			at("pointermove", 160)
			at("pointermove", 240)
			at("pointerup", 240)
		}
		pull()
		expect(fired).toEqual(["dismiss {}"])
		set("persistent", true)
		pull()
		expect(fired).toEqual(["dismiss {}"])
	})
})

describe("submitLabel", () => {
	const enter = (input: HTMLInputElement) =>
		input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))

	it("sets the keyboard's return key, and leaves it to the platform at default", () => {
		const { node, set } = mount("textField", { label: "Message", submitLabel: "send" })
		const input = part<HTMLInputElement>(node, "input")
		expect(input.getAttribute("enterkeyhint")).toBe("send")
		set("submitLabel", "default")
		expect(input.hasAttribute("enterkeyhint")).toBe(false)
	})

	it("is `search` on a search field unless it says otherwise", () => {
		const { node, set } = mount("searchField", { placeholder: "Search" })
		const input = part<HTMLInputElement>(node, "input")
		expect(input.getAttribute("enterkeyhint")).toBe("search")
		set("submitLabel", "default")
		expect(input.hasAttribute("enterkeyhint")).toBe(false)
		set("submitLabel", "go")
		expect(input.getAttribute("enterkeyhint")).toBe("go")
	})

	it("moves Enter to the next field with `next`, and submits from the last", () => {
		const first = mount("textField", { label: "Name", submitLabel: "next" }, ["submit"])
		const second = mount("textField", { label: "Email", submitLabel: "next" }, ["submit"])
		const one = part<HTMLInputElement>(first.node, "input")
		const two = part<HTMLInputElement>(second.node, "input")
		one.focus()
		enter(one)
		expect(document.activeElement).toBe(two)
		expect(first.fired).toEqual([])
		enter(two)
		expect(second.fired).toHaveLength(1)
		expect(second.fired[0]).toMatch(/^submit /)
	})
})

describe("list.refreshable", () => {
	const touch = (target: Element, type: string, y: number) => {
		const event = new Event(type, { bubbles: true, cancelable: true }) as Event & { touches: unknown }
		Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [{ clientY: y }] })
		target.dispatchEvent(event)
	}

	it("raises `refresh` for a pull past the threshold on touch, and holds the spinner while refreshing", () => {
		device("phone")
		const { node, fired, set } = mount("list", { refreshable: true }, ["refresh"])
		const viewport = part(node, "viewport")
		const indicator = part(node, "refresh")
		expect(indicator.hidden).toBe(false)
		touch(viewport, "touchstart", 100)
		touch(viewport, "touchmove", 150)
		touch(viewport, "touchmove", 260)
		touch(viewport, "touchend", 260)
		expect(fired).toEqual(["refresh {}"])
		set("refreshing", true)
		expect(indicator.hasAttribute("data-refreshing")).toBe(true)
		expect(indicator.style.getPropertyValue("--hz-pull")).toBe("48px")
		set("refreshing", false)
		expect(indicator.style.getPropertyValue("--hz-pull")).toBe("0px")
	})

	it("drops a pull that a second finger joins, or that the list stops allowing", () => {
		device("phone")
		const { node, fired, set } = mount("list", { refreshable: true }, ["refresh"])
		const viewport = part(node, "viewport")
		const fingers = (type: string, ys: ReadonlyArray<number>) => {
			const event = new Event(type, { bubbles: true, cancelable: true })
			Object.defineProperty(event, "touches", { value: ys.map((clientY) => ({ clientY })) })
			viewport.dispatchEvent(event)
		}
		fingers("touchstart", [100])
		fingers("touchmove", [260])
		fingers("touchstart", [260, 300])
		fingers("touchend", [])
		expect(fired).toEqual([])
		fingers("touchstart", [100])
		fingers("touchmove", [260])
		set("refreshable", false)
		fingers("touchend", [])
		expect(fired).toEqual([])
	})

	it("does nothing with a fine pointer", () => {
		device("desk")
		const { node, fired } = mount("list", { refreshable: true }, ["refresh"])
		const viewport = part(node, "viewport")
		touch(viewport, "touchstart", 100)
		touch(viewport, "touchmove", 260)
		touch(viewport, "touchend", 260)
		expect(fired).toEqual([])
	})
})

describe("screen.compactBack and largeTitle", () => {
	it("draws the back button for the compact size class, and the title again for a large title", () => {
		const { node, fired } = mount("screen", { title: "Inbox", compactBack: true, largeTitle: true }, [
			"back",
		])
		const back = part<HTMLButtonElement>(node, "back")
		expect(back.hidden).toBe(false)
		expect(node.hasAttribute("data-compact-back")).toBe(true)
		back.click()
		expect(fired).toEqual(["back {}"])
		expect(part(node, "largeTitle").textContent).toBe("Inbox")
		expect(part(node, "largeTitle").getAttribute("aria-hidden")).toBe("true")
		expect(node.hasAttribute("data-large-title")).toBe(true)
	})
})

describe("ariaKeys", () => {
	it("names a shown hint's keys as ARIA wants them, and gives up on what it cannot name", () => {
		expect(ariaKeys("U")).toBe("U")
		expect(ariaKeys("⌘K")).toBe("Meta+K")
		expect(ariaKeys("⇧⌘K")).toBe("Shift+Meta+K")
		expect(ariaKeys("Ctrl+Shift+P")).toBe("Control+Shift+P")
		expect(ariaKeys("Esc")).toBe("Escape")
		expect(ariaKeys("F12")).toBe("F12")
		expect(ariaKeys("Hello")).toBeUndefined()
	})
})

describe("attachSheetDrag", () => {
	const drag = () => {
		const panel = document.createElement("div")
		const handle = document.createElement("div")
		panel.append(handle)
		document.body.append(panel)
		const released: Array<{ dy: number; velocity: number }> = []
		attachSheetDrag({
			panel,
			handle,
			enabled: () => true,
			onRelease: (dy, velocity) => released.push({ dy, velocity }),
		})
		const at = (type: string, y: number, timeStamp: number) => {
			const event = new PointerEvent(type, {
				pointerId: 1,
				clientY: y,
				button: 0,
				bubbles: true,
				isPrimary: true,
			})
			Object.defineProperty(event, "timeStamp", { value: timeStamp })
			handle.dispatchEvent(event)
		}
		return { at, released }
	}

	it("keeps a flick's speed when the release repeats its last point", () => {
		const { at, released } = drag()
		at("pointerdown", 100, 0)
		at("pointermove", 130, 20)
		at("pointerup", 130, 21)
		expect(released).toHaveLength(1)
		expect(released[0]?.velocity).toBeCloseTo(1.5)
		expect(isDismissal(released[0]?.dy ?? 0, released[0]?.velocity ?? 0)).toBe(true)
	})

	it("follows one finger: a second press on the handle neither restarts nor releases the drag", () => {
		const { at, released } = drag()
		at("pointerdown", 100, 0)
		at("pointermove", 220, 20)
		const second = (type: string) => {
			const event = new PointerEvent(type, {
				pointerId: 2,
				clientY: 300,
				button: 0,
				bubbles: true,
				isPrimary: false,
			})
			Object.defineProperty(event, "timeStamp", { value: 30 })
			return event
		}
		const handle = document.body.lastElementChild?.firstElementChild
		handle?.dispatchEvent(second("pointerdown"))
		handle?.dispatchEvent(second("pointerup"))
		expect(released).toEqual([])
		at("pointerup", 220, 40)
		expect(released).toHaveLength(1)
	})

	it("throws nothing when the finger stopped, even after an event with no travel", () => {
		const { at, released } = drag()
		at("pointerdown", 100, 0)
		at("pointermove", 130, 20)
		// A pressure change: an event at the same point, long after the finger stopped.
		at("pointermove", 130, 150)
		at("pointerup", 130, 160)
		expect(released[0]?.velocity).toBe(0)
		expect(isDismissal(released[0]?.dy ?? 0, released[0]?.velocity ?? 0)).toBe(false)
	})
})
