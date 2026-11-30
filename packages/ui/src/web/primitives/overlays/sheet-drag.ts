/**
 * The drag a phone sheet answers (lane A3): a vertical pull on its handle (the header) follows the
 * finger as `--hz-sheet-drag` on the panel, and the release reports how far and how fast it went, so
 * the sheet settles, changes detent or asks to close. No `primitive` export, so the registry skips it.
 */

/** Matches the compact size class, as the generated tokens decide it (`width < 48rem`). */
export const COMPACT_MEDIA = "(width < 48rem)"

export const isCompact = (document: Document) =>
	document.defaultView?.matchMedia?.(COMPACT_MEDIA).matches === true

/** A pull this far down (px), or this fast (px/ms), is a decision rather than a wobble. */
export const DRAG_DISTANCE = 80
export const DRAG_VELOCITY = 0.5

export interface SheetDrag {
	readonly dispose: () => void
}

export const attachSheetDrag = (options: {
	readonly panel: HTMLElement
	readonly handle: HTMLElement
	/** Read on each press: false leaves the pointer alone (regular size class, a specimen). */
	readonly enabled: () => boolean
	/** How far up the finger may pull (px, a positive number); 0 holds the top edge still. */
	readonly upTo?: () => number
	/** `dy` is the travel (down positive), `velocity` px/ms at release. */
	readonly onRelease: (dy: number, velocity: number) => void
}): SheetDrag => {
	const { panel, handle } = options
	let start: { readonly y: number; readonly at: number; readonly id: number } | undefined
	let last = { y: 0, at: 0 }
	/** The latest movement's speed (px/ms), kept until release: a flick's end can repeat its last point. */
	let speed = 0
	let dy = 0
	const set = (value: number) => {
		dy = value
		if (value === 0) panel.style.removeProperty("--hz-sheet-drag")
		else panel.style.setProperty("--hz-sheet-drag", `${value}px`)
	}
	const down = (event: PointerEvent) => {
		// One finger drags: a second press while one is tracked (or a non-primary one) is ignored.
		if (!options.enabled() || event.button !== 0 || !event.isPrimary || start !== undefined) return
		// A press on a control in the header (its close button) is that control's.
		if (event.target instanceof Element && event.target.closest("button, a, input") !== null) return
		start = { y: event.clientY, at: event.timeStamp, id: event.pointerId }
		last = { y: event.clientY, at: event.timeStamp }
		speed = 0
		panel.dataset.dragging = ""
		handle.setPointerCapture?.(event.pointerId)
	}
	const move = (event: PointerEvent) => {
		if (start === undefined || event.pointerId !== start.id) return
		const raw = event.clientY - start.y
		const up = options.upTo?.() ?? 0
		// Down follows the finger; up is held to `upTo`, with a little give past it.
		set(raw >= 0 ? raw : Math.max(raw, -up) + Math.min(0, raw + up) / 4)
		// Only a move that moves is a sample: an event with no travel (a pressure change) must not
		// make a finger that stopped look as if it just moved.
		if (event.clientY === last.y) return
		const step = event.timeStamp - last.at
		if (step > 0) speed = (event.clientY - last.y) / step
		last = { y: event.clientY, at: event.timeStamp }
	}
	const up = (event: PointerEvent) => {
		if (start === undefined || event.pointerId !== start.id) return
		const elapsed = event.timeStamp - last.at
		const fresh = event.clientY === last.y ? speed : (event.clientY - last.y) / Math.max(1, elapsed)
		// A finger that stopped before letting go threw nothing.
		const velocity = elapsed > 100 ? 0 : fresh
		const travel = dy
		start = undefined
		delete panel.dataset.dragging
		set(0)
		if (event.type === "pointerup") options.onRelease(travel, velocity)
	}
	handle.addEventListener("pointerdown", down)
	handle.addEventListener("pointermove", move)
	handle.addEventListener("pointerup", up)
	handle.addEventListener("pointercancel", up)
	return {
		dispose: () => {
			handle.removeEventListener("pointerdown", down)
			handle.removeEventListener("pointermove", move)
			handle.removeEventListener("pointerup", up)
			handle.removeEventListener("pointercancel", up)
		},
	}
}

/** Whether a release closes: pulled far enough down, or flicked down. */
export const isDismissal = (dy: number, velocity: number) =>
	dy > DRAG_DISTANCE || (dy > 16 && velocity > DRAG_VELOCITY)

/** Whether a release grows the sheet: pulled far enough up, or flicked up. */
export const isExpansion = (dy: number, velocity: number) =>
	dy < -DRAG_DISTANCE / 2 || (dy < -16 && velocity < -DRAG_VELOCITY)
