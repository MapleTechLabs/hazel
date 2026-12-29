import { loop, onShow, stop } from "@mapletechlabs/tessera/web/motion"
import { definePrimitive, flag, option, part, type Primitive } from "../define.ts"
import { ARC, spinner as ring } from "../overlays/spinner.ts"
import { wave } from "../overlays/wave.ts"

export const primitive = definePrimitive("progress", ({ document, tag, outer }) => {
	const node = outer("div")
	node.setAttribute("role", "progressbar")
	node.setAttribute("aria-valuemin", "0")
	node.setAttribute("aria-valuemax", "100")
	const label = part(document, "span", "label")
	label.hidden = true
	const track = part(document, "span", "track")
	const fill = part(document, "span", "fill")
	// `inline` draws the kit's ring (toasts, buttons, the palette); `spinner` the wave grid.
	const spinner = ring(document, "spinner")
	let drawn: "ring" | "wave" = "ring"
	spinner.hidden = true
	// Renderer-owned: the fill's width is the value, and the slide clips at the track's ends.
	track.style.position = "relative"
	track.style.overflow = "hidden"
	track.style.height = "40px"
	fill.style.position = "absolute"
	fill.style.insetBlock = "0"
	fill.style.insetInlineStart = "0"
	fill.style.width = "0%"
	track.append(fill)
	node.append(spinner, label, track)
	let value = 0
	let indeterminate = false
	let style = "bar"
	const draw = () => {
		const spinning = style === "spinner" || style === "inline"
		// An unnamed inline ring is decoration beside the words that say it (`connectCard`).
		if (style === "inline" && label.textContent === "") node.setAttribute("aria-hidden", "true")
		else node.removeAttribute("aria-hidden")
		spinner.hidden = !spinning
		track.hidden = spinning
		const want = style === "spinner" ? "wave" : "ring"
		if (spinning && want !== drawn) {
			drawn = want
			if (want === "wave") wave(document, spinner)
			else spinner.innerHTML = ARC
		}
		// A wait fades in after a beat (`recipe.motion`), so a load that settles quickly shows nothing.
		if (style === "spinner") onShow(node, "enter")
		else stop(node, "enter")
		// A spinner is always a wait of unknown length; no fill moves under it.
		loop(fill, indeterminate && !spinning)
		if (spinning || indeterminate) {
			node.removeAttribute("aria-valuenow")
			if (spinning) return
			fill.style.transition = "none"
			// Also where Reduce Motion rests: the loop has no fill mode, so its one instant pass leaves
			// this segment at the track's start, a visible bar.
			fill.style.width = "40%"
			return
		}
		// The kit's `w-2/5 animate-progress-slide` (`recipe.motion` loop), or the value's width easing
		// over 200ms (`transition-[width] duration-200 ease-linear`).
		const percent = Math.round(Math.min(1, Math.max(0, value)) * 100)
		node.setAttribute("aria-valuenow", String(style === "meter" ? Math.round(value * 100) : percent))
		node.setAttribute("role", style === "meter" ? "meter" : "status")
		fill.style.background =
			style !== "meter" || value < 1
				? ""
				: `var(--ts-color-chart-${value >= 1.2 ? "churn" : "contraction"})`
		fill.style.transition = "width var(--ts-duration-normal) var(--ts-easing-linear)"
		fill.style.width = `${percent}%`
	}
	draw()
	const primitive: Primitive = {
		tag,
		outer: node,
		content: node,
		set: (name, next) => {
			if (name === "value") value = typeof next === "number" ? next : 0
			else if (name === "appearance" || name === "style") {
				option(node, "style", next)
				style = typeof next === "string" ? next : "bar"
				label.hidden = label.textContent === "" || style === "inline" || style === "meter"
			} else if (name === "indeterminate") {
				indeterminate = next === true
				flag(node, "indeterminate", next)
			} else if (name === "label") {
				const text = typeof next === "string" ? next : ""
				label.textContent = text
				// An inline ring and a meter are named for assistive tech only; the words beside them say it.
				label.hidden = text === "" || style === "inline" || style === "meter"
				if (text === "") node.removeAttribute("aria-label")
				else node.setAttribute("aria-label", text)
			} else return
			draw()
		},
		events: undefined,
	}
	return primitive
})
