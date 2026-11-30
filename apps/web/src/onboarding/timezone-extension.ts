/**
 * The time zone step's extensions on the web (lane PA4): `TimezoneGlobe`, today's globe
 * (`globe-visual.tsx`: the sky for the local hour of the offset shown, the sun or moon riding it, the
 * grid lines drawing in, stars twinkling at night) over the UTC offset ribbon (`time-ribbon.tsx`);
 * and `TimezoneCities`, the city cards (`city-card.tsx`). Inline colours are motion's settled values
 * (it writes them as rounded rgb()). Both keep their DOM across updates, so the clock ticking or a
 * pick never replays the globe's drawing or loses the grid's scroll.
 */
import {
	type CityCard,
	TimezoneCitiesExtension,
	TimezoneGlobeExtension,
} from "@hazel/shared-screens/onboarding/TimezoneGlobe"
import { offsetLabel, UTC_OFFSETS } from "@hazel/shared-screens/onboarding/domain/timezone"
import { svg } from "@hazel/ui/web/icons"
import { registerWebExtension } from "@hazel/ui/web/extensions"
import { twMerge } from "tailwind-merge"

type GlobeProps = typeof TimezoneGlobeExtension.props.Type
type CitiesProps = typeof TimezoneCitiesExtension.props.Type

const SVG_NS = "http://www.w3.org/2000/svg"

const el = <K extends keyof HTMLElementTagNameMap>(
	document: Document,
	tag: K,
	className: string,
	...children: ReadonlyArray<Node | string>
) => {
	const node = document.createElement(tag)
	if (className !== "") node.className = className
	node.append(...children)
	return node
}

/** An icon from the shared set, at `className`'s size. */
const icon = (document: Document, name: string, className: string) => {
	const box = el(document, "span", twMerge("inline-flex shrink-0", className))
	box.innerHTML = svg(name)
	box.setAttribute("aria-hidden", "true")
	const drawn = box.firstElementChild
	if (drawn instanceof SVGElement) {
		drawn.style.width = "100%"
		drawn.style.height = "100%"
	}
	return box
}

const reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false

const rgb = (hue: number, saturation: number, lightness: number, alpha?: number) => {
	const s = saturation / 100
	const l = lightness / 100
	const q = l < 0.5 ? l * (1 + s) : l + s - l * s
	const p = 2 * l - q
	const channel = (offset: number) => {
		const t = (((hue / 360 + offset) % 1) + 1) % 1
		const value =
			t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p
		return Math.round(value * 255)
	}
	const [r, g, b] = [channel(1 / 3), channel(0), channel(-1 / 3)]
	return alpha === undefined ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/** The sun's and moon's ink (`text-amber-800`, `text-slate-600`). */
const SUN_INK = "rgb(146, 64, 14)"
const MOON_INK = "rgb(71, 85, 105)"

const STARS = [
	{ x: 8, y: 18, delay: 0, size: 1.5 },
	{ x: 88, y: 12, delay: 0.2, size: 1 },
	{ x: 12, y: 72, delay: 0.4, size: 1.5 },
	{ x: 92, y: 78, delay: 0.1, size: 1 },
	{ x: 4, y: 42, delay: 0.3, size: 2 },
	{ x: 96, y: 48, delay: 0.5, size: 1 },
	{ x: 25, y: 8, delay: 0.15, size: 1 },
	{ x: 75, y: 85, delay: 0.35, size: 1.5 },
]

interface Sky {
	readonly localHour: number
	readonly isDaytime: boolean
	readonly position: number
}

const skyAt = (nowMs: number, offset: number): Sky => {
	const now = new Date(nowMs)
	// With the minutes, so the badge reads the real local time (14:26, or 19:56 in India).
	const localHour = (now.getUTCHours() + now.getUTCMinutes() / 60 + offset + 24) % 24
	const isDaytime = localHour >= 6 && localHour < 18
	const position = isDaytime
		? ((localHour - 6) / 12) * 100
		: localHour >= 18
			? ((localHour - 18) / 12) * 100
			: ((localHour + 6) / 12) * 100
	return { localHour, isDaytime, position }
}

/** The badge's clock, from the fractional local hour: 14.5 is 14:30. */
export const clockOf = (localHour: number) => {
	const total = Math.floor(localHour * 60 + 1e-6)
	return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`
}

/** Twinkle at night; by day the stars fade out. Both repeat forever, as motion's `repeat: Infinity`. */
const twinkle = (star: HTMLElement, delay: number, isVisible: boolean): Animation | undefined =>
	reducedMotion()
		? undefined
		: star.animate(
				isVisible
					? [
							{ opacity: 0.4, transform: "scale(0.8)" },
							{ opacity: 1, transform: "scale(1.3)" },
							{ opacity: 0.4, transform: "scale(0.8)" },
						]
					: [
							{ opacity: 0.4, transform: "scale(0.8)" },
							{ opacity: 0, transform: "scale(0)" },
						],
				{
					duration: 2500,
					delay: delay * 1000,
					iterations: Number.POSITIVE_INFINITY,
					easing: "ease-in-out",
				},
			)

/** The step's own blocks: no placeholder inset (`[data-hz=ext]`'s margin), they fill the step's column. */
const fillColumn = (container: HTMLElement) => {
	container.parentElement?.style.setProperty("margin", "0")
}

registerWebExtension(TimezoneGlobeExtension, (container, initial, send) => {
	const document = container.ownerDocument
	fillColumn(container)
	let props: GlobeProps = initial

	const sky = el(document, "div", "absolute inset-0 rounded-full overflow-hidden")
	const lines = document.createElementNS(SVG_NS, "svg")
	lines.setAttribute("class", "absolute inset-0 h-full w-full")
	lines.setAttribute("viewBox", "0 0 100 50")
	const gridLine = (tag: "path" | "ellipse", attrs: Record<string, string>, delay: number) => {
		const line = document.createElementNS(SVG_NS, tag)
		for (const [name, value] of Object.entries(attrs)) line.setAttribute(name, value)
		line.setAttribute("stroke", "currentColor")
		line.setAttribute("stroke-width", "0.3")
		line.setAttribute("fill", "none")
		line.setAttribute("pathLength", "1")
		line.setAttribute("stroke-dasharray", "1 1")
		line.setAttribute("stroke-dashoffset", "0")
		// `pathLength` 0 → 1 over a second, after `delay` seconds.
		if (!reducedMotion())
			line.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
				duration: 1000,
				delay: delay * 1000,
				fill: "backwards",
			})
		return line
	}
	const gridLines = [
		...[12.5, 25, 37.5].map((y) => gridLine("path", { d: `M 0 ${y} Q 50 ${y - 5} 100 ${y}` }, y / 50)),
		...[20, 40, 60, 80].map((x) =>
			gridLine(
				"ellipse",
				{ cx: String(x), cy: "25", rx: String(3 + Math.abs(x - 50) / 10), ry: "20" },
				x / 100,
			),
		),
	]
	lines.append(...gridLines)
	const orbIcon = el(document, "span", "contents")
	const orb = el(document, "div", "flex h-full w-full items-center justify-center rounded-full", orbIcon)
	const orbTrack = el(document, "div", "absolute top-1/2 h-10 w-10 -translate-y-1/2", orb)
	const label = el(
		document,
		"div",
		"absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 font-medium text-xs",
	)
	const stars = STARS.map((star) => {
		const node = el(document, "div", "absolute rounded-full")
		node.style.cssText = `left: ${star.x}%; top: ${star.y}%; width: ${star.size * 2}px; height: ${star.size * 2}px; opacity: 0.4; transform: scale(0.8); background-color: rgb(255, 255, 255);`
		return node
	})
	const globe = el(
		document,
		"div",
		"relative mx-auto mb-2 aspect-[5/2] w-full max-w-sm",
		sky,
		el(
			document,
			"div",
			"absolute inset-4 overflow-hidden rounded-full border-2 border-border/50",
			lines,
			orbTrack,
			label,
		),
		...stars,
	)

	const offsetButtons = UTC_OFFSETS.map((item) => {
		const button = el(document, "button", "")
		button.type = "button"
		button.addEventListener("click", () => send("pickOffset", { offset: item.offset }))
		button.addEventListener("mouseenter", () => send("hoverOffset", { offset: item.offset }))
		button.addEventListener("mouseleave", () => send("hoverOffset", { offset: null }))
		return { item, button }
	})
	const ribbon = el(
		document,
		"div",
		"relative",
		el(
			document,
			"div",
			"flex gap-1 overflow-x-auto px-4 py-2",
			...offsetButtons.map(({ button }) => button),
		),
	)
	const scroller = ribbon.firstElementChild as HTMLElement
	scroller.style.scrollbarWidth = "none"
	/** The offset the ribbon last brought to its middle: the picked one, as it is picked. */
	let centred: number | null | undefined
	const centre = () => {
		if (centred === props.selectedOffset) return
		const isFirst = centred === undefined
		centred = props.selectedOffset
		const picked = offsetButtons.find(({ item }) => item.offset === props.selectedOffset)?.button
		if (picked === undefined) return
		// After layout: the ribbon has no width until the step is in the page.
		requestAnimationFrame(() =>
			scroller.scrollTo({
				left: picked.offsetLeft - (scroller.clientWidth - picked.offsetWidth) / 2,
				behavior: isFirst || reducedMotion() ? "auto" : "smooth",
			}),
		)
	}

	container.replaceChildren(
		el(
			document,
			"div",
			"relative rounded-2xl border border-border bg-gradient-to-b from-muted/50 to-transparent p-4 pb-2",
			globe,
			ribbon,
		),
	)

	let shownDaytime: boolean | null = null
	let twinkles: ReadonlyArray<Animation | undefined> = []

	const draw = () => {
		const { localHour, isDaytime, position } = skyAt(props.nowMs, props.activeOffset)
		sky.style.background = isDaytime
			? `linear-gradient(to right, ${rgb(210, 40, 85)} 0%, ${rgb(45, 100, 90)} ${position}%, ${rgb(200, 60, 80)} 100%)`
			: `linear-gradient(to right, ${rgb(230, 30, 15)} 0%, ${rgb(230, 40, 25)} ${position}%, ${rgb(230, 30, 12)} 100%)`
		for (const line of gridLines) line.setAttribute("class", isDaytime ? "text-fg/20" : "text-fg/10")
		orbTrack.style.left = `${position}%`
		orbTrack.style.transform = "translateX(-50%)"
		orb.style.cssText = isDaytime
			? `background-color: ${rgb(45, 100, 55)}; box-shadow: ${rgb(45, 100, 55, 0.5)} 0px 0px 40px 15px;`
			: `background-color: ${rgb(230, 20, 80)}; box-shadow: ${rgb(230, 30, 80, 0.3)} 0px 0px 30px 10px;`
		label.style.cssText = isDaytime
			? `background-color: ${rgb(45, 100, 60, 0.2)}; color: ${rgb(45, 80, 25)};`
			: `background-color: ${rgb(230, 50, 30, 0.6)}; color: ${rgb(230, 20, 90)};`
		label.replaceChildren(
			icon(document, isDaytime ? "sun" : "moon", "size-3"),
			`${isDaytime ? "Daytime" : "Nighttime"} • ${clockOf(localHour)}`,
		)
		if (shownDaytime !== isDaytime) {
			const glyph = icon(document, isDaytime ? "sun" : "moon", "size-5")
			glyph.style.color = isDaytime ? SUN_INK : MOON_INK
			orbIcon.replaceChildren(glyph)
			// The twinkle restarts when the sky changes between day and night.
			for (const animation of twinkles) animation?.cancel()
			twinkles = stars.map((star, index) => twinkle(star, STARS[index]?.delay ?? 0, !isDaytime))
			shownDaytime = isDaytime
		}
		for (const { item, button } of offsetButtons) {
			const isSelected = props.selectedOffset === item.offset
			button.className = twMerge(
				"relative shrink-0 whitespace-nowrap rounded-lg px-3 py-2 font-medium text-sm transition-colors",
				isSelected ? "bg-primary text-primary-fg" : "text-muted-fg hover:bg-secondary hover:text-fg",
			)
			button.setAttribute("aria-pressed", String(isSelected))
			button.replaceChildren(
				item.label,
				...(isSelected
					? [
							el(
								document,
								"div",
								"absolute -bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-primary",
							),
						]
					: []),
			)
		}
		centre()
	}

	draw()
	return {
		update: (next) => {
			props = next
			draw()
		},
		dispose: () => {
			for (const animation of twinkles) animation?.cancel()
		},
	}
})

/** motion's default spring for the card badges (`initial={{ scale: 0 }}`), approximated. */
const pop = (node: HTMLElement) => {
	if (!reducedMotion())
		node.animate([{ transform: "scale(0)" }, { transform: "none" }], {
			duration: 300,
			easing: "ease-out",
		})
	return node
}

const cityCard = (
	document: Document,
	city: CityCard,
	options: {
		readonly isSelected: boolean
		readonly isDetected: boolean
		readonly isNewlySelected: boolean
	},
	send: (event: "pick" | "hover", value: CityCard | null) => void,
) => {
	const { isSelected } = options
	const muted = isSelected ? "text-primary-fg/70" : "text-muted-fg"
	const badges: Array<HTMLElement> = []
	if (options.isDetected && !isSelected)
		badges.push(
			el(
				document,
				"div",
				"absolute -top-1.5 -right-1.5 flex items-center gap-0.5 rounded-full bg-primary px-1.5 py-0.5 font-medium text-3xs text-primary-fg",
				icon(document, "sparkles", "size-2.5"),
				"Detected",
			),
		)
	if (isSelected) {
		const check = el(
			document,
			"div",
			"absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full bg-bg text-primary shadow-md",
			icon(document, "check", "size-3.5"),
		)
		badges.push(options.isNewlySelected ? pop(check) : check)
	}
	const button = el(
		document,
		"button",
		twMerge(
			"relative rounded-xl p-3 text-left transition-[border-color,background-color,box-shadow,scale] active:scale-[0.98]",
			isSelected
				? "bg-primary text-primary-fg ring-2 ring-primary/30 ring-inset"
				: "border border-border bg-bg hover:border-primary/50 hover:bg-secondary",
		),
		...badges,
		el(
			document,
			"div",
			"mb-1 flex items-start justify-between gap-2",
			el(
				document,
				"div",
				"flex items-center gap-1.5",
				icon(document, "map-pin", twMerge("size-3.5", muted)),
				el(document, "span", twMerge("text-xs", muted), city.country),
			),
		),
		el(
			document,
			"h3",
			twMerge("truncate font-semibold text-sm", isSelected ? "text-primary-fg" : "text-fg"),
			city.name,
		),
		el(
			document,
			"div",
			"flex items-baseline gap-2",
			el(
				document,
				"span",
				twMerge("font-semibold text-base tabular-nums", isSelected ? "text-primary-fg" : "text-fg"),
				city.time,
			),
			el(
				document,
				"span",
				twMerge("text-xs", isSelected ? "text-primary-fg/60" : "text-muted-fg"),
				offsetLabel(city.offset),
			),
		),
	)
	button.type = "button"
	button.setAttribute("aria-pressed", String(isSelected))
	button.addEventListener("click", () => send("pick", city))
	button.addEventListener("mouseenter", () => send("hover", city))
	button.addEventListener("mouseleave", () => send("hover", null))
	return button
}

registerWebExtension(TimezoneCitiesExtension, (container, initial, send) => {
	const document = container.ownerDocument
	fillColumn(container)
	let props: CitiesProps = initial
	let previous: string | null = initial.selected
	const grid = el(
		document,
		"div",
		"-m-3 grid max-h-[208px] grid-cols-2 gap-3 overflow-y-auto p-3 pr-4 @md:grid-cols-3 @2xl:grid-cols-4",
	)
	container.replaceChildren(el(document, "div", "@container", grid))
	const onCard = (event: "pick" | "hover", city: CityCard | null) => {
		if (event === "pick" && city !== null) send("pick", { timezone: city.timezone })
		else send("hoverOffset", { offset: city?.offset ?? null })
	}

	const draw = (isFirst: boolean) => {
		grid.replaceChildren(
			...props.cities.map((city) =>
				cityCard(
					document,
					city,
					{
						isSelected: props.selected === city.timezone,
						isDetected: props.detected === city.timezone,
						isNewlySelected:
							!isFirst && props.selected === city.timezone && previous !== city.timezone,
					},
					onCard,
				),
			),
		)
		previous = props.selected
		// The picked city starts in view (the browser's zone is rarely among the first cards).
		if (isFirst)
			requestAnimationFrame(() => {
				const picked = grid.querySelector<HTMLElement>('[aria-pressed="true"]')
				if (picked !== null) grid.scrollTop = picked.offsetTop - grid.offsetTop - 12
			})
	}

	draw(true)
	return {
		update: (next) => {
			props = next
			// The grid keeps its scroll; a redraw replaces only its cards.
			draw(false)
		},
	}
})
