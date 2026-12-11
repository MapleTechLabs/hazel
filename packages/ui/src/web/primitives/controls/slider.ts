/**
 * `hz:slider`: a label and value text over a track whose thumb is the `role=slider` (today's
 * kit's Slider). Arrows step, Page Up and Down move ten steps, Home and End jump to the ends; a
 * press on the track jumps there and drags; Escape during a drag restores the value it started from,
 * and so does a press the browser cancels. A touch on the track may be the page's scroll (the track is
 * `touch-action: pan-y`), so it waits: it drags once it moves along the track, and jumps when it lifts.
 * Controlled: each new value raises `change {value}` and the thumb moves when the Model sends `value`.
 * Disabled, the thumb stays focusable and says `aria-disabled`, as today.
 *
 * With a `level` (a live reading on the slider's scale) the track draws the reading in place of the
 * fill and the thumb is its mark: `data-metered`, and `data-passing` while the reading has reached
 * the value. The reading is decoration for assistive tech: the thumb still says only the value.
 */
import { definePrimitive, flag, part, type Plain, type Primitive } from "../define.ts"
import { ensureChoiceStyles } from "./choice-styles.ts"
import { fire } from "./field.ts"
import { uniqueId } from "../../unique-id.ts"
import { ensureStyles } from "./styles.ts"

const numberOf = (value: Plain, fallback: number) =>
	typeof value === "number" && Number.isFinite(value) ? value : fallback

/** Today's `snapAndClamp`: onto the step grid from `min`, within the range, without float noise. */
export const snap = (value: number, min: number, max: number, step: number) => {
	const stepped = step > 0 ? min + Math.round((value - min) / step) * step : value
	const decimals = Math.max(0, ...[step, min].map((n) => (String(n).split(".")[1] ?? "").length))
	return Math.min(max, Math.max(min, Number(stepped.toFixed(decimals))))
}

const PAGE = 10

export const primitive = definePrimitive("slider", ({ document, tag, outer }) => {
	ensureStyles(document)
	ensureChoiceStyles(document)
	const node = outer("div")
	const header = part(document, "div", "header")
	const label = part(document, "span", "label")
	label.id = uniqueId("slider-label")
	const output = part(document, "span", "value")
	output.setAttribute("aria-hidden", "true")
	header.append(label, output)
	const track = part(document, "div", "track")
	const fill = part(document, "div", "fill")
	const level = part(document, "div", "level")
	level.hidden = true
	const thumb = part(document, "div", "thumb")
	thumb.dataset.hzFocus = ""
	thumb.setAttribute("role", "slider")
	thumb.setAttribute("aria-orientation", "horizontal")
	thumb.setAttribute("aria-labelledby", label.id)
	thumb.tabIndex = 0
	track.append(fill, level, thumb)
	node.append(header, track)

	let value = 0
	let min = 0
	let max = 100
	let step = 1
	let disabled = false
	let valueText: string | undefined
	let reading: number | undefined
	// The value a drag started from (Escape puts it back) and the last value it sent. `held` is where
	// a touch went down, while it has sent nothing: the browser may still take it for scrolling.
	let drag:
		| {
				readonly origin: number
				last: number
				held: { readonly x: number; readonly y: number } | undefined
		  }
		| undefined

	const draw = () => {
		const shown = Math.min(max, Math.max(min, value))
		const at = max > min ? (shown - min) / (max - min) : 0
		node.style.setProperty("--hz-slider-at", `${at * 100}%`)
		thumb.setAttribute("aria-valuemin", String(min))
		thumb.setAttribute("aria-valuemax", String(max))
		thumb.setAttribute("aria-valuenow", String(shown))
		if (valueText === undefined) thumb.removeAttribute("aria-valuetext")
		else thumb.setAttribute("aria-valuetext", valueText)
		output.textContent = valueText ?? String(shown)
		level.hidden = reading === undefined
		flag(node, "metered", reading !== undefined)
		if (reading === undefined) {
			node.style.removeProperty("--hz-slider-level")
			flag(node, "passing", false)
			return
		}
		const heard = Math.min(max, Math.max(min, reading))
		node.style.setProperty("--hz-slider-level", `${(max > min ? (heard - min) / (max - min) : 0) * 100}%`)
		// Silence passes nothing, wherever the thumb is.
		flag(node, "passing", heard > min && heard >= shown)
	}

	const send = (next: number) => {
		const snapped = snap(next, min, max, step)
		if (drag !== undefined) {
			if (snapped === drag.last) return
			drag.last = snapped
		} else if (snapped === value) return
		fire(primitive.events, "change", { value: snapped })
	}

	thumb.addEventListener("keydown", (event) => {
		if (disabled) return
		const target =
			event.key === "ArrowRight" || event.key === "ArrowUp"
				? value + step
				: event.key === "ArrowLeft" || event.key === "ArrowDown"
					? value - step
					: event.key === "PageUp"
						? value + step * PAGE
						: event.key === "PageDown"
							? value - step * PAGE
							: event.key === "Home"
								? min
								: event.key === "End"
									? max
									: undefined
		if (target === undefined) return
		event.preventDefault()
		send(target)
	})

	/** The value under the pointer: the thumb's centre travels the whole track (`Center` alignment). */
	const valueAt = (clientX: number) => {
		const rect = track.getBoundingClientRect()
		const rtl = document.defaultView?.getComputedStyle(track).direction === "rtl"
		const fraction = rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0
		return min + (rtl ? 1 - fraction : fraction) * (max - min)
	}
	const end = (restore: boolean) => {
		if (drag === undefined) return
		const { origin, last } = drag
		drag = undefined
		flag(node, "dragging", false)
		if (restore && last !== origin) fire(primitive.events, "change", { value: origin })
	}
	track.addEventListener("pointerdown", (event) => {
		if (disabled || event.button !== 0) return
		event.preventDefault()
		const held = event.pointerType === "touch" ? { x: event.clientX, y: event.clientY } : undefined
		drag = { origin: value, last: value, held }
		track.setPointerCapture?.(event.pointerId)
		thumb.focus()
		if (held !== undefined) return
		flag(node, "dragging", true)
		send(valueAt(event.clientX))
	})
	track.addEventListener("pointermove", (event) => {
		if (drag === undefined) return
		if (drag.held !== undefined) {
			// Up or down is the page's scroll, which the browser is about to take.
			const along = Math.abs(event.clientX - drag.held.x)
			if (along <= Math.abs(event.clientY - drag.held.y)) return
			drag.held = undefined
			flag(node, "dragging", true)
		}
		send(valueAt(event.clientX))
	})
	track.addEventListener("pointerup", () => {
		// A tap never moved along the track: it jumps to where it pressed.
		if (drag?.held !== undefined) send(valueAt(drag.held.x))
		end(false)
	})
	// The browser took the press (a touch that scrolls the page): it was never a drag.
	track.addEventListener("pointercancel", () => end(true))
	thumb.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && drag !== undefined) {
			event.preventDefault()
			end(true)
		}
	})

	const primitive: Primitive = {
		tag,
		outer: node,
		content: node,
		set: (name, next) => {
			if (name === "label") label.textContent = typeof next === "string" ? next : ""
			else if (name === "disabled") {
				disabled = next === true
				flag(node, "disabled", next)
				if (disabled) thumb.setAttribute("aria-disabled", "true")
				else thumb.removeAttribute("aria-disabled")
				end(false)
			} else {
				if (name === "value") value = numberOf(next, 0)
				else if (name === "min") min = numberOf(next, 0)
				else if (name === "max") max = numberOf(next, 100)
				else if (name === "step") step = numberOf(next, 1)
				else if (name === "valueText") valueText = typeof next === "string" ? next : undefined
				else if (name === "level")
					reading = typeof next === "number" && Number.isFinite(next) ? next : undefined
				else return
				draw()
			}
		},
		events: undefined,
	}
	draw()
	return primitive
})
