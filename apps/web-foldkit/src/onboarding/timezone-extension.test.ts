import { describe, expect, it } from "vitest"
import { clockOf } from "./timezone-extension"

describe("the globe's clock", () => {
	it("prints the local hour and minutes, a half- or quarter-hour zone's included", () => {
		expect(clockOf(9)).toBe("09:00")
		expect(clockOf(14.5)).toBe("14:30")
		expect(clockOf(5.75)).toBe("05:45")
		// The minutes of the hour too: 13:26 is not 13:00.
		expect(clockOf(13 + 26 / 60)).toBe("13:26")
		expect(clockOf(23 + 59 / 60)).toBe("23:59")
	})
})
