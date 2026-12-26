/**
 * The `GifPicker` extension on the web (`emoji-gif-picker`): drawn into the `ts:ext`
 * placeholder, a non-modal panel like today's (`gif-picker/view.ts`): the search field, category
 * chips while nothing is typed, two columns of stills that animate under the pointer or focus, a
 * pager at the end and the KLIPY attribution. The screen owns the search: typing raises `query`
 * (after 300ms), a chip `category`, scrolling near the end `reachEnd`, "Try again" `retry`. A press
 * picks (`select` with the GIF's URL); Escape or a press outside raises `dismiss`.
 * Registered on import: `primitives.ts` loads every file in this folder.
 */
import type { GifItem } from "../../../extensions/GifPicker.ts"
import { GifPicker } from "../../../extensions/GifPicker.ts"
import { hazelAppStyles } from "../../../style/hazel.ts"
import { webExtension } from "../../extensions.ts"
import { applyWebStyle } from "../../style.ts"
import { focusElement } from "../../focus/focusable.ts"
import { trackPlacement } from "../../focus/position.ts"
import { makePopoverPanel } from "../../focus/surface.ts"
import { glyph } from "../../icons.ts"
import { flag, part } from "../define.ts"
import { ensureSheet } from "../list/runtime.ts"
import { gridStep, openerRect } from "./emojiPicker.ts"
import { controlledOverlay } from "./overlay.ts"
import { spinner } from "./spinner.ts"

const COLUMNS = 2
const DEBOUNCE_MS = 300
/** Today's 12 chips at most. */
const CHIPS = 12

// Visual styling lives in `hazelAppStyles.gif*` (`src/style/hazel.ts`). Only the WebKit search
// cancel pseudo-element, masonry column count, nested spinner size, and what the vocabulary has no
// option for stay in this renderer sheet: the results are what their state (a spinner, a failure)
// pins to, and the search field's box shows its focus, not the input.
const css = `
/* The panel draws in the top layer, so its placeholder takes no room under the composer. */
[data-ts=ext][data-ext=GifPicker] { margin: 0; }
[data-ts-part=gifPanel] { width: min(calc(100vw - var(--ts-space-4)), calc(var(--ts-space-20) * 5)); height: min(var(--ts-space-105), 60dvh); }
[data-ts-part=gifPanel][data-open] { display: flex; flex-direction: column; }
[data-ts-part=gifPanel]:not([data-open]) { display: none; }
[data-ts-part=gifPanel] [data-ts-part=gifResults] { position: relative; overscroll-behavior: contain; }
[data-ts-part=gifPanel] [data-ts-part=search]:is(:focus, :focus-visible) { outline: none; }
[data-ts-part=gifPanel] [data-ts-part=gifs] { columns: 2; column-gap: var(--ts-space-2); list-style: none; margin: 0; padding: 0; }
[data-ts-part=gifPanel] [data-ts-part=gif] { display: block; break-inside: avoid; }
[data-ts-part=gifPanel] [data-ts-part=search]::-webkit-search-cancel-button { display: none; }
[data-ts-part=gifPanel] [data-ts-spinner] { width: var(--ts-space-5); height: var(--ts-space-5); color: var(--ts-color-muted-fg); }
`

const textPart = (document: Document, tagName: string, name: string, text: string) => {
	const node = part(document, tagName, name)
	node.textContent = text
	return node
}

export const extension = webExtension(GifPicker, (container, initial, send) => {
	const document = container.ownerDocument
	ensureSheet(document, "gifPicker", css)
	const panel = makePopoverPanel(part(document, "div", "gifPanel"))
	applyWebStyle(panel, hazelAppStyles.gifPanel)
	panel.setAttribute("role", "dialog")
	panel.setAttribute("aria-label", "GIF picker")
	const header = part(document, "div", "gifHeader")
	applyWebStyle(header, hazelAppStyles.gifHeader)
	const box = part(document, "label", "gifSearchBox")
	applyWebStyle(box, hazelAppStyles.gifSearchBox)
	const icon = part(document, "span", "gifSearchIcon")
	applyWebStyle(icon, hazelAppStyles.gifSearchIcon)
	icon.setAttribute("aria-hidden", "true")
	glyph(icon, "search")
	const search = part(document, "input", "search") as HTMLInputElement
	applyWebStyle(search, hazelAppStyles.gifSearchInput)
	search.type = "search"
	search.placeholder = "Search KLIPY"
	search.setAttribute("aria-label", "Search GIFs")
	search.autocomplete = "off"
	box.append(icon, search)
	header.append(box)
	const chips = part(document, "div", "gifChips")
	applyWebStyle(chips, hazelAppStyles.gifChips)
	const results = part(document, "div", "gifResults")
	applyWebStyle(results, hazelAppStyles.gifResults)
	results.dataset.scroll = ""
	const footer = part(document, "div", "gifFooter")
	applyWebStyle(footer, hazelAppStyles.gifFooter)
	const link = textPart(document, "a", "gifAttribution", "Powered by KLIPY") as HTMLAnchorElement
	applyWebStyle(link, hazelAppStyles.gifAttribution)
	link.href = "https://klipy.com"
	link.target = "_blank"
	link.rel = "noopener noreferrer"
	footer.append(link)
	panel.append(header, chips, results, footer)
	container.append(panel)
	let props = initial
	let opener: Element | null = null
	let timer: ReturnType<typeof setTimeout> | undefined
	let hovered: string | undefined

	const tiles = () => [...results.querySelectorAll<HTMLButtonElement>("[data-ts-part=gif]")]
	const retryButton = (name: string, label: string, event: "retry" | "retryCategories") => {
		const button = textPart(document, "button", name, label) as HTMLButtonElement
		applyWebStyle(button, name === "gifRetry" ? hazelAppStyles.gifRetry : hazelAppStyles.gifLink)
		button.type = "button"
		button.addEventListener("click", () => send(event, {}))
		return button
	}
	const state = (...children: Array<Node>) => {
		const node = part(document, "div", "gifState")
		applyWebStyle(node, hazelAppStyles.gifState)
		node.append(...children)
		return node
	}

	const drawChips = () => {
		const categories = props.categories ?? []
		const searching = search.value.trim() !== ""
		if (searching || (categories.length === 0 && props.categoriesFailed !== true)) {
			chips.hidden = true
			return chips.replaceChildren()
		}
		chips.hidden = false
		if (props.categoriesFailed === true) {
			chips.dataset.tsPart = "gifNote"
			applyWebStyle(chips, hazelAppStyles.gifNote)
			return chips.replaceChildren(
				document.createTextNode("Couldn't load categories."),
				retryButton("gifLink", "Try again", "retryCategories"),
			)
		}
		chips.dataset.tsPart = "gifChips"
		applyWebStyle(chips, hazelAppStyles.gifChips)
		chips.replaceChildren(
			...categories.slice(0, CHIPS).map((category) => {
				const chip = textPart(document, "button", "gifChip", category.label) as HTMLButtonElement
				applyWebStyle(chip, hazelAppStyles.gifChip)
				chip.type = "button"
				const on = props.category === category.query
				flag(chip, "selected", on)
				chip.setAttribute("aria-pressed", on ? "true" : "false")
				chip.addEventListener("click", () => send("category", { query: on ? "" : category.query }))
				return chip
			}),
		)
	}

	const tile = (gif: GifItem, index: number) => {
		const button = part(document, "button", "gif") as HTMLButtonElement
		applyWebStyle(button, hazelAppStyles.gifTile)
		button.type = "button"
		button.tabIndex = index === 0 ? 0 : -1
		button.setAttribute("aria-label", gif.title || "GIF")
		button.style.aspectRatio = `${gif.width} / ${gif.height}`
		const image = part(document, "img", "gifImg") as HTMLImageElement
		applyWebStyle(image, hazelAppStyles.gifImg)
		image.alt = ""
		image.loading = "lazy"
		image.draggable = false
		image.src = hovered === gif.url ? gif.animated : gif.still
		button.append(image)
		// The still, animating while hovered or focused (today's jpg, then webp).
		const animate = (on: boolean) => {
			hovered = on ? gif.url : hovered === gif.url ? undefined : hovered
			image.src = on ? gif.animated : gif.still
		}
		button.addEventListener("pointerenter", () => animate(true))
		button.addEventListener("pointerleave", () => animate(false))
		button.addEventListener("focus", () => animate(true))
		button.addEventListener("blur", () => animate(false))
		button.addEventListener("click", () => send("select", { url: gif.url }))
		return button
	}

	const drawResults = () => {
		results.setAttribute("aria-busy", props.status === "loading" ? "true" : "false")
		if (props.status === "failed") {
			const failure = props.failure ?? {
				title: "GIFs are unavailable",
				description: "Please try again.",
			}
			const title = textPart(document, "span", "gifStateTitle", failure.title)
			applyWebStyle(title, hazelAppStyles.gifStateTitle)
			const node = state(
				title,
				textPart(document, "span", "gifStateText", failure.description),
				retryButton("gifRetry", "Try again", "retry"),
			)
			node.setAttribute("role", "alert")
			return results.replaceChildren(node)
		}
		const gifs = props.gifs ?? []
		if (props.status === "loading" || (props.status === undefined && gifs.length === 0))
			return results.replaceChildren(state(spinner(document, "gifSpinner")))
		if (gifs.length === 0) {
			const title = textPart(document, "span", "gifStateTitle", "No GIFs found")
			applyWebStyle(title, hazelAppStyles.gifStateTitle)
			return results.replaceChildren(
				state(title, textPart(document, "span", "gifStateText", "Try another search.")),
			)
		}
		const list = part(document, "div", "gifs")
		list.setAttribute("aria-label", "GIF results")
		list.append(...gifs.map(tile))
		const pager = part(document, "div", "gifPager")
		applyWebStyle(pager, hazelAppStyles.gifPager)
		if (props.paging === "loading") pager.append(spinner(document, "gifSpinner"))
		else if (props.paging === "failed") {
			pager.setAttribute("role", "alert")
			pager.append(
				document.createTextNode(props.failure?.title ?? "GIFs are unavailable"),
				retryButton("gifRetry", "Try again", "retry"),
			)
		}
		results.replaceChildren(list, ...(pager.childNodes.length === 0 ? [] : [pager]))
	}

	const draw = () => {
		drawChips()
		drawResults()
	}

	search.addEventListener("input", () => {
		drawChips()
		if (timer !== undefined) clearTimeout(timer)
		timer = setTimeout(() => send("query", { text: search.value.trim() }), DEBOUNCE_MS)
	})
	search.addEventListener("keydown", (event) => {
		if (event.key !== "ArrowDown") return
		event.preventDefault()
		focusElement(tiles()[0])
	})
	// `GridListLoadMoreItem` with `scrollOffset={0.5}`: half a view from the end asks for more.
	results.addEventListener(
		"scroll",
		() => {
			if (props.paging !== "idle") return
			if (results.scrollTop + results.clientHeight >= results.scrollHeight - results.clientHeight * 0.5)
				send("reachEnd", {})
		},
		{ passive: true },
	)
	results.addEventListener("keydown", (event) => {
		const all = tiles()
		const at = all.findIndex((each) => each === document.activeElement)
		const next = at < 0 ? undefined : gridStep(event.key, at, all.length, COLUMNS)
		if (next === undefined) return
		event.preventDefault()
		for (const each of all) each.tabIndex = each === all[next] ? 0 : -1
		focusElement(all[next])
	})

	const overlay = controlledOverlay({
		outer: container,
		panel,
		modal: false,
		layer: () => ({ dismissOnOutside: true, returnFocus: opener, initialFocus: () => search }),
		place: () =>
			trackPlacement(panel, () => openerRect(opener, container), {
				side: "top",
				align: "start",
				gap: 8,
			}),
		// Opening starts over: trending and the chips (today's `open`).
		beforeShow: () => {
			if (search.value !== "") {
				search.value = ""
				send("query", { text: "" })
			}
			draw()
		},
		onDismiss: () => send("dismiss", {}),
	})
	const apply = (next: typeof initial) => {
		props = next
		if (next.open && !overlay.isShown()) opener = document.activeElement
		draw()
		overlay.setOpen(next.open)
	}
	apply(initial)
	return {
		update: apply,
		dispose: () => {
			if (timer !== undefined) clearTimeout(timer)
			overlay.dispose()
			panel.remove()
		},
	}
})
