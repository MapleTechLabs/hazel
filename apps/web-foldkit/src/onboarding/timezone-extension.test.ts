import { describe, expect, it } from "vitest"
import { clockOf } from "./timezone-extension"

describe("the globe's clock", () => {
	it("prints a whole-hour zone's hour, and a half- or quarter-hour zone's minutes", () => {
		expect(clockOf(9)).toBe("09:00")
		expect(clockOf(14.5)).toBe("14:30")
		expect(clockOf(5.75)).toBe("05:45")
	})
})
