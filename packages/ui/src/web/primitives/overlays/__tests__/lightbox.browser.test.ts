/**
 * `ts:lightbox` in Chromium (PR #685's `image-viewer.browser.test.ts`, on the shared renderer): the
 * real morph, gestures and layer stack, with plates on the page (the pictures a screen shows) and the
 * viewer opening over them. Runs in Vitest's browser mode only; `vitest run` under Node skips it.
 */
import { Renderer, UiSchema } from "@effect/ui"
import { Effect, Fiber, Schema } from "effect"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { page } from "vitest/browser"
import type { Attachment } from "../../../../vocabulary/content.ts"
import { Tessera } from "../../../../vocabulary/index.ts"
import * as WebHost from "../../../host.ts"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

const shot = (hue: number, label: string) => {
	const canvas = document.createElement("canvas")
	canvas.width = 2400
	canvas.height = 1500
	const context = canvas.getContext("2d")
	if (context === null) throw new Error("no 2d context")
	context.fillStyle = `hsl(${hue} 70% 45%)`
	context.fillRect(0, 0, canvas.width, canvas.height)
	context.fillStyle = "white"
	context.font = "bold 240px sans-serif"
	context.fillText(label, 200, 800)
	return canvas.toDataURL("image/png")
}

let items: ReadonlyArray<Attachment> = []

const Msg = UiSchema.TaggedEnum({
	Opened: { index: Schema.Finite },
	Dismissed: {},
	Changed: { index: Schema.Finite },
})

const Viewer = Tessera.component({
	name: "Viewer",
	props: Schema.Struct({}),
	model: Schema.Struct({ open: Schema.Boolean, index: Schema.Finite }),
	message: Msg,
}).make({
	init: () => ({ open: false, index: 0 }),
	update: {
		Opened: ($, { index }) => $.evolve({ open: () => true, index: () => index }),
		Dismissed: ($) => $.evolve({ open: () => false }),
		Changed: ($, { index }) => $.evolve({ index: () => index }),
	},
	view: (h, model) =>
		h.stack.children(
			// As a screen does (the channel's viewer): closing clears the items and the index.
			h.lightbox
				.open(model.open)
				.items(model.open ? items : [])
				.index(model.open ? model.index : 0)
				.on("change", ({ index }) => Msg.Changed({ index }))
				.on("dismiss", Msg.Dismissed()),
		),
})

let fiber: Fiber.Fiber<unknown, unknown> | undefined

beforeAll(async () => {
	if (!inBrowser) return
	await page.viewport(1280, 800)
	await import("../../../../style/generated/tokens.css")
	items = [0, 120, 240].map((hue, at) => ({
		id: `image-${at}`,
		kind: "image" as const,
		name: `photo-${at + 1}.png`,
		url: shot(hue, `#${at + 1}`),
		width: 2400,
		height: 1500,
	}))
	document.body.style.margin = "0"
	const row = document.createElement("div")
	row.style.cssText = "display:flex;gap:16px;padding:32px"
	const root = document.createElement("div")
	document.body.append(row, root)
	let send: ((message: typeof Msg.Type) => void) | undefined
	// The page's pictures: tiles that crop their image, as a message's do.
	items.forEach((item, at) => {
		const tile = document.createElement("button")
		tile.type = "button"
		tile.style.cssText = "display:block;padding:0;border:0;border-radius:8px;overflow:hidden"
		const image = document.createElement("img")
		image.src = item.url ?? ""
		image.alt = item.name
		image.dataset.plate = ""
		image.style.cssText = "display:block;width:192px;height:144px;object-fit:cover"
		tile.append(image)
		tile.addEventListener("click", () => send?.(Msg.Opened({ index: at })))
		row.append(tile)
	})
	await Promise.all([...document.images].map((image) => image.decode()))
	let resolveReady = () => {}
	const ready = {
		promise: new Promise<void>((resolve) => (resolveReady = resolve)),
		resolve: () => resolveReady(),
	}
	fiber = Effect.runFork(
		Effect.gen(function* () {
			const app = yield* Renderer.mount(Viewer, {}, root)
			send = app.send
			ready.resolve()
			return yield* Effect.never
		}).pipe(Effect.provide(WebHost.layer()), Effect.scoped),
	)
	await ready.promise
})

afterAll(async () => {
	if (fiber !== undefined) await Effect.runPromise(Fiber.interrupt(fiber))
	document.body.replaceChildren()
})

const waitFor = async (check: () => boolean, timeoutMs = 3000) => {
	const startedAt = performance.now()
	while (!check()) {
		if (performance.now() - startedAt > timeoutMs) throw new Error(`timed out waiting for ${check}`)
		await new Promise((resolve) => setTimeout(resolve, 16))
	}
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const stage = () => document.querySelector<HTMLDialogElement>("[data-ts=lightbox] > dialog")!
const isOpen = () => stage().hasAttribute("data-open")
const viewport = () => stage().querySelector<HTMLElement>("[data-ts-part=viewport]")!
const counter = () => stage().querySelector("[data-ts-part=counter]")?.textContent ?? ""
const activeSlide = () => stage().querySelector<HTMLElement>("[data-ts-part=slide][data-active]")
const activeZoom = () => activeSlide()?.querySelector<HTMLElement>("[data-ts-part=zoom]") ?? null
const activeMedia = () => activeSlide()?.querySelector<HTMLImageElement>("img[data-ts-part=media]") ?? null
const plate = (at: number) => document.querySelectorAll<HTMLImageElement>("img[data-plate]")[at]!
const flights = () => stage().querySelectorAll("[data-ts-part=flight]")
const scaleOf = (element: HTMLElement | null) =>
	element === null ? 1 : new DOMMatrixReadOnly(getComputedStyle(element).transform).a
const tool = (label: string) => stage().querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
const press = (key: string) =>
	(document.activeElement ?? viewport()).dispatchEvent(
		new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
	)

/** Opens on plate `at` with a press (as a person does) and lets the entrance play. */
const open = async (at: number) => {
	plate(at).click()
	await waitFor(() => isOpen() && activeMedia() !== null)
	await sleep(450)
}

/**
 * One wheel step over `target`, made at `at` on the page's clock. The viewer tells one pull from the
 * next by its events' times, and a real event keeps the time it was made even when a busy page
 * handles it late; a synthetic one is stamped when the test gets round to making it.
 */
const wheel = (target: Element, deltaY: number, at: number) => {
	const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY })
	Object.defineProperty(event, "timeStamp", { value: at })
	target.dispatchEvent(event)
}

describe.runIf(inBrowser)("ts:lightbox in a real browser", () => {
	it("grows out of the pressed image, with focus in the dialog", async () => {
		const target = plate(1)
		target.click()
		await waitFor(() => isOpen() && (activeMedia()?.getAnimations().length ?? 0) > 0)
		// At its start the image sits on the plate, cropped to it.
		const grow = activeMedia()!.getAnimations()[0]!
		grow.pause()
		grow.currentTime = 0
		const at = activeMedia()!.getBoundingClientRect()
		const from = target.getBoundingClientRect()
		expect(Math.abs(at.left + at.width / 2 - (from.left + from.width / 2))).toBeLessThan(2)
		expect(Math.abs(at.top + at.height / 2 - (from.top + from.height / 2))).toBeLessThan(2)
		expect(getComputedStyle(activeMedia()!).clipPath).toMatch(/^inset\(/)
		grow.play()
		// It runs from its first drawn frame, which a busy machine draws late.
		await waitFor(() => grow.playState === "finished", 10_000)
		expect(activeMedia()!.getAnimations()).toHaveLength(0)
		expect(counter()).toBe("2 of 3")
		expect(stage().hasAttribute("data-shown")).toBe(true)
		expect(getComputedStyle(stage()).opacity).toBe("1")
		expect(target.hasAttribute("data-ts-lightbox-plate")).toBe(true)
		// The plate stays on the page, hidden, so the image is never on screen twice.
		expect(getComputedStyle(target).visibility).toBe("hidden")
		expect(document.activeElement).toBe(viewport())
		expect(stage().getAttribute("aria-modal")).toBe("true")
	})

	it("arrow keys turn the page, and the plate the viewer closes into follows", async () => {
		press("ArrowRight")
		await waitFor(() => counter() === "3 of 3")
		await waitFor(() => plate(2).hasAttribute("data-ts-lightbox-plate"))
		expect(plate(1).hasAttribute("data-ts-lightbox-plate")).toBe(false)
		expect(getComputedStyle(plate(1)).visibility).toBe("visible")
		expect(getComputedStyle(plate(2)).visibility).toBe("hidden")
		press("Home")
		await waitFor(() => counter() === "1 of 3")
	})

	it("zooms with the buttons and the keys", async () => {
		expect(tool("Zoom out").getAttribute("aria-disabled")).toBe("true")
		tool("Zoom in").click()
		await waitFor(
			() => Math.abs(scaleOf(activeZoom()) - 2) < 0.05 && stage().hasAttribute("data-zoomed"),
			10_000,
		)
		expect(scaleOf(activeZoom())).toBeCloseTo(2, 1)
		expect(stage().hasAttribute("data-zoomed")).toBe(true)
		press("0")
		await waitFor(
			() => Math.abs(scaleOf(activeZoom()) - 1) < 0.005 && !stage().hasAttribute("data-zoomed"),
			10_000,
		)
		expect(scaleOf(activeZoom())).toBeCloseTo(1, 2)
		expect(stage().hasAttribute("data-zoomed")).toBe(false)
	})

	it("a wheel pull past the threshold flies the image home, and focus returns to the plate", async () => {
		const media = activeMedia()!
		const from = performance.now()
		for (let tick = 0; tick < 6; tick++) {
			wheel(media, 30, from + tick * 10)
			await sleep(10)
		}
		await waitFor(() => flights().length === 1 || !isOpen())
		await waitFor(() => !isOpen())
		await sleep(50)
		expect(document.activeElement).toBe(plate(0).closest("button"))
		expect(getComputedStyle(plate(0)).visibility).toBe("visible")
		expect(flights()).toHaveLength(0)
		expect(document.querySelector("[data-ts-lightbox-hidden]")).toBeNull()
	})

	it("a short wheel pull snaps back", async () => {
		await open(0)
		const media = activeMedia()!
		media.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 30 }))
		expect(stage().hasAttribute("data-pulling")).toBe(true)
		await sleep(500)
		expect(isOpen()).toBe(true)
		expect(stage().hasAttribute("data-pulling")).toBe(false)
	})

	it("two short wheel pulls with a pause between them do not add up to a dismissal", async () => {
		const media = activeMedia()!
		const from = performance.now()
		// 60 px, a pause longer than the 90 ms that end a pull, 60 px: past the 100 px only together.
		for (const at of [0, 10, 110, 120]) wheel(media, 30, from + at)
		expect(stage().hasAttribute("data-pulling")).toBe(true)
		await sleep(500)
		expect(isOpen()).toBe(true)
		expect(stage().hasAttribute("data-pulling")).toBe(false)
	})

	it("the close button flies the image back into its plate before the stage hides", async () => {
		tool("Close").click()
		// The exit runs first: the stage is still there, and a copy of the image is in flight.
		await sleep(60)
		expect(isOpen()).toBe(true)
		const copy = flights()[0]
		expect(copy?.getAnimations()).toHaveLength(1)
		expect(activeMedia()?.style.opacity).toBe("0")
		// Midway it is on its way down to the plate, smaller than the open image. A slow runner may
		// not have drawn a frame of the flight yet at 60ms, so wait for one (still before the hide).
		const media = activeMedia()!
		await waitFor(() => copy!.getBoundingClientRect().width < media.getBoundingClientRect().width)
		expect(isOpen()).toBe(true)
		await waitFor(() => !isOpen())
		expect(flights()).toHaveLength(0)
		expect(getComputedStyle(plate(0)).visibility).toBe("visible")
		expect(activeMedia()?.style.opacity ?? "").toBe("")
	})

	it("Escape closes into the plate of the slide on view", async () => {
		await sleep(100)
		await open(2)
		press("Escape")
		await waitFor(() => flights().length === 1)
		await waitFor(() => !isOpen())
		expect(document.activeElement).toBe(plate(2).closest("button"))
	})

	it("reopening while the close is still landing ends the close and grows again", async () => {
		await open(1)
		tool("Close").click()
		await sleep(60)
		expect(flights()).toHaveLength(1)
		plate(1).click()
		await waitFor(() => (activeMedia()?.getAnimations().length ?? 0) > 0)
		expect(flights()).toHaveLength(0)
		expect(isOpen()).toBe(true)
		await sleep(450)
		expect(getComputedStyle(stage()).opacity).toBe("1")
		expect(getComputedStyle(plate(1)).visibility).toBe("hidden")
		press("Escape")
		await waitFor(() => !isOpen())
	})

	it("with Reduce Motion it fades in and out, and nothing flies", async () => {
		await sleep(100)
		const real = window.matchMedia
		window.matchMedia = (query: string) =>
			query.includes("prefers-reduced-motion")
				? ({ matches: true } as MediaQueryList)
				: real.call(window, query)
		try {
			plate(1).click()
			await waitFor(() => isOpen())
			expect(stage().hasAttribute("data-shown")).toBe(true)
			expect(activeMedia()?.getAnimations() ?? []).toHaveLength(0)
			expect(getComputedStyle(plate(1)).visibility).toBe("hidden")
			press("Escape")
			await sleep(30)
			expect(flights()).toHaveLength(0)
			await waitFor(() => !isOpen())
			expect(getComputedStyle(plate(1)).visibility).toBe("visible")
		} finally {
			window.matchMedia = real
		}
	})

	it("the thumbnails select an image", async () => {
		await sleep(100)
		await open(0)
		stage().querySelector<HTMLElement>('button[aria-label="photo-3.png"]')!.click()
		await waitFor(() => counter() === "3 of 3")
		press("Escape")
		await waitFor(() => !isOpen())
	})
})
