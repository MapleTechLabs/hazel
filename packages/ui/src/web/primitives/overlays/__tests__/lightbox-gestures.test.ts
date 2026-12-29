// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { attachViewer, type Viewer, type ViewerEvent } from "../lightbox-gestures.ts"

let frames: Array<FrameRequestCallback> = []
let viewer: Viewer | undefined

beforeEach(() => {
	frames = []
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback))
	vi.stubGlobal("cancelAnimationFrame", () => {})
	// Never calls back: in a browser its callback comes after the `scroll` events these tests send.
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	)
})

afterEach(() => {
	viewer?.dispose()
	viewer = undefined
	vi.unstubAllGlobals()
	document.body.replaceChildren()
})

/** happy-dom has no layout: every slide is as wide as the track, as in the viewer's own styles. */
const open = (index: number) => {
	const content = document.createElement("div")
	const track = document.createElement("div")
	track.dataset.tsPart = "slides"
	content.append(track)
	document.body.append(content)
	let width = 1280
	Object.defineProperty(track, "clientWidth", { get: () => width })
	for (let at = 0; at < 3; at++) {
		const slide = document.createElement("div")
		slide.toggleAttribute("data-active", at === index)
		Object.defineProperties(slide, {
			offsetLeft: { get: () => at * width },
			offsetWidth: { get: () => width },
		})
		track.append(slide)
	}
	const events: Array<ViewerEvent> = []
	viewer = attachViewer(content, (event) => events.push(event))
	return {
		track,
		events,
		viewer,
		layOut: (next: number) => {
			width = next
		},
		resize: (next: number) => {
			width = next
			window.dispatchEvent(new Event("resize"))
		},
		scrolled: () => {
			track.dispatchEvent(new Event("scroll"))
			track.dispatchEvent(new Event("scrollend"))
		},
	}
}

const nextFrame = () => frames.splice(0).forEach((callback) => callback(0))

it("keeps the open slide when a resize moves the track", () => {
	const { track, events, viewer, resize, scrolled } = open(1)
	expect(track.scrollLeft).toBe(1280)
	// At this width 1280 is where the third slide rests.
	resize(640)
	scrolled()
	nextFrame()
	nextFrame()
	expect(viewer.activeIndex()).toBe(1)
	expect(track.scrollLeft).toBe(640)
	expect(events).toEqual([])
})

it("finishes a jump at the slide's place after a further resize", () => {
	const { track, viewer, layOut } = open(0)
	viewer.goTo(1)
	// No event: only the jump's own second write can correct it.
	layOut(640)
	nextFrame()
	expect(track.scrollLeft).toBe(640)
	expect(viewer.activeIndex()).toBe(1)
})

it("lets a swipe run on when only the height changes", () => {
	const { track, events, viewer, resize, scrolled } = open(1)
	track.scrollLeft = 1500
	track.dispatchEvent(new Event("scroll"))
	resize(1280)
	expect(track.scrollLeft).toBe(1500)
	track.scrollLeft = 2560
	scrolled()
	expect(viewer.activeIndex()).toBe(2)
	expect(events).toEqual([{ _tag: "Slide", index: 2 }])
})

it("goes back to the open slide after a swipe whose track changed width", () => {
	const { track, events, viewer, resize, scrolled } = open(1)
	track.scrollLeft = 1500
	track.dispatchEvent(new Event("scroll"))
	resize(640)
	expect(track.scrollLeft).toBe(1500)
	scrolled()
	expect(track.scrollLeft).toBe(640)
	expect(viewer.activeIndex()).toBe(1)
	expect(events).toEqual([])
})
