// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Scene } from "@effect/ui/testing"
import { OrganizationMemberId } from "@hazel/schema"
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
	member: {
		id: OrganizationMemberId.make("00000003-0000-4000-8000-000000000001"),
		organizationId: invitedTo.organizationId,
	},
	role: "designer",
	useCases: [],
	home: "/hazel",
	awaitsMember: false,
}

const { awaitsMember: _, ...completion } = props

describe("finalization step", () => {
	test("finishes as it opens, then starts the app over at the workspace and drops the kept answers", () => {
		Scene.start(FinalizationNoDeps, props)
			.expectExact(CompleteOnboarding.make(completion))
			.expect(byProp("emptyState", "title", "Setting up your workspace"))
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
			.expect(byProp("emptyState", "title", "We couldn't finish setting up"))
			.toExist()
			.expect(byProp("emptyState", "description", "Something went wrong. Please try again."))
			.toExist()
			.fire(button("Try again"), "press")
			.expectExact(CompleteOnboarding.make(completion))
			.resolve(CompleteOnboarding, FinalizationMessage.SucceededCompleteOnboarding())
			.expectExact(Reload.make({ href: "/hazel" }), ClearOnboardingAnswers.make({}))
	})

	test("a workspace made in the flow: finishing waits for its member, so the answers are saved on it", () => {
		Scene.start(FinalizationNoDeps, { ...props, member: null, awaitsMember: true })
			.expectNone()
			.expect(byProp("emptyState", "title", "Setting up your workspace"))
			.toExist()
			// The membership synced: the shell hands the member over, and the wait ends.
			.props(() => props)
			.subscription("memberWait:false", FinalizationMessage.EndedMemberWait())
			.expectExact(CompleteOnboarding.make(completion))
			.resolve(CompleteOnboarding, FinalizationMessage.SucceededCompleteOnboarding())
			.expectExact(Reload.make({ href: "/hazel" }), ClearOnboardingAnswers.make({}))
	})

	test("a member that never arrives does not keep the user out: the wait runs out and it finishes", () => {
		Scene.start(FinalizationNoDeps, { ...props, member: null, awaitsMember: true })
			.subscription("memberWait:true", FinalizationMessage.EndedMemberWait())
			.expectExact(CompleteOnboarding.make({ ...completion, member: null }))
			.resolve(CompleteOnboarding, FinalizationMessage.SucceededCompleteOnboarding())
			.expectExact(Reload.make({ href: "/hazel" }), ClearOnboardingAnswers.make({}))
	})
})
