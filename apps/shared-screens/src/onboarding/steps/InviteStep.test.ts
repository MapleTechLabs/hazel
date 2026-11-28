// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Component } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import { OrganizationId } from "@hazel/schema"
import { describe, expect, test } from "vitest"
import { ShowToast } from "../../app/requests"
import { button } from "../testing/locators"
import { InviteFormMessage, InviteFormNoDeps, SendInvites } from "./InviteStep"
import { OnboardingStepEvents } from "./OnboardingStep"

/** The invite step: optional, checked before sending, its result a toast as the flow moves on. */

const org = OrganizationId.make("00000002-0000-4000-8000-000000000001")
const start = (organizationId: OrganizationId | null = org) =>
	Scene.start(InviteFormNoDeps, { organizationId })
/** Typing over a fresh field (no Model edit yet). */
const edit = (value: string, rev = 1) => ({ value, rev, edit: 0 })
const nth = (index: number): Locator.Locator => ({
	description: `address field ${index + 1}`,
	all: (root) => Locator.all(root, Locator.tag("hz:textField")).slice(index, index + 1),
})

describe("invite step", () => {
	test("with no address, Continue skips", () => {
		start()
			.expect(button("Skip for now →"))
			.toExist()
			.fire(button("Skip for now →"), "press")
			.emitted(OnboardingStepEvents.Continued({ patch: {} }))
	})

	test("a field that is not an address stops the send and says so until edited", () => {
		const s = start()
			.fire(nth(0), "change", edit("not-an-address"))
			.fire(button("Skip for now →"), "press")
			.expectNone()
		expect(s.get(nth(0)).props?.["error"]).toBe("Please enter a valid email address")
		s.fire(nth(0), "change", edit("ada@hazel.test", 2))
		expect(s.get(nth(0)).props?.["error"]).toBeUndefined()
	})

	test("sends the filled addresses as members, toasts the result and moves on", () => {
		start()
			.fire(nth(0), "change", edit(" ada@hazel.test "))
			.fire(button("Add another email"), "press")
			.fire(button("Send invites →"), "press")
			.expectExact(SendInvites.make({ organizationId: org, emails: ["ada@hazel.test"] }))
			.resolve(SendInvites, InviteFormMessage.SucceededSendInvites({ sent: 1, failed: 0 }))
			.expectExact(
				ShowToast.make({
					toast: { intent: "success", title: "Sent 1 invitation", description: null },
				}),
			)
			.emitted(OnboardingStepEvents.Continued({ patch: {} }))
			.resolve(ShowToast, Component.noop)
	})

	test("when every invitation fails, the step stays and says so", () => {
		start()
			.fire(nth(0), "change", edit("ada@hazel.test"))
			.fire(button("Send invites →"), "press")
			.resolve(SendInvites, InviteFormMessage.FailedSendInvites())
			.expectExact(
				ShowToast.make({
					toast: { intent: "error", title: "Failed to send invitations", description: null },
				}),
			)
	})

	test("at ten fields, Add is off and says why", () => {
		let s = start()
		for (let i = 1; i < 10; i++) s = s.fire(button("Add another email"), "press")
		expect(s.get(button("Add another email")).props?.["disabled"]).toBe(true)
		s.expect(Locator.text("Maximum of 10 invites at a time. You can invite more later.")).toExist()
	})
})
