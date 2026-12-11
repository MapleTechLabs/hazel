/**
 * The modal panel `hz:dialog` and `hz:sheet` share: a native `<dialog>` shown with
 * `showModal()` (the page goes inert, the panel joins the top layer), a header with the title, the
 * content parent, and the layer stack's focus trap and return. Escape, a press on the scrim and the
 * platform's own close request (Android's back) ask to close (`dismiss`); the panel closes when the
 * view sets `open` false.
 */
import { tabbables } from "../../focus/focusable.ts"
import { definePrimitive, part, type Plain, type Primitive } from "../define.ts"
import { controlledOverlay, fire, textOf } from "./overlay.ts"
import { uniqueId } from "../../unique-id.ts"

export interface ModalParts {
	readonly node: HTMLElement
	readonly panel: HTMLDialogElement
	readonly header: HTMLElement
	readonly title: HTMLElement
	/** Asks the view to close. */
	readonly dismiss: () => void
	/** Whether the view listens to `event` (read when the panel shows, once handlers are bound). */
	readonly listens: (event: string) => boolean
	/** Runs just before the panel shows. */
	readonly beforeShow: (run: () => void) => void
	/**
	 * Whether Escape, a press on the scrim and the platform's close request ask to close (a
	 * `persistent` sheet's are ignored); the tag's own buttons still call `dismiss`.
	 */
	readonly dismissible: (allowed: () => boolean) => void
}

/** Adds a tag's own parts; returns its own props' setter (true when it took the prop). */
export type ModalSetup = (parts: ModalParts) => (name: string, value: Plain) => boolean

const createModal = (document: Document, tag: string, node: HTMLElement, setup: ModalSetup): Primitive => {
	const panel = part(document, "dialog", "panel") as HTMLDialogElement
	panel.dataset.hzLayer = ""
	panel.setAttribute("aria-modal", "true")
	panel.setAttribute("role", "dialog")
	const header = part(document, "header", "header")
	const title = part(document, "h2", "title")
	title.id = uniqueId("title")
	header.append(title)
	const content = part(document, "div", "content")
	panel.append(header, content)
	node.append(panel)
	const showing: Array<() => void> = []
	let allowed = () => true
	/** A request from outside the tag's own buttons. */
	const request = () => {
		if (allowed()) fire(primitive, "dismiss")
	}
	const own = setup({
		node,
		panel,
		header,
		title,
		dismiss: () => fire(primitive, "dismiss"),
		listens: (event) => primitive.events?.handlers[event] !== undefined,
		beforeShow: (run) => showing.push(run),
		dismissible: (next) => {
			allowed = next
		},
	})

	const overlay = controlledOverlay({
		outer: node,
		panel,
		modal: true,
		isolate: true,
		layer: () => ({
			// The control the view marked (`button.autoFocus`), else the first stop in the content (its
			// actions come first), not the header's close button.
			initialFocus: () =>
				content.querySelector<HTMLElement>("[data-autofocus]:not([disabled])") ??
				tabbables(content)[0] ??
				null,
		}),
		onDismiss: (reason) => {
			// A parent overlay closing takes this one with it, whatever it allows.
			if (reason === "parent") fire(primitive, "dismiss")
			else request()
		},
		beforeShow: () => showing.forEach((run) => run()),
	})
	// The dialog never closes by itself: a close request the platform raises (Android's back, a
	// close gesture) asks the view, as Escape does. Escape itself is the layer stack's, which
	// prevents the keydown, so no `cancel` follows it. A press on the scrim lands on the dialog
	// outside its box.
	panel.addEventListener("cancel", (event) => {
		event.preventDefault()
		request()
	})
	panel.addEventListener("pointerdown", (event) => {
		if (event.target !== panel) return
		const box = panel.getBoundingClientRect()
		const outside =
			event.clientX < box.left ||
			event.clientX > box.right ||
			event.clientY < box.top ||
			event.clientY > box.bottom
		if (outside) request()
	})

	const primitive: Primitive = {
		tag,
		outer: node,
		content,
		set: (name, value) => {
			if (own(name, value)) return
			if (name === "open") overlay.setOpen(value === true)
			else if (name === "title") {
				title.textContent = textOf(value)
				if (title.textContent === "") panel.removeAttribute("aria-labelledby")
				else panel.setAttribute("aria-labelledby", title.id)
			}
		},
		events: undefined,
		dispose: overlay.dispose,
	}
	return primitive
}

/** A `definePrimitive` for a modal tag. */
export const modalPrimitive = (key: "dialog" | "sheet", setup: ModalSetup) =>
	definePrimitive(key, ({ document, tag, outer }) => createModal(document, tag, outer("div"), setup))
