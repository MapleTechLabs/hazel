// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Component } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import { describe, expect, test } from "vitest"
import { Navigate, ShowToast } from "../../../app/requests"
import { byProp, organizationId, session, subscriptionKey } from "../../../modals/test-support"
import { account, ada, grace, members, NOW } from "../../queue/test-rows"
import { toCsv } from "../../list/views"
import { BulkUpdate, FetchSparklines, ListMessage as M, ListPageNoDeps } from "./ListPage"

/** The customers list (`/:org/customers/list`): tabs, sort, selection, bulk actions and export. */

const ACCOUNTS = subscriptionKey("accounts", organizationId)
const MEMBERS = subscriptionKey("members", organizationId)
const KEYS = subscriptionKey("queueKeys", true)

const accounts = [
	account(1, { name: "Acme", mrrMinor: 50_000 }),
	account(2, { name: "Brightfield", mrrMinor: 300_000, ownerUserId: grace }),
	account(3, { name: "Churned Co", lifecycleStage: "churned", mrrMinor: 0 }),
]

const row = (title: string) => byProp("tableRow", "title", title)
const titles = (s: { readonly all: (locator: Locator.Locator) => ReadonlyArray<Locator.Node> }) =>
	s
		.all(Locator.tag("hz:tableRow"))
		.filter((node) => node.props?.["footer"] !== true)
		.map((node) => node.props?.["title"])

const loaded = (view: string | null = null) =>
	Scene.start(ListPageNoDeps, { session, view, nowMs: NOW, isMobile: false })
		.subscription(ACCOUNTS, M.UpdatedAccounts({ accounts }))
		.expectExact(FetchSparklines.make({ organizationId, accountIds: [accounts[1]!.id, accounts[0]!.id] }))
		.resolve(FetchSparklines, M.SucceededFetchSparklines({ sparklines: [] }))
		.subscription(MEMBERS, M.UpdatedMembers({ members }))

describe("Customers list", () => {
	test("Current customers lists paying and trialing accounts by MRR; All lists every account", () => {
		const s = loaded()
		expect(titles(s)).toEqual(["Brightfield", "Acme"])
		s.fire(Locator.tag("hz:tabBar"), "change", { id: "all" })
			.expectExact(Navigate.make({ href: "/hazel/customers/list?view=all", replace: false }))
			.resolve(Navigate, Component.noop)
	})

	test("a header press sorts; pressing again flips", () => {
		const s = loaded().fire(Locator.tag("hz:table"), "sort", { column: "name" })
		expect(titles(s)).toEqual(["Acme", "Brightfield"])
		s.fire(Locator.tag("hz:table"), "sort", { column: "name" })
		expect(titles(s)).toEqual(["Brightfield", "Acme"])
	})

	test("x selects the keyboard row; the bulk bar assigns an owner at once", () => {
		const s = loaded()
			.subscription(KEYS, M.PressedListKey({ key: "next" }))
			.subscription(KEYS, M.PressedListKey({ key: "select" }))
		expect(s.get(Locator.tag("hz:actionBar")).props?.["label"]).toBe("1 selected")
		s.fire(byProp("menu", "label", "Assign owner"), "select", { id: "me" })
			.expectExact(
				BulkUpdate.make({
					organizationId,
					accountIds: [accounts[1]!.id],
					action: "owner",
					ownerUserId: ada,
					label: "you",
				}),
			)
			.resolve(BulkUpdate, M.SucceededBulkUpdate({ action: "owner", count: 1, label: "you" }))
			.expectExact(
				ShowToast.make({
					toast: { intent: "success", title: "Assigned 1 customer to you", description: null },
				}),
			)
			.resolve(ShowToast, Component.noop)
	})

	test("a CSV cell a spreadsheet would run as a formula is escaped", () => {
		const csv = toCsv([account(1, { name: "=HYPERLINK(1)", domain: null })], ["name", "mrr"], {
			membersById: new Map(),
			nowMs: NOW,
		})
		expect(csv).toBe("Customer,Domain,Environment,MRR\n'=HYPERLINK(1),,,1000.00")
	})

	test("Enter on the keyboard row opens the customer", () => {
		loaded()
			.subscription(KEYS, M.PressedListKey({ key: "next" }))
			.subscription(KEYS, M.PressedListKey({ key: "open" }))
			.expectExact(Navigate.make({ href: `/hazel/customers/${accounts[1]!.id}`, replace: false }))
			.resolve(Navigate, Component.noop)
			.expect(row("Brightfield"))
			.toExist()
	})
})
