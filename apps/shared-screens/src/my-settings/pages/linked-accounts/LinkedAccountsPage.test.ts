import { Component } from "@effect/ui"
import { Scene } from "@effect/ui/testing"
import { describe, test } from "vitest"
import { BROWSER_NOT_OPENED, CONTINUE_IN_BROWSER } from "../../../app/provider-page"
import { Navigate, ShowToast } from "../../../app/requests"
import { showPlainToast } from "../../../lib/toast"
import { errorToast, successToast } from "../../../modals/feedback"
import { button, organizationId, session } from "../../../modals/test-support"
import {
	DisconnectAccount,
	GetOAuthUrl,
	LinkedAccountsMessage as M,
	OpenProviderPage,
	LinkedAccountsPageNoDeps,
	type OAuthCallback,
} from "./LinkedAccountsPage"

/** Linked accounts: OAuth away and back with a toast; unlinking asks first. */

const href = "/hazel/my-settings/linked-accounts"
const none: OAuthCallback = { connectionStatus: null, provider: null, errorCode: null }
const start = (callback: OAuthCallback = none) =>
	Scene.start(LinkedAccountsPageNoDeps, { session, callback, href })
const linked = M.UpdatedConnections({
	connections: { discord: { status: "active", externalAccountName: "ada#1" }, slack: null },
})

describe("linked accounts page", () => {
	test("the OAuth callback's result shows as a toast on the clean URL", () => {
		start({ connectionStatus: "success", provider: "slack", errorCode: null })
			.subscription(
				`oauthCallback:"success","slack",null`,
				M.ReturnedFromOAuth({ connectionStatus: "success", provider: "slack", errorCode: null }),
			)
			.expectExact(Navigate.make({ href, replace: true, toast: successToast("Slack account linked") }))
			.resolve(Navigate, Component.noop)
		start({ connectionStatus: "error", provider: "discord", errorCode: "invalid_state" })
			.subscription(
				`oauthCallback:"error","discord","invalid_state"`,
				M.ReturnedFromOAuth({
					connectionStatus: "error",
					provider: "discord",
					errorCode: "invalid_state",
				}),
			)
			.expectExact(
				Navigate.make({
					href,
					replace: true,
					toast: errorToast({
						title: "Failed to link Discord account",
						description: "The link request expired. Please try again.",
					}),
				}),
			)
			.resolve(Navigate, Component.noop)
		start({ connectionStatus: "success", provider: "teams", errorCode: null })
			.subscription(
				`oauthCallback:"success","teams",null`,
				M.ReturnedFromOAuth({ connectionStatus: "success", provider: "teams", errorCode: null }),
			)
			.expectNone()
	})

	test("a later callback on the open page (only its query changed) is answered too", () => {
		start()
			.expectNone()
			.props((props) => ({
				...props,
				callback: { connectionStatus: "success", provider: "discord", errorCode: null },
			}))
			.subscription(
				`oauthCallback:"success","discord",null`,
				M.ReturnedFromOAuth({ connectionStatus: "success", provider: "discord", errorCode: null }),
			)
			.expectExact(
				Navigate.make({ href, replace: true, toast: successToast("Discord account linked") }),
			)
			.resolve(Navigate, Component.noop)
	})

	test("Link leaves for the provider's OAuth page", () => {
		start()
			.fire(button("Link Slack"), "press")
			.expectExact(GetOAuthUrl.make({ orgId: organizationId, provider: "slack" }))
			.resolve(GetOAuthUrl, M.SucceededGetOAuthUrl({ url: "https://slack.com/oauth" }))
			.expectExact(OpenProviderPage.make({ href: "https://slack.com/oauth" }))
			.resolve(OpenProviderPage, M.OpenedProviderPage({ opened: "Here" }))
			.expect(button("Redirecting..."))
			.toExist()
	})

	test("with the OAuth page in the browser, the page stays and shows the account once linked", () => {
		start()
			.fire(button("Link Slack"), "press")
			.resolve(GetOAuthUrl, M.SucceededGetOAuthUrl({ url: "https://slack.com/oauth" }))
			.resolve(OpenProviderPage, M.OpenedProviderPage({ opened: "Browser" }))
			.expectExact(showPlainToast("info", CONTINUE_IN_BROWSER.title, CONTINUE_IN_BROWSER.description))
			.resolve(ShowToast, Component.noop)
			.expectNone()
			.expect(button("Link Slack"))
			.toExist()
			.subscription(
				`accountConnections:${JSON.stringify(organizationId)},${JSON.stringify(session.user?.id)}`,
				M.UpdatedConnections({
					connections: { discord: null, slack: { status: "active", externalAccountName: "ada" } },
				}),
			)
			.expect(button("Link Slack"))
			.toBeAbsent()
	})

	test("a browser that did not open says so", () => {
		start()
			.fire(button("Link Slack"), "press")
			.resolve(GetOAuthUrl, M.SucceededGetOAuthUrl({ url: "https://slack.com/oauth" }))
			.resolve(OpenProviderPage, M.OpenedProviderPage({ opened: "Failed" }))
			.expectExact(ShowToast.make({ toast: errorToast(BROWSER_NOT_OPENED) }))
			.resolve(ShowToast, Component.noop)
			.expect(button("Link Slack"))
			.toExist()
	})

	test("Unlink asks first, then disconnects", () => {
		start()
			.subscription(
				`accountConnections:${JSON.stringify(organizationId)},${JSON.stringify(session.user?.id)}`,
				linked,
			)
			.fire(button("Unlink"), "press")
			.expectNone()
			.fire(button("Unlink Discord"), "press")
			.expectExact(DisconnectAccount.make({ orgId: organizationId, provider: "discord" }))
			.resolve(DisconnectAccount, M.SucceededDisconnect({ provider: "discord" }))
			.expectExact(ShowToast.make({ toast: successToast("Discord account unlinked") }))
			.resolve(ShowToast, Component.noop)
	})
})
