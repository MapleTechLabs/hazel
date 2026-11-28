import { BotId } from "@hazel/schema"
import { describe, expect, test } from "vitest"
import {
	apiBaseUrlError,
	effectiveStatus,
	errorMessageFromCode,
	EXPIRY_WARNING_MS,
	isExpiringSoon,
	mapleInstallOf,
	mapleIntegrationUrl,
	regionOf,
	type T3CodeLink,
} from "./logic"

const NOW = Date.parse("2026-11-28T12:00:00.000Z")
const link = (fields: Partial<T3CodeLink> = {}): T3CodeLink => ({
	environmentLabel: "Mac",
	environmentUrl: "https://mac.t3.chat/mcp",
	status: "active",
	expiresAtMs: null,
	connectedAtMs: NOW,
	sharing: { mode: "private", userIds: [] },
	...fields,
})

describe("the integration page's rules", () => {
	test("an active T3 Code link past its expiry reads as expired, and warns three days before", () => {
		expect(effectiveStatus(link({ expiresAtMs: NOW - 1 }), NOW)).toBe("expired")
		expect(effectiveStatus(link({ status: "revoked" }), NOW)).toBe("revoked")
		expect(isExpiringSoon(link({ expiresAtMs: NOW + EXPIRY_WARNING_MS - 1 }), NOW)).toBe(true)
		expect(isExpiringSoon(link({ expiresAtMs: NOW + EXPIRY_WARNING_MS + 1 }), NOW)).toBe(false)
		expect(isExpiringSoon(link(), NOW)).toBe(false)
	})

	test("the base URL must be a full http(s) URL; an unknown OAuth error reads as unexpected", () => {
		expect(apiBaseUrlError("")).toBe("Base URL is required")
		expect(apiBaseUrlError("craft.do")).toBe("Enter a full URL starting with https://")
		expect(apiBaseUrlError(" https://craft.do ")).toBeNull()
		expect(errorMessageFromCode("invalid_state")).toBe(
			"The connection request expired. Please try again.",
		)
		expect(errorMessageFromCode("nope")).toBe("An unexpected error occurred. Please try again.")
	})

	test("Maple's shared bot wins over the old EU one, and an install names its region", () => {
		const shared = BotId.make("ca08852a-fb2e-4df9-8602-519e7ec3b9bf")
		const eu = BotId.make("de89c591-fcf9-4ff7-a13e-0118180bfc99")
		const install = mapleInstallOf(
			[shared, eu],
			[
				{ botId: eu, region: "eu" },
				{ botId: shared, region: null },
			],
		)
		expect(install).toEqual({ botId: shared, region: null, botIds: [shared, eu] })
		expect(mapleInstallOf([shared], [])).toBeNull()
		expect(regionOf({ botId: eu, region: "eu", botIds: [eu] })).toBe("eu")
		expect(regionOf({ botId: shared, region: "us-east", botIds: [shared] })).toBe("us")
		expect(mapleIntegrationUrl("eu")).toBe("https://app.eu.maple.dev/integrations?integration=chat-hazel")
	})
})
