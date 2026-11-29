// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Component } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import { describe, expect, test } from "vitest"
import { Navigate } from "../../../app/requests"
import type { Membership } from "../../domain/OnboardingFlow"
import { ChatMigration, ChatMigrationEvents } from "../../../chat/migration/ChatMigration"
import { ChoiceForm } from "../../steps/ChoiceStep"
import { InviteForm } from "../../steps/InviteStep"
import { OnboardingStepEvents } from "../../steps/OnboardingStep"
import { ProfileForm } from "../../steps/ProfileStep"
import { ThemeForm } from "../../steps/ThemeStep"
import { TimezoneForm } from "../../steps/TimezoneStep"
import { WorkspaceForm } from "../../steps/WorkspaceStep"
import { CreateWorkspaceEvents } from "../../../org/components/CreateWorkspace"
import { ada, byProp, button, invitedTo, ownerOf, signedIn, theme } from "../../testing/locators"
import {
	OnboardingMessage,
	OnboardingPageNoDeps,
	ReadBrowserTimezone,
	ReadOnboardingAnswers,
	StoreOnboardingAnswers,
	SuggestWorkspace,
} from "./OnboardingPage"

/** The flow shell: it picks the flow, draws the step, keeps the URL and the answers. */

const props = (urlStep: string | null, session = signedIn) => ({
	session,
	urlStep,
	orgId: null,
	theme,
	nowMs: Date.UTC(2026, 10, 26, 15),
	shareHost: "hazel.sh",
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
const stepper = byProp("stepper", "key", "progress")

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
			.expect(button("Get started"))
			.toExist()
	})

	test("an invited user continues from welcome to profile, and the URL follows", () => {
		start()
			.subscription(membershipKey, membership(invitedTo))
			.expect(heading("Welcome to Hazel Labs"))
			.toExist()
			.fire(button("Get started"), "press")
			.expectExact(Navigate.make({ href: "/onboarding?step=profileInfo", replace: true }))
			.resolve(Navigate, Component.noop)
			.expect(button("Get started"))
			.toBeAbsent()
	})

	test("the stepper counts the steps that ask something, and the welcome says how many", () => {
		const s = start().subscription(membershipKey, membership(invitedTo))
		expect(s.get(stepper).props).toMatchObject({ steps: 4, label: "4 short steps" })
		expect(s.get(stepper).props?.["current"] ?? 0).toBe(0)
		const profile = start("profileInfo").subscription(membershipKey, membership(null))
		expect(profile.get(stepper).props).toMatchObject({ steps: 8, current: 1, label: "Step 1 of 8" })
		const owner = start("useCases").subscription(membershipKey, membership(ownerOf))
		expect(owner.get(stepper).props).toMatchObject({ steps: 7, current: 2, label: "Step 2 of 7" })
	})

	test("the welcome names what the flow asks: a creator's team size too", () => {
		const asked = byProp("item", "title", "Introduce yourself")
		const invited = start().subscription(membershipKey, membership(invitedTo))
		expect(invited.get(asked).props?.["subtitle"]).toBe("Your name and what you do")
		const creator = start().subscription(membershipKey, membership(null))
		expect(creator.get(asked).props?.["subtitle"]).toBe("Your name, your team's size and what you do")
	})

	test("an invited user's profile goes on to their role", () => {
		start("profileInfo")
			.subscription(membershipKey, membership(invitedTo))
			.childEmit(ProfileForm, "profile", OnboardingStepEvents.Continued({ patch: {} }))
			.expectExact(Navigate.make({ href: "/onboarding?step=role", replace: true }))
			.resolve(Navigate, Component.noop)
	})

	test("a user with no workspace makes it in the flow, and the flow moves on with it", () => {
		const acme = {
			organizationId: invitedTo.organizationId,
			name: "Acme",
			slug: "acme",
			logoUrl: null,
		}
		const s = start("profileInfo")
			.subscription(membershipKey, membership(null))
			// As the flow starts, the company at their email's domain is looked up (none here).
			.expectExact(SuggestWorkspace.make({}))
			.resolve(SuggestWorkspace, OnboardingMessage.SuggestedWorkspace({ suggestion: null }))
			.childEmit(ProfileForm, "profile", OnboardingStepEvents.Continued({ patch: {} }))
			.expectExact(Navigate.make({ href: "/onboarding?step=workspace", replace: true }))
			.resolve(Navigate, Component.noop)
			.childEmit(WorkspaceForm, "workspace", CreateWorkspaceEvents.Created({ workspace: acme }))
			.expectExact(Navigate.make({ href: "/onboarding?step=useCases", replace: true }))
			.resolve(Navigate, Component.noop)
			// The membership query still says none: the workspace just made stays the flow's.
			.subscription(membershipKey, membership(null))
			.childEmit(
				ChoiceForm,
				"teamSize",
				OnboardingStepEvents.Continued({ patch: { useCases: ["small"] } }),
			)
			.expectExact(Navigate.make({ href: "/onboarding?step=role", replace: true }))
			.resolve(Navigate, Component.noop)
			.childEmit(ChoiceForm, "role", OnboardingStepEvents.RequestedBack())
			.resolve(Navigate, Component.noop)
			.childEmit(ChoiceForm, "teamSize", OnboardingStepEvents.RequestedBack())
			.expectExact(Navigate.make({ href: "/onboarding?step=workspace", replace: true }))
			.resolve(Navigate, Component.noop)
		// Back on the step, it shows what was made: a workspace is created once.
		s.expect(heading("Your workspace is ready")).toExist()
		expect(s.get(byProp("item", "title", "Acme")).props).toMatchObject({ subtitle: "hazel.sh/acme" })
	})

	test("a user with no workspace has the company at their email's domain looked up as the flow starts", () => {
		start("workspace")
			.subscription(membershipKey, membership(null))
			.expectExact(SuggestWorkspace.make({}))
			.resolve(
				SuggestWorkspace,
				OnboardingMessage.SuggestedWorkspace({
					suggestion: {
						domain: "northwind.dev",
						name: "Northwind Labs",
						logoUrl: null,
						employeeRange: "11-50",
					},
				}),
			)
			.expectNone()
	})

	test("an invited user, or one who owns a workspace, is not looked up", () => {
		start().subscription(membershipKey, membership(invitedTo)).expectNone()
		start().subscription(membershipKey, membership(ownerOf)).expectNone()
	})

	test("a user who owns a workspace gets the creator flow without the workspace step", () => {
		start("profileInfo")
			.subscription(membershipKey, membership(ownerOf))
			.childEmit(ProfileForm, "profile", OnboardingStepEvents.Continued({ patch: {} }))
			.expectExact(Navigate.make({ href: "/onboarding?step=useCases", replace: true }))
			.resolve(Navigate, Component.noop)
	})

	test("Back from the profile returns to welcome", () => {
		start("profileInfo")
			.subscription(membershipKey, membership(invitedTo))
			.childEmit(ProfileForm, "profile", OnboardingStepEvents.RequestedBack())
			.expectExact(Navigate.make({ href: "/onboarding?step=welcome", replace: true }))
			.resolve(Navigate, Component.noop)
			.expect(button("Get started"))
			.toExist()
	})

	test("the browser's back and forward move the flow through the URL", () => {
		start("themeSelection")
			.subscription(membershipKey, membership(invitedTo))
			.expect(button("Get started"))
			.toBeAbsent()
			.props((props) => ({ ...props, urlStep: "profileInfo" }))
			.subscription('urlStep:"profileInfo"', OnboardingMessage.ChangedUrlStep({ step: "profileInfo" }))
			.expectNone()
	})

	test("a step outside the user's flow starts on welcome", () => {
		start("useCases")
			.subscription(membershipKey, membership(invitedTo))
			.expect(button("Get started"))
			.toExist()
		// The workspace step is only for a user who has none.
		start("workspace")
			.subscription(membershipKey, membership(ownerOf))
			.expect(button("Get started"))
			.toExist()
	})

	test("each step's answers go with the flow to the next, and the URL follows", () => {
		start("role")
			.subscription(membershipKey, membership(invitedTo))
			.childEmit(ChoiceForm, "role", OnboardingStepEvents.Continued({ patch: { role: "designer" } }))
			.expectExact(Navigate.make({ href: "/onboarding?step=timezoneSelection", replace: true }))
			.resolve(Navigate, Component.noop)
			.childEmit(
				TimezoneForm,
				"timezone",
				OnboardingStepEvents.Continued({ patch: { timezone: "Asia/Tokyo" } }),
			)
			.expectExact(Navigate.make({ href: "/onboarding?step=themeSelection", replace: true }))
			.resolve(Navigate, Component.noop)
			.childEmit(ThemeForm, "theme", OnboardingStepEvents.Continued({ patch: {} }))
			.expectExact(Navigate.make({ href: "/onboarding?step=finalization", replace: true }))
			.resolve(Navigate, Component.noop)
	})

	test("entering the import step keeps the answers for the provider's OAuth round trip", () => {
		start("useCases")
			.subscription(membershipKey, membership(ownerOf))
			.childEmit(
				ChoiceForm,
				"teamSize",
				OnboardingStepEvents.Continued({ patch: { useCases: ["small"] } }),
			)
			.expectExact(Navigate.make({ href: "/onboarding?step=role", replace: true }))
			.resolve(Navigate, Component.noop)
			.childEmit(ChoiceForm, "role", OnboardingStepEvents.Continued({ patch: { role: "pm" } }))
			.resolve(Navigate, Component.noop)
			.childEmit(
				TimezoneForm,
				"timezone",
				OnboardingStepEvents.Continued({ patch: { timezone: "Asia/Tokyo" } }),
			)
			.resolve(Navigate, Component.noop)
			.childEmit(ThemeForm, "theme", OnboardingStepEvents.Continued({ patch: {} }))
			.expectExact(
				StoreOnboardingAnswers.make({
					data: { timezone: "Asia/Tokyo", useCases: ["small"], role: "pm" },
				}),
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
			.subscription(membershipKey, membership(ownerOf))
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
