import { describe, expect, test } from "vitest"
import { joinFailureOf, mediaFailureOf, screenFailureOf } from "./failures"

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
	test("the picker closed by the user is no failure, however fast", () => {
		// Chromium, Firefox and Safari. No timing is read: a quick Escape is still a cancel.
		for (const message of [
			"Permission denied",
			"Permission denied by user",
			"The request is not allowed by the user agent or the platform in the current context.",
			"",
		])
			expect(screenFailureOf({ name: "NotAllowedError", message })).toBeNull()
	})

	test("the operating system refusing it is a block", () => {
		expect(screenFailureOf({ name: "NotAllowedError", message: "Permission denied by system" })).toBe(
			"denied",
		)
	})

	test("anything else is a failure to say", () => {
		expect(screenFailureOf({ name: "NotReadableError", message: "" })).toBe("failed")
		expect(screenFailureOf({ name: "AbortError", message: "" })).toBe("failed")
		expect(screenFailureOf({ name: "NotFoundError", message: "" })).toBe("missing")
	})
})

describe("joinFailureOf", () => {
	test("a refused mic, a missing one, and anything else", () => {
		expect(joinFailureOf({ name: "NotAllowedError", message: "" })).toBe("micBlocked")
		expect(joinFailureOf({ name: "Error", message: "Permission denied" })).toBe("micBlocked")
		expect(joinFailureOf({ name: "NotFoundError", message: "" })).toBe("micMissing")
		expect(joinFailureOf({ name: "Error", message: "Requested device not found" })).toBe("micMissing")
		expect(
			joinFailureOf({ name: "ConnectionError", message: "could not establish signal connection" }),
		).toBe("failed")
	})
})
