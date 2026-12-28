/**
 * The menu `ts:menu` and `ts:contextMenu` open: `MenuGroups` as an ARIA menu with groups,
 * separators, check marks and one level of submenus (`menu-submenu`). Arrow keys, Home, End and
 * typeahead move between entries, Enter or Space picks one, ArrowRight opens a submenu and ArrowLeft
 * or Escape closes it. Picking an entry (a submenu's too) reports its id and closes the whole menu.
 * A pointer on its way to an open submenu may cross other rows: the submenu waits a moment before it
 * closes, and stays once the pointer is in it. An entry may carry a `shortcut`, drawn as a key hint
 * at its end (a row's actions, `p5-row-actions`).
 *
 * An entry with a `range` is a slider row (a call's volume for one person): its name and value over
 * a track. It takes its turn in the arrow-key order; ArrowLeft and ArrowRight (Page Up and Down ten
 * steps) move it, a press on the track jumps there and drags, and each new value raises
 * `onChange(id, value)` with the menu left open. New entries while the menu is open, of the same
 * ids in the same order, are patched in place, so a drag or the focus survives the Model
 * sending the value back.
 */
import type { MenuEntry, MenuGroups, MenuLeaf, MenuRange } from "../../../vocabulary/content.ts"
import type { Rect } from "../../../vocabulary/Tessera.ts"
import { focusElement } from "../../focus/focusable.ts"
import { type Layer, openLayer } from "../../focus/layers.ts"
import { measureNode } from "@mapletechlabs/tessera/web/focus/measure"
import { type Placement, applyPlacement, trackPlacement } from "../../focus/position.ts"
import {
	hidePanel,
	installOverlayStyles,
	isSpecimen,
	makePopoverPanel,
	showPanel,
	whenConnected,
} from "../../focus/surface.ts"
import { svg } from "../../icons.ts"
import { triggerMotion } from "@mapletechlabs/tessera/web/motion"
import { ariaKeys } from "../aria-keys.ts"
import { snap } from "../controls/slider.ts"
import { flag, part } from "../define.ts"
import { drawnList } from "../drawn-list.ts"
import { ensureSheet } from "../list/runtime.ts"
import { isRendered } from "./overlay.ts"
import { uniqueId } from "../../unique-id.ts"

export interface OpenOptions {
	/** The rect the menu opens next to (a trigger, or the pointer as a 0x0 rect). */
	readonly anchor: () => Rect | undefined
	readonly placement: Placement
	/** Which entry takes focus. */
	readonly focus: "first" | "last"
	/** Presses here do not close it (the trigger). */
	readonly inside?: () => ReadonlyArray<Element | null | undefined>
	readonly onClose?: () => void
}

/** An entry as the list draws it: a menu's, or a row action's with its key hint. */
export type MenuListEntry = (MenuEntry | MenuLeaf) & { readonly shortcut?: string | undefined }
export type MenuListGroups = ReadonlyArray<{
	readonly title?: string | undefined
	readonly subtitle?: string | undefined
	readonly entries: ReadonlyArray<MenuListEntry>
}>

export interface MenuList {
	readonly panel: HTMLElement
	readonly setEntries: (groups: MenuListGroups | undefined) => void
	readonly setLabel: (label: string) => void
	readonly open: (options: OpenOptions) => void
	readonly close: (restoreFocus?: boolean) => void
	readonly isOpen: () => boolean
	/** The host is removing the menu for good: it closes, stops following its anchor and frees the page. */
	readonly dispose: () => void
}

/** How long an open submenu survives the pointer on another row: the time to cross to it diagonally. */
export const SUBMENU_GRACE_MS = 120

const isGroups = (value: unknown): value is MenuGroups => Array.isArray(value)

/** A prop value as `MenuGroups` (the schema already checked it on the way in). */
export const asGroups = (value: unknown): MenuGroups | undefined => (isGroups(value) ? value : undefined)

const icon = (document: Document, name: string, partName: string) => {
	const node = part(document, "span", partName)
	node.setAttribute("aria-hidden", "true")
	node.innerHTML = svg(name)
	return node
}

const itemsOf = (menu: HTMLElement): ReadonlyArray<HTMLElement> =>
	[...menu.querySelectorAll<HTMLElement>("[data-ts-part=item]")].filter(
		(item) => item.closest("[role=menu]") === menu,
	)

/** The move a navigation key makes in a menu. */
const stepFor = (key: string): 1 | -1 | "first" | "last" | undefined =>
	key === "ArrowDown"
		? 1
		: key === "ArrowUp"
			? -1
			: key === "Home"
				? "first"
				: key === "End"
					? "last"
					: undefined

const enabled = (item: HTMLElement) => item.getAttribute("aria-disabled") !== "true"

/** Ten steps a press: Page Up and Page Down on a slider entry, as on `ts:slider`. */
const PAGE = 10

/** A slider entry's positions along its track; its look is the recipe's (`itemRange*`). */
const rangeCss = `
[data-ts-part="itemRangeTrack"] {
	position: relative; flex: 1; margin-inline-end: calc(var(--ts-space-4) / 2); touch-action: pan-y; cursor: pointer;
}
/* The track starts in the labels' column, so the slider lines up with the rows under it; the
   thumb's half at 0% sits in the gap after the icon. Wide enough for "200%": the track does not move as the value changes. */
[data-ts-part="itemRangeValue"] { min-inline-size: 4ch; text-align: end; }
[data-ts-part="itemRangeFill"] {
	position: absolute; inset-block: 0; inset-inline-start: 0; inline-size: var(--ts-range-at); pointer-events: none;
}
[data-ts-part="itemRangeThumb"] {
	position: absolute; top: 50%; inset-inline-start: var(--ts-range-at); translate: -50% -50%; pointer-events: none;
	transition: scale var(--ts-duration-fast) var(--ts-easing-out);
}
[data-ts-part="item"][data-dragging] [data-ts-part="itemRangeThumb"] { scale: 1.1; }
[data-ts-part="item"][role="slider"]:focus-visible [data-ts-part="itemRangeThumb"] { border-color: var(--ts-color-focus-ring); }
@media (prefers-reduced-motion: reduce) { [data-ts-part="itemRangeThumb"] { transition: none; } }
@media (forced-colors: active) {
	[data-ts-part="itemRangeTrack"] { border: 1px solid ButtonText; }
	[data-ts-part="itemRangeFill"] { background-color: Highlight; }
	[data-ts-part="itemRangeThumb"] { background-color: ButtonText; border-color: ButtonText; }
}
`

/** What decides the panel's nodes: every group's title presence and each entry's id and kind. */
const layoutKeyOf = (groups: MenuListGroups) =>
	JSON.stringify(
		groups.map((group) => [
			group.title !== undefined,
			group.subtitle !== undefined,
			group.entries.map((entry) => [
				entry.id,
				entry.icon ?? null,
				entry.checked !== undefined,
				entry.range !== undefined,
				"entries" in entry && entry.entries !== undefined
					? entry.entries.map((leaf) => leaf.id)
					: null,
				entry.shortcut ?? null,
			]),
		]),
	)

/** A slider entry moves before the Model answers, so equal entries may still have to put it back. */
const hasRange = (groups: MenuListGroups) =>
	groups.some((group) =>
		group.entries.some(
			(entry) =>
				entry.range !== undefined ||
				("entries" in entry && entry.entries?.some((leaf) => leaf.range !== undefined) === true),
		),
	)

const hasIcon = (entries: ReadonlyArray<MenuListEntry>) => entries.some((entry) => entry.icon !== undefined)

export const createMenuList = (
	document: Document,
	outer: HTMLElement,
	onSelect: (id: string) => void,
	onChange: (id: string, value: number) => void = () => {},
): MenuList => {
	// At create, not first open: a closed panel's hiding rule must be there before it draws.
	installOverlayStyles(document)
	ensureSheet(document, "menu-range", rangeCss)
	const panel = makePopoverPanel(part(document, "div", "panel"))
	panel.setAttribute("role", "menu")
	panel.id = uniqueId("menu")
	panel.dataset.scroll = ""
	// The submenu is a second `panel` (one recipe styles both levels), marked `data-submenu`.
	const submenu = makePopoverPanel(part(document, "div", "panel"))
	submenu.dataset.submenu = ""
	submenu.setAttribute("role", "menu")
	submenu.id = uniqueId("submenu")
	submenu.dataset.scroll = ""
	outer.append(panel, submenu)

	let groups: MenuListGroups = []
	const drawnGroups = drawnList()
	let layer: Layer | undefined
	let stopPlacing: (() => void) | undefined
	let options: OpenOptions | undefined
	let openParent: HTMLElement | undefined
	let submenuClosing: ReturnType<typeof setTimeout> | undefined
	let typed = ""
	let typedAt = 0
	const schedule = whenConnected(outer)
	const leaves = new Map<HTMLElement, MenuListEntry>()
	/** Each slider entry's value as last drawn or sent, so quick steps build on each other. */
	const ranges = new Map<HTMLElement, number>()

	const highlight = (menu: HTMLElement, item: HTMLElement | undefined) => {
		for (const each of itemsOf(menu)) flag(each, "highlighted", each === item)
		if (item !== undefined) focusElement(item)
	}

	const keepSubmenu = () => {
		if (submenuClosing !== undefined) clearTimeout(submenuClosing)
		submenuClosing = undefined
	}

	const closeSubmenu = (focusParent: boolean) => {
		keepSubmenu()
		const parent = openParent
		if (parent === undefined) return
		openParent = undefined
		parent.setAttribute("aria-expanded", "false")
		hidePanel(submenu)
		submenu.replaceChildren()
		if (focusParent) highlight(panel, parent)
	}

	/** The pointer is on another row: the submenu closes unless it gets there first. */
	const closeSubmenuSoon = () => {
		if (openParent === undefined || submenuClosing !== undefined) return
		submenuClosing = setTimeout(() => closeSubmenu(false), SUBMENU_GRACE_MS)
	}
	submenu.addEventListener("pointerenter", () => {
		keepSubmenu()
		// The row it crossed on the way gives the highlight back to the submenu's own row.
		for (const each of itemsOf(panel)) flag(each, "highlighted", each === openParent)
	})

	const openSubmenu = (parent: HTMLElement, entry: MenuEntry, focus: boolean) => {
		keepSubmenu()
		if (openParent === parent) {
			if (focus) highlight(submenu, itemsOf(submenu).find(enabled))
			return
		}
		closeSubmenu(false)
		openParent = parent
		parent.setAttribute("aria-expanded", "true")
		submenu.setAttribute("aria-label", entry.label)
		const entries = entry.entries ?? []
		submenu.replaceChildren(groupNode({ entries }, true, hasIcon(entries)))
		const inPlace = isSpecimen(outer)
		showPanel(submenu, { modal: false, inPlace })
		triggerMotion(submenu, "enter")
		if (!inPlace) applyPlacement(submenu, measureNode(parent), { side: "right", align: "start", gap: 2 })
		if (focus) highlight(submenu, itemsOf(submenu).find(enabled))
	}

	const pick = (item: HTMLElement) => {
		const entry = leaves.get(item)
		if (entry === undefined || !enabled(item)) return
		// A slider is moved, never picked: the menu stays.
		if (entry.range !== undefined) return
		if ("entries" in entry && entry.entries !== undefined) {
			openSubmenu(item, entry, true)
			return
		}
		close(true)
		onSelect(entry.id)
	}

	/** Draw a slider entry at `range` (its value as given, clamped). */
	const drawRange = (item: HTMLElement, label: string, range: MenuRange) => {
		const { min, max } = range
		const shown = Math.min(max, Math.max(min, range.value))
		ranges.set(item, shown)
		item.style.setProperty("--ts-range-at", `${(max > min ? (shown - min) / (max - min) : 0) * 100}%`)
		item.setAttribute("aria-label", label)
		item.setAttribute("aria-valuemin", String(min))
		item.setAttribute("aria-valuemax", String(max))
		item.setAttribute("aria-valuenow", String(shown))
		if (range.valueText === undefined) item.removeAttribute("aria-valuetext")
		else item.setAttribute("aria-valuetext", range.valueText)
		const value = item.querySelector<HTMLElement>("[data-ts-part=itemRangeValue]")
		if (value !== null) value.textContent = range.valueText ?? String(shown)
	}

	/** Send `next` for a slider entry, snapped to its grid, when it is a change. */
	const moveRange = (item: HTMLElement, next: number) => {
		const range = leaves.get(item)?.range
		if (range === undefined || !enabled(item)) return
		const snapped = snap(next, range.min, range.max, range.step)
		if (snapped === ranges.get(item)) return
		ranges.set(item, snapped)
		onChange(item.dataset.id ?? "", snapped)
	}

	const rangeNode = (item: HTMLElement) => {
		// One line, in the row's own column: the track, then the value. The name is the row's
		// accessible name (`aria-label`); its icon says what it is to the eye.
		const range = part(document, "div", "itemRange")
		const track = part(document, "div", "itemRangeTrack")
		track.append(part(document, "div", "itemRangeFill"), part(document, "div", "itemRangeThumb"))
		const value = part(document, "span", "itemRangeValue")
		value.setAttribute("aria-hidden", "true")
		range.append(track, value)
		const valueAt = (clientX: number) => {
			const bounds = leaves.get(item)?.range
			if (bounds === undefined) return 0
			const rect = track.getBoundingClientRect()
			const rtl = document.defaultView?.getComputedStyle(track).direction === "rtl"
			const fraction = rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0
			return bounds.min + (rtl ? 1 - fraction : fraction) * (bounds.max - bounds.min)
		}
		let dragging = false
		track.addEventListener("pointerdown", (event) => {
			if (event.button !== 0 || !enabled(item)) return
			event.preventDefault()
			dragging = true
			flag(item, "dragging", true)
			track.setPointerCapture?.(event.pointerId)
			focusElement(item)
			moveRange(item, valueAt(event.clientX))
		})
		track.addEventListener("pointermove", (event) => {
			if (dragging) moveRange(item, valueAt(event.clientX))
		})
		const stop = () => {
			dragging = false
			flag(item, "dragging", false)
		}
		track.addEventListener("pointerup", stop)
		track.addEventListener("pointercancel", stop)
		return range
	}

	/** Bring a drawn entry's node up to `entry`, of the same layout key (`layoutKeyOf`). */
	const patchItem = (item: HTMLElement, entry: MenuListEntry) => {
		leaves.set(item, entry)
		if (entry.disabled === true) item.setAttribute("aria-disabled", "true")
		else item.removeAttribute("aria-disabled")
		flag(item, "destructive", entry.destructive)
		if (entry.range !== undefined) {
			drawRange(item, entry.label, entry.range)
			return
		}
		const label = item.querySelector<HTMLElement>(":scope > [data-ts-part=itemLabel]")
		if (label !== null) label.textContent = entry.label
		if (entry.checked !== undefined) {
			item.setAttribute("aria-checked", String(entry.checked === true))
			const check = item.querySelector<HTMLElement>(":scope > [data-ts-part=itemCheck]")
			if (check !== null) check.hidden = entry.checked !== true
		}
	}

	/** `iconColumn`: an entry of its menu has an icon, so one without keeps the column's room. */
	const itemNode = (entry: MenuListEntry, inSubmenu: boolean, iconColumn: boolean) => {
		const item = part(document, "div", "item")
		item.tabIndex = -1
		item.dataset.id = entry.id
		const checkable = entry.checked !== undefined && entry.range === undefined
		item.setAttribute(
			"role",
			entry.range !== undefined ? "slider" : checkable ? "menuitemcheckbox" : "menuitem",
		)
		if (checkable) item.setAttribute("aria-checked", String(entry.checked === true))
		if (entry.disabled === true) item.setAttribute("aria-disabled", "true")
		flag(item, "destructive", entry.destructive)
		if (entry.icon !== undefined) item.append(icon(document, entry.icon, "itemIcon"))
		else if (iconColumn) {
			const spacer = part(document, "span", "itemIcon")
			spacer.setAttribute("aria-hidden", "true")
			item.append(spacer)
		}
		if (entry.range !== undefined) {
			item.setAttribute("aria-orientation", "horizontal")
			item.append(rangeNode(item))
			leaves.set(item, entry)
			drawRange(item, entry.label, entry.range)
			item.addEventListener("pointermove", () => {
				const menu = inSubmenu ? submenu : panel
				if (item.dataset.highlighted === undefined) highlight(menu, item)
				if (!inSubmenu) closeSubmenuSoon()
			})
			return item
		}
		const label = part(document, "span", "itemLabel")
		label.textContent = entry.label
		item.append(label)
		if (entry.shortcut !== undefined && entry.shortcut !== "") {
			const keys = part(document, "kbd", "itemShortcut")
			keys.setAttribute("aria-hidden", "true")
			keys.textContent = entry.shortcut
			const aria = ariaKeys(entry.shortcut)
			if (aria !== undefined) item.setAttribute("aria-keyshortcuts", aria)
			item.append(keys)
		}
		if (checkable) {
			const check = icon(document, "check", "itemCheck")
			check.hidden = entry.checked !== true
			item.append(check)
		}
		const nested = !inSubmenu && "entries" in entry && entry.entries !== undefined
		if (nested) {
			item.setAttribute("aria-haspopup", "menu")
			item.setAttribute("aria-expanded", "false")
			item.setAttribute("aria-controls", submenu.id)
			item.append(icon(document, "chevron-right", "itemChevron"))
		}
		leaves.set(item, entry)
		item.addEventListener("click", () => pick(item))
		item.addEventListener("pointermove", () => {
			const menu = inSubmenu ? submenu : panel
			if (item.dataset.highlighted === undefined) highlight(menu, item)
			if (!inSubmenu) {
				if (nested && enabled(item)) openSubmenu(item, entry as MenuEntry, false)
				else closeSubmenuSoon()
			}
		})
		return item
	}

	const groupNode = (group: MenuListGroups[number], inSubmenu: boolean, iconColumn: boolean) => {
		const node = part(document, "div", "group")
		node.setAttribute("role", "group")
		if (group.title !== undefined) {
			const title = part(document, "div", "groupTitle")
			title.id = uniqueId("menu-group")
			title.textContent = group.title
			title.setAttribute("role", "presentation")
			node.setAttribute("aria-labelledby", title.id)
			node.append(title)
			// A subtitle makes the title a header (`p4-menu-header`): the name over the email.
			if (group.subtitle !== undefined) {
				const subtitle = part(document, "div", "groupSubtitle")
				subtitle.textContent = group.subtitle
				subtitle.setAttribute("role", "presentation")
				node.setAttribute("data-header", "")
				node.append(subtitle)
			}
		}
		for (const entry of group.entries) node.append(itemNode(entry, inSubmenu, iconColumn))
		return node
	}

	/** Patch the open panel to `next` when its entries are the same ids; false when it must be drawn anew. */
	const patch = (next: MenuListGroups): boolean => {
		if (layoutKeyOf(next) !== layoutKeyOf(groups)) return false
		const nodes = [...panel.querySelectorAll<HTMLElement>(":scope > [data-ts-part=group]")]
		next.forEach((group, index) => {
			const node = nodes[index]
			if (node === undefined) return
			const title = node.querySelector<HTMLElement>(":scope > [data-ts-part=groupTitle]")
			if (title !== null) title.textContent = group.title ?? ""
			const subtitle = node.querySelector<HTMLElement>(":scope > [data-ts-part=groupSubtitle]")
			if (subtitle !== null) subtitle.textContent = group.subtitle ?? ""
			const items = [...node.querySelectorAll<HTMLElement>(":scope > [data-ts-part=item]")]
			group.entries.forEach((entry, at) => {
				const item = items[at]
				if (item !== undefined) patchItem(item, entry)
			})
		})
		groups = next
		return true
	}

	const render = () => {
		leaves.clear()
		ranges.clear()
		// The groups of a menu share the icon column.
		const iconColumn = groups.some((group) => hasIcon(group.entries))
		const children: Array<HTMLElement> = []
		groups.forEach((group, index) => {
			if (index > 0) {
				const separator = part(document, "div", "separator")
				separator.setAttribute("role", "separator")
				children.push(separator)
			}
			children.push(groupNode(group, false, iconColumn))
		})
		panel.replaceChildren(...children)
	}

	const move = (menu: HTMLElement, current: HTMLElement | undefined, step: 1 | -1 | "first" | "last") => {
		const items = itemsOf(menu).filter(enabled)
		if (items.length === 0) return
		const at = current === undefined ? -1 : items.indexOf(current)
		const next =
			step === "first"
				? items[0]
				: step === "last"
					? items.at(-1)
					: (items[(at + step + items.length) % items.length] ??
						(step === 1 ? items[0] : items.at(-1)))
		highlight(menu, next)
	}

	const typeahead = (menu: HTMLElement, current: HTMLElement | undefined, key: string) => {
		const now = Date.now()
		typed = now - typedAt > 600 ? key : typed + key
		typedAt = now
		const items = itemsOf(menu).filter(enabled)
		const start = current === undefined ? 0 : items.indexOf(current) + (typed.length === 1 ? 1 : 0)
		const ordered = [...items.slice(start), ...items.slice(0, start)]
		const found = ordered.find((item) =>
			(leaves.get(item)?.label ?? "").toLowerCase().startsWith(typed.toLowerCase()),
		)
		if (found !== undefined) highlight(menu, found)
	}

	const onKey = (menu: HTMLElement) => (event: KeyboardEvent) => {
		const target = event.target instanceof HTMLElement ? event.target : undefined
		const current = target?.closest<HTMLElement>("[data-ts-part=item]") ?? undefined
		const inSubmenu = menu === submenu
		const handled = () => {
			event.preventDefault()
			event.stopPropagation()
		}
		const range = current === undefined ? undefined : leaves.get(current)?.range
		const nudge =
			range === undefined
				? undefined
				: event.key === "ArrowRight"
					? range.step
					: event.key === "ArrowLeft"
						? -range.step
						: event.key === "PageUp"
							? range.step * PAGE
							: event.key === "PageDown"
								? -range.step * PAGE
								: undefined
		const step = stepFor(event.key)
		if (current !== undefined && range !== undefined && nudge !== undefined) {
			handled()
			moveRange(current, (ranges.get(current) ?? range.value) + nudge)
		} else if (step !== undefined) {
			handled()
			move(menu, current, step)
		} else if (event.key === "Enter" || event.key === " ") {
			handled()
			if (current !== undefined) pick(current)
		} else if (event.key === "ArrowRight" && !inSubmenu && current?.hasAttribute("aria-haspopup")) {
			handled()
			pick(current)
		} else if ((event.key === "ArrowLeft" || event.key === "Escape") && inSubmenu) {
			handled()
			closeSubmenu(true)
		} else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
			handled()
			typeahead(menu, current, event.key)
		}
	}
	panel.addEventListener("keydown", onKey(panel))
	submenu.addEventListener("keydown", onKey(submenu))

	function close(restoreFocus = true) {
		const was = options
		if (was === undefined) return
		options = undefined
		closeSubmenu(false)
		stopPlacing?.()
		stopPlacing = undefined
		hidePanel(panel)
		flag(outer, "open", false)
		for (const item of itemsOf(panel)) flag(item, "highlighted", false)
		const closing = layer
		layer = undefined
		closing?.close({ restoreFocus })
		was.onClose?.()
	}

	const present = () => {
		const opening = options
		if (opening === undefined || layer !== undefined) return
		// A copy the size class hides (`regularOnly`, `compactOnly`) never opens: its twin does.
		if (!isSpecimen(outer) && !isRendered(outer)) {
			options = undefined
			opening.onClose?.()
			return
		}
		const inPlace = isSpecimen(outer)
		flag(outer, "specimen", inPlace)
		flag(outer, "open", true)
		showPanel(panel, { modal: false, inPlace })
		triggerMotion(panel, "enter")
		if (inPlace) return
		stopPlacing = trackPlacement(panel, opening.anchor, opening.placement)
		layer = openLayer({
			panel,
			modal: false,
			// Today's menus are modal popovers (`openModalPopover`): page scroll locks, the rest goes inert.
			isolate: outer,
			dismissOnOutside: true,
			dismissOnTab: true,
			inside: () => [submenu, ...(opening.inside?.() ?? [])],
			initialFocus: "none",
			onDismiss: (reason) => {
				if (reason === "tab") {
					layer = undefined
					close(false)
				} else close(reason !== "outside")
			},
		})
		move(panel, undefined, opening.focus)
	}

	return {
		panel,
		setEntries: (value) => {
			let next = value ?? []
			if (hasRange(next)) drawnGroups.forget()
			else if (drawnGroups.same(next)) return
			else next = drawnGroups.take(next)
			if (options !== undefined && layer !== undefined && patch(next)) return
			groups = next
			render()
			if (options !== undefined && layer !== undefined) move(panel, undefined, "first")
		},
		setLabel: (label) => {
			if (label === "") panel.removeAttribute("aria-label")
			else panel.setAttribute("aria-label", label)
		},
		open: (next) => {
			if (options !== undefined) return
			options = next
			schedule(present)
		},
		close,
		isOpen: () => options !== undefined,
		dispose: () => close(false),
	}
}
