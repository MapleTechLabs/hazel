// `ts:item`: a sidebar row. The control (a link with `href`, else a button) is the row's box and holds the
// content parent, so slots never move.
// `rowActions` (`p5-row-actions`, `row-actions.ts`): hover buttons, a right-click and long-press menu,
// and swipes, each raising `action {id}`.
import { measureNode } from "@mapletechlabs/tessera/web/focus/measure"
import { whenConnected } from "../../focus/surface.ts"
import { rollCount } from "@mapletechlabs/tessera/web/motion"
import { ariaKeys } from "../aria-keys.ts"
import { definePrimitive, flag, option, part, type Primitive } from "../define.ts"
import { ensureSheet, fire, hitArea, listens, textOf } from "../list/runtime.ts"
import { attachRowActions, rowActionsCss, rowActionsOf } from "./row-actions.ts"

/** A touch held this long is a long press. */
const LONG_PRESS_MS = 500
/** A touch that drifts further than this many px is a scroll, not a press. */
const LONG_PRESS_SLOP = 10

// The thread elbow (`thread-elbow`, today's `threadBranch`): from the
// row's bottom edge, the branch eases off the spine 27px up into the row's middle.
const BRANCH = "C1.75 -20 4 -16 11 -16"
const SPINE_THROUGH = `M1.75 0V-100M1.75 -27${BRANCH}`
const SPINE_TO_BRANCH = `M1.75 -100V-27${BRANCH}`

const I = '[data-ts="item"]'
// `large` and `conversation` share the grid; `conversation` then moves its metrics (`conversationCss`).
const LARGE = ':is([data-leading-size="large"], [data-leading-size="conversation"])'
const CONTROL = '> [data-ts-part="control"]'
const SLOT = (name: string) =>
	`> [data-ts-part="control"] > [data-ts-part="content"] > [data-ts-slot="${name}"]`
/** The `actions` slot and the `rowActions` buttons, which show and make room alike. */
const ACTIONS =
	'> [data-ts-part="control"] > [data-ts-part="content"] > :is([data-ts-slot="actions"], [data-ts-part="rowActions"])'

// Unread marks (`item-unread-pip`, `item-unread-dot`): the sidebar's edge pip (`sidebarUnreadPip`) and
// activity's brand dot in its own 8px column. Large rows beside a dotted row keep that column empty.
const unreadCss = `
${I} ${CONTROL} > [data-ts-part="unread"] { display: none; }
${I}[data-unread="pip"] ${CONTROL}::before {
	content: ""; position: absolute; top: 50%; inset-inline-start: 0; translate: 0 -50%; pointer-events: none;
	width: var(--ts-space-1); height: var(--ts-space-2); background: var(--ts-color-fg);
	border-start-end-radius: var(--ts-radius-full); border-end-end-radius: var(--ts-radius-full);
}
${I}[data-unread="dot"] ${CONTROL} > [data-ts-part="unread"],
:has(> ${I}[data-unread="dot"]) > ${I}${LARGE} ${CONTROL} > [data-ts-part="unread"] {
	display: flex; order: -1; align-items: center; justify-content: center; flex-shrink: 0;
	width: var(--ts-space-2); align-self: stretch;
}
${I}[data-unread="dot"] ${CONTROL} > [data-ts-part="unread"]::before {
	content: ""; width: var(--ts-space-2); height: var(--ts-space-2); border-radius: var(--ts-radius-full);
	background: var(--ts-color-primary);
}
/* Inline and zero-sized: an out-of-flow label would part the name ("design , unread"). */
${I} [data-ts-part="unreadLabel"] { font-size: 0; line-height: 0; clip-path: inset(50%); }
`

// The `actions` slot (`item-hover-trailing`, `item-hover-action`): hidden until the row is hovered or
// holds focus, always shown without hover. A regular row lays it over its end, as today's dots trigger;
// a large row keeps its column and shows it below today's `md`, as activity's "Mark as read".
const WITH_ACTIONS = `${I}:not(${LARGE}):has(${ACTIONS} > *)`
const actionsCss = `
/* The room the actions take at the row's end: one 24px trigger with a pointer, a 32px one and a gap
   without hover, and more for each further row-action button (\`--ts-actions-count\`, \`row-actions.ts\`). */
${I} { --ts-actions-room: calc(var(--ts-space-6) * var(--ts-actions-count, 1)); }
@media (hover: none) {
	${I} { --ts-actions-room: calc(var(--ts-space-9) + var(--ts-space-8) * (var(--ts-actions-count, 1) - 1)); }
}
${I} ${ACTIONS} {
	display: flex; align-items: center; justify-content: flex-end; opacity: 0;
	transition: opacity var(--ts-duration-fast) var(--ts-easing-out);
}
${I}:is(:hover, :focus-within) ${ACTIONS} { opacity: 1; }
@media (hover: none) { ${I} ${ACTIONS} { opacity: 1; } }
@media (width < 48rem) { ${I}${LARGE} ${ACTIONS} { opacity: 1; } }
${I}:not(${LARGE}) ${ACTIONS} {
	position: absolute; inset-block: 0; inset-inline-end: 0; padding-inline-end: var(--ts-space-1-5);
}
/* Today's badge (\`right-1.5\`, \`group-hover:right-8\`) makes room for the row's options: it slides
   24px toward the start on hover, a transform so the title never reflows (reduced motion: instant). */
${I}:not(${LARGE}) ${CONTROL} > [data-ts-part="badge"] {
	transition: translate var(--ts-duration-fast) var(--ts-easing-out);
}
${WITH_ACTIONS}:is(:hover, :focus-within) ${CONTROL} > [data-ts-part="badge"] { translate: calc(-1 * var(--ts-actions-room)) 0; }
${WITH_ACTIONS}:is(:hover, :focus-within):dir(rtl) ${CONTROL} > [data-ts-part="badge"] { translate: var(--ts-actions-room) 0; }
/* The title ends before the options too (padding inside its own box, so nothing beside it moves). */
${WITH_ACTIONS}:is(:hover, :focus-within) ${CONTROL} > [data-ts-part="title"] { padding-inline-end: var(--ts-actions-room); }
/* Without hover the options always show, so the badge and the title always make room: the touch
   trigger is 32px (not the pointer's 24px), so they clear its width and a 4px gap. */
@media (hover: none) {
	${WITH_ACTIONS} ${CONTROL} > [data-ts-part="badge"] { translate: calc(-1 * var(--ts-actions-room)) 0; }
	${WITH_ACTIONS}:dir(rtl) ${CONTROL} > [data-ts-part="badge"] { translate: var(--ts-actions-room) 0; }
	${WITH_ACTIONS} ${CONTROL} > [data-ts-part="title"] { padding-inline-end: var(--ts-actions-room); }
}
/* What a row keeps in \`trailing\` (a call's faces) makes the same room, the same way. Without
   hover the actions always show, so the room is always made. */
${I}:not(${LARGE}) ${SLOT("trailing")} { transition: translate var(--ts-duration-fast) var(--ts-easing-out); }
${I}:is(:hover, :focus-within):not(${LARGE}):has(${ACTIONS} > *) ${SLOT("trailing")} {
	translate: calc(-1 * var(--ts-actions-room)) 0;
}
${I}:is(:hover, :focus-within):not(${LARGE}):has(${ACTIONS} > *):dir(rtl) ${SLOT("trailing")} {
	translate: var(--ts-actions-room) 0;
}
@media (hover: none) {
	${I}:not(${LARGE}):has(${ACTIONS} > *) ${SLOT("trailing")} { translate: calc(-1 * var(--ts-actions-room)) 0; }
	${I}:not(${LARGE}):has(${ACTIONS} > *):dir(rtl) ${SLOT("trailing")} { translate: var(--ts-actions-room) 0; }
}
${I}:has(${ACTIONS} :focus-visible) ${CONTROL} { background-color: var(--ts-color-wash); }
`

// `titleLines` and `subtitleLines` `2`: the text wraps and clamps at two lines.
const clamp =
	"white-space: normal; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;"
const linesCss = `
${I}[data-title-lines="2"] ${CONTROL} > [data-ts-part="title"] { ${clamp} }
${I}[data-subtitle-lines="2"] ${CONTROL} > [data-ts-part="subtitle"] { ${clamp} }
`

// `leadingSize` `large` (`item-leading-size`): today's activity row. A 40px leading column, top
// aligned; the trailing slot on the title's line, the subtitle under both; the dot column first.
const largeCss = `
${I}${LARGE} ${CONTROL} {
	transition: color var(--ts-duration-fast) var(--ts-easing-out),
		background-color var(--ts-duration-fast) var(--ts-easing-out);
	display: grid; align-items: start; column-gap: 0; row-gap: 0; border-radius: 0;
	grid-template-columns: auto minmax(0, 1fr) auto auto;
	grid-template-rows: auto minmax(0, 1fr);
	grid-template-areas: "leading title trailing actions" "leading subtitle subtitle actions";
}
${I}[data-leading-size="large"] ${CONTROL} {
	padding: var(--ts-space-3) var(--ts-space-4); color: var(--ts-color-fg);
	min-height: calc(var(--ts-space-10) + var(--ts-space-1-5) + 2 * var(--ts-space-3));
	font-size: var(--ts-text-size-label); line-height: var(--ts-text-lh-label);
}
${I}${LARGE}[data-badged] ${CONTROL} {
	grid-template-areas: "leading title trailing actions" "leading subtitle badge actions";
}
${I}${LARGE}[data-unread="dot"] ${CONTROL},
:has(> ${I}[data-unread="dot"]) > ${I}${LARGE} ${CONTROL} {
	grid-template-columns: auto auto minmax(0, 1fr) auto auto;
	grid-template-areas: "unread leading title trailing actions" "unread leading subtitle subtitle actions";
}
${I}${LARGE}[data-unread="dot"][data-badged] ${CONTROL},
:has(> ${I}[data-unread="dot"]) > ${I}${LARGE}[data-badged] ${CONTROL} {
	grid-template-areas: "unread leading title trailing actions" "unread leading subtitle badge actions";
}
${I}${LARGE} ${CONTROL} > [data-ts-part="unread"] {
	grid-area: unread; height: var(--ts-space-10); margin-inline-end: var(--ts-space-3);
}
/* The leading column adds no height of its own (a spanning item skews the rows); the row's min-height
   holds it, 6px taller than the avatar as today's 16/24 line box is. */
${I}${LARGE} ${SLOT("leading")} {
	grid-area: leading; display: flex; width: auto; height: 0; margin-inline-end: var(--ts-space-3);
}
${I}${LARGE} ${CONTROL} > [data-ts-part="title"] { grid-area: title; }
${I}[data-leading-size="large"] ${CONTROL} > [data-ts-part="title"] { color: var(--ts-color-fg); }
${I}${LARGE} ${SLOT("trailing")} { grid-area: trailing; margin-inline-start: var(--ts-space-2); }
${I}${LARGE} ${CONTROL} > [data-ts-part="subtitle"] {
	grid-area: subtitle; margin-top: var(--ts-space-0-5);
}
${I}[data-leading-size="large"] ${CONTROL} > [data-ts-part="subtitle"] { color: var(--ts-color-muted-fg); }
${I}${LARGE} ${CONTROL} > [data-ts-part="badge"] {
	grid-area: badge; align-self: start; justify-self: end; margin: var(--ts-space-0-5) 0 0 var(--ts-space-2);
}
${I}${LARGE} ${ACTIONS} {
	grid-area: actions; align-self: center; margin-inline-start: var(--ts-space-4);
}
${I}${LARGE}:has(${ACTIONS} > *) ${CONTROL} { padding-inline-end: var(--ts-space-3); }
/* A web-only hint for sidebar rows; a large row has no place for it. */
${I}${LARGE} ${CONTROL} > [data-ts-part="shortcut"] { display: none; }
`

// `leadingSize` `conversation` (`item-conversation-row`): today's DM row. The avatar 2px down
// (`pt-0.5`), the time on the title's baseline. The row's minimum: the avatar's column is 48px
// (2px over it, 6px under it from today's 16/24 line box) plus its 10px padding.
const conversationCss = `
${I}[data-leading-size="conversation"] ${CONTROL} {
	min-height: calc(var(--ts-space-10) + var(--ts-space-0-5) + var(--ts-space-1-5) + 2 * var(--ts-space-2-5));
}
${I}[data-leading-size="conversation"] ${SLOT("leading")} { margin-top: var(--ts-space-0-5); }
${I}[data-leading-size="conversation"] ${CONTROL} > [data-ts-part="title"],
${I}[data-leading-size="conversation"] ${SLOT("trailing")} { align-self: baseline; }
/* Today's preview breaks words (\`break-words\`), so its clamp ends mid-word as the kit's does. */
${I}[data-leading-size="conversation"] ${CONTROL} > [data-ts-part="subtitle"] { overflow-wrap: break-word; }
/* Today's countBadge keeps text-2xs's own 1.5 line box (16.5px) inside its 20px pill, 2px under the
   preview's top. The time and the count each take their own width, so the preview runs to the count. */
${I}[data-leading-size="conversation"] ${CONTROL} > [data-ts-part="badge"] {
	line-height: 1.5; margin-top: var(--ts-space-1);
}
${I}[data-leading-size="conversation"]:not([data-unread="dot"]) ${CONTROL} {
	grid-template-columns: auto minmax(0, 1fr) auto auto auto;
	grid-template-areas: "leading title trailing trailing actions" "leading subtitle subtitle subtitle actions";
}
${I}[data-leading-size="conversation"]:not([data-unread="dot"])[data-badged] ${CONTROL} {
	grid-template-areas: "leading title trailing trailing actions" "leading subtitle subtitle badge actions";
}
`

// A bare icon in `trailing` (`p4-item-trailing-icon`) draws at the icon size, as in `leading`: 20px
// compact, 16px regular (the account card's chevron, `size-5 sm:size-4`); the switcher's stays 16px.
const trailingIconCss = `
${I} ${SLOT("trailing")} > [data-ts=icon] { width: var(--ts-space-5); height: var(--ts-space-5); flex-shrink: 0; }
@media (width >= 48rem) { ${I} ${SLOT("trailing")} > [data-ts=icon] { width: var(--ts-space-4); height: var(--ts-space-4); } }
${I}[data-style="switcher"] ${SLOT("trailing")} > [data-ts=icon] { width: var(--ts-space-4); height: var(--ts-space-4); }
`

// \`style\` \`switcher\` and \`account\` (\`p4-sidebar-account-card\`): the face fills the 32pt leading
// slot as a rounded square (\`isSquare\`, \`rounded-xl\`); the trigger fills its row and the chevron
// sits at its end. The card's email hugs the name (\`-mt-0.5\`) and stops at \`max-w-36\`.
const TRIGGER = ':is([data-style="switcher"], [data-style="account"])'
const styleCss = `
${I}${TRIGGER} ${SLOT("leading")} > [data-ts=avatar],
${I}${TRIGGER} ${SLOT("leading")} > [data-ts=avatar] > :is([data-ts-part=image], [data-ts-part=dither]) {
	width: 100%; height: 100%; border-radius: var(--ts-radius-xl); corner-shape: squircle;
}
${I}${TRIGGER} ${SLOT("trailing")} { margin-inline-start: auto; }
/* The menu around the trigger fills the row, as today's \`w-full\` trigger. */
[data-ts=menu]:has(> [data-ts-part=content] > [data-ts-slot=trigger] > ${I}${TRIGGER}),
[data-ts=menu] > [data-ts-part=content]:has(> [data-ts-slot=trigger] > ${I}${TRIGGER}),
[data-ts=menu] > [data-ts-part=content] > [data-ts-slot=trigger]:has(> ${I}${TRIGGER}) { display: flex; width: 100%; min-width: 0; }
${I}[data-style="account"][data-subtitled] ${CONTROL} { align-items: center; row-gap: 0; }
${I}[data-style="account"][data-subtitled] ${SLOT("leading")} { grid-row: 1 / span 2; }
${I}[data-style="account"] ${CONTROL} > [data-ts-part="subtitle"] {
	margin-top: calc(var(--ts-space-0-5) * -1); max-width: calc(4 * var(--ts-space-9));
}
`

// What the recipe cannot say: slot order inside the row, the subtitle's second line, the elbow's
// position, and a disabled link taking no clicks.
const css = `
[data-ts="item"] > [data-ts-part="control"] { position: relative; }
[data-ts="item"] > [data-ts-part="control"] > [data-ts-part="title"],
[data-ts="item"] > [data-ts-part="control"] > [data-ts-part="subtitle"] { order: 1; min-width: 0; }
[data-ts="item"] > [data-ts-part="control"] > [data-ts-part="badge"] { order: 2; overflow: hidden; }
/* \`detail\` follows the title on its line and gives way first; the title then takes only its own width. */
[data-ts="item"] > [data-ts-part="control"] > [data-ts-part="detail"] { order: 1; min-width: 0; flex: 1 8 auto; }
[data-ts="item"][data-detailed] > [data-ts-part="control"] > [data-ts-part="title"] { flex: 0 1 auto; }
[data-ts="item"][data-subtitled][data-detailed] > [data-ts-part="control"] {
	grid-template-columns: auto minmax(0, auto) minmax(0, 1fr) auto auto auto;
	grid-template-areas: "leading title detail badge shortcut trailing" "leading subtitle subtitle badge shortcut trailing";
}
[data-ts="item"][data-subtitled] > [data-ts-part="control"] > [data-ts-part="detail"] { grid-area: detail; }
/* The count rolls inside the pill (today's reaction count: \`inline-flex overflow-hidden\`). */
[data-ts="item"] [data-ts-part="badge"] > [data-ts-part="count"] { display: inline-block; }
/* An empty trailing slot (a DM row's) takes no gap, or the badge sits 8px off today's place. */
[data-ts="item"] > [data-ts-part="control"] > [data-ts-part="content"] > [data-ts-slot="trailing"]:empty { display: none; }
/* Today's sidebar badge sits 6px from the row's end (\`right-1.5\`), inside the row's 8px padding. */
[data-ts="item"]:not(${LARGE}) > [data-ts-part="control"] > [data-ts-part="badge"] {
	margin-inline-end: calc(var(--ts-space-0-5) * -1);
}
[data-ts="item"] > [data-ts-part="control"] > [data-ts-part="shortcut"] { order: 3; }
/* Today's palette hint (\`hidden lg:inline absolute top-1/2 right-2 font-mono\`): a desk hint, at the row's end. */
[data-ts="item"]:not(${LARGE}) > [data-ts-part="control"] > [data-ts-part="shortcut"] {
	position: absolute; top: 50%; inset-inline-end: var(--ts-space-2); translate: 0 -50%;
	font-family: var(--ts-font-mono);
}
@media (width < 64rem) { [data-ts="item"] > [data-ts-part="control"] > [data-ts-part="shortcut"] { display: none; } }
[data-ts="item"] > [data-ts-part="control"] > [data-ts-part="content"] > [data-ts-slot="trailing"] { order: 4; }
[data-ts="item"][data-subtitled] > [data-ts-part="control"] {
	display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto auto;
	grid-template-areas: "leading title badge shortcut trailing" "leading subtitle badge shortcut trailing";
	column-gap: var(--ts-space-2);
}
[data-ts="item"][data-subtitled] > [data-ts-part="control"] > [data-ts-part="content"] > [data-ts-slot="leading"] { grid-area: leading; }
[data-ts="item"][data-subtitled] > [data-ts-part="control"] > [data-ts-part="title"] { grid-area: title; }
[data-ts="item"][data-subtitled] > [data-ts-part="control"] > [data-ts-part="subtitle"] { grid-area: subtitle; }
[data-ts="item"][data-subtitled] > [data-ts-part="control"] > [data-ts-part="badge"] { grid-area: badge; }
[data-ts="item"][data-subtitled] > [data-ts-part="control"] > [data-ts-part="shortcut"] { grid-area: shortcut; }
[data-ts="item"][data-subtitled] > [data-ts-part="control"] > [data-ts-part="content"] > [data-ts-slot="trailing"] { grid-area: trailing; }
/* Indented, and narrower by as much: at the row's own width it would run past the list's end, and
   what sits at its end (a count, a call's faces) with it. */
[data-ts="item"][data-nested] > [data-ts-part="control"] {
	margin-inline-start: calc(var(--ts-space-6) + var(--ts-space-0-5));
	width: calc(100% - var(--ts-space-6) - var(--ts-space-0-5));
}
/* A thread's 32px rows sit 2px apart: the touch target goes under its neighbours (the section isolates
   it), so it takes the room around the row, never another row's edge or the row's own actions. */
${hitArea(`${I}:is([data-nested="middle"], [data-nested="last"]) ${CONTROL}`, { positioned: true, behind: true })}
[data-ts="item"] > [data-ts-part="control"] > [data-ts-part="elbow"] {
	position: absolute; bottom: 0; inset-inline-start: calc(-1 * var(--ts-space-3));
	width: var(--ts-space-3); height: var(--ts-space-8); pointer-events: none;
	color: color-mix(in oklab, var(--ts-color-fg) 15%, transparent);
}
[data-ts="item"][data-disabled] > [data-ts-part="control"] { pointer-events: none; }
[data-ts="item"] > [data-ts-part="control"]:focus-visible {
	outline: 2px solid var(--ts-color-ring); outline-offset: -2px;
}
@media (forced-colors: active) {
	[data-ts="item"][data-selected] > [data-ts-part="control"] { outline: 1px solid Highlight; }
}
${unreadCss}
${actionsCss}
${linesCss}
${largeCss}
${conversationCss}
${trailingIconCss}
${styleCss}
${rowActionsCss(I)}
`

const elbowOf = (document: Document) => {
	const ns = "http://www.w3.org/2000/svg"
	const outerSvg = document.createElementNS(ns, "svg")
	outerSvg.setAttribute("data-ts-part", "elbow")
	outerSvg.setAttribute("aria-hidden", "true")
	const inner = document.createElementNS(ns, "svg")
	inner.setAttribute("y", "100%")
	inner.setAttribute("overflow", "visible")
	const path = document.createElementNS(ns, "path")
	path.setAttribute("fill", "none")
	path.setAttribute("stroke", "currentColor")
	path.setAttribute("stroke-width", "1.5")
	path.setAttribute("stroke-linecap", "round")
	inner.append(path)
	outerSvg.append(inner)
	return { node: outerSvg, path }
}

export const primitive = definePrimitive("item", ({ document, tag, outer }) => {
	ensureSheet(document, "item", css)
	const node = outer("div")
	const content = part(document, "span", "content")
	const title = part(document, "span", "title")
	const detail = part(document, "span", "detail")
	detail.hidden = true
	const subtitle = part(document, "span", "subtitle")
	subtitle.hidden = true
	const badge = part(document, "span", "badge")
	badge.hidden = true
	// The number in its own box, which a change replaces so it rolls (`recipe.motion` countUp/Down).
	let count = part(document, "span", "count")
	badge.append(count)
	const shortcut = part(document, "kbd", "shortcut")
	shortcut.hidden = true
	const elbow = elbowOf(document)
	// The dot's column, and the unread state in words for a screen reader (the marks are drawn only).
	const unread = part(document, "span", "unread")
	unread.setAttribute("aria-hidden", "true")
	const unreadLabel = part(document, "span", "unreadLabel")
	// The label lives inside the title, so the name reads as one phrase ("design, unread").
	const titleText = document.createTextNode("")
	title.append(titleText)
	let control: HTMLElement = part(document, "button", "control")
	control.setAttribute("type", "button")
	control.append(unread, content, title, detail, subtitle, badge, shortcut)
	node.append(control)
	// A control in `actions` sits inside the row's link: its click must not follow the link.
	node.addEventListener("click", (event) => {
		if (
			event.target instanceof Element &&
			event.target.closest('[data-ts-slot="actions"], [data-ts-inner]') !== null
		)
			event.preventDefault()
	})

	let href: string | undefined
	let selected = false
	let disabled = false
	let badgeCount = 0
	const actions = attachRowActions({
		document,
		node,
		content,
		run: (id) => fire(primitive, "action", { id }),
		disabled: () => disabled,
	})

	// In a listbox the row is an option, and the current one is selected and kept in view; focus stays
	// in the field that drives the list, which names it (`aria-activedescendant`, `searchField.ts`).
	const afterConnect = whenConnected(node)
	const markCurrent = () => {
		const listbox = node.closest('[data-ts="list"][data-role="listbox"]') !== null
		const current = node.dataset.current !== undefined
		if (listbox) {
			control.setAttribute("role", "option")
			control.setAttribute("aria-selected", String(current))
			control.tabIndex = -1
			if (current) control.scrollIntoView?.({ block: "nearest" })
		}
	}
	// A flag at its default never arrives: a row that was never current must still become an option.
	afterConnect(markCurrent)
	// Link vs button: a new control takes the same parts, so the content parent never leaves the item
	// and the renderer's nodes are untouched. A disabled row is a disabled button, or a link with no href.
	// Keyboard focus and the control's other ARIA (`aria-keyshortcuts`, a menu trigger's state) move to
	// the new one: a channel that gains its link under Enter must not drop focus to the page.
	const swap = () => {
		const wanted = href === undefined ? "BUTTON" : "A"
		if (control.tagName !== wanted) {
			const next = part(document, wanted.toLowerCase(), "control")
			if (wanted === "BUTTON") next.setAttribute("type", "button")
			for (const { name, value } of [...control.attributes])
				if (name.startsWith("aria-") && name !== "aria-disabled" && name !== "aria-current")
					next.setAttribute(name, value)
			const focused = document.activeElement === control
			next.append(...control.childNodes)
			control.replaceWith(next)
			control = next
			if (focused) control.focus({ preventScroll: true })
		}
		if (control instanceof HTMLButtonElement) control.disabled = disabled
		if (control instanceof HTMLAnchorElement) {
			if (disabled) {
				control.removeAttribute("href")
				control.setAttribute("role", "link")
				control.setAttribute("aria-disabled", "true")
			} else {
				control.setAttribute("href", href ?? "")
				control.removeAttribute("role")
				control.removeAttribute("aria-disabled")
			}
		}
		// The recipe's \`linked\` state: a linking row takes today's link weight.
		flag(node, "linked", control instanceof HTMLAnchorElement)
		if (selected) control.setAttribute("aria-current", "page")
		else control.removeAttribute("aria-current")
		// A fresh control (or a link's own role) loses what makes the row an option.
		afterConnect(markCurrent)
	}

	// A touch held still is a long press; the click that ends it is not a press.
	let hold: ReturnType<typeof setTimeout> | undefined
	let origin = { x: 0, y: 0 }
	// When the last long press opened the actions' menu: the `contextmenu` a touch raises after it is the same.
	let heldAt = 0
	const cancelHold = () => {
		if (hold !== undefined) clearTimeout(hold)
		hold = undefined
	}
	node.addEventListener("pointerdown", (event) => {
		if (event.pointerType === "mouse" || actions.owns(event.target)) return
		// A row with actions opens their menu on a long press; else it raises `longPress`.
		if (!actions.has() && !listens(primitive, "longPress")) return
		origin = { x: event.clientX, y: event.clientY }
		cancelHold()
		hold = setTimeout(() => {
			hold = undefined
			if (actions.swiping()) return
			if (actions.has()) {
				heldAt = Date.now()
				actions.openMenu({ x: origin.x, y: origin.y, width: 0, height: 0 })
			} else if (!fire(primitive, "longPress")) return
			// Window capture runs before Effect UI's document delegation, so the press never fires.
			const view = document.defaultView
			const swallow = (click: Event) => {
				if (click.target instanceof Node && node.contains(click.target)) {
					click.preventDefault()
					click.stopPropagation()
				}
			}
			view?.addEventListener("click", swallow, { capture: true, once: true })
			setTimeout(() => view?.removeEventListener("click", swallow, { capture: true }), 800)
		}, LONG_PRESS_MS)
	})
	node.addEventListener("pointermove", (event) => {
		if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > LONG_PRESS_SLOP) cancelHold()
	})
	// `hover`: once each time a mouse moves onto the row. A row that moves under a still pointer (a list
	// scrolling or changing) raises `pointerover` with no movement, so only a move counts.
	let pointed = false
	node.addEventListener("pointermove", (event) => {
		if (pointed || event.pointerType !== "mouse" || (event.movementX === 0 && event.movementY === 0))
			return
		pointed = true
		fire(primitive, "hover")
	})
	node.addEventListener("pointerleave", () => (pointed = false))
	node.addEventListener("pointerup", cancelHold)
	node.addEventListener("pointercancel", cancelHold)
	node.addEventListener("contextmenu", (event) => {
		// The long press is the row's; the browser's touch callout would fight it.
		if (hold !== undefined) event.preventDefault()
		if (!actions.has() || actions.owns(event.target)) return
		event.preventDefault()
		if (Date.now() - heldAt < 1000) return
		actions.openMenu({ x: event.clientX, y: event.clientY, width: 0, height: 0 })
	})
	node.addEventListener("keydown", (event) => {
		if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return
		if (!actions.has() || actions.owns(event.target)) return
		event.preventDefault()
		actions.openMenu(measureNode(control))
	})

	const primitive: Primitive = {
		tag,
		outer: node,
		content,
		set: (name, value) => {
			if (name === "title") {
				titleText.data = textOf(value)
			} else if (name === "detail") {
				detail.textContent = textOf(value)
				detail.hidden = textOf(value) === ""
				flag(node, "detailed", textOf(value) !== "")
			} else if (name === "current") {
				flag(node, "current", value)
				afterConnect(markCurrent)
			} else if (name === "subtitle") {
				subtitle.textContent = textOf(value)
				subtitle.hidden = textOf(value) === ""
				flag(node, "subtitled", textOf(value) !== "")
			} else if (name === "badge") {
				const previous = badgeCount
				badgeCount = typeof value === "number" ? value : 0
				badge.hidden = badgeCount <= 0
				count = rollCount(count, badgeCount > 0 ? String(badgeCount) : "", previous, badgeCount)
				flag(node, "badged", badgeCount > 0)
			} else if (name === "shortcut") {
				shortcut.textContent = textOf(value)
				shortcut.hidden = textOf(value) === ""
				shortcut.setAttribute("aria-hidden", "true")
				// ARIA key names (`Meta+K`), never the shown glyphs; a hint with no name sets none.
				const aria = ariaKeys(textOf(value))
				if (aria === undefined) control.removeAttribute("aria-keyshortcuts")
				else control.setAttribute("aria-keyshortcuts", aria)
			} else if (name === "href") {
				href = typeof value === "string" ? value : undefined
				swap()
			} else if (name === "selected") {
				selected = value === true
				flag(node, "selected", value)
				swap()
			} else if (name === "disabled") {
				disabled = value === true
				flag(node, "disabled", value)
				swap()
			} else if (name === "rowActions") actions.set(rowActionsOf(value))
			else if (name === "emphasized") flag(node, "emphasized", value)
			else if (name === "muted") flag(node, "muted", value)
			else if (name === "destructive") flag(node, "destructive", value)
			else if (name === "unread") {
				option(node, "unread", value)
				// Today's words: "Unread:" before an activity row, ", unread" after a channel's name.
				if (value === "dot") {
					unreadLabel.textContent = "Unread: "
					title.prepend(unreadLabel)
				} else if (value === "pip") {
					unreadLabel.textContent = ", unread"
					title.append(unreadLabel)
				} else unreadLabel.remove()
			} else if (name === "titleLines") option(node, "title-lines", value)
			else if (name === "subtitleLines") option(node, "subtitle-lines", value)
			else if (name === "leadingSize") option(node, "leading-size", value)
			else if (name === "appearance" || name === "style") option(node, "style", value)
			else if (name === "nested") {
				option(node, "nested", value)
				if (value === "middle" || value === "last") {
					elbow.path.setAttribute("d", value === "last" ? SPINE_TO_BRANCH : SPINE_THROUGH)
					if (!elbow.node.isConnected) control.prepend(elbow.node)
				} else elbow.node.remove()
			}
		},
		events: undefined,
		dispose: actions.dispose,
	}
	return primitive
})
