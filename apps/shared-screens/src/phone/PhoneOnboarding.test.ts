// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Scene } from "@effect/ui/testing"
import { describe, test } from "vitest"
import { ada, byProp, signedIn, theme } from "../onboarding/testing/locators"
import { PhoneOnboarding, PhoneOnboardingMessage } from "./PhoneOnboarding"

/**
 * The phone before the account has a workspace: onboarding, or (once onboarded) creating one. A
 * Scene draws children as leaves, so the steps say which screen shows and that the spinner went.
 */

const onboarded = { ...signedIn, user: { ...ada, isOnboarded: true } }
const props = (session = signedIn) => ({ session, shareHost: "app.hazel.sh" })
const spinner = byProp("progress", "style", "spinner")
const createForm = byProp("screen", "title", "Create your workspace")
const workspacesKey = `workspaces:"${ada.id}"`

describe("PhoneOnboarding", () => {
	test("a new account gets the onboarding flow once the theme arrives", () => {
		Scene.start(PhoneOnboarding, props())
			.expect(spinner)
			.toExist()
			.subscription("theme", PhoneOnboardingMessage.ReceivedTheme({ theme }))
			.expect(spinner)
			.toBeAbsent()
			.expect(createForm)
			.toBeAbsent()
	})

	test("an onboarded account with no workspace gets the create-workspace form, not a dead end", () => {
		Scene.start(PhoneOnboarding, props(onboarded))
			.subscription("theme", PhoneOnboardingMessage.ReceivedTheme({ theme }))
			// Until the sync has said there is none, the account's workspaces may still be on their way.
			.expect(spinner)
			.toExist()
			.expect(createForm)
			.toBeAbsent()
			.subscription(workspacesKey, PhoneOnboardingMessage.UpdatedWorkspaces({ hasNoWorkspace: true }))
			.expect(createForm)
			.toExist()
			.expect(spinner)
			.toBeAbsent()
	})
})
