// `hz:screen`: a title bar over its content, with a back button (`back`) and a `toolbar` slot drawn at the
// bar's end. Also breadcrumbs (`crumb {index}`), a subtitle, `meta` badges after the title, and
// `centered` with its `aside`.
// `compactBack` draws the back button only on a phone;
// there `inlineCrumbs` and `titleIcon` drop, and `largeTitle` shows the title large over the content.
import { svg } from "../../icons.ts"
import { definePrimitive, flag, option, part, type Plain, type Primitive } from "../define.ts"
import { ensureSheet, fire, hitArea, isPlainClick, listens, textOf } from "../list/runtime.ts"
import { uniqueId } from "../../unique-id.ts"

interface Crumb {
	readonly label: string
	readonly href?: string
	readonly icon?: string
}

// SAFETY: the host only passes `crumbs` that decoded as `Content.Crumb` arrays (`spec.ts`).
const crumbsOf = (value: Plain): ReadonlyArray<Crumb> => (Array.isArray(value) ? (value as never) : [])

const ROOT = '[data-hz="screen"]'
const CONTENT = `${ROOT} > [data-hz-part="content"]`

// `floatingAction` (`floating-action`): today's DMs compose, a 56px round button that sticks to the
// end corner of the scrolling content, after the last row; only the button takes the pointer.
const FLOATING = `${CONTENT} > [data-hz-slot="floatingAction"]`
const floatingCss = `
${FLOATING} {
	order: 1; position: sticky; bottom: var(--hz-space-4); margin-top: auto; display: flex;
	justify-content: flex-end; padding: var(--hz-space-4) var(--hz-space-4) 0; pointer-events: none;
}
${FLOATING} > * { pointer-events: auto; }
${FLOATING} > [data-hz="button"] {
	width: var(--hz-space-14); height: var(--hz-space-14); border-radius: var(--hz-radius-full);
	box-shadow: var(--hz-shadow-lg);
}
${FLOATING} > [data-hz="button"] > [data-hz-part="icon"] { width: var(--hz-space-6); height: var(--hz-space-6); }
`

// The header is a grid (`ui/page-header.ts`): the crumbs over the title line (12px apart), the
// subtitle under it (2px), and the back button beside all three. The title shrinks first; empty
// rows take no space. `header[...]` outranks the recipe's flex row.
const HEADER = `${ROOT} > header[data-hz-part="header"]`
const headingCss = `
${HEADER} {
	display: grid; align-items: center; align-content: center;
	grid-template-columns: auto minmax(0, max-content) auto minmax(0, 1fr);
	grid-template-areas: "back crumbs crumbs crumbs" "back title meta ." "back subtitle subtitle subtitle";
}
${ROOT}:not([data-back]) > header[data-hz-part="header"] {
	grid-template-columns: minmax(0, max-content) auto minmax(0, 1fr);
	grid-template-areas: "crumbs crumbs crumbs" "title meta ." "subtitle subtitle subtitle";
}
${HEADER} > [data-hz-part="back"] { grid-area: back; }
${HEADER} > [data-hz-part="title"] { grid-area: title; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
${HEADER} > [data-hz-part="metaRoom"] { grid-area: meta; }
${HEADER} > [data-hz-part="crumbs"] { grid-area: crumbs; margin-bottom: var(--hz-space-3); }
${HEADER} > [data-hz-part="subtitle"] { grid-area: subtitle; margin-top: var(--hz-space-0_5); }
${HEADER} > [data-hz-part="crumbs"][hidden], ${HEADER} > [data-hz-part="subtitle"]:empty, ${HEADER} > [data-hz-part="metaRoom"][hidden] { display: none; }
${HEADER} > [data-hz-part="crumbs"] > [data-hz-part="crumb"] { color: inherit; text-decoration: none; min-width: 0; }
@media (hover: hover) { ${HEADER} > [data-hz-part="crumbs"] > a[data-hz-part="crumb"]:hover { color: var(--hz-color-fg); } }
${HEADER} > [data-hz-part="crumbs"] > a[data-hz-part="crumb"]:focus-visible { outline: 2px solid var(--hz-color-ring); outline-offset: 1px; }
${HEADER} > [data-hz-part="crumbs"] > [aria-current="page"] { color: var(--hz-color-fg); font-weight: var(--hz-weight-strong); }
${HEADER} > [data-hz-part="crumbs"] > [data-hz-part="crumbSeparator"] > svg { display: block; width: 100%; height: 100%; }
${HEADER} [data-hz-part="crumbIcon"], ${HEADER} > [data-hz-part="title"] > [data-hz-part="titleIcon"] {
	display: inline-block; flex-shrink: 0; width: var(--hz-space-4); height: var(--hz-space-4); color: var(--hz-color-muted-fg);
}
${HEADER} [data-hz-part="crumbIcon"] > svg, ${HEADER} [data-hz-part="titleIcon"] > svg { display: block; width: 100%; height: 100%; }
${HEADER} [data-hz-part="crumbIcon"], ${HEADER} > [data-hz-part="title"] > [data-hz-part="titleIcon"] { vertical-align: -0.1875em; margin-inline-end: var(--hz-space-1_5); }
${HEADER} > [data-hz-part="title"] > [data-hz-part="titleIcon"][hidden], ${HEADER} > [data-hz-part="crumbs"] > [data-hz-part="crumbSeparator"][data-trailing] { display: none; }
${CONTENT} > [data-hz-slot="meta"] { position: absolute; z-index: 11; }
${ROOT}[data-toolbar]:not([data-toolbar-below]) > [data-hz-part="header"] {
	padding-inline-end: calc(var(--hz-screen-toolbar) + var(--hz-space-4) + var(--hz-space-2));
}
/* A page header with a subtitle on a phone: the title and subtitle take the bar's width and the
   toolbar is a row under them, as today's page headers wrap their actions under the title. */
${ROOT}[data-toolbar-below] > [data-hz-part="content"] > [data-hz-slot="toolbar"] {
	position: static; order: -1; height: auto; flex-wrap: wrap; justify-content: flex-start;
	padding: var(--hz-space-3) var(--hz-space-4) 0;
}
${ROOT}[data-bar-leading]:not([data-back-drawn]) > [data-hz-part="header"] {
	padding-inline-start: calc(var(--hz-screen-bar-leading) + var(--hz-space-4) + var(--hz-space-2));
}
/* As the native bar: what leads it (a conversation's bubble) names the screen in the title's place. */
${ROOT}[data-bar-leading] > [data-hz-part="header"] > [data-hz-part="title"] { visibility: hidden; }
`

// `inlineCrumbs` (a thread's `# general › Thread`): the crumbs, a trailing chevron and the title share
// one row, the title at the crumbs' 14/20, so the bar stays its one-row 56px. The crumbs keep their
// width (up to 256px, then the last crumb ellipsizes) and the title gives way first.
const INLINE = `${ROOT}[data-inline-crumbs] > header[data-hz-part="header"]`
const inlineCss = `
${INLINE} {
	grid-template-columns: auto max-content minmax(0, max-content) auto minmax(0, 1fr);
	grid-template-areas: "back crumbs title meta ." "back subtitle subtitle subtitle subtitle";
}
${ROOT}[data-inline-crumbs]:not([data-back]) > header[data-hz-part="header"] {
	grid-template-columns: max-content minmax(0, max-content) auto minmax(0, 1fr);
	grid-template-areas: "crumbs title meta ." "subtitle subtitle subtitle subtitle";
}
${INLINE} > [data-hz-part="crumbs"] { margin-bottom: 0; max-width: var(--hz-space-64); }
${INLINE} > [data-hz-part="crumbs"] > [data-hz-part="crumbSeparator"][data-trailing] { display: block; }
${INLINE} > [data-hz-part="title"] { font-size: var(--hz-text-label-size); line-height: var(--hz-text-label-leading); letter-spacing: normal; }
`

// `p5-adaptive`: the back button only where screens stack, and on a phone the back button and the
// title alone say where the screen is (no inline crumbs, no title icon). `p5-large-title`: on a phone
// the bar's title waits, faded, until the large one scrolls under the bar (`data-large-scrolled`).
const adaptiveCss = `
@media (width >= 48rem) {
	${ROOT}[data-compact-back] > header[data-hz-part="header"] > [data-hz-part="back"] { display: none; }
	${ROOT}[data-compact-back] > header[data-hz-part="header"] {
		grid-template-columns: minmax(0, max-content) auto minmax(0, 1fr);
		grid-template-areas: "crumbs crumbs crumbs" "title meta ." "subtitle subtitle subtitle";
	}
	${ROOT}[data-compact-back][data-inline-crumbs] > header[data-hz-part="header"] {
		grid-template-columns: max-content minmax(0, max-content) auto minmax(0, 1fr);
		grid-template-areas: "crumbs title meta ." "subtitle subtitle subtitle subtitle";
	}
}
@media (width < 48rem) {
	${INLINE} > [data-hz-part="crumbs"],
	${HEADER} > [data-hz-part="title"] > [data-hz-part="titleIcon"] { display: none; }
	${ROOT}[data-large-title] > header[data-hz-part="header"] > [data-hz-part="title"] {
		transition: opacity var(--hz-duration-fast) var(--hz-ease-out);
	}
	${ROOT}[data-large-title]:not([data-large-scrolled]) > header[data-hz-part="header"] > [data-hz-part="title"] { opacity: 0; }
}
`

/** From this width `centered` draws its `aside` as the panel beside the card (the kit's `lg`). */
export const CENTERED_ASIDE_FROM = "64rem"

// `centered` (`auth/layout.ts` `authShell`): one column, the card (`max-w-sm`, 384px) centred in it,
// and the `aside` as a bar at the top start corner (the extension draws its compact form there,
// `p4-auth-compact-logo`), the card centred in what is left under it. From `CENTERED_ASIDE_FROM` the
// `aside` panel fills the start half and the card centres in the end half: the two columns are the
// halves less the root's gutter, so the gap between them is the gutter on both sides of the seam.
// With no `aside` there is no seam: the card stays centred in the whole window at every width.
// The gutters repeat the recipe's root padding (`6`, `12` from the regular size).
const CENTERED = `${ROOT}[data-surface="centered"]`
const ASIDE = `${CENTERED} > [data-hz-part="content"] > [data-hz-slot="aside"]`
const centeredCss = `
${CENTERED} {
	--hz-screen-gutter: var(--hz-space-6);
	display: grid; grid-template-columns: minmax(0, 1fr); align-content: center; justify-items: center; min-height: 100%;
}
${CENTERED} > [data-hz-part="header"], ${CENTERED} > [data-hz-part="content"] > [data-hz]:not([data-hz-slot="aside"]) {
	grid-column: -2; width: min(100%, calc(var(--hz-space-24) * 4));
}
${ROOT} > [data-hz-part="content"] > [data-hz-slot="aside"] { display: none; }
${ASIDE} {
	display: flex; position: absolute; inset-block-start: var(--hz-screen-gutter); inset-inline-start: var(--hz-screen-gutter);
}
${CENTERED}:has(> [data-hz-part="content"] > [data-hz-slot="aside"]) {
	padding-block-start: calc(var(--hz-screen-gutter) + var(--hz-space-16));
}
${CENTERED} > [data-hz-part="content"] > [data-hz-slot="leading"] { order: -1; }
${CENTERED} > header[data-hz-part="header"] > [data-hz-part="title"] { white-space: normal; }
${CENTERED} > header[data-hz-part="header"] > [data-hz-part="subtitle"] { margin-top: var(--hz-space-2); }
@media (width >= 48rem) {
	${CENTERED} { --hz-screen-gutter: var(--hz-space-12); }
}
@media (width >= ${CENTERED_ASIDE_FROM}) {
	${CENTERED}:has(> [data-hz-part="content"] > [data-hz-slot="aside"]) {
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: calc(var(--hz-screen-gutter) * 2);
		padding-block-start: var(--hz-screen-gutter);
	}
	${ASIDE} { flex-direction: column; inset-block: 0; inset-inline-start: 0; width: 50%; }
}
`

// `flow` (`p4-onboarding-column`): `centered` as a flow of steps. The column is 480px, and its last
// row (the step) stands on a stage of one height. The column starts where a stage-high step with a
// `stepper` over it would sit centred, whatever the step's own height: a short step and a long one
// start at the same place, and a step that ends on a `pinned` row after a `spacer` ends at the same
// place too. A step taller than the stage grows downwards, and the page scrolls under its pinned row. On a phone the stage is the window under the logo bar, so the pinned row
// sits at the thumb. The stage is measured against the window: a flow fills it. An untitled flow
// has no header row (its steps carry their own headings).
const FLOW = `${CENTERED}[data-flow]`
const FLOW_ROW = `${FLOW} > [data-hz-part="content"] > [data-hz]:not([data-hz-slot="aside"])`
const FLOW_STEP = `${FLOW} > [data-hz-part="content"] > :nth-last-child(1 of :not([data-hz-slot="aside"]))`
const flowCss = `
${FLOW} {
	--hz-screen-stage: calc(var(--hz-space-24) * 4.5);
	display: flex; flex-direction: column; align-items: center; justify-content: flex-start; row-gap: var(--hz-space-8);
}
${FLOW} > [data-hz-part="header"], ${FLOW_ROW} { width: min(100%, calc(var(--hz-space-24) * 5)); flex: 0 0 auto; }
${FLOW}:not([data-titled]) > [data-hz-part="header"] { display: none; }
${FLOW} > [data-hz-part="header"] { margin-bottom: 0; }
${FLOW_STEP} { flex: 1 0 auto; }
@media (width >= 48rem) {
	${FLOW} {
		--hz-screen-flow-top: calc((100svh - var(--hz-screen-stage) - var(--hz-space-16)) / 2);
		padding-block-start: max(var(--hz-screen-gutter), var(--hz-screen-flow-top));
	}
	${FLOW}:has(> [data-hz-part="content"] > [data-hz-slot="aside"]) {
		padding-block-start: max(calc(var(--hz-screen-gutter) + var(--hz-space-16)), var(--hz-screen-flow-top));
	}
	${FLOW_STEP} {
		flex: 0 0 auto;
		min-height: min(var(--hz-screen-stage), calc(100svh - var(--hz-screen-gutter) * 2 - var(--hz-space-24)));
	}
}
@media (width >= ${CENTERED_ASIDE_FROM}) {
	${FLOW}:has(> [data-hz-part="content"] > [data-hz-slot="aside"]) {
		padding-block-start: max(var(--hz-screen-gutter), var(--hz-screen-flow-top));
		padding-inline-start: calc(50% + var(--hz-screen-gutter));
	}
}
`

// The toolbar slot stays in the content parent (slots never move) and is placed over the bar's end.
// A recipe's interaction states are the root's, so the back button's own hover is here.
const css = `
${ROOT} { position: relative; }
${CONTENT} > [data-hz-slot="toolbar"] {
	position: absolute; top: 0; inset-inline-end: var(--hz-space-4); height: var(--hz-space-14);
	display: flex; align-items: center; gap: var(--hz-space-1); z-index: 11;
}
${CONTENT} > [data-hz-slot="barLeading"] {
	position: absolute; top: 0; inset-inline-start: var(--hz-screen-bar-start, var(--hz-space-4)); height: var(--hz-space-14);
	display: flex; align-items: center; gap: var(--hz-space-1); z-index: 11;
}
${CONTENT} > [data-hz-slot="toolbar"] > [data-hz="icon"] {
	width: var(--hz-space-5); height: var(--hz-space-5); color: var(--hz-color-fg-3);
}
${ROOT} > [data-hz-part="header"] > [data-hz-part="back"] > svg { display: block; width: 100%; height: 100%; transform: scaleX(-1); }
${ROOT} > [data-hz-part="header"] > [data-hz-part="back"]:active { background: var(--hz-color-wash); color: var(--hz-color-fg); }
@media (hover: hover) {
	${ROOT} > [data-hz-part="header"] > [data-hz-part="back"]:hover { background: var(--hz-color-wash); color: var(--hz-color-fg); }
}
${hitArea(`${ROOT} > [data-hz-part="header"] > [data-hz-part="back"]`)}
${ROOT} > [data-hz-part="header"] > [data-hz-part="back"]:focus-visible {
	outline: 2px solid var(--hz-color-ring); outline-offset: -2px;
}
/* A phone tab's page (\`surface\` \`page\`): at least its container's height, so the floating action
   reaches the bottom, under a bar that sticks (\`sticky top-0 z-10\`). */
${ROOT}:is([data-surface="page"], [data-surface="panel"]) { min-height: 100%; flex: 1 0 auto; }
${ROOT}[data-surface="page"] > [data-hz-part="header"] { position: sticky; top: 0; z-index: 10; background: inherit; }
/* A page opened from another (\`detail\`): the column's full height, its back an unflipped arrow. */
${ROOT}[data-surface="detail"] { height: 100%; min-height: 0; }
/* Its back spans the empty crumb and subtitle rows; the title's row takes the back's extra height. */
${ROOT}[data-surface="detail"] > header[data-hz-part="header"] { flex-shrink: 0; grid-template-rows: auto 1fr auto; }
${ROOT}[data-surface="detail"] > [data-hz-part="header"] > [data-hz-part="back"] > svg { transform: none; }
${ROOT}[data-surface="detail"] > [data-hz-part="content"] { min-height: 0; }
${headingCss}
${inlineCss}
${centeredCss}
${flowCss}
${floatingCss}
${adaptiveCss}
`

/** Under this width (the compact size class) a subtitled screen draws its toolbar under the header. */
const TOOLBAR_BELOW_UNDER = 768

export const primitive = definePrimitive("screen", ({ document, tag, outer }) => {
	ensureSheet(document, "screen", css)
	const node = outer("main")
	const header = part(document, "header", "header")
	const back = part(document, "button", "back")
	back.setAttribute("type", "button")
	back.setAttribute("aria-label", "Back")
	back.innerHTML = svg("chevron-right")
	back.hidden = true
	const crumbs = part(document, "nav", "crumbs")
	crumbs.setAttribute("aria-label", "Breadcrumb")
	crumbs.hidden = true
	const title = part(document, "h1", "title")
	// A page shows several screens (the shell's, a pane's, a tab's), each a `main`: its title names it.
	title.id = uniqueId("screen-title")
	const titleIcon = part(document, "span", "titleIcon")
	titleIcon.setAttribute("aria-hidden", "true")
	titleIcon.hidden = true
	const titleText = part(document, "span", "titleText")
	title.append(titleIcon, titleText)
	const metaRoom = part(document, "span", "metaRoom")
	metaRoom.setAttribute("aria-hidden", "true")
	metaRoom.hidden = true
	const subtitle = part(document, "p", "subtitle")
	// The title again, large, at the content's top (`largeTitle`): the `h1` stays the screen's name.
	const largeTitle = part(document, "div", "largeTitle")
	largeTitle.setAttribute("aria-hidden", "true")
	const content = part(document, "div", "content")
	header.append(back, crumbs, title, metaRoom, subtitle)
	node.append(header, largeTitle, content)
	back.addEventListener("click", () => fire(primitive, "back"))
	let showBack = false
	let compactBack = false
	const drawBack = () => {
		back.hidden = !showBack && !compactBack
		flag(node, "back", showBack || compactBack)
		flag(node, "compact-back", compactBack)
	}

	// `meta` and `toolbar` stay in the content parent: `meta` is laid over a room of its size kept
	// after the title, and the header keeps the toolbar's width clear at its end.
	const slotOf = (name: string) => content.querySelector<HTMLElement>(`:scope > [data-hz-slot="${name}"]`)
	let meta: HTMLElement | null = null
	let toolbar: HTMLElement | null = null
	let barLeading: HTMLElement | null = null
	const place = () => {
		const tools = toolbar !== null && toolbar.childElementCount > 0 ? toolbar : null
		flag(node, "toolbar", tools !== null)
		flag(
			node,
			"toolbar-below",
			tools !== null &&
				subtitle.textContent !== "" &&
				node.getAttribute("data-surface") !== "centered" &&
				node.getBoundingClientRect().width < TOOLBAR_BELOW_UNDER,
		)
		if (tools !== null)
			node.style.setProperty("--hz-screen-toolbar", `${tools.getBoundingClientRect().width}px`)
		// Only a drawn lead: one the size class hides (`compactOnly`) leaves the bar to the title.
		const lead = barLeading !== null && barLeading.getBoundingClientRect().width > 0 ? barLeading : null
		flag(node, "bar-leading", lead !== null)
		if (lead !== null)
			node.style.setProperty("--hz-screen-bar-leading", `${lead.getBoundingClientRect().width}px`)
		// As the native bar: a drawn back comes first and the lead follows it, over the hidden title.
		const backBox = back.getBoundingClientRect()
		const backDrawn = lead !== null && backBox.width > 0
		flag(node, "back-drawn", backDrawn)
		if (backDrawn) {
			const box = node.getBoundingClientRect()
			const rtl = win?.getComputedStyle(node).direction === "rtl"
			const end = rtl ? box.right - backBox.left : backBox.right - box.left
			node.style.setProperty("--hz-screen-bar-start", `${end}px`)
		} else node.style.removeProperty("--hz-screen-bar-start")
		const has = meta !== null && meta.childElementCount > 0
		metaRoom.hidden = !has
		if (!has || meta === null) return
		const size = meta.getBoundingClientRect()
		metaRoom.style.width = `${size.width}px`
		metaRoom.style.height = `${size.height}px`
		const origin = node.getBoundingClientRect()
		const room = metaRoom.getBoundingClientRect()
		meta.style.left = `${room.left - origin.left}px`
		meta.style.top = `${room.top - origin.top}px`
	}
	const win = document.defaultView
	const sizes = win?.ResizeObserver === undefined ? undefined : new win.ResizeObserver(() => place())
	sizes?.observe(node)
	sizes?.observe(title)
	const follow = (current: HTMLElement | null, next: HTMLElement | null) => {
		if (current === next) return next
		if (current !== null) sizes?.unobserve(current)
		if (next !== null) sizes?.observe(next)
		return next
	}
	// Only the content's own children: a list's rows changing never reads layout here.
	if (win?.MutationObserver !== undefined)
		new win.MutationObserver(() => {
			meta = follow(meta, slotOf("meta"))
			toolbar = follow(toolbar, slotOf("toolbar"))
			barLeading = follow(barLeading, slotOf("barLeading"))
			place()
		}).observe(content, { childList: true })

	// The bar's title shows once the large title has gone under the bar.
	let largeWatch: IntersectionObserver | undefined
	const watchLarge = (on: boolean) => {
		largeWatch?.disconnect()
		largeWatch = undefined
		flag(node, "large-scrolled", false)
		if (!on || win?.IntersectionObserver === undefined) return
		largeWatch = new win.IntersectionObserver(
			([entry]) => flag(node, "large-scrolled", entry !== undefined && !entry.isIntersecting),
			{ rootMargin: `-${header.getBoundingClientRect().height || 56}px 0px 0px 0px` },
		)
		largeWatch.observe(largeTitle)
	}

	const drawCrumbs = (list: ReadonlyArray<Crumb>) => {
		crumbs.hidden = list.length === 0
		crumbs.replaceChildren(
			...list.flatMap((crumb, index) => {
				const separator = part(document, "span", "crumbSeparator")
				separator.setAttribute("aria-hidden", "true")
				separator.innerHTML = svg("chevron-right")
				const link = part(document, crumb.href === undefined ? "span" : "a", "crumb")
				link.textContent = crumb.label
				if (crumb.icon !== undefined) {
					const icon = part(document, "span", "crumbIcon")
					icon.setAttribute("aria-hidden", "true")
					icon.innerHTML = svg(crumb.icon)
					link.prepend(icon)
				}
				if (crumb.href === undefined) link.setAttribute("aria-current", "page")
				else {
					link.setAttribute("href", crumb.href)
					// A plain click is the view's when it listens (a form asks first); else the link's.
					link.addEventListener("click", (event) => {
						if (!isPlainClick(event) || !listens(primitive, "crumb")) return
						event.preventDefault()
						fire(primitive, "crumb", { index })
					})
				}
				return index === 0 ? [link] : [separator, link]
			}),
		)
		// The chevron between the last crumb and the title, drawn only with `inlineCrumbs`.
		if (list.length > 0) {
			const trailing = part(document, "span", "crumbSeparator")
			trailing.setAttribute("aria-hidden", "true")
			trailing.setAttribute("data-trailing", "")
			trailing.innerHTML = svg("chevron-right")
			crumbs.append(trailing)
		}
		place()
	}

	const primitive: Primitive = {
		tag,
		outer: node,
		content,
		set: (name, value) => {
			if (name === "title") {
				titleText.textContent = textOf(value)
				largeTitle.textContent = textOf(value)
				flag(node, "titled", textOf(value) !== "")
				if (textOf(value) === "") node.removeAttribute("aria-labelledby")
				else node.setAttribute("aria-labelledby", title.id)
			} else if (name === "flow") flag(node, "flow", value)
			else if (name === "titleIcon") {
				titleIcon.hidden = typeof value !== "string"
				titleIcon.innerHTML = typeof value === "string" ? svg(value) : ""
			} else if (name === "inlineCrumbs") flag(node, "inline-crumbs", value)
			else if (name === "subtitle") subtitle.textContent = textOf(value)
			else if (name === "crumbs") drawCrumbs(crumbsOf(value))
			else if (name === "surface") {
				option(node, "surface", value)
				back.innerHTML = svg(value === "detail" ? "arrow-left" : "chevron-right")
			} else if (name === "back") {
				showBack = value === true
				drawBack()
			} else if (name === "compactBack") {
				compactBack = value === true
				drawBack()
			} else if (name === "largeTitle") {
				flag(node, "large-title", value)
				watchLarge(value === true)
			} else return
			place()
		},
		events: undefined,
		// A removed screen lets go of its large title's observer (it would keep the screen alive).
		dispose: () => {
			largeWatch?.disconnect()
			largeWatch = undefined
		},
	}
	return primitive
})
