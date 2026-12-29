/**
 * `ts:searchField`: a search box (`input type=search`, role `searchbox`) with a leading search icon and
 * the revision pair. Enter submits; Escape clears through the same `change` path as typing.
 * `submitLabel` (default `search`) is the keyboard's return key; `next` moves Enter to the next field.
 *
 * A command field (`style` `bare`, a palette's header) adds three things a screen drives:
 * - `completion`: the rest of a suggestion, drawn after the typed text while the caret is at the end;
 *   Tab or the right arrow there raises `accept`.
 * - `token`: a pill before the text (a scope); Backspace in an empty field raises `clearToken`.
 * - `keys`: chords the screen takes (`ArrowDown`, `ctrl+j`), each raising `key` in place of the field's
 *   own handling. Beside a `listbox` list the field is its combobox, and names the list's current row.
 */
import { svg } from "../../icons.ts"
import { uniqueId } from "../../unique-id.ts"
import { ariaKeys } from "../aria-keys.ts"
import { definePrimitive, flag, option, part, type Primitive } from "../define.ts"
import { enterKeyHint, fire, focusNextField, revisioned } from "./field.ts"
import { ensureStyles } from "./styles.ts"

/** `ctrl+alt+shift+meta+key`, in the order `Spec`'s `KeyChord` reads. */
export const chordOf = (event: KeyboardEvent): string =>
	`${event.ctrlKey ? "ctrl+" : ""}${event.altKey ? "alt+" : ""}${event.shiftKey ? "shift+" : ""}${event.metaKey ? "meta+" : ""}${event.key}`

/** Black or white, whichever reads on `hex` (WCAG relative luminance). */
export const inkOn = (hex: string): string => {
	const channel = (at: number) => {
		const c = parseInt(hex.slice(at, at + 2), 16) / 255
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
	}
	const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
	return luminance > 0.179 ? "#000000" : "#ffffff"
}

const LISTBOX = '[data-ts="list"][data-role="listbox"]'

export const primitive = definePrimitive("searchField", ({ document, tag, outer }) => {
	ensureStyles(document)
	const node = outer("div")
	const icon = part(document, "span", "icon")
	icon.setAttribute("aria-hidden", "true")
	icon.innerHTML = svg("search")
	const token = part(document, "span", "token")
	token.hidden = true
	const input = part(document, "input", "input") as HTMLInputElement
	input.type = "search"
	input.dataset.tsFocus = ""
	input.setAttribute("aria-label", "Search")
	// The rest of the suggestion: shown, never typed, so assistive tech hears it through the option.
	const completion = part(document, "span", "completion")
	completion.setAttribute("aria-hidden", "true")
	completion.hidden = true
	// The `/` key cap, shown while the field is empty (`pk0-search-hint`).
	const shortcut = part(document, "kbd", "shortcut")
	shortcut.setAttribute("aria-hidden", "true")
	shortcut.hidden = true
	node.append(icon, token, input, completion, shortcut)

	const syncShortcut = () => {
		shortcut.hidden = shortcut.textContent === "" || input.value !== ""
	}
	// The completion stands where the typed text ends, measured in the input's own font.
	const measure = document.createElement("canvas").getContext("2d")
	const atEnd = () =>
		input.selectionStart === input.value.length && input.selectionEnd === input.value.length
	const syncCompletion = () => {
		const shown = completion.textContent !== "" && input.value !== "" && atEnd()
		completion.hidden = !shown
		if (!shown || measure === null) return
		const style = document.defaultView?.getComputedStyle(input)
		if (style === undefined) return
		measure.font = style.font
		const typed = measure.measureText(input.value).width
		const start = input.offsetLeft + parseFloat(style.paddingLeft) - input.scrollLeft
		node.style.setProperty("--ts-completion-at", `${start + typed}px`)
	}
	input.addEventListener("input", () => {
		syncShortcut()
		syncCompletion()
	})
	for (const event of ["keyup", "click", "select", "scroll"]) input.addEventListener(event, syncCompletion)

	// Beside a listbox the field is its combobox: it names the current option, which the screen moves.
	let watched: { readonly list: Element; readonly observer: MutationObserver } | undefined
	const syncOption = () => {
		const current = watched?.list.querySelector(
			'[data-ts="item"][data-current] > [data-ts-part="control"]',
		)
		if (current === null || current === undefined) {
			input.removeAttribute("aria-activedescendant")
			return
		}
		if (current.id === "") current.id = uniqueId("option")
		input.setAttribute("aria-activedescendant", current.id)
	}
	const watch = () => {
		if (watched !== undefined || !node.isConnected) return
		let scope: Element | null = node.parentElement
		while (scope !== null && scope.querySelector(LISTBOX) === null) scope = scope.parentElement
		const list = scope?.querySelector(LISTBOX)
		if (list === null || list === undefined) return
		const content = list.querySelector('[data-ts-part="content"][role="listbox"]') ?? list
		if (content.id === "") content.id = uniqueId("listbox")
		input.setAttribute("role", "combobox")
		input.setAttribute("aria-controls", content.id)
		input.setAttribute("aria-expanded", "true")
		input.setAttribute("aria-autocomplete", "list")
		const observer = new MutationObserver(syncOption)
		observer.observe(list, { subtree: true, childList: true, attributeFilter: ["data-current"] })
		watched = { list, observer }
		syncOption()
	}
	input.addEventListener("focus", watch)

	const events = () => primitive.events
	const text = revisioned(input, (change) => fire(events(), "change", { ...change }))
	let submitLabel = enterKeyHint(input, null, "search")
	let keys: ReadonlySet<string> = new Set()
	let label: string | undefined
	const named = () => input.setAttribute("aria-label", label ?? (input.placeholder || "Search"))
	input.addEventListener("keydown", (event) => {
		if (event.isComposing) return
		watch()
		// The screen's keys come first: they replace the field's own handling, accepting included
		// (a palette's Tab narrows to a scope before it takes a completion).
		const chord = chordOf(event)
		if (keys.has(chord)) {
			event.preventDefault()
			fire(events(), "key", { chord })
			return
		}
		const offered = !completion.hidden
		if (offered && atEnd() && (event.key === "Tab" || event.key === "ArrowRight") && !event.shiftKey) {
			event.preventDefault()
			fire(events(), "accept", {})
			return
		}
		if (event.key === "Backspace" && input.value === "" && !token.hidden) {
			event.preventDefault()
			fire(events(), "clearToken", {})
			return
		}
		if (event.key === "Enter") {
			event.preventDefault()
			if (submitLabel === "next" && focusNextField(input)) return
			fire(events(), "submit", { ...text.current() })
		} else if (event.key === "Escape" && input.value !== "") {
			// One path for every browser: clear as an edit, so the revision pair sees it.
			event.preventDefault()
			input.value = ""
			input.dispatchEvent(new Event("input", { bubbles: true }))
		}
	})

	const primitive: Primitive = {
		tag,
		outer: node,
		content: node,
		set: (name, value) => {
			if (name === "placeholder") {
				input.placeholder = typeof value === "string" ? value : ""
				named()
			} else if (name === "label") {
				label = typeof value === "string" ? value : undefined
				named()
			} else if (name === "tokenColor") {
				if (typeof value === "string") {
					token.style.setProperty("--ts-token-color", value)
					token.style.setProperty("--ts-token-ink", inkOn(value))
				} else {
					token.style.removeProperty("--ts-token-color")
					token.style.removeProperty("--ts-token-ink")
				}
				flag(token, "colored", typeof value === "string")
			} else if (name === "value") {
				text.receive(value)
				syncShortcut()
				syncCompletion()
			} else if (name === "width") option(node, name, value)
			else if (name === "appearance" || name === "style") option(node, "style", value)
			else if (name === "submitLabel") submitLabel = enterKeyHint(input, value, "search")
			else if (name === "shortcut") {
				shortcut.textContent = typeof value === "string" ? value : ""
				const aria = typeof value === "string" ? ariaKeys(value) : undefined
				if (aria !== undefined) input.setAttribute("aria-keyshortcuts", aria)
				else input.removeAttribute("aria-keyshortcuts")
				syncShortcut()
			} else if (name === "completion") {
				completion.textContent = typeof value === "string" ? value : ""
				syncCompletion()
			} else if (name === "token") {
				token.textContent = typeof value === "string" ? value : ""
				token.hidden = token.textContent === ""
				flag(node, "tokened", !token.hidden)
			} else if (name === "keys") {
				keys = new Set(Array.isArray(value) ? value.filter((key) => typeof key === "string") : [])
			}
		},
		events: undefined,
		dispose: () => watched?.observer.disconnect(),
	}
	return primitive
})
