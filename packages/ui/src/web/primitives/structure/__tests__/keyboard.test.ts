// @vitest-environment happy-dom
// Lane A4's renderers on their own (no host): where keyboard focus and Escape go. An item keeps focus
// across its link swap, the action menu follows the menu-button pattern and flips, and a pane or a
// bar leaves Escape to an overlay open inside it. Layout and pixels are checked in Chromium.
import { afterEach, describe, expect, it, vi } from "vitest"
import { tagName, type TagKey } from "../../../../vocabulary/spec.ts"
import { create } from "../../../primitives.ts"
import type { Plain, Primitive } from "../../define.ts"

const make = (key: TagKey, props: Record<string, Plain> = {}): Primitive => {
	const made = create(document, tagName(key))
	if (made === undefined) throw new Error(`no renderer for ${key}`)
	for (const [name, value] of Object.entries(props)) made.set(name, value)
	document.body.append(made.outer)
	return made
}

/** Listens for `events` on `primitive`; returns what it raised, in order. */
const listen = (primitive: Primitive, events: ReadonlyArray<string>) => {
	const fired: Array<string> = []
	primitive.events = {
		handlers: Object.fromEntries(events.map((event) => [event, true])),
		dispatch: (event, _handler, payload) => {
			fired.push(`${event} ${JSON.stringify(payload)}`)
			return true
		},
	}
	return fired
}

const key = (target: Element, name: string) => {
	const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })
	target.dispatchEvent(event)
	return event
}

const controlOf = (item: Primitive) => item.outer.querySelector<HTMLElement>('[data-hz-part="control"]')!

afterEach(() => {
	document.body.replaceChildren()
	vi.restoreAllMocks()
})

describe("hz:item: the control's link swap", () => {
	it("keeps keyboard focus and the control's ARIA when it becomes a link and a button again", () => {
		const item = make("item", { title: "design", shortcut: "⌘K", selected: true })
		const button = controlOf(item)
		expect(button.tagName).toBe("BUTTON")
		button.setAttribute("aria-expanded", "false")
		button.focus()
		item.set("href", "/c/design")
		const link = controlOf(item)
		expect(link.tagName).toBe("A")
		expect(document.activeElement).toBe(link)
		expect(link.getAttribute("aria-keyshortcuts")).toBe("Meta+K")
		expect(link.getAttribute("aria-expanded")).toBe("false")
		expect(link.getAttribute("aria-current")).toBe("page")
		item.set("href", null)
		expect(controlOf(item).tagName).toBe("BUTTON")
		expect(document.activeElement).toBe(controlOf(item))
	})

	it("does not take focus when the control was not focused, or carry a link's disabled state", () => {
		const item = make("item", { title: "design", href: "/c/design", disabled: true })
		expect(controlOf(item).getAttribute("aria-disabled")).toBe("true")
		item.set("href", null)
		const button = controlOf(item) as HTMLButtonElement
		expect(button.disabled).toBe(true)
		expect(button.hasAttribute("aria-disabled")).toBe(false)
		expect(document.activeElement).not.toBe(button)
	})
})

const entries = [
	{
		entries: [
			{ id: "create", label: "Create channel" },
			{ id: "browse", label: "Browse channels" },
		],
	},
]

const menuOf = () => document.querySelector<HTMLElement>("[data-hz-menu]")
const entriesOf = () => [...document.querySelectorAll<HTMLElement>("[data-hz-menu] [role=menuitem]")]

describe("hz:action: the menu button", () => {
	it("enters a pointer-opened menu on ArrowDown, and closes it on Escape from the button", () => {
		const action = make("action", { label: "New", entries })
		const button = action.outer
		button.focus()
		// A pointer's click (`detail` 1) opens it without moving focus.
		button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }))
		expect(menuOf()).not.toBeNull()
		expect(document.activeElement).toBe(button)
		expect(key(button, "ArrowDown").defaultPrevented).toBe(true)
		expect(document.activeElement).toBe(entriesOf()[0])
		button.focus()
		const escape = key(button, "Escape")
		expect(escape.defaultPrevented).toBe(true)
		expect(menuOf()).toBeNull()
		expect(button.getAttribute("aria-expanded")).toBe("false")
		// Closed, Escape is not the button's.
		expect(key(button, "Escape").defaultPrevented).toBe(false)
	})

	it("returns focus to the button when Tab or Escape closes the menu", () => {
		const action = make("action", { label: "New", entries })
		const button = action.outer
		key(button, "ArrowDown")
		expect(document.activeElement).toBe(entriesOf()[0])
		// Tab is left to the browser, which moves on from the button.
		expect(key(entriesOf()[0]!, "Tab").defaultPrevented).toBe(false)
		expect(menuOf()).toBeNull()
		expect(document.activeElement).toBe(button)
		key(button, "ArrowDown")
		key(entriesOf()[1]!, "Escape")
		expect(menuOf()).toBeNull()
		expect(document.activeElement).toBe(button)
	})

	it("opens above the button when there is no room below, and goes with its button", () => {
		const action = make("action", { label: "New", entries })
		const button = action.outer
		const box = (y: number, height: number) => new DOMRect(40, y, 160, height)
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
			this: HTMLElement,
		) {
			return this === button ? box(window.innerHeight - 40, 32) : box(0, 120)
		})
		vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function (this: HTMLElement) {
			return [this.getBoundingClientRect()] as never
		})
		button.click()
		const menu = menuOf()!
		expect(menu.dataset.side).toBe("top")
		expect(menu.style.top).toBe(`${window.innerHeight - 40 - 4 - 120}px`)
		action.dispose?.()
		expect(menuOf()).toBeNull()
	})
})

/** An overlay's panel as `web/focus` marks it, with a control inside. */
const openLayerIn = (parent: Element) => {
	const panel = document.createElement("div")
	panel.dataset.hzLayer = ""
	panel.dataset.open = ""
	const inside = document.createElement("button")
	panel.append(inside)
	parent.append(panel)
	return inside
}

describe("Escape on a pane or a bar", () => {
	it("closes the compact detail, but not for an overlay open in it or a key a control took", () => {
		vi.spyOn(window, "matchMedia").mockImplementation(
			(query) => ({ matches: query === "(width < 48rem)", media: query }) as MediaQueryList,
		)
		const split = make("splitView")
		const fired = listen(split, ["dismissDetail"])
		const detail = document.createElement("div")
		detail.dataset.hzSlot = "detail"
		const composer = document.createElement("textarea")
		detail.append(composer)
		split.content.append(detail)

		expect(key(openLayerIn(detail), "Escape").defaultPrevented).toBe(false)
		// The composer clears itself on Escape and says so.
		composer.addEventListener("keydown", (event) => event.preventDefault(), { once: true })
		key(composer, "Escape")
		expect(fired).toEqual([])
		expect(key(composer, "Escape").defaultPrevented).toBe(true)
		expect(fired).toEqual(["dismissDetail {}"])
	})

	it("dismisses the action bar, but not for an overlay open in it or a key a control took", () => {
		const bar = make("actionBar", { open: true, label: "3 selected" })
		const fired = listen(bar, ["dismiss"])
		const field = document.createElement("input")
		bar.content.append(field)

		expect(key(openLayerIn(bar.content), "Escape").defaultPrevented).toBe(false)
		field.addEventListener("keydown", (event) => event.preventDefault(), { once: true })
		key(field, "Escape")
		expect(fired).toEqual([])
		key(field, "Escape")
		expect(fired).toEqual(["dismiss {}"])
	})
})

describe("names and marks", () => {
	it("names each screen by its title, and drops the name with the title", () => {
		const first = make("screen", { title: "Inbox" })
		const second = make("screen", { title: "Thread" })
		const titleOf = (screen: Primitive) => screen.outer.querySelector("h1")!
		expect(first.outer.getAttribute("aria-labelledby")).toBe(titleOf(first).id)
		expect(titleOf(first).id).not.toBe(titleOf(second).id)
		expect(document.getElementById(titleOf(second).id)?.textContent).toBe("Thread")
		first.set("title", "")
		expect(first.outer.hasAttribute("aria-labelledby")).toBe(false)
	})

	it("runs a disclosure's pulse on its title, the part the recipe animates", () => {
		const disclosure = make("disclosure", { title: "Thinking", running: true })
		const title = disclosure.outer.querySelector<HTMLElement>('[data-hz-part="title"]')!
		expect(title.dataset.motion).toBe("loop")
		expect(disclosure.outer.dataset.motion).toBeUndefined()
		disclosure.set("running", false)
		expect(title.dataset.motion).toBeUndefined()
	})

	it("draws the collapsed tab select with a chevron at its end", () => {
		const bar = make("tabBar", {
			collapse: true,
			tabs: [
				{ id: "a", label: "Overview" },
				{ id: "b", label: "Activity" },
			],
			selected: "b",
		})
		const collapsed = bar.outer.querySelector('[data-hz-part="collapsed"]')!
		const select = collapsed.querySelector<HTMLSelectElement>('[data-hz-part="select"]')!
		expect(select.value).toBe("b")
		const icon = collapsed.querySelector('[data-hz-part="selectIcon"]')!
		expect(icon.getAttribute("aria-hidden")).toBe("true")
		expect(icon.querySelector("svg")).not.toBeNull()
	})
})

describe("the structure renderers' own sheets", () => {
	const sheet = (id: string) =>
		(document.head.querySelector(`style[data-hz-sheet="${id}"]`)?.textContent ?? "").replace(/\s+/g, " ")

	it("draws the action's menu as the menu recipe does", () => {
		make("action", { label: "Add", entries })
		const css = sheet("action")
		// A group's title lines up with the entries' text (`menuListStyles.groupTitle`, `item`).
		expect(css).toContain(
			'[data-hz-menu] [data-hz-part="groupTitle"] { padding: var(--hz-space-1_5) var(--hz-space-2_5);',
		)
		// The separator is inset from the panel's edges, with the same room on each side of it.
		expect(css).toContain(
			'[data-hz-menu] [data-hz-part="group"] + [data-hz-part="group"]::before { content: ""; display: block; margin: var(--hz-space-1); border-top: 1px solid var(--hz-color-separator); }',
		)
		// A destructive entry highlights in its own tint, and its icon takes its ink.
		expect(css).toContain(
			'[data-hz-menu] [data-hz-part="entry"][data-destructive]:is(:focus, [aria-expanded="true"]) { background: var(--hz-color-danger-subtle); }',
		)
		expect(css).toContain(
			'[data-hz-menu] [data-hz-part="entry"][data-destructive] > [data-hz-part="entryIcon"] { color: currentColor; }',
		)
	})

	it("rings the split view's focused handle in the ring colour", () => {
		make("splitView")
		expect(sheet("splitView")).toMatch(
			/\[data-hz-part="handle"\]:focus-visible \{[^}]*box-shadow: inset 0 0 0 2px var\(--hz-color-ring\); \}/,
		)
	})

	it("paints a sticky section title in the colour of the surface it sits on", () => {
		make("section", { title: "Today", style: "sticky" })
		expect(sheet("section")).toMatch(
			/\[data-style="sticky"\] > \[data-hz-part="title"\] \{[^}]*background: color-mix\(in oklab, var\(--hz-cutout, var\(--hz-color-bg\)\) 95%, transparent\); \}/,
		)
	})
})
