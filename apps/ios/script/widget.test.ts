import type { NotificationId } from "@hazel/schema"
import { describe, expect, it } from "vitest"
import { READ_WINDOW_MS, widgetSync } from "./widget"

const id = (value: string) => value as NotificationId
const now = Date.parse("2026-12-03T12:00:00Z")

describe("widgetSync", () => {
	it("counts the unread that make a sound and names the read ones", () => {
		expect(
			widgetSync(
				[
					{ id: id("a"), readAt: null },
					{ id: id("b"), readAt: null, silent: true },
					{ id: id("c"), readAt: new Date(now - 60_000) },
					{ id: id("d"), readAt: new Date(now - 3600_000).toISOString() },
				],
				now,
				false,
			),
		).toEqual({ read: ["c", "d"], count: 1, present: null, takenAt: now })
	})

	it("leaves out notifications read before the window", () => {
		expect(
			widgetSync([{ id: id("old"), readAt: new Date(now - READ_WINDOW_MS - 1) }], now, false),
		).toEqual({
			read: [],
			count: 0,
			present: null,
			takenAt: now,
		})
	})

	it("names every notification once the rows are the server's", () => {
		expect(
			widgetSync(
				[
					{ id: id("a"), readAt: null },
					{ id: id("b"), readAt: new Date(now) },
				],
				now,
				true,
			).present,
		).toEqual(["a", "b"])
	})
})
