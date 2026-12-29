import { Component } from "@effect/ui"
import { Locator, Scene, Story } from "@effect/ui/testing"
import { HazelApiClient, HazelRpc } from "@hazel/client-data"
import { UnauthorizedError } from "@hazel/domain/errors"
import { Effect, Layer } from "effect"
import { BotId, UserId } from "@hazel/schema"
import { TextField } from "@hazel/ui/vocabulary/index"
import { describe, expect, test } from "vitest"
import { BROWSER_NOT_OPENED, CONTINUE_IN_BROWSER } from "../../../../app/provider-page"
import { Leave, Navigate, ShowToast } from "../../../../app/requests"
import { adaId, button, byProp, orgId, session } from "../../../integrations/test-support"
import {
	ConnectApiKey,
	Disconnect,
	GetOAuthUrl,
	GetT3CodeLink,
	IntegrationMessage as M,
	IntegrationPageNoDeps,
	OpenProviderPage,
	restoreIntegration,
	StartT3CodeConnect,
	UninstallMaple,
	UpdateT3CodeSharing,
} from "./IntegrationPage"
import type { T3CodeLink } from "./logic"
import { showPlainToast } from "../../../../lib/toast"
import { errorToast } from "../../../../modals/feedback"

/** An integration's page (`/:org/settings/integrations/:id`): its connection, Maple's bot, T3 Code's link. */

const NOW = Date.parse("2026-11-28T12:00:00.000Z")
const props = (
	integrationId: string,
	connectionStatus: string | null = null,
	errorCode: string | null = null,
) => ({
	integrationId,
	connectionStatus,
	errorCode,
	session,
	nowMs: NOW,
})
const connected = {
	provider: "linear",
	isActive: true,
	externalAccountName: "Hazel Labs",
	hasInstallationId: false,
}

const link: T3CodeLink = {
	environmentLabel: "Ada's MacBook",
	environmentUrl: "https://ada.t3.chat/mcp",
	status: "active",
	expiresAtMs: NOW + 20 * 86_400_000,
	connectedAtMs: NOW - 86_400_000,
	sharing: { mode: "private", userIds: [] },
}

describe("integration page", () => {
	test("back from the provider's OAuth: says it connected and cleans the URL", () => {
		Scene.start(IntegrationPageNoDeps, props("linear", "success"))
			.subscription(
				`oauthCallback:"success",null`,
				M.ReturnedFromOAuth({ status: "success", errorCode: null }),
			)
			.expectExact(
				Navigate.make({
					href: "/hazel/settings/integrations/linear",
					replace: true,
					toast: {
						intent: "success",
						title: "Connected to Linear",
						description: "Your account has been successfully connected.",
					},
				}),
			)
			.resolve(Navigate, Component.noop)
			.expect(byProp("progress", "label", "Verifying connection..."))
			.toExist()
	})

	test("a refused OAuth says why", () => {
		Scene.start(IntegrationPageNoDeps, props("linear", "error", "denied"))
			.subscription(
				`oauthCallback:"error","denied"`,
				M.ReturnedFromOAuth({ status: "error", errorCode: "denied" }),
			)
			.expectExact(
				Navigate.make({
					href: "/hazel/settings/integrations/linear",
					replace: true,
					toast: {
						intent: "error",
						title: "Failed to connect to Linear",
						description: "The sign-in was cancelled. Please try again.",
					},
				}),
			)
			.resolve(Navigate, Component.noop)
	})

	test("a later callback on the open page (only its query changed) is handled too", () => {
		Scene.start(IntegrationPageNoDeps, props("linear"))
			.expectNone()
			.props(props("linear", "success"))
			.subscription(
				`oauthCallback:"success",null`,
				M.ReturnedFromOAuth({ status: "success", errorCode: null }),
			)
			.expectExact(Navigate)
			.resolve(Navigate, Component.noop)
			.expect(byProp("progress", "label", "Verifying connection..."))
			.toExist()
	})

	test("history never keeps the typed API token", () => {
		const model = Effect.runSync(
			Effect.scoped(Effect.map(Story.make(IntegrationPageNoDeps, props("craft")), (s) => s.model)),
		)
		const typed = {
			...model,
			apiToken: { value: TextField.set(TextField.empty, "secret"), touched: true },
		}
		expect(restoreIntegration(typed).apiToken.value.text).toBe("")
	})

	test("connects through the provider's consent page", () => {
		Scene.start(IntegrationPageNoDeps, props("linear"))
			.subscription(`connection:"${orgId}","linear"`, M.UpdatedConnection({ connection: null }))
			.fire(button("Connect with Linear"), "press")
			.expectExact(GetOAuthUrl.make({ orgId, provider: "linear" }))
			.resolve(GetOAuthUrl, M.SucceededGetOAuthUrl({ authorizationUrl: "https://linear.app/oauth" }))
			.expectExact(OpenProviderPage.make({ href: "https://linear.app/oauth" }))
			.resolve(OpenProviderPage, M.OpenedProviderPage({ opened: "Here" }))
			// The page is leaving: its button waits until it has.
			.expect(button("Connecting..."))
			.toExist()
	})

	test.each([
		["linear", null, "Connect with Linear", "Disconnect"],
		[
			"github",
			{ ...connected, provider: "github", hasInstallationId: true },
			"Configure on GitHub",
			null,
		],
	] as const)(
		"with the consent page in the browser, the page stays and follows: %s",
		(id, before, press, after) => {
			const s = Scene.start(IntegrationPageNoDeps, props(id))
				.subscription(`connection:"${orgId}","${id}"`, M.UpdatedConnection({ connection: before }))
				.fire(button(press), "press")
				.resolve(
					GetOAuthUrl,
					M.SucceededGetOAuthUrl({ authorizationUrl: "https://provider.test/oauth" }),
				)
				.expectExact(OpenProviderPage.make({ href: "https://provider.test/oauth" }))
				.resolve(OpenProviderPage, M.OpenedProviderPage({ opened: "Browser" }))
				.expectExact(
					showPlainToast("info", CONTINUE_IN_BROWSER.title, CONTINUE_IN_BROWSER.description),
				)
				.resolve(ShowToast, Component.noop)
				.expectNone()
			s.expect(button(press)).toExist()
			s.expect(button("Connecting...")).toBeAbsent()
			// Connected in the browser: the synced row says so.
			s.subscription(
				`connection:"${orgId}","${id}"`,
				M.UpdatedConnection({
					connection: {
						...connected,
						provider: id,
						externalAccountName: "Hazel Two",
						hasInstallationId: id === "github",
					},
				}),
			)
			expect(Locator.textOf(s.root)).toContain("Hazel Two")
			if (after !== null) s.expect(button(after)).toExist()
		},
	)

	test("a browser that did not open says so, and the button can be pressed again", () => {
		Scene.start(IntegrationPageNoDeps, props("linear"))
			.subscription(`connection:"${orgId}","linear"`, M.UpdatedConnection({ connection: null }))
			.fire(button("Connect with Linear"), "press")
			.resolve(GetOAuthUrl, M.SucceededGetOAuthUrl({ authorizationUrl: "https://linear.app/oauth" }))
			.resolve(OpenProviderPage, M.OpenedProviderPage({ opened: "Failed" }))
			.expectExact(ShowToast.make({ toast: errorToast(BROWSER_NOT_OPENED) }))
			.resolve(ShowToast, Component.noop)
			.expect(button("Connect with Linear"))
			.toExist()
	})

	test("disconnecting the workspace asks first", () => {
		const s = Scene.start(IntegrationPageNoDeps, props("linear"))
			.subscription(`connection:"${orgId}","linear"`, M.UpdatedConnection({ connection: connected }))
			.fire(button("Disconnect"), "press")
		expect(Locator.textOf(s.root)).toContain("Disconnect Linear from this workspace?")
		s.fire(button("Disconnect Linear"), "press")
			.expectExact(Disconnect.make({ orgId, provider: "linear" }))
			.resolve(Disconnect, M.SucceededDisconnect())
	})

	test.each(["linear", "craft", "github"])("a member sees the workspace's connection only: %s", (id) => {
		const member = session.member && { ...session.member, role: "member" as const }
		const s = Scene.start(IntegrationPageNoDeps, { ...props(id), session: { ...session, member } })
			.subscription(`connection:"${orgId}","${id}"`, M.UpdatedConnection({ connection: null }))
			.expect(
				byProp(
					"emptyState",
					"description",
					"Only admins and owners can connect it for this workspace.",
				),
			)
			.toExist()
		expect(Locator.all(s.root, Locator.tag("ts:button"))).toEqual([])
		s.subscription(
			`connection:"${orgId}","${id}"`,
			M.UpdatedConnection({ connection: { ...connected, provider: id, hasInstallationId: true } }),
		)
		expect(Locator.textOf(s.root)).toContain("Hazel Labs")
		expect(Locator.all(s.root, Locator.tag("ts:button"))).toEqual([])
	})

	/** The session of someone with this role; none while their row in the organization loads. */
	const as = (role: "admin" | "member" | null) => ({
		...session,
		member: role === null ? null : session.member && { ...session.member, role },
	})
	const buttonsOf = (s: { readonly root: Locator.Node }) => Locator.all(s.root, Locator.tag("ts:button"))
	const mapleId = BotId.make("ca08852a-fb2e-4df9-8602-519e7ec3b9bf")
	const installed = M.UpdatedMapleInstall({ install: { botId: mapleId, region: "us", botIds: [mapleId] } })
	const loading = byProp("progress", "label", "Loading...")
	const openAs = (id: string, role: "admin" | "member" | null, connection: typeof connected | null) => {
		const s = Scene.start(IntegrationPageNoDeps, { ...props(id), session: as(role) })
		return id === "maple"
			? s.subscription(`mapleBot:"${orgId}"`, installed)
			: s.subscription(`connection:"${orgId}","${id}"`, M.UpdatedConnection({ connection }))
	}

	test.each([
		["linear", null],
		["linear", connected],
		["craft", null],
		["craft", { ...connected, provider: "craft" }],
		["maple", null],
	] as const)("says it is loading, without buttons, until the role is known: %s %o", (id, connection) => {
		const s = openAs(id, null, connection)
		s.expect(loading).toExist()
		expect(buttonsOf(s)).toEqual([])
		expect(Locator.textOf(s.root)).not.toContain("Only admins and owners")
		s.props({ ...props(id), session: as("admin") })
		s.expect(loading).toBeAbsent()
		expect(buttonsOf(s)).toHaveLength(1)
	})

	test("an admin manages the connections as an owner does", () => {
		openAs("linear", "admin", null)
			.fire(button("Connect with Linear"), "press")
			.expectExact(GetOAuthUrl.make({ orgId, provider: "linear" }))
			.resolve(GetOAuthUrl, M.FailedGetOAuthUrl({ reason: "NotPermitted" }))
		openAs("linear", "admin", connected).expect(button("Disconnect")).toExist()
		openAs("craft", "admin", null).expect(button("Connect")).toExist()
		openAs("maple", "admin", null).expect(button("Remove from workspace")).toExist()
	})

	test("Maple's open removal question closes for someone who is no longer an admin", () => {
		const s = openAs("maple", "admin", null).fire(button("Remove from workspace"), "press")
		s.expect(button("Remove Maple")).toExist()
		s.props({ ...props("maple"), session: as("member") })
		expect(buttonsOf(s)).toEqual([])
		expect(Locator.textOf(s.root)).not.toContain("Remove Maple from this workspace?")
	})

	test("a member sees that Maple is installed, not its removal", () => {
		const botId = BotId.make("ca08852a-fb2e-4df9-8602-519e7ec3b9bf")
		const member = session.member && { ...session.member, role: "member" as const }
		const s = Scene.start(IntegrationPageNoDeps, {
			...props("maple"),
			session: { ...session, member },
		}).subscription(
			`mapleBot:"${orgId}"`,
			M.UpdatedMapleInstall({ install: { botId, region: "us", botIds: [botId] } }),
		)
		s.expect(
			byProp(
				"banner",
				"description",
				"Maple is installed in this workspace. Mention @Maple in any channel and it answers in a thread.",
			),
		).toExist()
		expect(Locator.all(s.root, Locator.tag("ts:button"))).toEqual([])
	})

	test("a refusal says that only admins and owners can", async () => {
		const refused = () => Effect.fail(new UnauthorizedError({ message: "no", detail: "not_allowed" }))
		// SAFETY: the commands only call these clients' methods, and each one is refused.
		const rpc = refused as unknown as HazelRpc["Service"]
		const integrations = { getOAuthUrl: refused, disconnect: refused, connectApiKey: refused }
		// SAFETY: as above.
		const api = { integrations } as unknown as HazelApiClient["Service"]
		const clients = Layer.mergeAll(Layer.succeed(HazelRpc, rpc), Layer.succeed(HazelApiClient, api))
		const target = { orgId, provider: "linear" as const }
		const answers = await Effect.runPromise(
			Effect.all([
				GetOAuthUrl.make(target).effect,
				Disconnect.make(target).effect,
				ConnectApiKey.make({ ...target, token: "tok", baseUrl: "https://craft.do/api" }).effect,
				UninstallMaple.make({ botIds: [BotId.make(crypto.randomUUID())], organizationId: orgId })
					.effect,
			]).pipe(
				Effect.provide(
					Layer.mergeAll(
						GetOAuthUrl.layer,
						Disconnect.layer,
						ConnectApiKey.layer,
						UninstallMaple.layer,
					).pipe(Layer.provide(clients)),
				),
			),
		)
		expect(answers).toEqual([
			M.FailedGetOAuthUrl({ reason: "NotPermitted" }),
			M.FailedDisconnect({ reason: "NotPermitted" }),
			M.FailedConnectApiKey({ reason: "NotPermitted" }),
			M.FailedUninstallMaple({ reason: "NotPermitted" }),
		])
		Scene.start(IntegrationPageNoDeps, props("linear"))
			.subscription(`connection:"${orgId}","linear"`, M.UpdatedConnection({ connection: null }))
			.fire(button("Connect with Linear"), "press")
			.resolve(GetOAuthUrl, M.FailedGetOAuthUrl({ reason: "NotPermitted" }))
			.expectExact(
				showPlainToast(
					"error",
					"You can't change this",
					"Only admins and owners can manage this workspace's integrations.",
				),
			)
	})

	test("an API key connection checks its fields before sending", () => {
		const s = Scene.start(IntegrationPageNoDeps, props("craft"))
			.subscription(`connection:"${orgId}","craft"`, M.UpdatedConnection({ connection: null }))
			.fire(button("Connect"), "press")
		expect(s.get(byProp("textField", "label", "Bearer token")).props?.["error"]).toBe(
			"Bearer token is required",
		)
		s.fire(byProp("textField", "label", "Bearer token"), "change", {
			value: "tok",
			rev: 1,
			edit: 0,
		}).fire(byProp("textField", "label", "Base URL"), "change", { value: "craft.do", rev: 1, edit: 0 })
		expect(s.get(byProp("textField", "label", "Base URL")).props?.["error"]).toBe(
			"Enter a full URL starting with https://",
		)
		s.fire(byProp("textField", "label", "Base URL"), "change", {
			value: " https://craft.do/api ",
			rev: 2,
			edit: 0,
		})
			.fire(button("Connect"), "press")
			.expectExact(
				ConnectApiKey.make({
					orgId,
					provider: "craft",
					token: "tok",
					baseUrl: "https://craft.do/api",
				}),
			)
			.resolve(ConnectApiKey, M.SucceededConnectApiKey({ externalAccountName: "Notes" }))
			.expectExact(showPlainToast("success", "Connected to Craft", "Connected as Notes."))
	})

	test("removes Maple from the workspace after confirming", () => {
		const botId = BotId.make("ca08852a-fb2e-4df9-8602-519e7ec3b9bf")
		const s = Scene.start(IntegrationPageNoDeps, props("maple"))
			.subscription(
				`mapleBot:"${orgId}"`,
				M.UpdatedMapleInstall({ install: { botId, region: "us", botIds: [botId] } }),
			)
			.fire(button("Remove from workspace"), "press")
			.fire(button("Remove Maple"), "press")
			.expectExact(UninstallMaple.make({ botIds: [botId], organizationId: orgId }))
			.resolve(UninstallMaple, M.SucceededUninstallMaple({ botIds: [botId], organizationId: orgId }))
			.expectExact(showPlainToast("success", "Maple removed from this workspace"))
		s.expect(byProp("link", "label", "Connect in Maple")).toExist()
	})

	test("links a T3 Code environment: the address is required, the server's refusal shows under it", () => {
		const s = Scene.start(IntegrationPageNoDeps, props("t3code"))
			.subscription(`t3CodeLink:"${orgId}","${adaId}"`, M.ChangedT3CodeRow())
			.expectExact(GetT3CodeLink.make({ orgId }))
			.resolve(GetT3CodeLink, M.SucceededGetT3CodeLink({ link: null }))
			.fire(button("Connect"), "press")
		expect(s.get(byProp("textField", "label", "Environment address")).props?.["error"]).toBe(
			"Environment address is required",
		)
		s.fire(byProp("textField", "label", "Environment address"), "change", {
			value: "https://ada.t3.chat/mcp",
			rev: 1,
			edit: 0,
		})
			.fire(button("Connect"), "press")
			.expectExact(StartT3CodeConnect.make({ orgId, environmentUrl: "https://ada.t3.chat/mcp" }))
			.resolve(
				StartT3CodeConnect,
				M.RejectedT3CodeEnvironment({ message: "Not a T3 Code environment" }),
			)
		expect(s.get(byProp("textField", "label", "Environment address")).props?.["error"]).toBe(
			"Not a T3 Code environment",
		)
	})

	test("T3 Code's sign-in takes the app's place", () => {
		Scene.start(IntegrationPageNoDeps, props("t3code"))
			.subscription(`t3CodeLink:"${orgId}","${adaId}"`, M.ChangedT3CodeRow())
			.resolve(GetT3CodeLink, M.SucceededGetT3CodeLink({ link: { ...link, status: "expired" } }))
			.fire(button("Reconnect"), "press")
			.resolve(
				StartT3CodeConnect,
				M.SucceededGetOAuthUrl({ authorizationUrl: "https://ada.t3.chat/authorize" }),
			)
			.expectExact(Leave.make({ href: "https://ada.t3.chat/authorize" }))
			.resolve(Leave, Component.noop)
	})

	test("shares the environment with picked members, keeping the pick while it saves", () => {
		const grace = UserId.make("00000001-0000-4000-8000-000000000002")
		const s = Scene.start(IntegrationPageNoDeps, props("t3code"))
			.subscription(`t3CodeLink:"${orgId}","${adaId}"`, M.ChangedT3CodeRow())
			.resolve(GetT3CodeLink, M.SucceededGetT3CodeLink({ link }))
			.subscription(
				`t3CodeMembers:"${orgId}","${adaId}"`,
				M.UpdatedT3CodeMembers({
					members: [
						{ userId: grace, name: "Grace Hopper", email: "grace@hazel.test", avatarUrl: null },
					],
				}),
			)
			.fire(byProp("choiceGroup", "label", "Who can drive your environment"), "change", {
				selected: ["members"],
			})
			.expectExact(
				UpdateT3CodeSharing.make({ orgId, requestId: 1, sharing: { mode: "members", userIds: [] } }),
			)
			.resolve(
				UpdateT3CodeSharing,
				M.SucceededUpdateSharing({
					requestId: 1,
					link: { ...link, sharing: { mode: "members", userIds: [] } },
				}),
			)
			.fire(byProp("toggle", "label", "Grace Hopper"), "change", { checked: true })
			.expectExact(
				UpdateT3CodeSharing.make({
					orgId,
					requestId: 2,
					sharing: { mode: "members", userIds: [grace] },
				}),
			)
			// An answer older than the latest save is dropped.
			.resolve(
				UpdateT3CodeSharing,
				M.SucceededUpdateSharing({
					requestId: 1,
					link: { ...link, sharing: { mode: "members", userIds: [] } },
				}),
			)
		expect(s.get(byProp("toggle", "label", "Grace Hopper")).props?.["checked"]).toBe(true)
	})
})
