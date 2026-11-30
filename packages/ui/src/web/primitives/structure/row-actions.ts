// Owned by lane A4. `item.rowActions` on the web (`p5-row-actions`): what a row lets the user do,
// declared once, reached by the gesture each input has. With a pointer the `primary` actions are
// ghost icon buttons in the row's hover actions; every action is in a menu on right click,
// Shift+F10 or the ContextMenu key. On touch the primary buttons with no `edge` always show (the
// swipe reaches the others), a long press opens the same menu, and a horizontal swipe uncovers an
// `edge`'s actions (a full swipe runs its first).
// No `primitive` export, so the registry glob skips this file.
import type { RowAction } from "../../../vocabulary/content.ts"
import type { Rect } from "../../../vocabulary/Hazel.ts"
import { svg } from "../../icons.ts"
import { flag, part, type Plain } from "../define.ts"
import { ariaKeys } from "../aria-keys.ts"
import { createMenuList, type MenuList } from "../overlays/menu-list.ts"

/** How wide each swipe action is, in px. */
const SWIPE_ACTION = 72
/** A swipe past this share of the row's width runs the edge's first action. */
const FULL_SWIPE = 0.6
/** A drift this far (px) decides between a swipe and a scroll. */
const SWIPE_SLOP = 10

// SAFETY: the host only passes `rowActions` that decoded as `Content.RowAction` arrays (`spec.ts`).
export const rowActionsOf = (value: Plain): ReadonlyArray<RowAction> =>
	Array.isArray(value) ? (value as never) : []

/** The swipe panes and the row's slide; the hover buttons share the `actions` slot's rules (`item.ts`). */
export const rowActionsCss = (I: string) => `
${I}[data-swipe] { position: relative; }
${I}[data-swipe] > [data-hz-part="control"] {
	transition: translate var(--hz-duration-fast) var(--hz-ease-out);
	translate: var(--hz-swipe, 0px) 0;
}
${I}[data-swiping] > [data-hz-part="control"] { transition: none; }
${I}:is([data-swiping], [data-swiped]) { overflow: clip; }
@media (pointer: coarse) { ${I}[data-swipe] > [data-hz-part="control"] { touch-action: pan-y; } }
${I} > :is([data-hz-part="swipeLeading"], [data-hz-part="swipeTrailing"]) {
	position: absolute; inset-block: 0; display: flex; overflow: hidden;
}
${I} > [data-hz-part="swipeLeading"] { inset-inline-start: 0; width: max(0px, var(--hz-swipe, 0px)); }
${I} > [data-hz-part="swipeTrailing"] {
	inset-inline-end: 0; width: max(0px, -1 * var(--hz-swipe, 0px)); justify-content: flex-end;
}
${I}:dir(rtl) > [data-hz-part="swipeLeading"] { width: max(0px, -1 * var(--hz-swipe, 0px)); }
${I}:dir(rtl) > [data-hz-part="swipeTrailing"] { width: max(0px, var(--hz-swipe, 0px)); }
${I} [data-hz-part="swipeAction"] {
	appearance: none; border: 0; padding: 0 var(--hz-space-2); flex: 1 0 ${SWIPE_ACTION}px;
	display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--hz-space-1);
	background: var(--hz-color-secondary); color: var(--hz-color-fg);
	font-size: var(--hz-text-caption-size); line-height: var(--hz-text-caption-leading); font-weight: var(--hz-weight-strong);
}
${I} [data-hz-part="swipeAction"][data-outer] { background: var(--hz-color-primary); color: var(--hz-color-primary-fg); }
${I} [data-hz-part="swipeAction"][data-destructive] { background: var(--hz-color-danger); color: var(--hz-color-danger-fg); }
${I} [data-hz-part="swipeAction"] > svg { width: var(--hz-space-5); height: var(--hz-space-5); }
${I} [data-hz-part="rowActions"] { display: flex; align-items: center; }
${I} [data-hz-part="rowActions"] > [data-hz="button"][data-destructive],
${I} [data-hz-part="rowActions"] > [data-hz="button"][data-destructive] > [data-hz-part="icon"] { color: var(--hz-color-danger-subtle-fg); }
`

const iconOf = (document: Document, name: string, partName: string) => {
	const holder = document.createElement("span")
	holder.innerHTML = svg(name)
	const icon = holder.firstElementChild ?? document.createElement("span")
	icon.setAttribute("data-hz-part", partName)
	icon.setAttribute("aria-hidden", "true")
	return icon
}

export interface RowActions {
	readonly set: (actions: ReadonlyArray<RowAction>) => void
	readonly has: () => boolean
	/** Opens the menu of every action at `rect` (the pointer, or the row for the keyboard). */
	readonly openMenu: (rect: Rect) => void
	/** Whether `target` is one of the row actions' own nodes (the menu, a swipe pane). */
	readonly owns: (target: EventTarget | null) => boolean
	/** A touch is swiping the row: a long press must not start. */
	readonly swiping: () => boolean
	readonly dispose: () => void
}

export const attachRowActions = (options: {
	readonly document: Document
	readonly node: HTMLElement
	/** The control's content parent, where the hover buttons sit beside the `actions` slot. */
	readonly content: HTMLElement
	readonly run: (id: string) => void
	readonly disabled: () => boolean
}): RowActions => {
	const { document, node } = options
	let actions: ReadonlyArray<RowAction> = []
	/** Every way an action runs passes here: a row disabled meanwhile (an open menu, a swipe) runs none. */
	const run = (id: string) => {
		if (!options.disabled()) options.run(id)
	}
	// The hover buttons: inner controls, so a press on one is not the row's (`host.ts`).
	const buttons = part(document, "span", "rowActions")
	buttons.dataset.hzInner = ""
	const leading = part(document, "div", "swipeLeading")
	const trailing = part(document, "div", "swipeTrailing")
	for (const pane of [leading, trailing]) {
		pane.dataset.hzInner = ""
		pane.setAttribute("aria-hidden", "true")
	}

	// The menu, built on its first opening (a long list's rows mostly never open one). It draws in the
	// context menu's look from a wrapper of that tag, an inner control of the row.
	let menu: MenuList | undefined
	let menuHost: HTMLElement | undefined
	const entries = () => [
		{
			entries: actions.map((action) => ({
				id: action.id,
				label: action.label,
				icon: action.icon,
				destructive: action.destructive,
				disabled: action.disabled,
				shortcut: action.shortcut,
			})),
		},
	]
	const menuList = () => {
		if (menu !== undefined) return menu
		const host = document.createElement("div")
		host.dataset.hz = "contextMenu"
		host.dataset.hzInner = ""
		node.append(host)
		menuHost = host
		menu = createMenuList(document, host, run)
		menu.setLabel("Actions")
		return menu
	}

	const button = (action: RowAction) => {
		const made = document.createElement("button")
		made.type = "button"
		// The kit's ghost icon button (`button` recipe), as the `actions` slot's controls are.
		made.dataset.hz = "button"
		made.dataset.variant = "ghost"
		made.dataset.size = "xsmall"
		made.disabled = action.disabled === true
		flag(made, "destructive", action.destructive)
		if (action.icon !== undefined) {
			made.dataset.iconOnly = ""
			made.setAttribute("aria-label", action.label)
			made.append(iconOf(document, action.icon, "icon"))
		} else {
			const label = part(document, "span", "label")
			label.textContent = action.label
			made.append(label)
		}
		const aria = action.shortcut === undefined ? undefined : ariaKeys(action.shortcut)
		if (aria !== undefined) made.setAttribute("aria-keyshortcuts", aria)
		made.addEventListener("click", (event) => {
			event.preventDefault()
			run(action.id)
		})
		return made
	}

	const edge = (side: "leading" | "trailing") =>
		actions.filter((action) => action.edge === side && action.disabled !== true)

	// The swipe: `offset` is the row's slide in px, positive towards the right.
	let offset = 0
	let open = false
	let gesture:
		| {
				readonly id: number
				readonly x: number
				readonly y: number
				readonly from: number
				swiping: boolean
				/** New actions reset it mid-swipe: it slides no more and its release only swallows the click. */
				cancelled?: boolean
		  }
		| undefined
	const rtl = () => document.defaultView?.getComputedStyle(node).direction === "rtl"
	/** The edge a slide uncovers: a slide to the right shows the start's actions (the end's in RTL). */
	const sideOf = (slide: number): "leading" | "trailing" => (slide > 0 !== rtl() ? "leading" : "trailing")
	const slideTo = (value: number) => {
		offset = value
		if (value === 0) node.style.removeProperty("--hz-swipe")
		else node.style.setProperty("--hz-swipe", `${value}px`)
	}
	const close = () => {
		open = false
		flag(node, "swiped", false)
		slideTo(0)
	}
	/** The click that ends a swipe, or a tap that puts a swiped row back, is not the row's press. */
	const swallowClick = () => {
		const view = document.defaultView
		const swallow = (click: Event) => {
			if (!(click.target instanceof Node) || !node.contains(click.target)) return
			click.preventDefault()
			click.stopPropagation()
		}
		view?.addEventListener("click", swallow, { capture: true, once: true })
		setTimeout(() => view?.removeEventListener("click", swallow, { capture: true }), 800)
	}

	const swipeButton = (action: RowAction) => {
		const made = part(document, "button", "swipeAction") as HTMLButtonElement
		made.type = "button"
		made.tabIndex = -1
		flag(made, "destructive", action.destructive)
		if (action.icon !== undefined) made.append(iconOf(document, action.icon, "swipeIcon"))
		made.append(action.label)
		made.addEventListener("click", (event) => {
			event.preventDefault()
			close()
			run(action.id)
		})
		return made
	}

	const inPane = (target: EventTarget | null) =>
		target instanceof Node && (leading.contains(target) || trailing.contains(target))
	const onDown = (event: PointerEvent) => {
		// One finger swipes: a second finger (never primary while the first is down) leaves it to the
		// first. A new primary press means the tracked pointer is gone (its release was lost): it starts over.
		if (gesture !== undefined && !event.isPrimary) return
		if (gesture !== undefined) {
			gesture = undefined
			flag(node, "swiping", false)
			if (offset !== 0 && !open) close()
		}
		if (event.pointerType === "mouse" || options.disabled() || inPane(event.target)) return
		if (edge("leading").length === 0 && edge("trailing").length === 0) return
		gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, from: offset, swiping: false }
	}
	const onMove = (event: PointerEvent) => {
		const at = gesture
		if (at === undefined || event.pointerId !== at.id || at.cancelled === true) return
		const dx = event.clientX - at.x
		const dy = event.clientY - at.y
		if (!at.swiping) {
			if (Math.abs(dy) > SWIPE_SLOP && Math.abs(dy) >= Math.abs(dx)) {
				gesture = undefined
				return
			}
			if (Math.abs(dx) <= SWIPE_SLOP) return
			at.swiping = true
			flag(node, "swiping", true)
			node.setPointerCapture?.(event.pointerId)
		}
		const width = node.getBoundingClientRect().width
		const next = Math.max(-width, Math.min(width, at.from + dx))
		// Only towards an edge that has actions.
		slideTo(next !== 0 && edge(sideOf(next)).length === 0 ? 0 : next)
	}
	const onUp = (event: PointerEvent) => {
		const at = gesture
		if (at === undefined || event.pointerId !== at.id) return
		gesture = undefined
		if (at.cancelled === true) {
			// Whenever the finger lifts, the click it makes ends the cancelled swipe, not a press.
			if (event.type === "pointerup") swallowClick()
			return
		}
		if (!at.swiping) {
			if (open && event.type === "pointerup") {
				swallowClick()
				close()
			}
			return
		}
		flag(node, "swiping", false)
		swallowClick()
		if (event.type === "pointercancel" || offset === 0) return close()
		const shown = edge(sideOf(offset))
		const width = node.getBoundingClientRect().width
		const first = shown[0]
		if (Math.abs(offset) > width * FULL_SWIPE && first !== undefined) {
			close()
			run(first.id)
		} else if (Math.abs(offset) > (shown.length * SWIPE_ACTION) / 2) {
			open = true
			flag(node, "swiped", true)
			slideTo(Math.sign(offset) * shown.length * SWIPE_ACTION)
		} else close()
	}
	node.addEventListener("pointerdown", onDown)
	node.addEventListener("pointermove", onMove)
	node.addEventListener("pointerup", onUp)
	node.addEventListener("pointercancel", onUp)

	// Without hover (touch) an edge's primary actions are the swipe's, not buttons at rest.
	const touch = document.defaultView?.matchMedia?.("(hover: none)")
	const atRest = (action: RowAction) =>
		action.primary === true && (action.edge === undefined || touch?.matches !== true)
	/** The edges' actions as last drawn: a change under an open or moving swipe resets it. */
	let drawnEdges = ""
	const draw = () => {
		buttons.replaceChildren(...actions.filter(atRest).map(button))
		// More than one button at the row's end: the title and badge clear them all (`item.ts`).
		if (buttons.childElementCount > 1)
			node.style.setProperty("--hz-actions-count", String(buttons.childElementCount))
		else node.style.removeProperty("--hz-actions-count")
		const edges = JSON.stringify([edge("leading"), edge("trailing")])
		if (edges !== drawnEdges && (open || offset !== 0 || gesture !== undefined)) {
			// A swipe in progress keeps its pointer until release, so that release's click is no press
			// however late it comes; a touch still under the slop is a tap and keeps its press.
			if (gesture?.swiping === true) gesture.cancelled = true
			else gesture = undefined
			flag(node, "swiping", false)
			close()
		}
		drawnEdges = edges
		const pane = (side: "leading" | "trailing") =>
			edge(side).map((action, index) => {
				const made = swipeButton(action)
				// The first on each edge is the outer one, the one a full swipe runs, drawn in the brand.
				flag(made, "outer", index === 0)
				return made
			})
		leading.replaceChildren(...pane("leading"))
		// The first trailing action sits at the outer edge, as the one a full swipe runs.
		trailing.replaceChildren(...pane("trailing").reverse())
		const swipe = leading.childElementCount > 0 || trailing.childElementCount > 0
		flag(node, "swipe", swipe)
		if (buttons.childElementCount > 0) {
			if (buttons.parentElement !== options.content) options.content.append(buttons)
		} else buttons.remove()
		if (swipe) {
			if (leading.parentElement !== node) node.append(leading, trailing)
		} else {
			leading.remove()
			trailing.remove()
			close()
		}
		menu?.setEntries(entries())
	}
	touch?.addEventListener?.("change", draw)

	return {
		set: (next) => {
			actions = next
			draw()
		},
		has: () => actions.length > 0 && !options.disabled(),
		openMenu: (rect) => {
			if (actions.length === 0 || options.disabled()) return
			const list = menuList()
			list.setEntries(entries())
			list.close(false)
			list.open({
				anchor: () => rect,
				placement: { side: "bottom", align: "start", gap: 2 },
				focus: "first",
			})
		},
		owns: (target) => target instanceof Node && (menuHost?.contains(target) === true || inPane(target)),
		swiping: () => gesture?.swiping === true,
		dispose: () => {
			touch?.removeEventListener?.("change", draw)
			menu?.dispose()
		},
	}
}
