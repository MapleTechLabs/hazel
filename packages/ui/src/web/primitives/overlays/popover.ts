/**
 * `ts:popover` on the web: a non-modal panel the view opens (`open`) and is asked to close
 * (`dismiss`: Escape, a press outside). It anchors at `anchorTo` (a run of a keyed leaf, such as a
 * pressed mention), else at its `anchor` slot, else at what had focus when it opened.
 *
 * The anchor slot and the children share one content parent, the panel. While closed the panel is
 * `display: contents`, so the anchor draws in place and the children are hidden; while open, a
 * placeholder holds the anchor's space and the anchor is pinned over it inside the top layer.
 *
 * With `trigger: "hover"` it is a hover card (today's customers table, `list/view.ts`): while `open`, it
 * shows 400ms after the pointer enters the anchor, or at once when the keyboard focuses it, takes no
 * focus and no presses (its controls are `inert`), and hides on leave, blur or Escape with a `dismiss`.
 * The anchor's control is described by the card (`aria-describedby`). Set to `press` while it shows (the
 * view pins it), it becomes a press popover where it stands.
 *
 * `width` `regular` is one width whatever the panel holds (`data-width`); a press popover taller than
 * the window scrolls inside it. Both are the surface's CSS (`focus/surface.ts`).
 *
 * `compactSheet` (`p5-adaptive`): opened at the compact size class, the panel is a `card` sheet at the
 * bottom edge over a scrim, titled `title`, with a close button; a press on the scrim, Escape, the
 * close button or a pull down on its header asks to close. A hover card opens on a press there and is
 * a press popover while it shows. The regular size class draws the popover as before.
 */
import type { Rect } from "../../../vocabulary/Tessera.ts"
import { isLeafAnchor, resolveLeafAnchor } from "../../focus/anchors.ts"
import { tabbables } from "../../focus/focusable.ts"
import { measureNode } from "@mapletechlabs/tessera/web/focus/measure"
import { trackPlacement } from "../../focus/position.ts"
import { isSpecimen, makePopoverPanel, whenConnected } from "../../focus/surface.ts"
import { svg } from "../../icons.ts"
import { definePrimitive, flag, option, part, type Plain, type Primitive } from "../define.ts"
import { controlledOverlay, fire, isRendered, textOf } from "./overlay.ts"
import { uniqueId } from "../../unique-id.ts"
import { attachSheetDrag, COMPACT_MEDIA, isCompact, isDismissal } from "./sheet-drag.ts"

const hasBox = (rect: Rect) => rect.width > 0 || rect.height > 0

/** Today's `HOVER_DELAY`: sweeping across rows does not flash cards. */
const HOVER_DELAY = 400

/** What Tab or a press could reach in a card, now or once it is enabled. */
const reachable = "a, button, input, select, textarea, summary, [tabindex], [contenteditable]"

const describedBy = (control: Element) =>
	(control.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id !== "")
const setDescribedBy = (control: Element, ids: ReadonlyArray<string>) => {
	if (ids.length > 0) control.setAttribute("aria-describedby", ids.join(" "))
	else control.removeAttribute("aria-describedby")
}

// The compact sheet is the sheet's \`card\` (\`overlays/sheet.ts\`, \`focus/surface.ts\`): 8px from the edges
// over the scrim, its title row and close button its own. The anchor stays where it was, under the
// scrim (its pinned copy would cover the sheet).
const SHEET = '[data-ts=popover][data-sheet][data-sheet] > [data-ts-part="panel"]'
const css = `
[data-ts=popover][data-hover] > [data-ts-part="panel"][data-open],
[data-ts=popover][data-hover] > [data-ts-part="panel"][data-open] > :not([data-ts-slot="anchor"]) { pointer-events: none; }
[data-ts=popover][data-hover] [data-ts-slot="anchor"] { pointer-events: auto; }
[data-ts=popover] > [data-ts-part="panel"] > [data-ts-part="sheetHeader"] { display: none; }
${SHEET}[data-open] {
	inset: auto var(--ts-space-2) max(var(--ts-space-2), env(safe-area-inset-bottom)) var(--ts-space-2);
	width: auto; max-width: none; max-height: 85dvh; overflow-y: auto; overscroll-behavior: contain;
	padding: var(--ts-space-4); border-width: 0; border-radius: var(--ts-radius-lg);
	box-shadow: var(--ts-shadow-sheet-card); pointer-events: auto;
	translate: 0 max(0px, var(--ts-sheet-drag, 0px));
	transition: translate var(--ts-duration-normal) var(--ts-easing-out);
}
${SHEET}[data-open][data-dragging] { transition: none; }
${SHEET}[data-open] > :not([data-ts-slot="anchor"]) { pointer-events: auto; }
${SHEET}::backdrop { background: var(--ts-color-scrim); }
${SHEET} > [data-ts-slot="anchor"][data-pinned] { visibility: hidden; }
${SHEET} > [data-ts-part="sheetHeader"] {
	display: flex; align-items: center; gap: var(--ts-space-2); min-height: var(--ts-space-8); touch-action: none;
}
${SHEET} > [data-ts-part="sheetHeader"] > [data-ts-part="sheetTitle"] {
	flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
	font-size: var(--ts-text-size-title); line-height: var(--ts-text-lh-title); font-weight: var(--ts-weight-semibold);
}
${SHEET} > [data-ts-part="sheetHeader"] > [data-ts-part="sheetClose"] {
	display: flex; align-items: center; justify-content: center; flex-shrink: 0;
	width: var(--ts-space-8); height: var(--ts-space-8); border-radius: var(--ts-radius-lg); color: var(--ts-color-fg-2);
	appearance: none; border: 0; background: transparent; padding: 0;
}
${SHEET} > [data-ts-part="sheetHeader"] > [data-ts-part="sheetClose"]:active { background: var(--ts-color-wash); }
${SHEET} > [data-ts-part="sheetHeader"] > [data-ts-part="sheetClose"] > svg { width: 1rem; height: 1rem; }
`
const installed = new WeakSet<Document>()
const ensureStyles = (document: Document) => {
	if (installed.has(document)) return
	installed.add(document)
	const style = document.createElement("style")
	style.dataset.tsPopover = ""
	style.textContent = css
	;(document.head ?? document.documentElement).append(style)
}

export const primitive = definePrimitive("popover", ({ document, tag, outer }) => {
	ensureStyles(document)
	const node = outer("div")
	const placeholder = part(document, "span", "placeholder")
	placeholder.hidden = true
	const panel = makePopoverPanel(part(document, "div", "panel"))
	panel.setAttribute("role", "dialog")
	panel.id = uniqueId("popover")
	// The compact sheet's title row (`compactSheet`), first in the panel; hidden otherwise.
	const sheetHeader = part(document, "div", "sheetHeader")
	const sheetTitle = part(document, "h2", "sheetTitle")
	sheetTitle.id = uniqueId("popover-title")
	const sheetClose = part(document, "button", "sheetClose")
	sheetClose.setAttribute("type", "button")
	sheetClose.setAttribute("aria-label", "Close")
	sheetClose.innerHTML = svg("close")
	sheetHeader.append(sheetTitle, sheetClose)
	panel.append(sheetHeader)
	node.append(placeholder, panel)

	let anchorTo: Plain | undefined
	let opener: Element | null = null
	let wanted = false
	let hover = false
	/** A hover card shows while the pointer is over the anchor, or the keyboard's focus is in it. */
	let hovered = false
	let focused = false
	let timer: ReturnType<typeof setTimeout> | undefined
	let compactSheet = false
	/** Whether it opens as the compact sheet now: the flag, at the compact size class, not a specimen. */
	const sheeted = () => compactSheet && isCompact(document) && !isSpecimen(node)
	/** A hover card that is one now: as a sheet it is a press popover. */
	const card = () => hover && !sheeted()

	const anchorSlot = () => panel.querySelector<HTMLElement>(":scope > [data-ts-slot=anchor]")
	const anchorControl = (): HTMLElement | null => {
		const slot = anchorSlot()
		return slot === null ? null : (tabbables(slot)[0] ?? slot)
	}
	/** The ids this card gave its anchor's control: only they are taken back. */
	let described: { readonly control: Element; readonly ids: ReadonlyArray<string> } | undefined
	/**
	 * A hover card describes its anchor's control, as a tooltip does, beside what already describes it,
	 * and its own controls are out of reach: Tab from the anchor would pick a link in the card, which
	 * hides on that blur, and focus would land nowhere. Only the controls are `inert`, not the card:
	 * an engine leaves inert content out of a description.
	 */
	const describe = () => {
		const slot = anchorSlot()
		for (const stop of panel.querySelectorAll<HTMLElement>(reachable)) {
			const out = card() && slot?.contains(stop) !== true
			if (out && !stop.hasAttribute("inert")) {
				stop.setAttribute("inert", "")
				stop.dataset.tsOutOfReach = ""
			} else if (!out && stop.dataset.tsOutOfReach !== undefined) {
				stop.removeAttribute("inert")
				delete stop.dataset.tsOutOfReach
			}
		}
		const control = anchorControl()
		const before = described
		const body =
			card() && control !== null
				? [...panel.children].filter((child) => child !== slot && child !== sheetHeader)
				: []
		for (const child of body) if (child.id === "") child.id = uniqueId("card")
		const ids = body.map((child) => child.id)
		described = control === null || ids.length === 0 ? undefined : { control, ids }
		if (before !== undefined && before.control !== control)
			setDescribedBy(
				before.control,
				describedBy(before.control).filter((id) => !before.ids.includes(id)),
			)
		if (control === null) return
		const mine = before?.control === control ? [...before.ids, ...ids] : ids
		if (mine.length === 0) return
		setDescribedBy(control, [...describedBy(control).filter((id) => !mine.includes(id)), ...ids])
	}
	// The card's content arrives and changes after its props: what is new is marked as it lands.
	const watcher = typeof MutationObserver === "function" ? new MutationObserver(describe) : undefined
	/** The rect the panel opens next to, in the order the doc gives. */
	const anchorRect = (): Rect | undefined => {
		if (isLeafAnchor(anchorTo)) {
			const leaf = resolveLeafAnchor(document, anchorTo)
			if (leaf !== undefined) return measureNode(leaf)
		}
		if (!placeholder.hidden) return measureNode(placeholder)
		if (opener !== null && opener.isConnected) {
			const rect = measureNode(opener)
			if (hasBox(rect)) return rect
		}
		const view = document.defaultView
		return { x: (view?.innerWidth ?? 0) / 2, y: (view?.innerHeight ?? 0) / 3, width: 0, height: 0 }
	}

	/** Pins the anchor slot over the placeholder while the panel is in the top layer. */
	const pin = () => {
		const slot = anchorSlot()
		if (slot === null || isLeafAnchor(anchorTo)) return
		const rect = measureNode(slot)
		placeholder.hidden = false
		placeholder.style.width = `${rect.width}px`
		placeholder.style.height = `${rect.height}px`
		slot.dataset.pinned = ""
		slot.style.left = `${rect.x}px`
		slot.style.top = `${rect.y}px`
	}
	const unpin = () => {
		placeholder.hidden = true
		placeholder.removeAttribute("style")
		const slot = anchorSlot()
		if (slot === null) return
		delete slot.dataset.pinned
		slot.style.removeProperty("left")
		slot.style.removeProperty("top")
	}

	const overlay = controlledOverlay({
		outer: node,
		panel,
		// As a sheet on a phone its scrim shields the page, as `ts:sheet`'s does: modal and isolated.
		modal: () => sheeted(),
		isolate: () => sheeted(),
		layer: () =>
			card()
				? // A hover card never took focus, so it has none to give back (a blur must not undo itself).
					{ initialFocus: "none", returnFocus: null }
				: {
						dismissOnOutside: true,
						returnFocus: opener,
						// The first stop among the children, not the pinned anchor.
						// The sheet's close button only when the children have none.
						initialFocus: () =>
							tabbables(panel).find(
								(stop) =>
									anchorSlot()?.contains(stop) !== true && !sheetHeader.contains(stop),
							) ?? (node.dataset.sheet === undefined ? null : sheetClose),
					},
		place: () => {
			// The sheet's place is the surface's CSS, at the bottom edge.
			if (node.dataset.sheet !== undefined) {
				panel.style.removeProperty("left")
				panel.style.removeProperty("top")
				return undefined
			}
			const stop = trackPlacement(panel, anchorRect, { side: "bottom", align: "start", gap: 6 })
			// The pinned anchor follows the page too.
			const window = document.defaultView
			const follow = () => {
				const slot = anchorSlot()
				if (slot?.dataset.pinned === undefined) return
				const rect = measureNode(placeholder)
				slot.style.left = `${rect.x}px`
				slot.style.top = `${rect.y}px`
			}
			window?.addEventListener("scroll", follow, true)
			return () => {
				stop()
				window?.removeEventListener("scroll", follow, true)
			}
		},
		onDismiss: () => {
			// A hover card's visibility is its own: Escape hides it as a leave does.
			if (hover) leave(false)
			fire(primitive, "dismiss")
		},
		beforeShow: (inPlace) => {
			const sheet = sheeted()
			flag(node, "sheet", sheet)
			panel.setAttribute("role", hover && !sheet ? "tooltip" : "dialog")
			if (sheet) panel.setAttribute("aria-modal", "true")
			else panel.removeAttribute("aria-modal")
			if (sheet && sheetTitle.textContent !== "") panel.setAttribute("aria-labelledby", sheetTitle.id)
			else panel.removeAttribute("aria-labelledby")
			if (!inPlace) pin()
		},
		onHide: () => {
			flag(node, "sheet", false)
			panel.setAttribute("role", hover ? "tooltip" : "dialog")
			panel.removeAttribute("aria-modal")
			unpin()
		},
	})
	/** The sheet's own close: its button, or a pull down on its title row. */
	const closeSheet = () => {
		if (hover) leave(false)
		fire(primitive, "dismiss")
	}
	sheetClose.addEventListener("click", closeSheet)
	attachSheetDrag({
		panel,
		handle: sheetHeader,
		enabled: () => node.dataset.sheet !== undefined,
		onRelease: (dy, velocity) => {
			if (isDismissal(dy, velocity)) closeSheet()
		},
	})

	// A hover card shows while open and hovered or focused; a gallery specimen shows it in place.
	const schedule = whenConnected(node)
	const sync = () =>
		schedule(() => {
			describe()
			// Only the copy the size class draws opens (a panel drawn twice, `regularOnly` and `compactOnly`).
			const drawn = isSpecimen(node) || isRendered(node)
			overlay.setOpen(wanted && drawn && (!hover || hovered || focused || isSpecimen(node)))
		})
	// Crossing the size class swaps which copy is drawn, and a sheet for a popover: open again as it says.
	const sizeClass = document.defaultView?.matchMedia?.(COMPACT_MEDIA)
	const resync = () => {
		if (!wanted) return
		overlay.setOpen(false)
		sync()
	}
	sizeClass?.addEventListener?.("change", resync)
	const clearTimer = () => {
		if (timer !== undefined) clearTimeout(timer)
		timer = undefined
	}
	const leave = (notify: boolean) => {
		clearTimer()
		const was = hovered || focused
		hovered = false
		focused = false
		sync()
		if (was && notify) fire(primitive, "dismiss")
	}
	node.addEventListener("pointerenter", (event) => {
		if (!card() || !wanted || event.pointerType === "touch" || timer !== undefined || hovered) return
		timer = setTimeout(() => {
			timer = undefined
			hovered = true
			sync()
		}, HOVER_DELAY)
	})
	node.addEventListener("pointerleave", () => {
		// A touch leaves as its finger lifts: the sheet it opened stays.
		if (!card()) return
		// The keyboard's focus still holds it open.
		if (focused) {
			clearTimer()
			hovered = false
		} else leave(true)
	})
	// The keyboard reaches it too: at once, as a tooltip shows on focus.
	node.addEventListener("focusin", (event) => {
		const target = event.target
		if (!card() || !wanted || focused || !(target instanceof Element)) return
		if (anchorSlot()?.contains(target) !== true || !target.matches(":focus-visible")) return
		focused = true
		sync()
	})
	node.addEventListener("focusout", (event) => {
		if (!card() || !focused) return
		if (event.relatedTarget instanceof Node && anchorSlot()?.contains(event.relatedTarget) === true)
			return
		if (hovered) focused = false
		else leave(true)
	})

	// On a phone a hover card's anchor opens it with a press, as the sheet.
	node.addEventListener("click", (event) => {
		if (!hover || !wanted || !sheeted() || overlay.isShown()) return
		if (!(event.target instanceof Node) || anchorSlot()?.contains(event.target) !== true) return
		// The sheet takes focus; on close it goes back to what was pressed.
		const active = document.activeElement
		opener = active === null || active === document.body ? anchorControl() : active
		hovered = true
		sync()
	})

	const primitive: Primitive = {
		tag,
		outer: node,
		content: panel,
		set: (name, value) => {
			if (name === "open") {
				wanted = value === true
				// Captured now: by the time the panel shows, focus has moved into it.
				if (wanted && !hover && !overlay.isShown()) opener = document.activeElement
				if (!wanted) leave(false)
				else sync()
			} else if (name === "trigger") {
				const pinned = hover && value !== "hover" && wanted && overlay.isShown()
				hover = value === "hover"
				flag(node, "hover", hover)
				panel.setAttribute("role", hover ? "tooltip" : "dialog")
				if (hover) watcher?.observe(panel, { childList: true, subtree: true })
				else {
					watcher?.disconnect()
					leave(false)
				}
				describe()
				// Pinned while it shows (Enter on its chip): the layer it opened with takes no focus, no
				// outside press and gives no focus back, so it joins again as a press popover does.
				if (pinned) {
					const active = document.activeElement
					opener = active === null || active === document.body ? anchorControl() : active
					overlay.relayer()
				}
				sync()
			} else if (name === "anchorTo") {
				anchorTo = value
				flag(node, "leaf-anchor", isLeafAnchor(value))
				overlay.replace()
			} else if (name === "compactSheet") {
				compactSheet = value === true
				flag(node, "compact-sheet", value)
				describe()
			} else if (name === "title") {
				sheetTitle.textContent = textOf(value)
			} else if (name === "width") {
				// `regular` is one width, the surface's (`focus/surface.ts`); placed again at that size.
				option(node, "width", value === "regular" ? value : undefined)
				overlay.replace()
			}
		},
		events: undefined,
		dispose: () => {
			clearTimer()
			watcher?.disconnect()
			sizeClass?.removeEventListener?.("change", resync)
			overlay.dispose()
		},
	}
	return primitive
})
