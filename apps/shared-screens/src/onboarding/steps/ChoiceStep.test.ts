// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Locator, Scene } from "@effect/ui/testing"
import { describe, expect, test } from "vitest"
import { button, byProp } from "../testing/locators"
import { ChoiceForm, teamSizeStart } from "./ChoiceStep"
import { OnboardingStepEvents } from "./OnboardingStep"

/** The team size and role steps: one pick, required, handed to the shell as its answer. */

describe("choice steps", () => {
	test("Continue waits for a pick; the team size goes on as the use cases", () => {
		const s = Scene.start(ChoiceForm, { kind: "teamSize", initial: null })
		expect(s.get(button("Continue")).props?.["disabled"]).toBe(true)
		s.fire(byProp("choiceGroup", "label", "Team size"), "change", { selected: ["small"] })
			.fire(button("Continue"), "press")
			.emitted(OnboardingStepEvents.Continued({ patch: { useCases: ["small"] } }))
	})

	test("the role starts on the earlier answer and goes on as the role", () => {
		const s = Scene.start(ChoiceForm, { kind: "role", initial: "designer" })
		expect(s.get(byProp("choiceGroup", "label", "Role")).props?.["selected"]).toEqual(["designer"])
		s.fire(button("Continue"), "press").emitted(
			OnboardingStepEvents.Continued({ patch: { role: "designer" } }),
		)
	})

	test("the team size starts on the company's headcount, says it is a guess, and an answer wins", () => {
		const northwind = { domain: "northwind.dev", employeeRange: "11-50" as const }
		expect(teamSizeStart(null, northwind)).toEqual({ initial: "medium", guessedFrom: "northwind.dev" })
		expect(teamSizeStart("solo", northwind)).toEqual({ initial: "solo", guessedFrom: null })
		expect(teamSizeStart(null, { ...northwind, employeeRange: null })).toEqual({
			initial: null,
			guessedFrom: null,
		})
		expect(teamSizeStart(null, null)).toEqual({ initial: null, guessedFrom: null })

		const guess = "We guessed from northwind.dev. Change it if it's off."
		const s = Scene.start(ChoiceForm, { kind: "teamSize", ...teamSizeStart(null, northwind) })
		expect(s.get(byProp("choiceGroup", "label", "Team size")).props?.["selected"]).toEqual(["medium"])
		s.expect(Locator.text(guess))
			.toExist()
			// Picking another size makes it the user's own answer.
			.fire(byProp("choiceGroup", "label", "Team size"), "change", { selected: ["small"] })
			.expect(Locator.text(guess))
			.toBeAbsent()
	})
})
