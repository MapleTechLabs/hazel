// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Component } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import { describe, test } from "vitest"
import { Navigate } from "../../../app/requests"
import type { Membership } from "../../domain/OnboardingFlow"
import { ChatMigration, ChatMigrationEvents } from "../../../chat/migration/ChatMigration"
import { ChoiceForm } from "../../steps/ChoiceStep"
import { InviteForm } from "../../steps/InviteStep"
import { OnboardingStepEvents } from "../../steps/OnboardingStep"
import { ProfileForm } from "../../steps/ProfileStep"
import { ThemeForm } from "../../steps/ThemeStep"
import { TimezoneForm } from "../../steps/TimezoneStep"
import { ada, byProp, button, invitedTo, signedIn, theme } from "../../testing/locators"
import {
	OnboardingMessage,
	OnboardingPageNoDeps,
	ReadBrowserTimezone,
	ReadOnboardingAnswers,
	StoreOnboardingAnswers,
} from "./OnboardingPage"

/** The flow shell: it picks the flow, draws the step, keeps the URL and the answers. */

const props = (urlStep: string | null, session = signedIn) => ({
	session,
	urlStep,
	orgId: null,
	theme,
	nowMs: Date.UTC(2026, 10, 26, 15),
})

const start = (urlStep: string | null = null, session = signedIn) =>
	Scene.start(OnboardingPageNoDeps, props(urlStep, session))
		.expectExact(ReadBrowserTimezone.make({}))
		.resolve(
			ReadBrowserTimezone,
			OnboardingMessage.CompletedReadBrowserTimezone({ browserTimezone: "Europe/London" }),
		)

const membership = (value: Membership | null) => OnboardingMessage.UpdatedMembership({ membership: value })
const membershipKey = `membership:"${ada.id}"`

const loading = byProp("progress", "label", "Loading...")
const heading = (text: string) => Locator.text(text)

describe("onboarding shell", () => {
	test("waits for the time zone and the membership before it picks a flow", () => {
		Scene.start(OnboardingPageNoDeps, props(null))
			.expect(loading)
			.toExist()
			.expectExact(ReadBrowserTimezone.make({}))
			.resolve(
				ReadBrowserTimezone,
				OnboardingMessage.CompletedReadBrowserTimezone({ browserTimezone: "Europe/London" }),
			)
			.expect(loading)
			.toExist()
			.subscription(membershipKey, membership(invitedTo))
			.expect(loading)
			.toBeAbsent()
			.expect(button("Get started →"))
			.toExist()
	})

	test("an invited user continues from welcome to profile, and the URL follows", () => {
		start()
			.subscription(membershipKey, membership(invitedTo))
			.expect(heading("Welcome to Hazel Labs!"))
			.toExist()
			.fire(button("Get started →"), "press")
			.expectExact(Navigate.make({ href: "/onboarding?step=profileInfo", replace: true }))
			.resolve(Navigate, Component.noop)
			.expect(button("Get started →"))
			.toBeAbsent()
	})

	test("the URL's step opens the flow there; the profile's Continue goes to the time zone", () => {
		start("profileInfo")
			.subscription(membershipKey, membership(null))
			.childEmit(ProfileForm, "profile", OnboardingStepEvents.Continued({ patch: {} }))
			.expectExact(Navigate.make({ href: "/onboarding?step=timezoneSelection", replace: true }))
			.resolve(Navigate, Component.noop)
	})

	test("Back from the profile returns to welcome", () => {
		start("profileInfo")
			.subscription(membershipKey, membership(invitedTo))
			.childEmit(ProfileForm, "profile", OnboardingStepEvents.RequestedBack())
			.expectExact(Navigate.make({ href: "/onboarding?step=welcome", replace: true }))
			.resolve(Navigate, Component.noop)
			.expect(button("Get started →"))
			.toExist()
	})

	test("the browser's back and forward move the flow through the URL", () => {
		start("themeSelection")
			.subscription(membershipKey, membership(invitedTo))
			.expect(button("Get started →"))
			.toBeAbsent()
			.props((props) => ({ ...props, urlStep: "profileInfo" }))
			.subscription('urlStep:"profileInfo"', OnboardingMessage.ChangedUrlStep({ step: "profileInfo" }))
			.expectNone()
	})

	test("a step outside the user's flow starts on welcome", () => {
		start("useCases")
			.subscription(membershipKey, membership(invitedTo))
			.expect(button("Get started →"))
			.toExist()
	})

	test("each step's answers go with the flow to the next, and the URL follows", () => {
		start("timezoneSelection")
			.subscription(membershipKey, membership(invitedTo))
			.childEmit(
				TimezoneForm,
				"timezone",
				OnboardingStepEvents.Continued({ patch: { timezone: "Asia/Tokyo" } }),
			)
			.expectExact(Navigate.make({ href: "/onboarding?step=themeSelection", replace: true }))
			.resolve(Navigate, Component.noop)
			.childEmit(ThemeForm, "theme", OnboardingStepEvents.Continued({ patch: {} }))
			.expectExact(Navigate.make({ href: "/onboarding?step=role", replace: true }))
			.resolve(Navigate, Component.noop)
			.childEmit(ChoiceForm, "role", OnboardingStepEvents.Continued({ patch: { role: "designer" } }))
			.expectExact(Navigate.make({ href: "/onboarding?step=finalization", replace: true }))
			.resolve(Navigate, Component.noop)
	})

	test("entering the import step keeps the answers for the provider's OAuth round trip", () => {
		start("useCases")
			.subscription(membershipKey, membership(null))
			.childEmit(
				ChoiceForm,
				"teamSize",
				OnboardingStepEvents.Continued({ patch: { useCases: ["small"] } }),
			)
			.expectExact(Navigate.make({ href: "/onboarding?step=role", replace: true }))
			.resolve(Navigate, Component.noop)
			.childEmit(ChoiceForm, "role", OnboardingStepEvents.Continued({ patch: { role: "pm" } }))
			.expectExact(
				StoreOnboardingAnswers.make({ data: { timezone: null, useCases: ["small"], role: "pm" } }),
				Navigate.make({ href: "/onboarding?step=import", replace: true }),
			)
	})

	test("back on the import step from OAuth, the answers come back before the flow starts", () => {
		const restored = { timezone: "Asia/Tokyo", useCases: ["small"], role: "pm" }
		Scene.start(OnboardingPageNoDeps, props("import"))
			.expectExact(ReadBrowserTimezone.make({}), ReadOnboardingAnswers.make({}))
			.resolve(ReadOnboardingAnswers, OnboardingMessage.RestoredAnswers({ data: restored }))
			.resolve(
				ReadBrowserTimezone,
				OnboardingMessage.CompletedReadBrowserTimezone({ browserTimezone: "Europe/London" }),
			)
			.subscription(membershipKey, membership(null))
			// Skipped on, then back: entering the import step again keeps the restored answers.
			.childEmit(ChatMigration, "import", ChatMigrationEvents.Skipped())
			.expectExact(Navigate.make({ href: "/onboarding?step=teamInvitation", replace: true }))
			.resolve(Navigate, Component.noop)
			.childEmit(InviteForm, "invite", OnboardingStepEvents.RequestedBack())
			.expectExact(
				StoreOnboardingAnswers.make({ data: restored }),
				Navigate.make({ href: "/onboarding?step=import", replace: true }),
			)
	})

	test("an onboarded user is sent to the app", () => {
		start(null, { ...signedIn, user: { ...ada, isOnboarded: true } })
			.subscription("onboarded", OnboardingMessage.FoundOnboardedUser())
			.expectExact(Navigate.make({ href: "/", replace: false }))
			.resolve(Navigate, Component.noop)
	})
})
