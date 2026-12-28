/**
 * `ts:sheet` on the web: a modal sheet, from the bottom edge in the compact size class and
 * a centred form sheet in the regular one (as iOS draws it), with a title and a close button that
 * asks to close (`dismiss`). `style` `card` floats it 8px from the edges with the close in its corner.
 *
 * `p5-sheet-detents`: on a phone a pull down on its header asks to close, as Escape and the scrim do;
 * `detent` sets its height there (`medium` half the screen, pulled up to `large`; `large` the screen
 * under the status bar). `persistent` ignores the pull, the scrim and Escape: only its close button
 * and the view's own buttons close it. The regular size class draws it as before. `fill` gives its
 * content the panel's whole height, to scroll itself.
 */
import { svg } from "../../icons.ts"
import { flag, option, part } from "../define.ts"
import { ensureSheet } from "../list/runtime.ts"
import { modalPrimitive } from "./modal.ts"
import { attachSheetDrag, isCompact, isDismissal, isExpansion } from "./sheet-drag.ts"

const S = "[data-ts=sheet]"
const PANEL = `${S} > [data-ts-part="panel"]`
// The full detent stops short of the status bar, as iOS's large sheet does.
const FULL = "calc(100dvh - env(safe-area-inset-top, 0px) - var(--ts-space-2))"
const css = `
${S}[data-fill] > [data-ts-part="panel"] > [data-ts-part="content"] {
	display: flex; flex-direction: column; min-height: 0; overflow: hidden;
}
${S}[data-fill] > [data-ts-part="panel"] > [data-ts-part="content"] > * { flex: 1 1 auto; min-height: 0; }
@media (width < 48rem) {
	${PANEL} {
		translate: 0 max(0px, var(--ts-sheet-drag, 0px));
		transition: translate var(--ts-duration-normal) var(--ts-easing-out), height var(--ts-duration-normal) var(--ts-easing-out);
	}
	${PANEL}[data-dragging] { transition: none; }
	${PANEL} > [data-ts-part="header"] { touch-action: none; }
	${S}[data-detent="medium"][data-detent] > [data-ts-part="panel"] {
		height: calc(50dvh + max(0px, -1 * var(--ts-sheet-drag, 0px))); max-height: ${FULL};
	}
	${S}:is([data-detent="large"], [data-detent="medium"][data-expanded])[data-detent] > [data-ts-part="panel"] {
		height: ${FULL}; max-height: none;
	}
	${S}[data-detent] > [data-ts-part="panel"] > [data-ts-part="content"] { flex: 1 1 auto; }
	/* The grabber that says the sheet moves. */
	${S}:is([data-detent="medium"], [data-detent="large"]) > [data-ts-part="panel"]::before {
		content: ""; position: absolute; top: var(--ts-space-1-5); left: 50%; translate: -50% 0;
		width: var(--ts-space-9); height: var(--ts-space-1); border-radius: var(--ts-radius-full);
		background: var(--ts-color-border);
	}
}
`

export const primitive = modalPrimitive("sheet", ({ node, panel, header, dismiss, dismissible }) => {
	ensureSheet(panel.ownerDocument, "sheet", css)
	const close = part(panel.ownerDocument, "button", "close")
	close.setAttribute("type", "button")
	close.setAttribute("aria-label", "Close")
	close.innerHTML = svg("close")
	close.addEventListener("click", dismiss)
	header.append(close)

	let detent = "fit"
	let persistent = false
	let expanded = false
	const expand = (value: boolean) => {
		expanded = value
		flag(node, "expanded", value)
	}
	dismissible(() => !persistent)
	attachSheetDrag({
		panel,
		handle: header,
		enabled: () => isCompact(panel.ownerDocument) && node.dataset.specimen === undefined,
		// A medium sheet grows to the full detent: the room between the two.
		upTo: () =>
			detent === "medium" && !expanded ? (panel.ownerDocument.defaultView?.innerHeight ?? 0) / 2 : 0,
		onRelease: (dy, velocity) => {
			if (detent === "medium" && !expanded && isExpansion(dy, velocity)) expand(true)
			else if (!isDismissal(dy, velocity)) return
			else if (expanded) expand(false)
			else if (!persistent) dismiss()
		},
	})

	return (name, value) => {
		if (name === "appearance" || name === "style") option(node, "style", value)
		else if (name === "detent") {
			detent = typeof value === "string" ? value : "fit"
			option(node, "detent", detent === "fit" ? undefined : detent)
			expand(false)
		} else if (name === "fill") flag(node, "fill", value)
		else if (name === "width" || name === "placement" || name === "chrome") option(node, name, value)
		else if (name === "persistent") {
			persistent = value === true
			flag(node, "persistent", value)
		} else if (name === "open") {
			// Each opening starts at its own detent.
			if (value !== true) expand(false)
			return false
		} else return false
		return true
	}
})
