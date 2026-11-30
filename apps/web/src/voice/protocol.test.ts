import { describe, expect, test } from "vitest"
import { mediaFailureOf, PICKER_REFUSED_WITHIN_MS, screenFailureOf } from "./protocol"

/** Why a camera or a screen capture did not start, read from what the browser rejects with. */

describe("mediaFailureOf", () => {
	test("a refusal, nothing to capture, and everything else", () => {
		expect(mediaFailureOf("NotAllowedError")).toBe("denied")
		expect(mediaFailureOf("SecurityError")).toBe("denied")
		expect(mediaFailureOf("NotFoundError")).toBe("missing")
		expect(mediaFailureOf("OverconstrainedError")).toBe("missing")
		expect(mediaFailureOf("NotReadableError")).toBe("failed")
		expect(mediaFailureOf("")).toBe("failed")
	})
})

describe("screenFailureOf", () => {
	const slow = PICKER_REFUSED_WITHIN_MS + 2500

	test("the picker closed by the user is no failure", () => {
		// Chromium, Firefox and Safari, each after a person had time to look and press Cancel.
		for (const message of [
			"Permission denied",
			"Permission denied by user",
			"The request is not allowed by the user agent or the platform in the current context.",
		])
			expect(screenFailureOf({ name: "NotAllowedError", message, elapsedMs: slow })).toBeNull()
	})

	test("the operating system refusing it is a block, however long it took", () => {
		expect(
			screenFailureOf({
				name: "NotAllowedError",
				message: "Permission denied by system",
				elapsedMs: slow,
			}),
		).toBe("denied")
	})

	test("a refusal faster than anyone closes a picker never showed one", () => {
		expect(
			screenFailureOf({ name: "NotAllowedError", message: "Permission denied", elapsedMs: 12 }),
		).toBe("denied")
		expect(
			screenFailureOf({
				name: "NotAllowedError",
				message: "Permission denied",
				elapsedMs: PICKER_REFUSED_WITHIN_MS,
			}),
		).toBeNull()
	})

	test("anything else is a failure to say", () => {
		expect(screenFailureOf({ name: "NotReadableError", message: "", elapsedMs: slow })).toBe("failed")
		expect(screenFailureOf({ name: "AbortError", message: "", elapsedMs: 5 })).toBe("failed")
		expect(screenFailureOf({ name: "NotFoundError", message: "", elapsedMs: slow })).toBe("missing")
	})
})
