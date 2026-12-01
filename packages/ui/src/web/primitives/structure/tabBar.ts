// Owned by lane A4 (`docs/hazel-ui.md`, "Phase 2: lanes"). `hz:tabBar`: the selected tab's content over
// a bar of tabs (`tabs` data, `selected` id). A press or arrow key on a tab raises `change {id}`.
// The `accessory` slot (an `app` bar's) sits over the bar on every tab.
// Phase 4: `style` `page` puts in-page tabs over the panel; `reorderable` tabs drag (`move {id, before}`).
import { glyph, svg } from "../../icons.ts"
import { attachReorder, reorderCss } from "../list/reorder.ts"
import { definePrimitive, flag, option, part, type Plain, type Primitive } from "../define.ts"
import { ensureSheet, fire, hitArea, isPlainClick, textOf } from "../list/runtime.ts"

interface Tab {
	readonly id: string
	readonly label: string
	readonly icon?: string
	readonly tint?: string
	readonly badge?: number
	readonly href?: string
}

// SAFETY: the host only passes `tabs` that decoded as `Content.Tab` arrays (`spec.ts`).
const tabsOf = (value: Plain): ReadonlyArray<Tab> => (Array.isArray(value) ? (value as never) : [])

const ROOT = '[data-hz="tabBar"]'
const PAGE = `${ROOT}[data-style="page"]`
const PAGE_TAB = `${PAGE} > [data-hz-part="bar"] > [data-hz-part="tab"]`

// `page` (`tabs.styles.ts` horizontal): the first and last tab bleed by their gutter, the selected
// one is primary ink over a 2px underline that sits on the bar's border; hover and press wash.
const pageCss = `
${PAGE} > [data-hz-part="bar"] { order: -1; position: relative; }
${PAGE_TAB} { text-decoration: none; cursor: pointer; }
${PAGE_TAB}:first-child { margin-inline-start: calc(-1 * var(--hz-space-2_5)); }
@media (hover: hover) { ${PAGE_TAB}:hover { background: var(--hz-color-secondary); color: var(--hz-color-fg); } }
${PAGE_TAB}:active { background: var(--hz-color-secondary); color: var(--hz-color-fg); }
${PAGE_TAB}[data-selected] { color: var(--hz-color-primary-subtle-fg); }
@media (hover: hover) { ${PAGE_TAB}[data-selected]:hover { background: var(--hz-color-primary-subtle); } }
${PAGE_TAB}[data-selected]:active { background: var(--hz-color-primary-subtle); }
${PAGE_TAB} > [data-hz-part="tabIcon"] { color: var(--hz-color-muted-fg); }
${PAGE_TAB} > :is([data-hz-part="tabIcon"], [data-hz-part="tabDot"]) { margin-inline-start: calc(-1 * var(--hz-space-0_5)); }
${PAGE_TAB}[data-selected] > [data-hz-part="tabIcon"] { color: var(--hz-color-primary-subtle-fg); }
${PAGE_TAB} > [data-hz-part="tabBadge"] { position: static; }
${PAGE_TAB}[data-selected]::after {
	content: ""; position: absolute; inset-inline: var(--hz-space-2_5); bottom: calc(-1 * (var(--hz-space-1) + 1px));
	height: 2px; border-radius: var(--hz-radius-full); background: var(--hz-color-primary-subtle-fg);
}
@media (width < 48rem) {
	/* A phone scrolls the tabs sideways, never down (a tab's touch target is taller than the bar); the
	   extra pixel keeps the underline inside the scroller. */
	${PAGE} > [data-hz-part="bar"] {
		overflow-x: auto; overflow-y: hidden; scrollbar-width: none; padding-bottom: calc(var(--hz-space-1) + 1px);
	}
	${PAGE_TAB}[data-selected]::after { bottom: calc(-1 * var(--hz-space-1)); }
}
${hitArea(PAGE_TAB, { pseudo: "before", positioned: true })}
`

// `collapse` (`p4-mobile-select-tabs`): below `md` the bar is today's native select (`appearance-none
// rounded-lg border-input bg-bg`, `px-3.5 py-2.5` less the border, `text-base/6`, the ring on focus),
// with a chevron at its end as the `select` primitive's trigger has, so it does not read as a text field.
const COLLAPSED = `${ROOT}[data-collapse] > [data-hz-part="collapsed"]`
const collapseCss = `
${ROOT} > [data-hz-part="collapsed"] { display: none; }
@media (width < 48rem) {
	${ROOT}[data-collapse] > [data-hz-part="bar"] { display: none; }
	${COLLAPSED} { display: block; order: -1; position: relative; }
	${COLLAPSED} > [data-hz-part="select"] {
		display: block; width: 100%; appearance: none; outline: none;
		border: 1px solid var(--hz-color-input); border-radius: var(--hz-radius-lg); background: var(--hz-color-bg);
		padding: calc(var(--hz-space-2_5) - 1px) calc(var(--hz-space-3_5) - 1px);
		padding-inline-end: calc(var(--hz-space-3_5) - 1px + var(--hz-space-4) + var(--hz-space-2));
		font: inherit; font-size: var(--hz-text-reading-size); line-height: var(--hz-text-reading-leading); color: var(--hz-color-fg);
	}
	${COLLAPSED} > [data-hz-part="select"]:focus {
		border-color: var(--hz-color-focus-ring); box-shadow: 0 0 0 3px var(--hz-color-focus-halo);
	}
	${COLLAPSED} > [data-hz-part="selectIcon"] {
		position: absolute; top: 50%; inset-inline-end: calc(var(--hz-space-3_5) - 1px); translate: 0 -50%;
		width: var(--hz-space-4); height: var(--hz-space-4); color: var(--hz-color-muted-fg); pointer-events: none;
	}
}
`

// The `app` bar (the phone's): the selected tab is full ink over the quieter rest, a press washes, and
// the bar clears the home indicator.
const APP_BAR = `${ROOT}:not([data-style="page"]) > [data-hz-part="bar"]`
const css = `
${ROOT} { display: flex; flex-direction: column; min-height: 0; }
${ROOT} > [data-hz-part="panel"] { flex: 1 1 auto; min-height: 0; }
${APP_BAR} {
	border-top: 1px solid var(--hz-color-separator);
	padding-bottom: max(var(--hz-space-1), env(safe-area-inset-bottom));
}
/* \`accessory\` (a running call's bar): over the bar on every tab, kept in view at the panel's foot. */
${ROOT} > [data-hz-part="panel"] > [data-hz-slot="accessory"] {
	position: sticky; bottom: 0; z-index: 1; padding: var(--hz-space-1_5) var(--hz-space-3);
}
${APP_BAR} > [data-hz-part="tab"][data-selected] { color: var(--hz-color-fg); }
${APP_BAR} > [data-hz-part="tab"]:active { background: var(--hz-color-wash); }
${ROOT} [data-hz-part="tab"] { position: relative; }
${ROOT} [data-hz-part="tab"]:focus-visible { outline: 2px solid var(--hz-color-ring); outline-offset: -2px; }
${ROOT} [data-hz-part="tabIcon"] > svg { display: block; width: 100%; height: 100%; }
${ROOT} [data-hz-part="tabBadge"] { position: absolute; top: var(--hz-space-1); inset-inline-start: calc(50% + var(--hz-space-1)); }
${pageCss}
${collapseCss}
${reorderCss(`${ROOT} > [data-hz-part="bar"]`, "horizontal")}
`

let counter = 0

export const primitive = definePrimitive("tabBar", ({ document, tag, outer }) => {
	ensureSheet(document, "tabBar", css)
	const node = outer("div")
	const panel = part(document, "div", "panel")
	panel.setAttribute("role", "tabpanel")
	panel.id = `hz-tabpanel-${++counter}`
	const bar = part(document, "div", "bar")
	bar.setAttribute("role", "tablist")
	// The collapsed bar (`collapse`): one option per tab, choosing raises `change` as a tab does.
	const select = part(document, "select", "select") as HTMLSelectElement
	select.setAttribute("aria-label", "Section")
	select.addEventListener("change", () => choose(select.value))
	const collapsed = part(document, "div", "collapsed")
	const selectIcon = part(document, "span", "selectIcon")
	selectIcon.setAttribute("aria-hidden", "true")
	glyph(selectIcon, "chevron-down")
	collapsed.append(select, selectIcon)
	node.append(panel, bar, collapsed)

	let tabs: ReadonlyArray<Tab> = []
	let selected = ""
	let reorderable = false

	const buttons = () => [...bar.querySelectorAll<HTMLElement>("[role=tab]")]

	const choose = (id: string) => {
		if (id !== selected) fire(primitive, "change", { id })
	}

	const reorder = attachReorder({
		container: bar,
		rows: buttons,
		enabled: () => reorderable,
		move: (id, before) => fire(primitive, "move", { id, before }),
		axis: "horizontal",
	})

	const mark = () => {
		const current = tabs.some((tab) => tab.id === selected) ? selected : tabs[0]?.id
		for (const button of buttons()) {
			const on = button.dataset.hzKey === current
			button.setAttribute("aria-selected", String(on))
			button.tabIndex = on ? 0 : -1
			if (on) {
				button.dataset.selected = ""
				panel.setAttribute("aria-labelledby", button.id)
			} else delete button.dataset.selected
		}
		if (current !== undefined) select.value = current
	}

	// A tab with `href` is a link (middle click, copy link); a plain click still raises `change`, even
	// on the selected tab.
	const tabNode = (tab: Tab) => {
		if (tab.href === undefined) {
			const button = part(document, "button", "tab")
			button.setAttribute("type", "button")
			return button
		}
		const link = part(document, "a", "tab")
		link.setAttribute("href", tab.href)
		return link
	}

	const draw = () => {
		select.replaceChildren(
			...tabs.map((tab) => {
				const choice = document.createElement("option")
				choice.value = tab.id
				choice.textContent = tab.label
				return choice
			}),
		)
		bar.replaceChildren(
			...tabs.map((tab) => {
				const button = tabNode(tab)
				button.setAttribute("role", "tab")
				button.setAttribute("aria-controls", panel.id)
				button.id = `${panel.id}-${tab.id}`
				// What `move` reports (`rowId`).
				button.dataset.hzKey = tab.id
				// A `tint` colours the icon, or is a dot when the tab has none (`pk0-tab-leading`).
				const tint = tab.tint === undefined ? undefined : `var(--hz-color-tint-${tab.tint})`
				if (tab.icon !== undefined) {
					const icon = part(document, "span", "tabIcon")
					icon.setAttribute("aria-hidden", "true")
					icon.innerHTML = svg(tab.icon)
					if (tint !== undefined) icon.style.color = tint
					button.append(icon)
				} else if (tint !== undefined) {
					const dot = part(document, "span", "tabDot")
					dot.setAttribute("aria-hidden", "true")
					const mark = part(document, "span", "tabDotMark")
					mark.style.backgroundColor = tint
					dot.append(mark)
					button.append(dot)
				}
				const label = part(document, "span", "tabLabel")
				label.textContent = tab.label
				button.append(label)
				if (tab.badge !== undefined && tab.badge > 0) {
					const badge = part(document, "span", "tabBadge")
					badge.textContent = String(tab.badge)
					button.append(badge)
				}
				button.addEventListener("click", (event) => {
					if (tab.href === undefined) return choose(tab.id)
					if (!isPlainClick(event)) return
					event.preventDefault()
					// A link tab is pressable while selected too: the page may be under it (a channel's
					// All media under Files) and its link goes back up.
					fire(primitive, "change", { id: tab.id })
				})
				return button
			}),
		)
		mark()
		reorder.sync()
	}

	// Arrow keys move along the bar and select (automatic activation, as on iOS a tap does); with
	// Alt they belong to reordering.
	bar.addEventListener("keydown", (event) => {
		if (event.altKey) return
		const list = buttons()
		const at = list.indexOf(document.activeElement as HTMLElement)
		if (at < 0) return
		const next =
			event.key === "ArrowRight"
				? (at + 1) % list.length
				: event.key === "ArrowLeft"
					? (at - 1 + list.length) % list.length
					: event.key === "Home"
						? 0
						: event.key === "End"
							? list.length - 1
							: undefined
		if (next === undefined) return
		event.preventDefault()
		list[next]?.focus()
		const id = list[next]?.dataset.hzKey
		if (id !== undefined) choose(id)
	})

	const primitive: Primitive = {
		tag,
		outer: node,
		content: panel,
		set: (name, value) => {
			if (name === "tabs") {
				tabs = tabsOf(value)
				draw()
			} else if (name === "selected") {
				selected = textOf(value)
				mark()
			} else if (name === "style") option(node, "style", value)
			else if (name === "collapse") flag(node, "collapse", value)
			else if (name === "reorderable") {
				reorderable = value === true
				flag(node, "reorderable", value)
				reorder.sync()
			}
		},
		events: undefined,
	}
	return primitive
})
