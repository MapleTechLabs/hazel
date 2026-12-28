/**
 * The item's row end in Chromium. Its unread badge: at rest at the row's end, sliding 24px toward
 * the start on hover when the row has hover actions (today's `right-1.5` to `group-hover:right-8`),
 * animated; what the row keeps in `trailing` makes the same room. A nested row ends where its list
 * does. Runs in Vitest's browser mode only; `vitest run` under Node skips it.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import type { Plain, Primitive } from "../../define.ts"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

let Item: typeof import("@mapletechlabs/tessera/ui/web/primitives/structure/item")
let hover: (element: Element) => Promise<void>

beforeAll(async () => {
	if (!inBrowser) return
	await import("../../../../style/generated/tokens.css")
	hover = (await import("vitest/browser")).userEvent.hover
	Item = await import("@mapletechlabs/tessera/ui/web/primitives/structure/item")
})

afterEach(() => {
	if (inBrowser) document.body.replaceChildren()
})

/** A slot as the renderer adds it: inside the control's content. */
const addSlot = (made: Primitive, name: string, child: HTMLElement) => {
	const slot = document.createElement("span")
	slot.dataset.tsSlot = name
	slot.append(child)
	made.outer.querySelector('[data-ts-part="content"]')!.append(slot)
	return slot
}

const create = (): Primitive =>
	Item.primitive.create({
		document,
		tag: "ts:item",
		outer: (tagName) => {
			const node = document.createElement(tagName)
			node.dataset.ts = "item"
			return node
		},
		self: (node, set) => ({ tag: "ts:item", outer: node, content: node, set, events: undefined }),
	})

const inList = (made: Primitive) => {
	const frame = document.createElement("div")
	frame.style.width = "296px"
	frame.append(made.outer)
	document.body.append(frame)
	return frame
}

const mount = (withActions: boolean) => {
	const made: Primitive = Item.primitive.create({
		document,
		tag: "ts:item",
		outer: (tagName) => {
			const node = document.createElement(tagName)
			node.dataset.ts = "item"
			return node
		},
		self: (node, set) => ({ tag: "ts:item", outer: node, content: node, set, events: undefined }),
	})
	made.set("title", "design")
	made.set("badge", 3)
	if (withActions) {
		const slot = document.createElement("span")
		slot.dataset.tsSlot = "actions"
		slot.append(document.createElement("button"))
		made.content.append(slot)
	}
	const frame = document.createElement("div")
	frame.style.width = "296px"
	frame.append(made.outer)
	document.body.append(frame)
	return made.outer.querySelector<HTMLElement>('[data-ts-part="badge"]')!
}

describe.runIf(inBrowser)("item badge on hover", () => {
	it("rests at the end and slides 24px toward the start, as a transition from the motion tokens", async () => {
		const badge = mount(true)
		expect(getComputedStyle(badge).translate).toBe("none")
		expect(getComputedStyle(badge).transitionProperty).toContain("translate")
		expect(getComputedStyle(badge).transitionDuration).toBe("0.15s")
		// Heard, not looked up afterwards: on a slow machine the slide is over before `hover` returns.
		const ran: Array<string> = []
		badge.addEventListener("transitionrun", (event) => ran.push(event.propertyName))
		await hover(badge.closest('[data-ts="item"]')!)
		await new Promise((resolve) => setTimeout(resolve, 250))
		// The badge's own transition, not a jump.
		expect(ran).toContain("translate")
		expect(getComputedStyle(badge).translate).toBe("-24px")
	})

	it("stays put on a row without hover actions", async () => {
		const badge = mount(false)
		await hover(badge.closest('[data-ts="item"]')!)
		expect(getComputedStyle(badge).translate).toBe("none")
	})
})

describe.runIf(inBrowser)("item trailing on hover", () => {
	const mountTrailing = (withActions: boolean) => {
		const made = create()
		made.set("title", "Grace, Alan")
		const trailing = addSlot(made, "trailing", document.createElement("span"))
		if (withActions) addSlot(made, "actions", document.createElement("button"))
		inList(made)
		return { item: made.outer, trailing }
	}

	it("makes room for the row's hover actions, as the badge does", async () => {
		const { item, trailing } = mountTrailing(true)
		expect(getComputedStyle(trailing).translate).toBe("none")
		await hover(item)
		await new Promise((resolve) => setTimeout(resolve, 250))
		expect(getComputedStyle(trailing).translate).toBe("-24px")
	})

	it("stays put on a row without hover actions", async () => {
		const { item, trailing } = mountTrailing(false)
		await hover(item)
		await new Promise((resolve) => setTimeout(resolve, 250))
		expect(getComputedStyle(trailing).translate).toBe("none")
	})
})

describe.runIf(inBrowser)("a row in two states at once", () => {
	const row = (props: Readonly<Record<string, Plain>>) => {
		const made = create()
		made.set("title", "Grace Hopper")
		for (const [name, value] of Object.entries(props)) made.set(name, value)
		inList(made)
		return made.outer
	}
	/** The colour a theme token has here, as computed styles write it. */
	const color = (token: string) => {
		const node = document.createElement("span")
		node.style.color = `var(--ts-color-${token})`
		document.body.append(node)
		return getComputedStyle(node).color
	}

	it("names an unread conversation in semibold, heavier than a read one or an unread channel", () => {
		const weight = (props: Readonly<Record<string, Plain>>) =>
			getComputedStyle(row(props).querySelector('[data-ts-part="title"]')!).fontWeight
		expect(weight({ leadingSize: "conversation", emphasized: true })).toBe("600")
		expect(weight({ leadingSize: "conversation" })).toBe("500")
		expect(weight({ emphasized: true })).toBe("500")
	})

	it("draws the selected navigation row in the sidebar's accent, not the plain selection", () => {
		const fill = (props: Readonly<Record<string, Plain>>) =>
			getComputedStyle(row(props).querySelector('[data-ts-part="control"]')!).backgroundColor
		expect(color("sidebar-accent")).not.toBe(color("wash-strong"))
		expect(fill({ appearance: "nav", selected: true })).toBe(color("sidebar-accent"))
		expect(fill({ selected: true })).toBe(color("wash-strong"))
	})
})

describe.runIf(inBrowser)("a nested item", () => {
	it("is indented and ends where its list does, so nothing at its end is cut off", () => {
		const made = create()
		made.set("title", "launch plan")
		made.set("nested", "last")
		const frame = inList(made)
		const control = made.outer.querySelector<HTMLElement>('[data-ts-part="control"]')!
		// The recipe's `fill` (a class on the part): the row's box takes the list's width.
		const sheet = document.createElement("style")
		sheet.textContent = ".fill { display: flex; box-sizing: border-box; width: 100%; }"
		document.body.append(sheet)
		control.classList.add("fill")
		const list = frame.getBoundingClientRect()
		const row = control.getBoundingClientRect()
		expect(row.left - list.left).toBe(26)
		expect(row.right).toBe(list.right)
	})
})

describe.runIf(inBrowser)("a row's leading slot", () => {
	it("keeps its icon at the icon size, not the row's width", () => {
		const made = create()
		made.set("title", "general")
		const icon = document.createElement("span")
		icon.style.cssText = "display: block; width: 100%; height: 100%"
		const slot = addSlot(made, "leading", icon)
		// As the host makes it: the slot primitive's own node, which Tessera's base sheet styles too.
		slot.dataset.ts = "slot"
		inList(made)
		const size = matchMedia("(width >= 48rem)").matches ? 16 : 20
		const box = icon.getBoundingClientRect()
		expect([box.width, box.height]).toEqual([size, size])
	})
})

describe.runIf(inBrowser)("a root's typeface", () => {
	const typeface = (role: string) => {
		const node = document.createElement("span")
		node.dataset.ts = "text"
		node.dataset.role = role
		document.body.append(node)
		return getComputedStyle(node).fontFamily
	}

	it("is the theme's, not the page's, and a role that names one keeps its own", () => {
		document.body.style.fontFamily = "serif"
		try {
			expect(typeface("body")).toContain("Inter")
			expect(typeface("code")).toContain("monospace")
		} finally {
			document.body.style.fontFamily = ""
		}
	})
})
