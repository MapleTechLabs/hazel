// @vitest-environment jsdom
import { describe, expect, test } from "vitest"
import { appKeymap } from "~/lib/keybindings/app-keymap"
import { channelKeysOf } from "@hazel/shared-screens/chat/pages/channel/host"
import { collectKeyStream } from "../test/key-stream"
import { channelHotkeysStream, globalTypingStream } from "./channel-page-host"

/** The channel page's Discord keys and typing from real `keydown`s: from the composer, and while a dialog is open. */

const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
const mod = (init: KeyboardEventInit): KeyboardEventInit =>
	isMac ? { ...init, metaKey: true } : { ...init, ctrlKey: true }
const run = (act: Parameters<typeof collectKeyStream>[1], isDialogOpen = false) =>
	collectKeyStream(channelHotkeysStream(channelKeysOf(appKeymap.defaults), isDialogOpen), act)

// jsdom has no `isContentEditable`, which the bindings read to tell typing apart (browsers have it).
if (!("isContentEditable" in HTMLElement.prototype))
	Object.defineProperty(HTMLElement.prototype, "isContentEditable", {
		get(this: HTMLElement) {
			return this.getAttribute("contenteditable") === "true"
		},
	})

const composer = () => {
	const editable = document.createElement("div")
	editable.setAttribute("contenteditable", "true")
	document.body.append(editable)
	return editable
}

describe("channel hotkeys", () => {
	test("from the composer: the pickers, upload, pins and the page keys; plain Escape is the editor's", async () => {
		const editable = composer()
		const fired = await run((press) => {
			press(mod({ key: "e" }), editable)
			press(mod({ key: "g" }), editable)
			press(mod({ key: "U", shiftKey: true }), editable)
			press(mod({ key: "p" }), editable)
			press({ key: "PageUp" }, editable)
			press({ key: "PageDown" }, editable)
			press({ key: "Escape" }, editable)
		})
		editable.remove()
		expect(fired).toEqual(["EmojiPicker", "GifPicker", "Upload", "Pins", "ScrollUp", "ScrollDown"])
	})

	test("keys pressed inside the AI panel are left to it: nothing fires, nothing is prevented", async () => {
		const panel = document.createElement("aside")
		panel.setAttribute("data-ai-panel", "")
		const textarea = document.createElement("textarea")
		const closeButton = document.createElement("button")
		panel.append(textarea, closeButton)
		document.body.append(panel)
		const prevented: Array<boolean> = []
		const fired = await run((press) => {
			prevented.push(press(mod({ key: "e" }), textarea).defaultPrevented)
			prevented.push(press(mod({ key: "U", shiftKey: true }), textarea).defaultPrevented)
			prevented.push(press({ key: "PageDown" }, textarea).defaultPrevented)
			prevented.push(press({ key: "Escape" }, closeButton).defaultPrevented)
		})
		panel.remove()
		expect(fired).toEqual([])
		expect(prevented).toEqual([false, false, false, false])
	})

	test("Escape outside a field marks the channel read and leaves the event to others", async () => {
		const prevented: Array<boolean> = []
		const fired = await run((press) => prevented.push(press({ key: "Escape" }).defaultPrevented))
		expect(fired).toEqual(["MarkRead"])
		expect(prevented).toEqual([false])
	})

	test("while a picker or menu is open only the toggles stay bound", async () => {
		const fired = await run((press) => {
			press({ key: "PageDown" })
			press({ key: "Escape" })
			press(mod({ key: "U", shiftKey: true }))
			press(mod({ key: "e" }))
		}, true)
		expect(fired).toEqual(["EmojiPicker"])
	})

	test("typing outside a field goes to the composer; in a field, a dialog or with a modifier it does not", async () => {
		const editable = composer()
		const dialog = document.createElement("div")
		dialog.setAttribute("role", "dialog")
		const inside = document.createElement("button")
		dialog.append(inside)
		document.body.append(dialog)
		const typed = await collectKeyStream(globalTypingStream, (press) => {
			press({ key: "h" })
			press({ key: "i" }, editable)
			press({ key: "j" }, inside)
			press(mod({ key: "k" }))
			press({ key: "Enter" })
		})
		editable.remove()
		dialog.remove()
		expect(typed).toEqual([{ _tag: "Text", text: "h" }])
	})

	test("Space on a focused control is the control's: it is not typed, so its click still fires", async () => {
		const button = document.createElement("button")
		const label = document.createElement("span")
		button.append(label)
		const toggle = document.createElement("div")
		toggle.setAttribute("role", "switch")
		toggle.tabIndex = 0
		// A focused message is no control: an article in the list's log, out of the tab order.
		const list = document.createElement("div")
		list.setAttribute("role", "log")
		const message = document.createElement("div")
		message.setAttribute("role", "article")
		message.tabIndex = -1
		list.append(message)
		document.body.append(button, toggle, list)
		const prevented: Array<boolean> = []
		const typed = await collectKeyStream(globalTypingStream, (press) => {
			prevented.push(press({ key: " " }, button).defaultPrevented)
			prevented.push(press({ key: " " }, label).defaultPrevented)
			prevented.push(press({ key: " " }, toggle).defaultPrevented)
			// A letter on a button still starts a message; so does Space on a message or the page.
			prevented.push(press({ key: "a" }, button).defaultPrevented)
			prevented.push(press({ key: " " }, message).defaultPrevented)
			prevented.push(press({ key: " " }).defaultPrevented)
		})
		button.remove()
		toggle.remove()
		list.remove()
		expect(typed).toEqual([
			{ _tag: "Text", text: "a" },
			{ _tag: "Text", text: " " },
			{ _tag: "Text", text: " " },
		])
		expect(prevented).toEqual([false, false, false, true, true, true])
	})

	test("letters on a native select or in a listbox are its type-ahead; on the page they are typed", async () => {
		const select = document.createElement("select")
		const listbox = document.createElement("div")
		listbox.setAttribute("role", "listbox")
		const option = document.createElement("div")
		option.setAttribute("role", "option")
		listbox.append(option)
		document.body.append(select, listbox)
		const prevented: Array<boolean> = []
		const typed = await collectKeyStream(globalTypingStream, (press) => {
			prevented.push(press({ key: "b" }, select).defaultPrevented)
			prevented.push(press({ key: "c" }, option).defaultPrevented)
			prevented.push(press({ key: "d" }).defaultPrevented)
		})
		select.remove()
		listbox.remove()
		expect(typed).toEqual([{ _tag: "Text", text: "d" }])
		expect(prevented).toEqual([false, false, true])
	})
})
