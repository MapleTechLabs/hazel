import { describe, expect, test } from "vitest"
import { cityFor, filterCities, offsetAt, offsetLabel } from "./timezone"

/** The time zone step's offsets come from the clock it is given, never the wall clock. */
const winter = Date.UTC(2026, 0, 15, 12)
const summer = Date.UTC(2026, 6, 15, 12)

describe("time zone offsets", () => {
	test("the offset follows the clock across daylight saving", () => {
		expect(offsetAt("Europe/Vienna", winter)).toBe(1)
		expect(offsetAt("Europe/Vienna", summer)).toBe(2)
		expect(offsetAt("Asia/Kolkata", winter)).toBe(5.5)
	})

	test("zones past UTC+12 read ahead of UTC at any hour, not a day behind", () => {
		for (const hour of [0, 9, 11, 12, 23]) {
			const at = Date.UTC(2026, 11, 31, hour, 30)
			expect(offsetAt("Pacific/Fiji", at)).toBe(12)
			expect(offsetAt("Pacific/Auckland", at)).toBe(13)
			expect(offsetAt("Pacific/Tongatapu", at)).toBe(13)
			expect(offsetAt("Pacific/Kiritimati", at)).toBe(14)
			expect(offsetAt("Pacific/Chatham", at)).toBe(13.75)
			expect(offsetAt("Pacific/Pago_Pago", at)).toBe(-11)
			expect(offsetAt("America/St_Johns", at)).toBe(-3.5)
		}
	})

	test("an unknown zone reads as UTC instead of throwing", () => {
		expect(offsetAt("Not/AZone", winter)).toBe(0)
	})

	test("uncurated zones and search results carry the offset at the clock", () => {
		expect(cityFor("America/Phoenix", summer)).toEqual({
			name: "Phoenix",
			timezone: "America/Phoenix",
			offset: -7,
			country: "America",
		})
		expect(filterCities("vienna", "UTC", summer)).toEqual([
			expect.objectContaining({ timezone: "Europe/Vienna", offset: 2 }),
		])
	})

	test("an uncurated browser zone leads the curated list", () => {
		expect(filterCities("", "America/Phoenix", summer)[0]).toMatchObject({ timezone: "America/Phoenix" })
		expect(filterCities("", "Europe/London", summer)[0]).toMatchObject({ timezone: "Pacific/Pago_Pago" })
	})

	test("the offset line", () => {
		expect(offsetLabel(-8)).toBe("UTC-8")
		expect(offsetLabel(5.5)).toBe("UTC+5.5")
		expect(offsetLabel(0)).toBe("UTC+0")
	})
})
