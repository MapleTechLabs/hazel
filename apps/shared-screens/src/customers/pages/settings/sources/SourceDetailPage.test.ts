// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Component } from "@effect/ui"
import { Scene } from "@effect/ui/testing"
import { DEFAULT_CONNECTION_CONFIG } from "@hazel/customer-integrations"
import { EMPTY_SYNC_STATS } from "@hazel/domain/customers"
import { CustomerConnectionId } from "@hazel/schema"
import { TextField } from "@hazel/ui/vocabulary/index"
import { describe, expect, test } from "vitest"
import { OpenModal, ShowToast } from "../../../../app/requests"
import { ada, byProp, organizationId, session, subscriptionKey } from "../../../../modals/test-support"
import type { ConnectionRow } from "../../../settings/sources/rows"
import {
	Disconnect,
	restoreSourceDetail,
	SaveSettings,
	SourceDetailMessage as M,
	SourceDetailPageNoDeps,
	SyncNow,
} from "./SourceDetailPage"

/** One data source (`/:org/customers/settings/sources/:provider`): connect, sync, disconnect, settings. */

const NOW = Date.parse("2026-11-26T15:00:00Z")
const CONNECTIONS = subscriptionKey("connections", organizationId)

const connection = (
	n: number,
	fields: Partial<ConnectionRow> & Pick<ConnectionRow, "provider">,
): ConnectionRow => ({
	id: CustomerConnectionId.make(`00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`),
	status: "active",
	externalAccountName: null,
	config: DEFAULT_CONNECTION_CONFIG[fields.provider],
	connectedBy: ada.id,
	connectedAtMs: NOW - 86_400_000,
	hasWebhookSecret: false,
	lastSyncAtMs: NOW - 60_000,
	lastSuccessAtMs: NOW - 60_000,
	lastErrorAtMs: null,
	lastError: null,
	consecutiveFailures: 0,
	nextSyncAtMs: NOW + 3_600_000,
	stats: EMPTY_SYNC_STATS,
	disconnectedAtMs: null,
	...fields,
})
const clerk = connection(1, { provider: "clerk" })
const maple = connection(2, {
	provider: "maple",
	status: "error",
	lastError: { code: "auth", message: "revoked", httpStatus: 401 },
	config: { ...DEFAULT_CONNECTION_CONFIG.maple, activityEvents: ["query_run"] },
})
const stripe = connection(3, { provider: "stripe", status: "disconnected", disconnectedAtMs: NOW - 1_000 })

const button = (label: string) => byProp("button", "label", label)
const field = (label: string) => byProp("textField", "label", label)
const typed = (value: string) => ({ value, rev: 1, edit: 0 })

const open = (provider: "clerk" | "maple" | "stripe") =>
	Scene.start(SourceDetailPageNoDeps, {
		session,
		provider,
		nowMs: NOW,
		backendUrl: "https://api.test",
	}).subscription(CONNECTIONS, M.UpdatedConnections({ connections: [clerk, maple, stripe] }))

describe("Source detail", () => {
	test("a disconnected source connects again; a failing one reconnects with its config", () => {
		open("stripe")
			.fire(button("Reconnect Stripe"), "press")
			.expectExact(
				OpenModal.make({
					modal: {
						_tag: "CustomerSourceConnect",
						provider: "stripe",
						reconnectId: null,
						config: stripe.config,
					},
				}),
			)
			.resolve(OpenModal, Component.noop)
		open("maple")
			.fire(button("Reconnect"), "press")
			.expectExact(
				OpenModal.make({
					modal: {
						_tag: "CustomerSourceConnect",
						provider: "maple",
						reconnectId: maple.id,
						config: maple.config,
					},
				}),
			)
			.resolve(OpenModal, Component.noop)
	})

	test("Sync now schedules a run; a failure toasts", () => {
		open("clerk")
			.fire(button("Sync now"), "press")
			.expectExact(SyncNow.make({ organizationId, connectionId: clerk.id }))
			.resolve(SyncNow, M.FailedSyncNow({ connectionId: clerk.id, reason: "ComingSoon" }))
			.expectExact(
				ShowToast.make({
					toast: {
						intent: "error",
						title: "The Clerk integration is coming soon",
						description: "Hazel can't sync from it yet.",
					},
				}),
			)
			.resolve(ShowToast, Component.noop)
	})

	test("Disconnect asks first, then disconnects", () => {
		open("clerk")
			.fire(button("Disconnect Clerk…"), "press")
			.expect(byProp("dialog", "open", true))
			.toExist()
			.fire(button("Disconnect"), "press")
			.expectExact(Disconnect.make({ organizationId, connectionId: clerk.id, provider: "clerk" }))
			.resolve(Disconnect, M.SucceededDisconnect({ provider: "clerk" }))
			.expectExact(
				ShowToast.make({
					toast: {
						intent: "success",
						title: "Clerk disconnected",
						description: "Its data stays, marked stale.",
					},
				}),
			)
			.resolve(ShowToast, Component.noop)
			.expect(byProp("dialog", "open", true))
			.toBeAbsent()
	})

	test("Maple's settings edits build the save payload", () => {
		open("maple")
			.fire(field("Add an activity event"), "change", typed(" trace_explored "))
			.fire(button("Add"), "press")
			.fire(button("query_run"), "remove")
			.fire(button("Add metric"), "press")
			.fire(field("Event of metric 1"), "change", typed("dashboard_created "))
			.fire(field("Metric key of metric 1"), "change", typed("dashboards_created"))
			.fire(byProp("choiceGroup", "label", "Lookback window"), "change", { selected: ["180"] })
			.fire(button("Save"), "press")
			.expectExact(
				SaveSettings.make({
					organizationId,
					connectionId: maple.id,
					config: {
						...DEFAULT_CONNECTION_CONFIG.maple,
						activityEvents: ["trace_explored"],
						metricMappings: [{ event: "dashboard_created", metricKey: "dashboards_created" }],
						lookbackDays: 180,
					},
				}),
			)
	})
})

describe("Source detail, leaving it", () => {
	test("the docs link carries its href, so it opens in a new tab, not in Hazel's", () => {
		const s = open("stripe")
		const docs = s.get(byProp("link", "label", "Stripe docs"))
		expect(docs.props?.["href"]).toBe("https://docs.stripe.com/keys#limit-access")
		expect("handlers" in docs ? docs.handlers : {}).not.toHaveProperty("press")
	})

	test("history never keeps the keys typed in Update keys", () => {
		const typedKey = TextField.set(TextField.empty, "rk_live_secret")
		const saved = {
			connections: [clerk],
			syncRuns: null,
			members: [],
			syncing: [clerk.id],
			historyFilter: "all" as const,
			keysForm: {
				connectionId: clerk.id,
				apiKey: typedKey,
				webhookSecret: typedKey,
				isPending: true,
				failure: null,
			},
			isDisconnectOpen: false,
			isDisconnecting: true,
			settingsDraft: null,
			settingsListInputs: {},
			isSavingSettings: true,
			unitMetrics: null,
			unitDrafts: {},
			impersonators: [],
			impersonations: [],
			pendingGrants: [],
		}
		expect(restoreSourceDetail(saved)).toMatchObject({
			keysForm: null,
			syncing: [],
			isDisconnecting: false,
			isSavingSettings: false,
		})
	})
})
