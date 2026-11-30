// Owned by lane A4. Pull to refresh for `hz:list` (`p5-refresh`): on a touch screen, a pull down while
// the list rests at its top drags a spinner out of its top edge; let go past the threshold and the list
// raises `refresh`, the spinner held turning while the view says `refreshing`. A fine pointer draws
// nothing (a page puts a refresh button in its toolbar there). No `primitive` export.
import { part } from "../define.ts"
import { spinner } from "../overlays/spinner.ts"

/** Pulled this far (px, after the drag's resistance), a release refreshes. */
const THRESHOLD = 64
/** Where the spinner rests while refreshing (px). */
const HOLD = 48
/** The pull stops here (px). */
const MAX = 112
/** The finger moves twice as far as the list does. */
const RESISTANCE = 0.5
/** A refresh the view never marks `refreshing` puts the spinner away after this long. */
const UNANSWERED_MS = 1000

const R = '[data-hz="list"] > [data-hz-part="viewport"] > [data-hz-part="refresh"]'
export const refreshCss = `
${R} {
	display: flex; align-items: center; justify-content: center; overflow: hidden;
	height: var(--hz-pull, 0px); transition: height var(--hz-duration-normal) var(--hz-ease-out);
}
${R}[data-pulling] { transition: none; }
${R} > [data-hz-part="refreshSpinner"] {
	width: var(--hz-space-5); height: var(--hz-space-5); color: var(--hz-color-muted-fg);
	opacity: var(--hz-pull-progress, 0);
}
${R}:not([data-refreshing]) > [data-hz-part="refreshSpinner"] > svg {
	animation: none; rotate: calc(var(--hz-pull-progress, 0) * 270deg);
}
@media (pointer: fine) { ${R} { display: none; } }
`

export interface Refresh {
	readonly setEnabled: (on: boolean) => void
	readonly setRefreshing: (on: boolean) => void
}

export const attachRefresh = (options: {
	readonly document: Document
	readonly viewport: HTMLElement
	readonly onRefresh: () => void
}): Refresh => {
	const { document, viewport } = options
	const indicator = part(document, "div", "refresh")
	indicator.setAttribute("role", "status")
	indicator.setAttribute("aria-label", "Refreshing")
	indicator.hidden = true
	indicator.append(spinner(document, "refreshSpinner"))
	viewport.prepend(indicator)

	let enabled = false
	let refreshing = false
	let startY: number | undefined
	let pulling = false
	let pull = 0
	let unanswered: ReturnType<typeof setTimeout> | undefined
	const coarse = () => document.defaultView?.matchMedia?.("(pointer: coarse)").matches === true
	const show = (px: number) => {
		pull = px
		indicator.style.setProperty("--hz-pull", `${px}px`)
		indicator.style.setProperty("--hz-pull-progress", String(Math.min(1, px / THRESHOLD)))
	}
	const settle = () => {
		indicator.toggleAttribute("data-refreshing", refreshing)
		indicator.hidden = !enabled && !refreshing
		if (refreshing) indicator.setAttribute("aria-busy", "true")
		else indicator.removeAttribute("aria-busy")
		if (!pulling) show(refreshing ? HOLD : 0)
	}
	/** Drops a pull in progress: its release raises nothing. */
	const cancel = () => {
		startY = undefined
		if (!pulling) return
		pulling = false
		indicator.toggleAttribute("data-pulling", false)
		show(0)
	}

	viewport.addEventListener(
		"touchstart",
		(event) => {
			const touch = event.touches[0]
			// A second finger (a pinch) ends the pull.
			if (event.touches.length !== 1) return cancel()
			if (!enabled || refreshing || !coarse() || touch === undefined) return
			startY = viewport.scrollTop <= 0 ? touch.clientY : undefined
		},
		{ passive: true },
	)
	viewport.addEventListener(
		"touchmove",
		(event) => {
			const touch = event.touches[0]
			if (event.touches.length !== 1) return cancel()
			if (startY === undefined || touch === undefined) return
			const dy = touch.clientY - startY
			if (!pulling && (dy <= 0 || viewport.scrollTop > 0)) {
				// A scroll up, or the list has moved: not a pull.
				startY = undefined
				return
			}
			pulling = true
			indicator.toggleAttribute("data-pulling", true)
			// The list stays still under the pull, rather than bouncing past its top.
			if (event.cancelable) event.preventDefault()
			show(Math.min(MAX, Math.max(0, dy * RESISTANCE)))
		},
		{ passive: false },
	)
	const release = (event: TouchEvent) => {
		startY = undefined
		if (!pulling) return
		pulling = false
		indicator.toggleAttribute("data-pulling", false)
		if (event.type === "touchend" && pull >= THRESHOLD && enabled && !refreshing) {
			show(HOLD)
			options.onRefresh()
			if (unanswered !== undefined) clearTimeout(unanswered)
			unanswered = setTimeout(() => {
				unanswered = undefined
				settle()
			}, UNANSWERED_MS)
		} else settle()
	}
	viewport.addEventListener("touchend", release)
	viewport.addEventListener("touchcancel", release)

	return {
		setEnabled: (on) => {
			enabled = on
			if (!on) cancel()
			settle()
		},
		setRefreshing: (on) => {
			refreshing = on
			if (on) cancel()
			if (unanswered !== undefined) clearTimeout(unanswered)
			unanswered = undefined
			settle()
		},
	}
}
