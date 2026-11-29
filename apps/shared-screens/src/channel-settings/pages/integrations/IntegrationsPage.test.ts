// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Component } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import { ChannelWebhookId, RssSubscriptionId } from "@hazel/schema"
import { TextField } from "@hazel/ui/vocabulary/index"
import { describe, expect, test } from "vitest"
import { Navigate, ShowToast } from "../../../app/requests"
import { byProp, channelId, orgId, session } from "../../test-support"
import {
	ChannelIntegrationsMessage as M,
	ChannelIntegrationsPageNoDeps,
	ConnectProvider,
	CreateWebhook,
	ListGitHub,
	ListRss,
	ListWebhooks,
	ReadApiUrl,
	restoreChannelIntegrations,
	RunProviderAction,
	RunRowAction,
	WaitForConfirmReset,
	type Webhook,
} from "./IntegrationsPage"

/** Channel settings, Integrations (`/:org/channels/:channelId/settings/integrations`). */

const NOW = Date.parse("2026-11-28T12:00:00.000Z")
const API = "https://api.hazel.test"
const props = { channelId, session: session(), nowMs: NOW }
const button = (label: string) => byProp("button", "label", label)
const toast = (intent: "success" | "error", title: string, description: string | null = null) =>
	ShowToast.make({ toast: { intent, title, description } })

const webhook = (n: number, name: string, fields: Partial<Webhook> = {}): Webhook => ({
	id: ChannelWebhookId.make(`00000040-0000-4000-8000-00000000000${n}`),
	name,
	avatarUrl: null,
	tokenSuffix: `ab${n}`,
	isEnabled: true,
	lastUsedAtMs: null,
	...fields,
})
/** A row's menu, by the row's key. */
const menuOf = (rowId: string): Locator.Locator => ({
	description: `<hz:frame key=${rowId}> <hz:menu>`,
	all: (root) =>
		Locator.all(root, Locator.tag("hz:frame"))
			.filter((node) => node.props?.["key"] === rowId)
			.flatMap((node) => Locator.all(node, Locator.tag("hz:menu"))),
})
/** A button inside a card, by the card's key. */
const inCard = (cardKey: string, label: string): Locator.Locator => ({
	description: `<hz:frame key=${cardKey}> <hz:button label=${label}>`,
	all: (root) =>
		Locator.all(root, Locator.tag("hz:frame"))
			.filter((node) => node.props?.["key"] === cardKey)
			.flatMap((node) => button(label).all(node)),
})
const deploys = webhook(1, "Deploys")
const openStatus = webhook(2, "OpenStatus")
const feed = {
	id: RssSubscriptionId.make("00000041-0000-4000-8000-000000000001"),
	feedUrl: "https://blog.hazel.test/rss",
	feedTitle: "Hazel blog",
	feedIconUrl: null,
	consecutiveErrors: 2,
	isEnabled: true,
	pollingIntervalMinutes: 15,
}

const loaded = (webhooks: ReadonlyArray<Webhook> = [deploys]) =>
	Scene.start(ChannelIntegrationsPageNoDeps, props)
		.expectExact(
			ReadApiUrl.make({}),
			ListWebhooks.make({ channelId, version: 1 }),
			ListRss.make({ channelId, version: 1 }),
		)
		.resolve(ReadApiUrl, M.ReadApiUrl({ apiUrl: API }))
		.resolve(ListWebhooks, M.SucceededListWebhooks({ version: 1, rows: webhooks }))
		.resolve(ListRss, M.SucceededListRss({ version: 1, rows: [feed] }))
		.subscription(`gitHubConnection:"${orgId}"`, M.UpdatedGitHubConnection({ isConnected: false }))

describe("channel settings integrations", () => {
	test("lists the feeds and the channel's own webhooks; the providers' are their cards", () => {
		const s = loaded([deploys, openStatus])
		const text = Locator.textOf(s.root)
		expect(text).toContain("Hazel blog")
		expect(text).toContain("https://blog.hazel.test/rss · 15 min")
		expect(text).toContain("****ab1")
		expect(text).not.toContain("****ab2")
		expect(s.get(byProp("textField", "label", "Webhook URL")).props?.["value"]).toMatchObject({
			text: `${API}/webhooks/incoming/${openStatus.id}/****ab2/openstatus`,
		})
		s.expect(button("Connect GitHub")).toExist()
		s.expect(byProp("badge", "label", "2 errors")).toExist()
	})

	test("a feed whose polling stopped on its own says so", () => {
		const s = Scene.start(ChannelIntegrationsPageNoDeps, props)
			.expectExact(
				ReadApiUrl.make({}),
				ListWebhooks.make({ channelId, version: 1 }),
				ListRss.make({ channelId, version: 1 }),
			)
			.resolve(ReadApiUrl, M.ReadApiUrl({ apiUrl: API }))
			.resolve(ListWebhooks, M.SucceededListWebhooks({ version: 1, rows: [] }))
			.resolve(ListRss, M.SucceededListRss({ version: 1, rows: [{ ...feed, consecutiveErrors: 10 }] }))
		s.expect(byProp("badge", "label", "Stopped after 10 errors")).toExist()
	})

	test("GitHub: connecting goes to its integration; once connected its repositories load", () => {
		loaded()
			.fire(button("Connect GitHub"), "press")
			.expectExact(Navigate.make({ href: "/hazel/settings/integrations/github", replace: false }))
			.resolve(Navigate, Component.noop)
			.subscription(`gitHubConnection:"${orgId}"`, M.UpdatedGitHubConnection({ isConnected: true }))
			.expectExact(ListGitHub.make({ channelId, version: 1 }))
			.resolve(ListGitHub, M.SucceededListGitHub({ version: 1, rows: [] }))
			.expect(byProp("emptyState", "title", "No repositories subscribed"))
			.toExist()
	})

	test("pauses a feed from its menu, then lists the feeds again", () => {
		loaded()
			.fire(menuOf(feed.id), "select", { id: "toggle" })
			.expectExact(
				RunRowAction.make({ kind: "rss", rowId: feed.id, organizationId: orgId, isEnabled: false }),
			)
			.resolve(
				RunRowAction,
				M.SucceededRowAction({ kind: "rss", rowId: feed.id, title: "Feed paused" }),
			)
			.expectExact(toast("success", "Feed paused"), ListRss.make({ channelId, version: 2 }))
	})

	test("a provider's Delete arms Confirm? first, then deletes", () => {
		const s = loaded([openStatus]).fire(inCard("openstatus", "Delete"), "press")
		s.expectExact(WaitForConfirmReset.make({ provider: "openstatus", version: 1 }))
			// The timer is still running when the second press comes (a stale tick changes nothing).
			.resolve(WaitForConfirmReset, M.ElapsedConfirmDelay({ provider: "openstatus", version: 0 }))
		s.fire(button("Confirm?"), "press").expectExact(
			RunProviderAction.make({
				provider: "openstatus",
				webhookId: openStatus.id,
				organizationId: orgId,
				isEnabled: null,
			}),
		)
	})

	test("connecting a provider shows its URL once", () => {
		const s = loaded([])
			.fire(inCard("openstatus", "Connect"), "press")
			.expectExact(ConnectProvider.make({ channelId, provider: "openstatus" }))
			.resolve(ConnectProvider, M.SucceededConnectProvider({ provider: "openstatus", token: "secret" }))
			.expectExact(
				toast("success", "OpenStatus connected"),
				ListWebhooks.make({ channelId, version: 2 }),
			)
			.resolve(ListWebhooks, M.SucceededListWebhooks({ version: 2, rows: [openStatus] }))
		expect(s.get(byProp("textField", "label", "Webhook URL")).props?.["value"]).toMatchObject({
			text: `${API}/webhooks/incoming/${openStatus.id}/secret/openstatus`,
		})
	})

	test("creates a webhook: the name is required, then the token shows once", () => {
		const s = loaded().fire(button("Create webhook"), "press").fire(button("Create webhook"), "press")
		expect(s.get(byProp("textField", "label", "Name")).props?.["error"]).toBe("Webhook name is required")
		s.fire(byProp("textField", "label", "Name"), "change", { value: "CI", rev: 1, edit: 0 })
			.fire(button("Create webhook"), "press")
			.expectExact(CreateWebhook.make({ channelId, name: "CI", description: "", avatarUrl: "" }))
			.resolve(CreateWebhook, M.SucceededCreateWebhook({ token: "tok", webhookUrl: `${API}/w/1` }))
			.expectExact(
				toast("success", "Webhook created successfully"),
				ListWebhooks.make({ channelId, version: 2 }),
			)
			.expect(
				byProp(
					"banner",
					"title",
					"Make sure to copy your token now. You won't be able to see it again!",
				),
			)
			.toExist()
	})

	test("removes a webhook after confirming", () => {
		const s = loaded().fire(menuOf(deploys.id), "select", { id: "remove" })
		expect(s.get(byProp("dialog", "key", "integration-row-remove")).props?.["title"]).toBe(
			"Delete webhook?",
		)
		s.fire(
			{
				description: "the dialog's confirm",
				all: (root) =>
					byProp("dialog", "key", "integration-row-remove")
						.all(root)
						.flatMap((node) => Locator.all(node, Locator.tag("hz:button")))
						.filter((node) => node.props?.["key"] === "confirm"),
			},
			"press",
		)
			.expectExact(
				RunRowAction.make({
					kind: "webhook",
					rowId: deploys.id,
					organizationId: orgId,
					isEnabled: null,
				}),
			)
			.resolve(
				RunRowAction,
				M.SucceededRowAction({ kind: "webhook", rowId: deploys.id, title: "Webhook deleted" }),
			)
			.expectExact(toast("success", "Webhook deleted"), ListWebhooks.make({ channelId, version: 2 }))
	})
})

describe("history", () => {
	test("Back lists again at init's versions, reloads GitHub, and never keeps a created token", () => {
		const idle = { action: "Idle" as const, confirmVersion: 0, createdToken: null }
		const saved = {
			apiUrl: API,
			isGitHubConnected: true,
			webhooks: { version: 4, rows: [deploys], failure: null },
			rss: { version: 3, rows: [], failure: null },
			github: { version: 2, rows: [], failure: null },
			togglingRowIds: [],
			remove: { _tag: "Closed" as const },
			providers: { openstatus: { ...idle, createdToken: "tok_open" }, railway: idle },
			createForm: {
				isExpanded: true,
				name: TextField.empty,
				nameTouched: false,
				description: TextField.empty,
				avatarUrl: TextField.empty,
				phase: { _tag: "Created" as const, token: "whk_secret", webhookUrl: `${API}/webhooks/1` },
			},
		}
		const restored = restoreChannelIntegrations(saved)
		// `init` asks for both lists at version 1, and GitHub's once its connection is known again.
		expect(restored.webhooks).toEqual({ version: 1, rows: [deploys], failure: null })
		expect(restored.rss.version).toBe(1)
		expect(restored.isGitHubConnected).toBe(false)
		expect(restored.github.version).toBe(0)
		expect(restored.createForm.phase).toEqual({ _tag: "Editing" })
		expect(restored.providers.openstatus.createdToken).toBeNull()
	})
})
