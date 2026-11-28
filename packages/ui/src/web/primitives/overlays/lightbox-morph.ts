/**
 * `hz:lightbox`'s morph on the web: the image grows out of the picture on the page that shows it (the
 * plate) when the viewer opens, and flies back into it when it closes (PR #685's `viewer/morph.ts`).
 *
 * It runs on the lightbox's own show and hide, with transform, opacity and clip-path animations on the
 * image, the backdrop and the chrome, not in a View Transition: a transition skips silently when the
 * frame that opens the viewer runs long (a busy channel, development builds), and every open would
 * snapshot and crossfade the whole page. Its timings are the motion tokens `duration.morph`,
 * `easing.morph` and `duration.normal`, read from the generated CSS; Reduce Motion fades instead.
 */

/** Marks the plate under the open viewer, hidden (`lightbox-styles.ts`) so the image is never on screen twice. */
export const HIDDEN = "data-hz-lightbox-hidden"
/** Set on the stage once its entrance has taken over; until then it is transparent. */
export const SHOWN = "data-shown"
/** The copy of the image that flies back into the plate on close. */
const FLIGHT = "flight"

const fallback = { morph: 320, normal: 200, enter: 180, ease: "cubic-bezier(0.44, 0.58, 0, 1)" }

const timings = (element: Element) => {
	const view = element.ownerDocument.defaultView
	const style = view === null ? undefined : view.getComputedStyle(element.ownerDocument.documentElement)
	const ms = (name: string, otherwise: number) => {
		const value = style?.getPropertyValue(name).trim() ?? ""
		const parsed = Number.parseFloat(value)
		if (!Number.isFinite(parsed)) return otherwise
		return value.endsWith("ms") ? parsed : value.endsWith("s") ? parsed * 1000 : parsed
	}
	const ease = style?.getPropertyValue("--hz-ease-morph").trim()
	return {
		morph: ms("--hz-duration-morph", fallback.morph),
		normal: ms("--hz-duration-normal", fallback.normal),
		enter: ms("--hz-duration-enter", fallback.enter),
		ease: ease === undefined || ease === "" ? fallback.ease : ease,
	}
}

export const isReducedMotion = (document: Document) =>
	document.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true

const canAnimate = (element: Element) => typeof element.animate === "function"

/** The bitmap has to be painted for the image to grow out of it. */
const isPainted = (image: HTMLImageElement) => image.complete && image.naturalWidth > 0

const isInView = (element: Element) => {
	const box = element.getBoundingClientRect()
	const view = element.ownerDocument.defaultView
	return (
		box.width > 0 &&
		box.height > 0 &&
		box.bottom > 0 &&
		box.right > 0 &&
		box.top < (view?.innerHeight ?? 0) &&
		box.left < (view?.innerWidth ?? 0)
	)
}

/** An image on the page the viewer can grow out of or land on: painted and on screen. */
export const isPlate = (image: HTMLImageElement) => isPainted(image) && isInView(image)

/** Hides `plate` (and shows every other image the viewer hid). */
export const hidePlate = (document: Document, plate: Element | null | undefined) => {
	for (const hidden of document.querySelectorAll(`[${HIDDEN}]`))
		if (hidden !== plate) hidden.removeAttribute(HIDDEN)
	plate?.setAttribute(HIDDEN, "")
}

// THE PRESS

const presses = new WeakMap<Document, { image: HTMLImageElement; at: number }>()
const listening = new WeakSet<Document>()
/** A press this recent opened the viewer, if one opened. */
const PRESS_MS = 1500

/**
 * Remembers the image a press lands on, in the capture phase (before the press's message): when the
 * press opens a viewer it grows out of that image, even where the page shows a smaller copy of it.
 */
export const listenForPresses = (document: Document) => {
	if (listening.has(document)) return
	listening.add(document)
	document.addEventListener(
		"click",
		(event) => {
			const target = event.target
			if (!(target instanceof Element) || target.closest("[data-hz=lightbox]") !== null) return
			const image =
				target.closest("img") ?? target.closest("button, a, [role=button]")?.querySelector("img")
			if (image instanceof HTMLImageElement) presses.set(document, { image, at: performance.now() })
			else presses.delete(document)
		},
		true,
	)
}

/** The image the press that opened the viewer landed on, when it is still a plate. */
export const pressedPlate = (document: Document): HTMLImageElement | undefined => {
	const press = presses.get(document)
	presses.delete(document)
	if (press === undefined || performance.now() - press.at > PRESS_MS) return undefined
	return press.image.isConnected && isPlate(press.image) ? press.image : undefined
}

// THE MOTION

interface Box {
	readonly left: number
	readonly top: number
	readonly width: number
	readonly height: number
}

/** The viewer's image corner (`radius.md`). */
const mediaRadius = (element: Element) => {
	const view = element.ownerDocument.defaultView
	const value = view
		?.getComputedStyle(element.ownerDocument.documentElement)
		.getPropertyValue("--hz-radius-md")
	const parsed = Number.parseFloat(value ?? "")
	return Number.isFinite(parsed) ? parsed : 6
}

/** The plate's corner, which clips the image as it leaves or lands (its tile's, when it has none). */
const radiusOf = (plate: Element) => {
	const view = plate.ownerDocument.defaultView
	if (view === null) return 0
	const own = Number.parseFloat(view.getComputedStyle(plate).borderTopLeftRadius)
	if (own > 0) return own
	const parent = plate.parentElement
	const tile = parent === null ? 0 : Number.parseFloat(view.getComputedStyle(parent).borderTopLeftRadius)
	return tile > 0 ? tile : mediaRadius(plate)
}

/**
 * The keyframe that draws an image laid out in `box` as the plate shows it: moved and scaled onto
 * the plate, and cropped to it as `object-fit: cover` crops (the clip is in the image's own,
 * unscaled pixels, about its centre, which is where the transform scales from).
 */
const onPlate = (plate: Box, box: Box, radius: number): Keyframe => {
	const scale = Math.max(plate.width / box.width, plate.height / box.height)
	const dx = plate.left + plate.width / 2 - (box.left + box.width / 2)
	const dy = plate.top + plate.height / 2 - (box.top + box.height / 2)
	const insetX = Math.max(0, (box.width - plate.width / scale) / 2)
	const insetY = Math.max(0, (box.height - plate.height / scale) / 2)
	return {
		transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
		clipPath: `inset(${insetY}px ${insetX}px round ${radius / scale}px)`,
	}
}

const atRest = (radius: number): Keyframe => ({
	transform: "translate(0px, 0px) scale(1)",
	clipPath: `inset(0px 0px round ${radius}px)`,
})

/** The parts that move around the image. */
export interface Stage {
	readonly stage: HTMLElement
	readonly backdrop: HTMLElement
	/** The counter, author, toolbar, step buttons, thumbnails and captions. */
	readonly chrome: () => ReadonlyArray<HTMLElement>
}

const settled = (animation: Animation) =>
	animation.finished.then(
		() => undefined,
		() => undefined,
	)

/** Waits briefly for the open slide's bitmap; the plate's is cached, so this is usually at once. */
const whenDecoded = (media: HTMLImageElement, timeoutMs: number): Promise<boolean> =>
	isPainted(media)
		? Promise.resolve(true)
		: Promise.race([
				(typeof media.decode === "function"
					? media.decode()
					: Promise.reject(new Error("no decode"))
				).then(
					() => isPainted(media),
					() => false,
				),
				new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
			])

/**
 * The entrance, run once the stage is shown on its slide: the image grows out of `plate` while the
 * backdrop and chrome fade in; with no plate (or Reduce Motion) `fade` runs, the recipe's entrance.
 * `plateNow` is the plate of the slide on view when a wait for the bitmap ends. Returns a cancel.
 */
export const morphOpen = (
	parts: Stage,
	plate: HTMLImageElement | undefined,
	media: HTMLImageElement | undefined,
	options: { readonly fade: () => void; readonly plateNow: () => HTMLImageElement | undefined },
): (() => void) => {
	const { stage, backdrop } = parts
	const document = stage.ownerDocument
	const animations: Array<Animation> = []
	let isCancelled = false
	const fade = () => {
		hidePlate(document, options.plateNow())
		stage.setAttribute(SHOWN, "")
		options.fade()
	}
	const grow = (from: HTMLImageElement, to: HTMLImageElement) => {
		const { morph, normal, ease } = timings(stage)
		const keyframe = onPlate(from.getBoundingClientRect(), to.getBoundingClientRect(), radiusOf(from))
		hidePlate(document, from)
		stage.setAttribute(SHOWN, "")
		animations.push(
			to.animate([keyframe, atRest(mediaRadius(to))], { duration: morph, easing: ease }),
			backdrop.animate([{ opacity: 0 }, { opacity: 1 }], {
				duration: morph * 0.75,
				easing: "ease-out",
			}),
			...parts.chrome().map((part) =>
				part.animate([{ opacity: 0 }, { opacity: 1 }], {
					duration: normal,
					delay: morph * 0.4,
					easing: "ease-out",
					fill: "backwards",
				}),
			),
		)
	}
	if (
		isReducedMotion(document) ||
		!canAnimate(stage) ||
		media === undefined ||
		plate === undefined ||
		!isPlate(plate)
	)
		fade()
	else if (isPainted(media)) grow(plate, media)
	else {
		// Not drawn yet: the stage stays transparent for the wait and the plate stays on the page, then
		// the image grows, or the viewer fades if it never came or another slide was chosen meanwhile.
		hidePlate(document, null)
		void whenDecoded(media, 200).then((isDecoded) => {
			if (isCancelled) return
			const isStillOnView = media.isConnected && media.closest("[data-active]") !== null
			if (isDecoded && isStillOnView && isPlate(plate)) grow(plate, media)
			else fade()
		})
	}
	return () => {
		isCancelled = true
		for (const animation of animations) animation.cancel()
	}
}

/**
 * A close in flight: `done` resolves when the stage may hide; `cancel` ends it, and is called once the
 * stage is hidden (it puts the image, the backdrop and the chrome back at rest for the next open).
 */
export interface Closing {
	readonly done: Promise<void>
	readonly cancel: () => void
}

/**
 * The exit, before the stage hides: the image flies from where it is now (zoomed, or pulled away)
 * back onto `plate` while everything else fades, or the stage fades with no plate in view. A copy of
 * the image flies, outside the slide's transforms, inside the stage (the stage is in the top layer);
 * it goes in the frame the plate shows again, so the picture is never missing and never doubled.
 */
export const morphClose = (
	parts: Stage,
	plate: HTMLImageElement | undefined,
	media: HTMLImageElement | undefined,
): Closing => {
	const { stage, backdrop } = parts
	const document = stage.ownerDocument
	const view = document.defaultView
	if (!canAnimate(stage) || view === null) return { done: Promise.resolve(), cancel: () => {} }
	const { morph, normal, enter, ease } = timings(stage)
	stage.style.pointerEvents = "none"
	const animations: Array<Animation> = []
	let copy: HTMLImageElement | undefined
	const cancel = () => {
		for (const animation of animations) animation.cancel()
		copy?.remove()
		copy = undefined
		stage.style.pointerEvents = ""
		if (media !== undefined) media.style.opacity = ""
	}
	const fadeOthers = (duration: number) => {
		animations.push(
			backdrop.animate([{ opacity: view.getComputedStyle(backdrop).opacity }, { opacity: 0 }], {
				duration,
				easing: "ease-out",
				fill: "forwards",
			}),
			...parts.chrome().map((part) =>
				part.animate([{ opacity: view.getComputedStyle(part).opacity }, { opacity: 0 }], {
					duration: Math.min(duration, normal * 0.75),
					easing: "ease-out",
					fill: "forwards",
				}),
			),
		)
	}
	if (isReducedMotion(document) || media === undefined || !isPainted(media)) {
		const fade = stage.animate([{ opacity: 1 }, { opacity: 0 }], {
			duration: enter,
			easing: "ease-out",
			fill: "forwards",
		})
		animations.push(fade)
		return { done: settled(fade), cancel }
	}
	const box = media.getBoundingClientRect()
	// Closed mid-entrance, the image is still cropped toward its plate: the copy starts from that crop,
	// which is in the image's own pixels, so scaled to the copy's (the transformed box).
	const scale = media.offsetWidth > 0 ? box.width / media.offsetWidth : 1
	const crop = view.getComputedStyle(media).clipPath
	const from: Keyframe = crop.startsWith("inset(")
		? {
				transform: "translate(0px, 0px) scale(1)",
				clipPath: crop.replace(/(-?[\d.]+)px/g, (_, value: string) => `${Number(value) * scale}px`),
			}
		: atRest(mediaRadius(media) * scale)
	for (const animation of media.getAnimations()) animation.cancel()
	const flying = document.createElement("img")
	flying.dataset.hzPart = FLIGHT
	flying.alt = ""
	flying.setAttribute("aria-hidden", "true")
	flying.decoding = "sync"
	flying.src = media.currentSrc || media.src
	Object.assign(flying.style, {
		position: "fixed",
		left: `${box.left}px`,
		top: `${box.top}px`,
		width: `${box.width}px`,
		height: `${box.height}px`,
		margin: "0",
		maxWidth: "none",
		maxHeight: "none",
		pointerEvents: "none",
		transformOrigin: "50% 50%",
		willChange: "transform",
	})
	copy = flying
	stage.append(flying)
	media.style.opacity = "0"
	const isLanding = plate !== undefined && isPlate(plate)
	const flight = isLanding
		? flying.animate([from, onPlate(plate.getBoundingClientRect(), box, radiusOf(plate))], {
				duration: morph,
				easing: ease,
				fill: "forwards",
			})
		: flying.animate(
				[
					{ opacity: 1, transform: "scale(1)" },
					{ opacity: 0, transform: "scale(0.94)" },
				],
				{ duration: enter, easing: "ease-out", fill: "forwards" },
			)
	animations.push(flight)
	fadeOthers(isLanding ? morph * 0.8 : enter)
	return { done: Promise.all(animations.map(settled)).then(() => undefined), cancel }
}
