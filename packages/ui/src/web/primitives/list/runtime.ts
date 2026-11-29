// Owned by lane A4. Helpers the structure and list renderers share; not a primitive (no `primitive`
// export, so the glob registry skips it).
import type { Plain, Primitive } from "../define.ts"

/**
 * Raises `event` on `primitive` when the view listens for it, with a plain-data payload. Returns
 * whether a handler took it.
 */
export const fire = (primitive: Primitive, event: string, payload: Plain = {}): boolean => {
	const events = primitive.events
	const handler = events?.handlers[event]
	return handler !== undefined && events !== undefined && events.dispatch(event, handler, payload)
}

/** Whether the view listens for `event` on `primitive`. */
export const listens = (primitive: Primitive, event: string): boolean =>
	primitive.events?.handlers[event] !== undefined

const sheets = new WeakMap<Document, Set<string>>()

/**
 * Installs a renderer-owned stylesheet once per document: what a recipe cannot say by design (C3
 * `rendererFeatures`: positioning, virtualization, hit areas, animations). Every value is a token.
 */
export const ensureSheet = (document: Document, id: string, css: string) => {
	const done = sheets.get(document) ?? new Set<string>()
	sheets.set(document, done)
	if (done.has(id)) return
	done.add(id)
	const style = document.createElement("style")
	style.dataset.hzSheet = id
	style.textContent = css
	// The head may belong to the Foldkit app (islands mount with `head: false`); a style element in
	// it is inert to Foldkit's head diff, which only owns the nodes it wrote.
	;(document.head ?? document.documentElement).append(style)
}

/**
 * A 44pt hit area for a control drawn smaller (C3 `rendererFeatures`, the kit's touch target): on a
 * coarse pointer a centred, undrawn pseudo-element at least `space-11` square takes the press. The
 * control must be positioned: pass `positioned` when it already is, and `before` when `::after` is taken.
 * `behind` puts it under the control's neighbours, for controls packed closer than the target: it then
 * takes only the room between them (their container must be a stacking context, `isolation: isolate`).
 */
export const hitArea = (
	selector: string,
	options: {
		readonly pseudo?: "before" | "after"
		readonly positioned?: boolean
		readonly behind?: boolean
	} = {},
) => `
@media (pointer: coarse) {${options.positioned === true ? "" : `\n\t${selector} { position: relative; }`}
	${selector}::${options.pseudo ?? "after"} {
		content: ""; position: absolute; top: 50%; left: 50%; translate: -50% -50%;
		width: max(100%, var(--hz-space-11)); height: max(100%, var(--hz-space-11));${options.behind === true ? " z-index: -1;" : ""}
	}
}
`

/**
 * Whether `target` sits in an overlay open inside `host` (a menu, popover or dialog: `web/focus` marks
 * its panel `data-hz-layer`, and `data-open` while shown). A keydown handler on `host` runs before the
 * layer stack's document one, so it leaves that overlay's Escape alone.
 */
export const inOpenLayer = (host: Element, target: EventTarget | null): boolean => {
	const layer = target instanceof Element ? target.closest("[data-hz-layer][data-open]") : null
	return layer !== null && layer !== host && host.contains(layer)
}

/**
 * A row's id for `move` and `scrollTo({key})`.
 * HAZEL-GAP(row-key): a row's `.key()` never reaches a host (Effect UI keeps keys in the kernel and
 * wire v2 has no key), so the id is the row's position unless a host sets `data-hz-key`.
 */
export const rowId = (row: Element, index: number): string =>
	row instanceof HTMLElement && row.dataset.hzKey !== undefined ? row.dataset.hzKey : String(index)

/** The rows of a content parent: its renderer children other than slots and header actions. */
export const rowsOf = (content: Element): ReadonlyArray<HTMLElement> =>
	[...content.children].filter(
		(child): child is HTMLElement =>
			child instanceof HTMLElement &&
			child.dataset.hz !== undefined &&
			child.dataset.hz !== "slot" &&
			child.dataset.hz !== "action",
	)

/** A plain primary click: no modifier, the main button. */
export const isPlainClick = (event: MouseEvent) =>
	event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

/** The text of a text prop, or empty. */
export const textOf = (value: Plain) => (typeof value === "string" ? value : "")
