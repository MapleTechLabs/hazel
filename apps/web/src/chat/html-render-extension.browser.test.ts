/**
 * An HTML render's frame in Chromium, with the app's stylesheet: its status covers the frame only, a
 * collapsed page leaves the controls under it pressable, and the fullscreen one fills its dialog.
 */
import { HtmlRender } from "@hazel/ui/extensions/HtmlRender"
import { makeWebExtensions, type WebExtensionsRegistry } from "@hazel/ui/web/extensions"
import { Effect } from "effect"
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { page } from "vitest/browser"
import "../styles.css"
import "@hazel/ui/tokens.css"
import { htmlRenderExtension } from "./html-render-extension"

const HEIGHT = 240

let extensions: WebExtensionsRegistry
let surface: HTMLElement

beforeAll(async () => {
	extensions = await Effect.runPromise(makeWebExtensions([htmlRenderExtension]))
})

beforeEach(() => page.viewport(1280, 800))

afterEach(() => {
	extensions.dispose(surface)
	document.body.replaceChildren()
})

const pageUrl = () =>
	URL.createObjectURL(new Blob(["<body style='height: 1200px'>Report</body>"], { type: "text/html" }))

const mount = (props: Partial<typeof HtmlRender.props.Type>) => {
	const ext = document.createElement("div")
	ext.dataset.ts = "ext"
	ext.dataset.ext = HtmlRender.name
	surface = document.createElement("div")
	surface.dataset.tsPart = "surface"
	ext.append(surface)
	document.body.append(ext)
	extensions.mount(
		surface,
		HtmlRender.name,
		{ src: null, title: "Report", height: HEIGHT, failed: false, mode: "inline", ...props },
		() => false,
	)
	return (name: string) => surface.querySelector<HTMLElement>(`[data-ts-part="${name}"]`)!
}

const box = (node: Element) => node.getBoundingClientRect()

describe("an HTML render", () => {
	it.each([
		["loading", {}],
		["failed", { failed: true }],
	])("keeps its %s status 8px inside the frame", (_, props) => {
		const part = mount(props)
		const frame = box(part("viewport"))
		const status = box(part("status"))
		expect(frame.height).toBe(HEIGHT)
		expect([status.top - frame.top, status.left - frame.left]).toEqual([8, 8])
		expect([status.width, status.height]).toEqual([frame.width - 16, frame.height - 16])
	})

	it("is 8px wider than the message's column at its end, as the page's own margin is", () => {
		expect(box(mount({})("viewport")).right).toBe(box(surface).right + 8)
	})

	it("cuts a tall page off above its controls, which stay pressable", () => {
		const part = mount({ src: pageUrl(), height: 1200 })
		expect(box(part("frame")).height).toBeGreaterThan(box(part("viewport")).height)
		const more = part("control")
		expect(more.textContent).toBe("Show more")
		const { left, top, width, height } = box(more)
		expect(top).toBeGreaterThanOrEqual(box(part("viewport")).bottom)
		expect(document.elementFromPoint(left + width / 2, top + height / 2)).toBe(more)
	})

	it("fills three quarters of the window's height in its fullscreen dialog, status included", () => {
		const part = mount({ mode: "fullscreen", src: pageUrl() })
		for (const name of ["root", "viewport", "frame", "status"])
			expect(box(part(name)).height, name).toBe(600)
		expect(box(part("status")).top).toBe(box(part("viewport")).top)
	})
})
