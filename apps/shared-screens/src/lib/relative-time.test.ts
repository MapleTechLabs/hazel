import { describe, expect, test } from "vitest"
import { formatRelativeTime } from "./relative-time"

const NOW = Date.UTC(2026, 10, 29, 12, 0)
const MINUTE = 60_000

describe("formatRelativeTime", () => {
	test("says just now under a minute, and for a time slightly ahead of the clock", () => {
		expect(formatRelativeTime(NOW, NOW)).toBe("just now")
		expect(formatRelativeTime(NOW - 59_000, NOW)).toBe("just now")
		expect(formatRelativeTime(NOW + 5_000, NOW)).toBe("just now")
	})

	test("words the rest in exact units against the given clock", () => {
		expect(formatRelativeTime(NOW - MINUTE, NOW)).toBe("1 minute ago")
		expect(formatRelativeTime(NOW - 3 * 60 * MINUTE, NOW)).toBe("3 hours ago")
		expect(formatRelativeTime(NOW - 5 * 1440 * MINUTE, NOW)).toBe("5 days ago")
	})
})
