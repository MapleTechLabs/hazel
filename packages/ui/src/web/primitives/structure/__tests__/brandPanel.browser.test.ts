/**
 * The brand panel in Chromium, in the `aside` of a `centered` screen: beside the card it fills its
 * column, with the logo at the top and the tagline card at the bottom of the picture; under the
 * breakpoint it is only the logo. Runs in Vitest's browser mode only; `vitest run` under Node skips it.
 */
import { Renderer } from "@effect/ui"
import { Effect, Fiber, Layer } from "effect"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import type { FixtureNode } from "../../../../conformance/schema.ts"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

let host: typeof import("../../../mount.ts")
let fixtures: typeof import("../../../../conformance/view.ts")
let viewport: (width: number, height: number) => Promise<void>
let mounted: Fiber.Fiber<never, unknown> | undefined

beforeAll(async () => {
	if (!inBrowser) return
	await import("../../../../style/generated/tokens.css")
	host = await import("../../../mount.ts")
	fixtures = await import("../../../../conformance/view.ts")
	const { page } = await import("vitest/browser")
	viewport = (width, height) => page.viewport(width, height)
})

afterEach(async () => {
	if (!inBrowser) return
	if (mounted !== undefined) await Effect.runPromise(Fiber.interrupt(mounted))
	mounted = undefined
	document.body.replaceChildren()
	document.documentElement.classList.remove("light", "dark")
})

const PADDING = 40

/** The auth frame: a `centered` screen filling the window, the panel in its `aside`. */
const mount = async (tagline: string | null) => {
	const root: FixtureNode = {
		tag: "screen",
		props: { surface: "centered", title: "Sign in to Hazel" },
		slots: [
			{
				name: "aside",
				children: [
					{
						tag: "ext",
						props: {
							ext: "BrandPanel",
							args: { pictures: "/images/onboarding", homeHref: "/", tagline },
						},
					},
				],
			},
		],
		children: [{ tag: "button", props: { label: "Continue" } }],
	}
	const frame = document.createElement("div")
	frame.style.cssText = "position: fixed; inset: 0; overflow: auto;"
	document.body.append(frame)
	mounted = Effect.runFork(
		Layer.launch(
			host.withWebHost(Renderer.mount(fixtures.FixtureView, { root }, frame), {
				designSystem: undefined,
			}),
		),
	)
	const find = (selector: string) => frame.querySelector<HTMLElement>(selector)!
	await expect.poll(() => find('[data-ts-part="tagline"]')).not.toBeNull()
	return {
		aside: find('[data-ts-slot="aside"]'),
		panel: find('[data-ts-part="panel"]'),
		picture: find('[data-ts-part="picture"]'),
		home: find('[data-ts-part="home"]'),
		card: find('[data-ts-part="card"]'),
	}
}

const box = (node: Element) => node.getBoundingClientRect()

describe.runIf(inBrowser).each(["light", "dark"])("the brand panel, %s", (theme) => {
	it.each([
		[1280, 800],
		[1024, 700],
	])(
		"fills its column at %i x %i, the logo at the top and the card at the bottom",
		async (width, height) => {
			await viewport(width, height)
			document.documentElement.classList.add(theme)
			const { aside, panel, picture, home, card } = await mount("A calm place for your team.")
			expect(box(aside).height).toBe(height)
			for (const filled of [panel, picture]) {
				expect(box(filled).left).toBe(0)
				expect(box(filled).top).toBe(0)
				expect(box(filled).width).toBe(width / 2)
				expect(box(filled).height).toBe(height)
			}
			expect(getComputedStyle(picture).objectPosition).toBe("0% 0%")
			expect(box(home).top).toBe(PADDING)
			expect(box(home).left).toBe(PADDING)
			expect(box(card).bottom).toBe(height - PADDING)
			expect(box(card).left).toBe(PADDING)
			expect(box(card).right).toBe(width / 2 - PADDING)
		},
	)

	it("keeps the logo at the top and draws no card without a tagline", async () => {
		await viewport(1280, 800)
		document.documentElement.classList.add(theme)
		const { panel, home, card } = await mount(null)
		expect(box(panel).height).toBe(800)
		expect(box(home).top).toBe(PADDING)
		expect(getComputedStyle(card).display).toBe("none")
	})

	it("is only the logo in the top corner on a narrow window", async () => {
		await viewport(390, 844)
		document.documentElement.classList.add(theme)
		const { panel, picture, home, card } = await mount("A calm place for your team.")
		expect(getComputedStyle(picture).display).toBe("none")
		expect(getComputedStyle(card).display).toBe("none")
		expect(box(panel).height).toBe(box(home).height)
		expect(box(home).left).toBe(24)
		expect(box(home).top).toBe(24)
	})
})
