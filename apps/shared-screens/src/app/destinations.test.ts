import { describe, expect, it } from "vitest"
import { paletteDestinations } from "./destinations"
import { routeOfPath } from "./route"

const idsOn = (has: Parameters<typeof paletteDestinations>[1]) =>
	paletteDestinations("hazel", has).map((page) => page.id)

describe("paletteDestinations", () => {
	it("leaves out the pages a phone has no use for", () => {
		const desk = idsOn({ keyboard: true, desktopApp: true })
		const phone = idsOn({ keyboard: false, desktopApp: false })
		expect(desk.filter((id) => !phone.includes(id))).toEqual(["myKeybinds", "myDesktop"])
	})

	it("links only to pages the route table has", () => {
		for (const { href } of paletteDestinations("hazel", { keyboard: true, desktopApp: true }))
			expect(routeOfPath(href)._tag, href).not.toBe("NotFound")
	})
})
