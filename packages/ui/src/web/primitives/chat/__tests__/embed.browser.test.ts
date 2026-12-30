/**
 * The link card in Chromium: its title is semibold, on its own as inside a message. Runs in Vitest's
 * browser mode only; `vitest run` under Node skips it.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

let Shared: typeof import("../shared.ts")

beforeAll(async () => {
	if (!inBrowser) return
	await import("../../../../style/generated/tokens.css")
	Shared = await import("../shared.ts")
})

afterEach(() => {
	if (inBrowser) document.body.replaceChildren()
})

describe.runIf(inBrowser)("a link card's title", () => {
	it.each(["embed", "message"])("is semibold in %s", (tag) => {
		Shared.ensureStyles(document)
		const root = document.createElement("div")
		root.dataset.ts = tag
		root.append(
			Shared.embedCard(document, { url: "https://example.com/post", title: "Release notes" }, () => {}),
		)
		document.body.append(root)
		const weight = getComputedStyle(root.querySelector('[data-ts-part="title"]')!).fontWeight
		expect(weight).toBe("600")
	})
})
