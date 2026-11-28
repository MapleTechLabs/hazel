// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Locator, Scene } from "@effect/ui/testing"
import { describe, test } from "vitest"
import { Reload } from "../../app/requests"
import { button, byProp, invitedTo } from "../testing/locators"
import {
	ClearOnboardingAnswers,
	CompleteOnboarding,
	FinalizationMessage,
	FinalizationNoDeps,
	type FinalizationProps,
} from "./FinalizationStep"

/** The last step: finishes as it opens, then the app starts over at the workspace. */

const props: FinalizationProps = {
	member: { id: invitedTo.memberId, organizationId: invitedTo.organizationId },
	role: "designer",
	useCases: [],
	home: "/hazel",
}

describe("finalization step", () => {
	test("finishes as it opens, then starts the app over at the workspace and drops the kept answers", () => {
		Scene.start(FinalizationNoDeps, props)
			.expectExact(CompleteOnboarding.make(props))
			.expect(byProp("emptyState", "title", "Setting up your workspace..."))
			.toExist()
			.resolve(CompleteOnboarding, FinalizationMessage.SucceededCompleteOnboarding())
			.expectExact(Reload.make({ href: "/hazel" }), ClearOnboardingAnswers.make({}))
	})

	test("a failure says why, with no spinner, and Try again runs it again", () => {
		Scene.start(FinalizationNoDeps, props)
			.resolve(
				CompleteOnboarding,
				FinalizationMessage.FailedCompleteOnboarding({ reason: "Unexpected" }),
			)
			.expect(Locator.text("Couldn't finish setting up your workspace"))
			.toExist()
			.expect(Locator.text("Something went wrong. Please try again."))
			.toExist()
			.fire(button("Try again"), "press")
			.expectExact(CompleteOnboarding.make(props))
			.resolve(CompleteOnboarding, FinalizationMessage.SucceededCompleteOnboarding())
			.expectExact(Reload.make({ href: "/hazel" }), ClearOnboardingAnswers.make({}))
	})
})
