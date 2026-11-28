// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Component } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import { describe, expect, test } from "vitest"
import { ShowToast } from "../../app/requests"
import { button, signedIn } from "../testing/locators"
import { OnboardingStepEvents } from "./OnboardingStep"
import { TimezoneFormMessage, TimezoneFormNoDeps, UpdateTimezone } from "./TimezoneStep"

/** The time zone step: the browser's zone to start, a pick from the cities or the ribbon, saved. */

const NOW = Date.UTC(2026, 10, 26, 15)
const start = (initial: string | null = null) =>
	Scene.start(TimezoneFormNoDeps, {
		session: signedIn,
		browserTimezone: "America/Phoenix",
		initial,
		nowMs: NOW,
	})

/** An extension by a prop only it has (an extension's props travel as `args`). */
const extensionWith = (prop: string): Locator.Locator => ({
	description: `<hz:ext with ${prop}>`,
	all: (root) =>
		Locator.all(root, Locator.tag("hz:ext")).filter((node) => {
			const args = node.props?.["args"]
			return typeof args === "object" && args !== null && prop in args
		}),
})
const cities = extensionWith("cities")
const globe = extensionWith("activeOffset")

interface CitiesArgs {
	readonly selected: string
	readonly cities: ReadonlyArray<{ readonly timezone: string }>
}

describe("time zone step", () => {
	test("starts on the browser's zone, which leads the cities, and saves the pick", () => {
		const s = start()
		const args = s.get(cities).props?.["args"] as CitiesArgs
		expect(args.selected).toBe("America/Phoenix")
		expect(args.cities[0]?.timezone).toBe("America/Phoenix")
		s.fire(cities, "pick", { timezone: "Asia/Tokyo" })
			.fire(button("Continue →"), "press")
			.expectExact(UpdateTimezone.make({ userId: signedIn.user!.id, timezone: "Asia/Tokyo" }))
			.resolve(UpdateTimezone, TimezoneFormMessage.SucceededUpdateTimezone({ timezone: "Asia/Tokyo" }))
			.emitted(OnboardingStepEvents.Continued({ patch: { timezone: "Asia/Tokyo" } }))
	})

	test("the ribbon picks the first city at its offset; Detect goes back to the browser's", () => {
		const s = start("Europe/London").fire(globe, "pickOffset", { offset: 9 })
		expect((s.get(cities).props?.["args"] as CitiesArgs).selected).toBe("Asia/Tokyo")
		s.fire(button("Detect my time zone"), "press").expect(button("Detected: Phoenix")).toExist()
	})

	test("a failed save says why and lets the user try again", () => {
		const s = start()
			.fire(button("Continue →"), "press")
			.resolve(UpdateTimezone, TimezoneFormMessage.FailedUpdateTimezone({ reason: "UserNotFound" }))
			.expectExact(
				ShowToast.make({
					toast: {
						intent: "error",
						title: "User not found",
						description: "Your account could not be found. Please try signing in again.",
					},
				}),
			)
			.resolve(ShowToast, Component.noop)
		expect(s.get(button("Continue →")).props?.["loading"]).toBeUndefined()
	})
})
