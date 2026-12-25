import { DEFAULT_SLA_POLICY } from "@hazel/domain/customers"
import { describe, expect, it } from "vitest"
import { durationError, minutesOf, newPolicyForm, policyErrors, targetsFormOf, withoutDays } from "./draft"

describe("SLA targets form", () => {
	it("shows days only on 24/7 policies, and turns them into hours on business hours", () => {
		const always = targetsFormOf(DEFAULT_SLA_POLICY.targets, "always")
		expect(always.medium.resolution).toEqual({ amount: "1", unit: "days" })
		expect(targetsFormOf(DEFAULT_SLA_POLICY.targets, "business").medium.resolution).toEqual({
			amount: "24",
			unit: "hours",
		})
		expect(withoutDays(always).medium.resolution).toEqual({ amount: "24", unit: "hours" })
		expect(withoutDays(always).urgent.firstResponse).toEqual({ amount: "1", unit: "hours" })
	})

	it("refuses a first response target longer than the resolution target", () => {
		const form = newPolicyForm()
		const targets = {
			...form.targets,
			low: {
				firstResponse: { amount: "60", unit: "hours" as const },
				resolution: { amount: "40", unit: "hours" as const },
			},
		}
		expect(policyErrors({ ...form, name: "Slow", targets }).targets).toEqual({
			"low.resolution": "At least the first response",
		})
	})

	it("takes a decimal target that is whole minutes, whatever its binary rounding", () => {
		const whole = [
			["1.1", "days", 1584],
			["4.1", "hours", 246],
			["2.5", "hours", 150],
			["45", "minutes", 45],
		] as const
		for (const [amount, unit, minutes] of whole) {
			expect(durationError({ amount, unit })).toBeUndefined()
			expect(minutesOf({ amount, unit })).toBe(minutes)
		}
		// Every tenth of an hour is six minutes, every tenth of a day 144.
		for (let tenths = 1; tenths <= 900; tenths++) {
			const amount = String(tenths / 10)
			expect([amount, durationError({ amount, unit: "hours" })]).toEqual([amount, undefined])
			expect([amount, durationError({ amount, unit: "days" })]).toEqual([amount, undefined])
		}
	})

	it("still refuses a target that is not whole minutes, or too long", () => {
		expect(durationError({ amount: "1.5", unit: "minutes" })).toBe("Whole minutes")
		expect(durationError({ amount: "4.11", unit: "hours" })).toBe("Whole minutes")
		expect(durationError({ amount: "0.0000001", unit: "minutes" })).toBe("Whole minutes")
		expect(durationError({ amount: "240.0000001", unit: "minutes" })).toBe("Whole minutes")
		expect(durationError({ amount: "90.1", unit: "days" })).toBe("At most 90 days")
	})
})
