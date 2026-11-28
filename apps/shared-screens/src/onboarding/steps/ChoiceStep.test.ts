// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Scene } from "@effect/ui/testing"
import { describe, expect, test } from "vitest"
import { button, byProp } from "../testing/locators"
import { ChoiceForm } from "./ChoiceStep"
import { OnboardingStepEvents } from "./OnboardingStep"

/** The team size and role steps: one pick, required, handed to the shell as its answer. */

describe("choice steps", () => {
	test("Continue waits for a pick; the team size goes on as the use cases", () => {
		const s = Scene.start(ChoiceForm, { kind: "teamSize", initial: null })
		expect(s.get(button("Continue →")).props?.["disabled"]).toBe(true)
		s.fire(byProp("choiceGroup", "label", "Team size"), "change", { selected: ["small"] })
			.fire(button("Continue →"), "press")
			.emitted(OnboardingStepEvents.Continued({ patch: { useCases: ["small"] } }))
	})

	test("the role starts on the earlier answer and goes on as the role", () => {
		const s = Scene.start(ChoiceForm, { kind: "role", initial: "designer" })
		expect(s.get(byProp("choiceGroup", "label", "Role")).props?.["selected"]).toEqual(["designer"])
		s.fire(button("Continue →"), "press").emitted(
			OnboardingStepEvents.Continued({ patch: { role: "designer" } }),
		)
	})
})
