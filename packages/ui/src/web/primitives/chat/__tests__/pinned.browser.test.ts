/**
 * A pinned message's edge and hover in Chromium: the stylesheet's, not a second pair from the row's
 * own style. Runs in Vitest's browser mode only; `vitest run` under Node skips it.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

let hover: (element: Element) => Promise<void>
let mountPinned: () => HTMLElement

beforeAll(async () => {
	if (!inBrowser) return
	await import("../../../../style/generated/tokens.css")
	hover = (await import("vitest/browser")).userEvent.hover
	const { hazelAppStyles } = await import("../../../../style/hazel.ts")
	const { applyWebStyle } = await import("../../../style.ts")
	mountPinned = () => {
		const row = document.createElement("div")
		row.dataset.ts = "message"
		row.dataset.pinned = ""
		row.textContent = "Ship it"
		applyWebStyle(row, hazelAppStyles.message({ grouped: false, pinned: true }))
		document.body.append(row)
		return row
	}
})

afterEach(() => {
	if (inBrowser) document.body.replaceChildren()
})

const colour = (value: string) => {
	const probe = document.createElement("div")
	probe.style.backgroundColor = value
	document.body.append(probe)
	return getComputedStyle(probe).backgroundColor
}

describe.runIf(inBrowser)("a pinned message", () => {
	it("has a 4px edge", () => {
		expect(getComputedStyle(mountPinned()).borderLeftWidth).toBe("4px")
	})

	it("takes the pinned hover tint", async () => {
		const row = mountPinned()
		row.style.transition = "none"
		await hover(row)
		expect(getComputedStyle(row).backgroundColor).toBe(colour("var(--ts-color-warning-tint-hover)"))
	})
})
