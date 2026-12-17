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
import { registerWebExtension } from "../../extensions.ts"
import { focusElement } from "../../focus/focusable.ts"
import { trackPlacement } from "../../focus/position.ts"
import { makePopoverPanel } from "../../focus/surface.ts"
import { glyph } from "../../icons.ts"
import { flag, part } from "../define.ts"
import { gridStep, openerRect } from "@mapletechlabs/tessera/web/primitives/overlays/emojiPicker"
import { controlledOverlay } from "./overlay.ts"
import { spinner } from "./spinner.ts"

const COLUMNS = 2
const DEBOUNCE_MS = 300
/** Today's 12 chips at most. */
const CHIPS = 12

// Today's classes (`gif-picker/view.ts`), tokens only: the panel `h-[420px] w-[400px]
// border-fg/15 bg-overlay shadow-lg`, chips as `toggleChip` `h-7 text-xs`, `columns-2 gap-2` tiles
// `rounded-md bg-muted/60`, the footer `border-t px-3 py-1.5` with `text-3xs` attribution. The
// corners and the search field's place are the emoji picker's, which it swaps with in one spot;
// the rows under the field make up the 4px its header gives up.
const css = `
/* The panel draws in the top layer, so its placeholder takes no room under the composer. */
[data-ts=ext][data-ext=GifPicker] { margin: 0; }
[data-ts-part=gifPanel] {
	display: flex; flex-direction: column; overflow: hidden; box-sizing: border-box;
	width: min(calc(100vw - var(--ts-space-4)), calc(var(--ts-space-20) * 5)); height: min(var(--ts-space-105), 60dvh);
	border: 1px solid var(--ts-color-overlay-border); border-radius: var(--ts-radius-xl);
	background: var(--ts-color-overlay); color: var(--ts-color-overlay-fg); box-shadow: var(--ts-shadow-lg);
	font-family: var(--ts-font-sans);
}
@media (width >= 48rem) { [data-ts-part=gifPanel] { width: calc(var(--ts-space-20) * 5); height: var(--ts-space-105); } }
[data-ts-part=gifPanel] [data-ts-part=gifHeader] { flex: none; padding: var(--ts-space-2) var(--ts-space-2) var(--ts-space-1); }
[data-ts-part=gifPanel] [data-ts-part=gifSearchBox] {
	display: flex; align-items: center; gap: var(--ts-space-2); min-height: var(--ts-space-9);
	padding-inline: var(--ts-space-2_5); border-radius: var(--ts-radius-lg); background: var(--ts-color-field); color: var(--ts-color-muted-fg);
}
[data-ts-part=gifPanel] [data-ts-part=gifSearchBox]:is(:hover, :focus-within) { background: var(--ts-color-field-hover); }
[data-ts-part=gifPanel] [data-ts-part=gifSearchBox] > [data-ts-part=gifSearchIcon] { width: var(--ts-space-4); height: var(--ts-space-4); flex: none; }
[data-ts-part=gifPanel] [data-ts-part=search] {
	flex: 1; min-width: 0; border: 0; background: transparent; color: var(--ts-color-fg); outline: none;
	font-size: var(--ts-text-body-size); line-height: var(--ts-text-body-leading);
}
[data-ts-part=gifPanel] [data-ts-part=search]:is(:focus, :focus-visible) { outline: none; }
[data-ts-part=gifPanel] [data-ts-part=search]::placeholder { color: var(--ts-color-muted-fg); opacity: 1; }
[data-ts-part=gifPanel] [data-ts-part=search]::-webkit-search-cancel-button { display: none; }
[data-ts-part=gifPanel] [data-ts-part=gifChips] { display: flex; flex: none; gap: var(--ts-space-1_5); overflow-x: auto; padding: var(--ts-space-1) var(--ts-space-3); scrollbar-width: none; }
[data-ts-part=gifPanel] [data-ts-part=gifChip] {
	flex: none; height: var(--ts-space-7); padding-inline: var(--ts-space-2_5); border: 1px solid var(--ts-color-border);
	border-radius: var(--ts-radius-md); background: transparent; color: var(--ts-color-muted-fg); cursor: pointer;
	font: inherit; font-weight: var(--ts-weight-strong); font-size: var(--ts-text-caption-size); line-height: var(--ts-text-caption-leading); white-space: nowrap;
}
[data-ts-part=gifPanel] [data-ts-part=gifChip]:hover { background: var(--ts-color-secondary); color: var(--ts-color-fg); }
[data-ts-part=gifPanel] [data-ts-part=gifChip][data-selected] { background: var(--ts-color-chip-selected); border-color: var(--ts-color-chip-selected-border); color: var(--ts-color-fg); }
[data-ts-part=gifPanel] [data-ts-part=gifNote] { display: flex; flex: none; align-items: center; gap: var(--ts-space-2); padding: var(--ts-space-1) var(--ts-space-3); color: var(--ts-color-muted-fg); font-size: var(--ts-text-caption-size); }
[data-ts-part=gifPanel] [data-ts-part=gifResults] { position: relative; flex: 1; overflow-x: hidden; overflow-y: auto; padding: var(--ts-space-1) var(--ts-space-3) 0; overscroll-behavior: contain; }
[data-ts-part=gifPanel] [data-ts-part=gifs] { columns: 2; column-gap: var(--ts-space-2); margin: 0; padding: 0; list-style: none; }
[data-ts-part=gifPanel] [data-ts-part=gif] {
	display: block; width: 100%; margin-bottom: var(--ts-space-2); padding: 0; border: 0; overflow: hidden; break-inside: avoid;
	border-radius: var(--ts-radius-md); background: color-mix(in oklab, var(--ts-color-muted) 60%, transparent); cursor: pointer; outline: none;
}
[data-ts-part=gifPanel] [data-ts-part=gif]:hover { opacity: 0.9; }
[data-ts-part=gifPanel] [data-ts-part=gif]:focus-visible { box-shadow: 0 0 0 2px var(--ts-color-ring); }
[data-ts-part=gifPanel] [data-ts-part=gif] > img { display: block; width: 100%; height: 100%; object-fit: cover; }
[data-ts-part=gifPanel] [data-ts-part=gifState] {
	position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
	gap: var(--ts-space-3); padding-inline: var(--ts-space-6); text-align: center; color: var(--ts-color-muted-fg);
	font-size: var(--ts-text-label-size); line-height: var(--ts-text-label-leading);
}
[data-ts-part=gifPanel] [data-ts-part=gifStateTitle] { color: var(--ts-color-fg); font-weight: var(--ts-weight-strong); }
[data-ts-part=gifPanel] [data-ts-part=gifPager] { display: flex; flex-direction: column; align-items: center; gap: var(--ts-space-2); padding-block: var(--ts-space-4); color: var(--ts-color-muted-fg); font-size: var(--ts-text-caption-size); }
[data-ts-part=gifPanel] [data-ts-spinner] { width: var(--ts-space-5); height: var(--ts-space-5); color: var(--ts-color-muted-fg); }
[data-ts-part=gifPanel] [data-ts-part=gifRetry] {
	height: var(--ts-space-8); padding-inline: var(--ts-space-3); border: 1px solid var(--ts-color-border); border-radius: var(--ts-radius-lg);
	background: transparent; color: var(--ts-color-fg); cursor: pointer; font: inherit; font-weight: var(--ts-weight-strong); box-shadow: var(--ts-shadow-xs);
}
[data-ts-part=gifPanel] [data-ts-part=gifRetry]:hover { background: var(--ts-color-secondary); }
[data-ts-part=gifPanel] :is([data-ts-part=gifChip], [data-ts-part=gifRetry], [data-ts-part=gifLink]):focus-visible {
	outline: 2px solid var(--ts-color-ring); outline-offset: 1px;
}
[data-ts-part=gifPanel] [data-ts-part=gifLink] {
	padding: 0; border: 0; background: none; color: var(--ts-color-fg); cursor: pointer; font: inherit; font-weight: var(--ts-weight-strong);
}
[data-ts-part=gifPanel] [data-ts-part=gifLink]:hover { text-decoration: underline; text-underline-offset: 2px; }
[data-ts-part=gifPanel] [data-ts-part=gifFooter] { display: flex; flex: none; justify-content: flex-end; padding: var(--ts-space-1_5) var(--ts-space-3); border-top: 1px solid var(--ts-color-overlay-border); }
[data-ts-part=gifPanel] [data-ts-part=gifAttribution] { color: var(--ts-color-muted-fg); font-size: var(--ts-text-micro-size); font-weight: var(--ts-weight-strong); text-decoration: none; }
[data-ts-part=gifPanel] [data-ts-part=gifAttribution]:hover { color: var(--ts-color-fg); }
`

const installed = new WeakSet<Document>()
const ensureCss = (document: Document) => {
	if (installed.has(document)) return
	installed.add(document)
	const style = document.createElement("style")
	style.dataset.tsRenderer = "gifPicker"
	style.textContent = css
	document.head.append(style)
}

const textPart = (document: Document, tagName: string, name: string, text: string) => {
	const node = part(document, tagName, name)
	node.textContent = text
	return node
}

registerWebExtension(GifPicker, (container, initial, send) => {
	const document = container.ownerDocument
	ensureCss(document)
	const panel = makePopoverPanel(part(document, "div", "gifPanel"))
	panel.setAttribute("role", "dialog")
	panel.setAttribute("aria-label", "GIF picker")
	const header = part(document, "div", "gifHeader")
	const box = part(document, "label", "gifSearchBox")
	const icon = part(document, "span", "gifSearchIcon")
	icon.setAttribute("aria-hidden", "true")
	glyph(icon, "search")
	const search = part(document, "input", "search") as HTMLInputElement
	search.type = "search"
	search.placeholder = "Search KLIPY"
	search.setAttribute("aria-label", "Search GIFs")
	search.autocomplete = "off"
	box.append(icon, search)
	header.append(box)
	const chips = part(document, "div", "gifChips")
	const results = part(document, "div", "gifResults")
	results.dataset.scroll = ""
	const footer = part(document, "div", "gifFooter")
	const link = textPart(document, "a", "gifAttribution", "Powered by KLIPY") as HTMLAnchorElement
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
		button.type = "button"
		button.addEventListener("click", () => send(event, {}))
		return button
	}
	const state = (...children: Array<Node>) => {
		const node = part(document, "div", "gifState")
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
			return chips.replaceChildren(
				document.createTextNode("Couldn't load categories."),
				retryButton("gifLink", "Try again", "retryCategories"),
			)
		}
		chips.dataset.tsPart = "gifChips"
		chips.replaceChildren(
			...categories.slice(0, CHIPS).map((category) => {
				const chip = textPart(document, "button", "gifChip", category.label) as HTMLButtonElement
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
		button.type = "button"
		button.tabIndex = index === 0 ? 0 : -1
		button.setAttribute("aria-label", gif.title || "GIF")
		button.style.aspectRatio = `${gif.width} / ${gif.height}`
		const image = document.createElement("img")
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
			const node = state(
				textPart(document, "span", "gifStateTitle", failure.title),
				textPart(document, "span", "gifStateText", failure.description),
				retryButton("gifRetry", "Try again", "retry"),
			)
			node.setAttribute("role", "alert")
			return results.replaceChildren(node)
		}
		const gifs = props.gifs ?? []
		if (props.status === "loading" || (props.status === undefined && gifs.length === 0))
			return results.replaceChildren(state(spinner(document, "gifSpinner")))
		if (gifs.length === 0)
			return results.replaceChildren(
				state(
					textPart(document, "span", "gifStateTitle", "No GIFs found"),
					textPart(document, "span", "gifStateText", "Try another search."),
				),
			)
		const list = part(document, "div", "gifs")
		list.setAttribute("aria-label", "GIF results")
		list.append(...gifs.map(tile))
		const pager = part(document, "div", "gifPager")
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
