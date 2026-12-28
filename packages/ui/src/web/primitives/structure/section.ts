// `ts:section`: a titled group of rows with one header action. Collapsible, its title is a disclosure;
// reorderable, its rows drag (`move`).
import { svg } from "../../icons.ts"
import { definePrimitive, flag, option, part, type Primitive } from "../define.ts"
import { attachReorder, reorderCss } from "../list/reorder.ts"
import { ensureSheet, fire, hitArea, rowsOf, textOf } from "../list/runtime.ts"

const css = `
[data-ts="section"] > [data-ts-part="title"] > [data-ts-part="disclosure"] {
	display: inline-flex; align-items: center; gap: var(--ts-space-1); cursor: default;
	border-radius: var(--ts-radius-md); color: inherit;
}
/* Today's collapsible header (sectionGroupHeader): the chevron leads, pl-2.5, muted text-xs/5. */
[data-ts="section"][data-collapsible] > [data-ts-part="title"] {
	padding-inline: var(--ts-space-2-5) 0; margin-bottom: 0; line-height: var(--ts-space-5);
	color: var(--ts-color-muted-fg);
}
[data-ts="section"][data-collapsible] > [data-ts-part="title"] [data-ts-part="chevron"] { color: currentColor; }
/* Its "+" is today's round sq-xs button (sectionPlusButton): 28px with a 12px icon at regular widths. */
[data-ts="section"][data-collapsible] > [data-ts-part="content"] > [data-ts="action"] {
	border-radius: var(--ts-radius-full); color: var(--ts-color-muted-fg);
}
[data-ts="section"] [data-ts-part="chevron"] > svg { display: block; width: 100%; height: 100%; }
@media (width >= 48rem) {
	[data-ts="section"][data-collapsible] > [data-ts-part="content"] > [data-ts="action"] {
		width: var(--ts-space-7); height: var(--ts-space-7);
	}
	[data-ts="section"][data-collapsible] > [data-ts-part="content"] > [data-ts="action"] > [data-ts="icon"] {
		width: var(--ts-space-3); height: var(--ts-space-3);
	}
}
[data-ts="section"] > [data-ts-part="title"] > [data-ts-part="disclosure"]:active { color: var(--ts-color-fg); }
@media (hover: hover) {
	[data-ts="section"] > [data-ts-part="title"] > [data-ts-part="disclosure"]:hover { color: var(--ts-color-fg); }
}
${hitArea('[data-ts="section"] > [data-ts-part="title"] > [data-ts-part="disclosure"]')}
/* Its nested rows keep their touch targets under each other (\`hitArea\` \`behind\`, \`structure/item.ts\`). */
@media (pointer: coarse) { [data-ts="section"] { isolation: isolate; } }
/* A header action is taller than the label: without the label's own margin under it, the two share
   the line's centre (the line stays the action's height, so the rows do not move). */
[data-ts="section"]:is(:not([data-style]), [data-style="sidebar"]):has(> [data-ts-part="content"] > [data-ts="action"]) > [data-ts-part="title"] {
	margin-bottom: 0;
}
[data-ts="section"] > [data-ts-part="title"] > [data-ts-part="disclosure"]:focus-visible {
	outline: 2px solid var(--ts-color-ring); outline-offset: 1px;
}
[data-ts="section"] [data-ts-part="chevron"] {
	display: block; width: var(--ts-space-3); height: var(--ts-space-3);
	transition: transform var(--ts-duration-fast) var(--ts-easing-out);
}
[data-ts="section"][data-collapsed] [data-ts-part="chevron"] { transform: rotate(-90deg); }
[data-ts="section"][data-collapsed] > [data-ts-part="content"] > :not([data-ts="action"]) { display: none; }
@media (prefers-reduced-motion: reduce) { [data-ts="section"] [data-ts-part="chevron"] { transition: none; } }
/* A \`tree\` section keeps today's empty rows grid under its header: 2px more when it has no rows. */
[data-ts="section"][data-style="tree"]:not(:has(> [data-ts-part="content"] > :not([data-ts="action"]))) {
	padding-bottom: calc(var(--ts-space-4) + var(--ts-space-0-5));
}
/* \`list\` and \`sticky\` (\`section-style\`): each child takes a line; a list's rows bleed past its inset. */
/* An eyebrow opens a group (\`p4-sidebar-eyebrow\`): groups follow each other with no stack gap. */
[data-ts="section"][data-style="eyebrow"]:not(:first-child) { margin-top: calc(var(--ts-space-0-5) * -1); }
[data-ts="section"]:is([data-style="list"], [data-style="sticky"]) > [data-ts-part="content"] > * { flex: 1 1 100%; }
[data-ts="section"][data-style="list"] > [data-ts-part="content"] > [data-ts="item"] {
	width: calc(100% + 2 * var(--ts-space-4)); margin-inline: calc(var(--ts-space-4) * -1);
	flex-basis: calc(100% + 2 * var(--ts-space-4));
}
/* The inbox's label stays over its group while it scrolls (\`sticky top-0 bg-bg/95 backdrop-blur-sm\`). */
[data-ts="section"][data-style="sticky"] > [data-ts-part="title"] {
	position: sticky; top: 0; z-index: 1; backdrop-filter: blur(4px);
	background: color-mix(in oklab, var(--ts-cutout, var(--ts-color-bg)) 95%, transparent);
}
${reorderCss('[data-ts="section"] > [data-ts-part="content"]')}
`

export const primitive = definePrimitive("section", ({ document, tag, outer }) => {
	ensureSheet(document, "section", css)
	const node = outer("section")
	const title = part(document, "h2", "title")
	const label = part(document, "span", "label")
	const disclosure = part(document, "button", "disclosure")
	disclosure.setAttribute("type", "button")
	const chevron = part(document, "span", "chevron")
	chevron.setAttribute("aria-hidden", "true")
	chevron.innerHTML = svg("chevron-down")
	const content = part(document, "div", "content")
	title.append(label)
	title.hidden = true
	node.append(title, content)

	let collapsible = false
	let collapsed = false
	let reorderable = false

	// The title's text lives in one label; collapsible, the label moves into the disclosure button.
	const layout = () => {
		if (collapsible && disclosure.parentNode !== title) {
			disclosure.append(chevron, label)
			title.append(disclosure)
		} else if (!collapsible && label.parentNode !== title) {
			title.append(label)
			disclosure.remove()
		}
		if (collapsible) disclosure.setAttribute("aria-expanded", String(!collapsed))
	}

	disclosure.addEventListener("click", () => fire(primitive, "toggle", { collapsed: !collapsed }))

	const reorder = attachReorder({
		container: content,
		rows: () => rowsOf(content),
		enabled: () => reorderable,
		move: (id, before) => fire(primitive, "move", { id, before }),
	})
	const win = document.defaultView
	if (win?.MutationObserver !== undefined)
		new win.MutationObserver(() => reorder.sync()).observe(content, { childList: true })

	const primitive: Primitive = {
		tag,
		outer: node,
		content,
		set: (name, value) => {
			if (name === "title") {
				label.textContent = textOf(value)
				title.hidden = textOf(value) === ""
				if (textOf(value) === "") node.removeAttribute("aria-label")
				else node.setAttribute("aria-label", textOf(value))
			} else if (name === "collapsible") {
				collapsible = value === true
				flag(node, "collapsible", value)
				layout()
			} else if (name === "collapsed") {
				collapsed = value === true
				flag(node, "collapsed", value)
				layout()
			} else if (name === "appearance" || name === "style") option(node, "style", value)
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
