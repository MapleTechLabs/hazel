// @vitest-environment happy-dom
/**
 * Lane A3: what the overlays do beyond opening. A platform close request, the tooltip's warm spell,
 * the submenu's grace, a dialog's footer, a hover card under the keyboard and pinned, the menu's icon
 * column, the toast stack and a primitive removed while open.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { tabbables } from "../../../focus/focusable.ts"
import { openPanels } from "../../../focus/layers.ts"
import { create, type Primitive, release } from "../../../primitives.ts"
import type { Plain } from "../../define.ts"
import { SUBMENU_GRACE_MS } from "../menu-list.ts"

const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

/** A primitive with `props` set and every event in `on` recorded as `[event, payload]`. */
const mount = (tag: string, props: Readonly<Record<string, Plain>>, on: ReadonlyArray<string> = []) => {
	const primitive = create(document, `hz:${tag}`) as Primitive
	const fired: Array<readonly [string, Plain]> = []
	primitive.events = {
		handlers: Object.fromEntries(on.map((name) => [name, name])),
		dispatch: (event, _handler, payload) => {
			fired.push([event, payload])
			return true
		},
	}
	for (const [name, value] of Object.entries(props)) primitive.set(name, value)
	document.body.append(primitive.outer)
	return { node: primitive.outer, fired, set: primitive.set, content: primitive.content }
}

const part = <E extends Element = HTMLElement>(node: Element, name: string) =>
	node.querySelector(`[data-hz-part=${name}]`) as E
const pointer = (target: Element, type: string) =>
	target.dispatchEvent(new PointerEvent(type, { pointerType: "mouse", bubbles: type === "pointermove" }))
const isOpen = (panel: Element) => panel.hasAttribute("data-open")

afterEach(() => {
	vi.useRealTimers()
	document.body.innerHTML = ""
	document.documentElement.removeAttribute("style")
})

describe("a platform close request", () => {
	it("asks the view to close a dialog, which never closes by itself", async () => {
		const { node, fired } = mount("dialog", { open: true, title: "Rename" }, ["dismiss"])
		await settle()
		const panel = part<HTMLDialogElement>(node, "panel")
		// Android's back, a close gesture: `cancel` with no key behind it.
		const allowed = panel.dispatchEvent(new Event("cancel", { cancelable: true }))
		expect(allowed).toBe(false)
		expect(fired).toEqual([["dismiss", {}]])
		expect(isOpen(panel)).toBe(true)

		// Escape is the layer's: it prevents the keydown, so the browser raises no `cancel` after it.
		const passed = panel.dispatchEvent(
			new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
		)
		expect(passed).toBe(false)
		expect(fired).toEqual([
			["dismiss", {}],
			["dismiss", {}],
		])
	})

	it("asks the view to close the command palette", async () => {
		const { node, fired } = mount("commandPalette", { open: true, groups: [] }, ["dismiss"])
		await settle()
		part(node, "panel").dispatchEvent(new Event("cancel", { cancelable: true }))
		expect(fired).toEqual([["dismiss", {}]])
		// Its close control is a button with a name at every width.
		expect(part(node, "escape").getAttribute("aria-label")).toBe("Close")
		expect(part(node, "escape").querySelector("svg")).not.toBeNull()
	})
})

describe("hz:tooltip warm-up", () => {
	it("waits before the first, then shows the next at once and without its entrance", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
		const bold = mount("tooltip", { label: "Bold" })
		const italic = mount("tooltip", { label: "Italic" })
		// `whenConnected` runs on a microtask.
		await Promise.resolve()
		const [boldBubble, italicBubble] = [part(bold.node, "bubble"), part(italic.node, "bubble")]
		const entrances: Array<Element> = []
		const watch = new MutationObserver((records) => {
			for (const record of records) if (record.target instanceof Element) entrances.push(record.target)
		})
		for (const bubble of [boldBubble, italicBubble])
			watch.observe(bubble, { attributes: true, attributeFilter: ["data-motion"] })
		const entered = async () => {
			await Promise.resolve()
			return new Set(entrances.splice(0))
		}

		pointer(bold.content, "pointerenter")
		vi.advanceTimersByTime(599)
		expect(isOpen(boldBubble)).toBe(false)
		vi.advanceTimersByTime(1)
		expect(isOpen(boldBubble)).toBe(true)
		expect(await entered()).toEqual(new Set([boldBubble]))

		// Sweeping to the next control: no delay, no entrance.
		pointer(bold.content, "pointerleave")
		expect(isOpen(boldBubble)).toBe(false)
		pointer(italic.content, "pointerenter")
		expect(isOpen(italicBubble)).toBe(true)
		expect(await entered()).toEqual(new Set())

		// The spell ends 300ms after the last one hid: the delay and the entrance are back.
		pointer(italic.content, "pointerleave")
		vi.advanceTimersByTime(301)
		pointer(bold.content, "pointerenter")
		expect(isOpen(boldBubble)).toBe(false)
		vi.advanceTimersByTime(600)
		expect(isOpen(boldBubble)).toBe(true)
		expect(await entered()).toEqual(new Set([boldBubble]))
		watch.disconnect()
	})
})

const entries: Plain = [
	{
		entries: [
			{ id: "copy", label: "Copy", icon: "check" },
			{ id: "mute", label: "Mute" },
			{
				id: "notify",
				label: "Notifications",
				entries: [
					{ id: "all", label: "All" },
					{ id: "none", label: "None" },
				],
			},
		],
	},
]

const openMenu = async () => {
	const { node } = mount("menu", { label: "Options", entries }, ["select"])
	part<HTMLButtonElement>(node, "button").click()
	await settle()
	const [panel, submenu] = [...node.querySelectorAll<HTMLElement>(":scope > [data-hz-part=panel]")]
	const [copy, mute, notify] = [...panel!.querySelectorAll<HTMLElement>("[data-hz-part=item]")]
	return { node, panel: panel!, submenu: submenu!, copy: copy!, mute: mute!, notify: notify! }
}

describe("hz:menu", () => {
	it("keeps a submenu open for a moment when the pointer crosses another row", async () => {
		const { submenu, mute, notify } = await openMenu()
		pointer(notify, "pointermove")
		expect(notify.getAttribute("aria-expanded")).toBe("true")
		expect(isOpen(submenu)).toBe(true)

		pointer(mute, "pointermove")
		expect(isOpen(submenu)).toBe(true)
		await settle(SUBMENU_GRACE_MS + 40)
		expect(isOpen(submenu)).toBe(false)
		expect(notify.getAttribute("aria-expanded")).toBe("false")
	})

	it("keeps it once the pointer reaches it, and gives its row the highlight back", async () => {
		const { submenu, mute, notify } = await openMenu()
		pointer(notify, "pointermove")
		pointer(mute, "pointermove")
		expect(mute.hasAttribute("data-highlighted")).toBe(true)
		pointer(submenu, "pointerenter")
		await settle(SUBMENU_GRACE_MS + 40)
		expect(isOpen(submenu)).toBe(true)
		expect(notify.hasAttribute("data-highlighted")).toBe(true)
		expect(mute.hasAttribute("data-highlighted")).toBe(false)
	})

	it("holds the icon column for entries without an icon, in a menu that has one", async () => {
		const { submenu, copy, mute, notify } = await openMenu()
		expect(copy.querySelector("[data-hz-part=itemIcon] > svg")).not.toBeNull()
		const spacer = mute.querySelector("[data-hz-part=itemIcon]")
		expect(spacer?.childElementCount).toBe(0)
		expect(spacer?.getAttribute("aria-hidden")).toBe("true")
		// A submenu is its own column: none of its entries has an icon, so none holds room for one.
		pointer(notify, "pointermove")
		expect(submenu.querySelector("[data-hz-part=itemIcon]")).toBeNull()
	})

	it("closes, and frees the page, when the host removes it while open", async () => {
		const { node, panel } = await openMenu()
		expect(openPanels(document)).toEqual([panel])
		expect(document.documentElement.style.overflow).toBe("hidden")
		release(node)
		expect(openPanels(document)).toEqual([])
		expect(isOpen(panel)).toBe(false)
		expect(document.documentElement.style.overflow).toBe("")
	})
})

const volumeEntries = (value: number): Plain => [
	{
		title: "Grace",
		entries: [
			{
				id: "volume",
				label: "Volume",
				range: { value, min: 0, max: 200, step: 5, valueText: `${value}%` },
			},
			{ id: "mute", label: "Mute for me", checked: false },
		],
	},
]

const openVolumeMenu = async () => {
	const menu = mount("contextMenu", { entries: volumeEntries(100) }, ["select", "change"])
	menu.content.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))
	await settle()
	const panel = menu.node.querySelector<HTMLElement>(":scope > [data-hz-part=panel]")!
	const [volume, mute] = [...panel.querySelectorAll<HTMLElement>("[data-hz-part=item]")]
	return { ...menu, panel, volume: volume!, mute: mute! }
}

const key = (target: Element, name: string) =>
	target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }))

describe("a menu's slider entry", () => {
	it("is a slider named by its label, saying its value", async () => {
		const { volume } = await openVolumeMenu()
		expect(volume.getAttribute("role")).toBe("slider")
		expect(volume.getAttribute("aria-label")).toBe("Volume")
		expect(volume.getAttribute("aria-valuenow")).toBe("100")
		expect(volume.getAttribute("aria-valuemin")).toBe("0")
		expect(volume.getAttribute("aria-valuemax")).toBe("200")
		expect(volume.getAttribute("aria-valuetext")).toBe("100%")
		expect(part(volume, "itemRangeValue").textContent).toBe("100%")
	})

	it("moves with the arrows across, steps through entries with the arrows down, and stays open", async () => {
		const { panel, volume, mute, fired } = await openVolumeMenu()
		expect(document.activeElement).toBe(volume)
		key(volume, "ArrowRight")
		key(volume, "ArrowRight")
		key(volume, "PageDown")
		expect(fired).toEqual([
			["change", { id: "volume", value: 105 }],
			["change", { id: "volume", value: 110 }],
			["change", { id: "volume", value: 60 }],
		])
		key(volume, "Enter")
		expect(isOpen(panel)).toBe(true)
		key(volume, "ArrowDown")
		expect(document.activeElement).toBe(mute)
	})

	it("takes the Model's value in place while open: the same node, and the focus stays", async () => {
		const { set, panel, volume, fired } = await openVolumeMenu()
		key(volume, "ArrowRight")
		set("entries", volumeEntries(105))
		const [after] = [...panel.querySelectorAll<HTMLElement>("[data-hz-part=item]")]
		expect(after).toBe(volume)
		expect(document.activeElement).toBe(volume)
		expect(volume.getAttribute("aria-valuenow")).toBe("105")
		expect(part(volume, "itemRangeValue").textContent).toBe("105%")
		key(volume, "ArrowRight")
		expect(fired.at(-1)).toEqual(["change", { id: "volume", value: 110 }])
	})
})

describe("hz:dialog footer", () => {
	it("holds the scroller's foot, and leaves the slots of what is inside the dialog alone", async () => {
		const { content } = mount("dialog", { open: true, title: "Rename" }, ["dismiss"])
		const slot = (name: string) => {
			const node = document.createElement("span")
			node.dataset.hzSlot = name
			return node
		}
		const footer = slot("actions")
		// A banner in the body: its `content` part and `actions` slot have the dialog's names.
		const banner = document.createElement("div")
		banner.dataset.hz = "banner"
		const bannerContent = document.createElement("div")
		bannerContent.dataset.hzPart = "content"
		const bannerActions = slot("actions")
		bannerContent.append(bannerActions)
		banner.append(bannerContent)
		content.append(banner, footer)
		await settle()
		const drawn = getComputedStyle(footer)
		expect(drawn.position).toBe("sticky")
		// The scroller's padding is the foot already: an inset on top of it lifts the footer over the body.
		expect(drawn.bottom).toBe("0px")
		expect(getComputedStyle(content).display).toBe("grid")
		expect(getComputedStyle(bannerActions).position).not.toBe("sticky")
		expect(getComputedStyle(bannerContent).display).not.toBe("grid")
	})
})

/** A hover card over a chip that something else describes already, with a link in the card. */
const hoverCard = () => {
	document.body.innerHTML = `<p id="hint">Customer</p><button id="elsewhere">x</button>`
	const mounted = mount("popover", { trigger: "hover", open: true }, ["dismiss"])
	const anchor = document.createElement("span")
	anchor.dataset.hzSlot = "anchor"
	const control = document.createElement("button")
	control.setAttribute("aria-describedby", "hint")
	anchor.append(control)
	const card = document.createElement("div")
	const link = document.createElement("a")
	link.href = "/customers/acme"
	card.append("Acme, 12 seats", link)
	mounted.content.append(anchor, card)
	return { ...mounted, panel: part(mounted.node, "panel"), control, card, link }
}

describe("hz:popover trigger hover", () => {
	it("is described by its card, and shows it while the keyboard's focus is on the anchor", async () => {
		const { fired, panel, control, card } = hoverCard()
		await settle()
		// Beside what described the chip before, and by the card alone (the panel holds the chip too).
		expect(card.id).not.toBe("")
		expect(control.getAttribute("aria-describedby")).toBe(`hint ${card.id}`)
		expect(isOpen(panel)).toBe(false)

		control.focus()
		await settle()
		// happy-dom matches `:focus-visible` for a focused control, as a browser does after a key.
		expect(isOpen(panel)).toBe(true)
		expect(document.activeElement).toBe(control)

		control.blur()
		await settle()
		expect(isOpen(panel)).toBe(false)
		expect(fired).toEqual([["dismiss", {}]])
	})

	it("keeps the card's controls out of Tab's reach, whenever they arrive", async () => {
		const { panel, control, card, link } = hoverCard()
		await settle()
		control.focus()
		await settle()
		expect(isOpen(panel)).toBe(true)
		// Tab from the chip would pick the link, and the card hides on that blur.
		expect(link.hasAttribute("inert")).toBe(true)
		expect(tabbables(panel)).toEqual([control])
		// The card itself is not inert: inert content describes nothing.
		expect(card.hasAttribute("inert")).toBe(false)

		const late = document.createElement("button")
		card.append(late)
		await settle()
		expect(late.hasAttribute("inert")).toBe(true)
		expect(tabbables(panel)).toEqual([control])
	})

	it("becomes a press popover where it stands when it is pinned while showing", async () => {
		const { fired, set, panel, control, card, link } = hoverCard()
		const elsewhere = document.getElementById("elsewhere")!
		await settle()
		control.focus()
		await settle()
		// A hover card ignores a press outside.
		elsewhere.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
		expect(fired).toEqual([])

		// Enter on the chip: the view pins the card.
		set("trigger", "press")
		expect(isOpen(panel)).toBe(true)
		expect(panel.getAttribute("role")).toBe("dialog")
		expect(link.hasAttribute("inert")).toBe(false)
		expect(tabbables(panel)).toEqual([control, link])
		// Only the card's id leaves the chip's description.
		expect(control.getAttribute("aria-describedby")).toBe("hint")
		expect(card.id).not.toBe("")
		// Focus moves in, a press outside asks to close, and closing gives focus back to the chip.
		expect(document.activeElement).toBe(link)
		await settle()
		expect(isOpen(panel)).toBe(true)
		elsewhere.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
		expect(fired).toEqual([["dismiss", {}]])
		set("open", false)
		await settle()
		expect(isOpen(panel)).toBe(false)
		expect(document.activeElement).toBe(control)
	})
})

describe("hz:toast", () => {
	it("offsets the older toasts by the newer ones", async () => {
		const first = mount("toast", { open: true, title: "Saved" })
		await settle()
		const second = mount("toast", { open: true, title: "Sent" })
		await settle()
		const offset = (node: Element) => part(node, "panel").style.getPropertyValue("--hz-toast-offset")
		// happy-dom lays nothing out, so each toast is the gap alone.
		expect(offset(second.node)).toBe("0px")
		expect(offset(first.node)).toBe("8px")
	})
})

describe("an overlay removed while open", () => {
	it("leaves the layer stack and releases the page", async () => {
		const { node } = mount("emojiPicker", { open: true }, ["dismiss"])
		await settle()
		const panel = part(node, "panel")
		expect(openPanels(document)).toEqual([panel])
		expect(document.documentElement.style.overflow).toBe("hidden")
		release(node)
		expect(openPanels(document)).toEqual([])
		expect(isOpen(panel)).toBe(false)
		expect(document.documentElement.style.overflow).toBe("")
	})
})
