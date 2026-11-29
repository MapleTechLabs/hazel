// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Component } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import { CustomerUnmatchedRecordId } from "@hazel/schema"
import { describe, expect, test } from "vitest"
import { ShowToast } from "../../../../app/requests"
import { byProp, organizationId, session, subscriptionKey } from "../../../../modals/test-support"
import { account } from "../../../queue/test-rows"
import { groupsOf, ignorePatternsOf, type RecordRow } from "../../../settings/unmatched/model"
import {
	FetchIgnoreRules,
	FetchRecords,
	groupSummary,
	IgnoreRecord,
	LinkRecord,
	LinkRecords,
	UnmatchedMessage as M,
	UnmatchedPageNoDeps,
} from "./UnmatchedPage"

/** Unmatched records (`/:org/customers/settings/sources/unmatched`): load, link, ignore, bulk. */

// Two dependencies: the key joins them as one JSON list.
const LOAD = `load:${JSON.stringify(organizationId)},true`
const ACCOUNTS = subscriptionKey("accounts", organizationId)
const NOW = Date.parse("2026-11-26T15:00:00Z")

const northwind = account(1, { name: "Northwind Labs", domain: "northwind.io" })
const acme = account(2, { name: "Acme Robotics", domain: "acme.com" })

const record = (
	n: number,
	fields: Partial<RecordRow> & Pick<RecordRow, "provider" | "label">,
): RecordRow => ({
	id: CustomerUnmatchedRecordId.make(`00000000-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`),
	entityType: "account",
	externalId: `ext_${n}`,
	email: null,
	domain: null,
	valueMinor: null,
	currency: null,
	eventCount30d: null,
	suggestedAccountId: null,
	confidence: null,
	reason: "No customer matches its ids or domain",
	updatedAtMs: NOW - n * 60_000,
	...fields,
})

const billing = record(1, {
	provider: "stripe",
	label: "billing@northwind.io",
	domain: "northwind.io",
	valueMinor: 49_000,
	currency: "usd",
	suggestedAccountId: northwind.id,
	confidence: 0.92,
})
const ap = record(2, {
	provider: "stripe",
	label: "ap@acmerobotics.com",
	valueMinor: 62_000,
	currency: "usd",
	suggestedAccountId: acme.id,
	confidence: 0.5,
})
const staging = record(3, {
	provider: "maple",
	label: "staging-acme",
	externalId: "staging-acme",
	eventCount30d: 3_410,
})
const open = [billing, ap, staging]

const button = (label: string) => byProp("button", "label", label)
/** The `index`th match of `locator` (rows repeat their actions). */
const nth = (locator: Locator.Locator, index: number): Locator.Locator => ({
	description: `${locator.description} #${index}`,
	all: (root) => locator.all(root).slice(index, index + 1),
})
const row = (title: string) => byProp("tableRow", "title", title)

const loaded = () =>
	Scene.start(UnmatchedPageNoDeps, { session })
		.subscription(LOAD, M.RequestedLoad({ organizationId, isAdmin: true }))
		.expectExact(
			FetchRecords.make({ organizationId, generation: 1, status: "open", cursor: null }),
			FetchRecords.make({ organizationId, generation: 1, status: "ignored", cursor: null }),
			FetchIgnoreRules.make({ organizationId }),
		)
		.resolve(
			FetchRecords,
			M.SucceededFetchRecords({
				generation: 1,
				status: "open",
				isMore: false,
				items: open,
				nextCursor: null,
				openCount: 3,
			}),
		)
		.resolve(
			FetchRecords,
			M.SucceededFetchRecords({
				generation: 1,
				status: "ignored",
				isMore: false,
				items: [],
				nextCursor: null,
				openCount: 3,
			}),
		)
		.resolve(FetchIgnoreRules, M.SucceededFetchIgnoreRules({ rules: [] }))
		.subscription(ACCOUNTS, M.UpdatedAccounts({ accounts: [northwind, acme] }))

describe("Unmatched records", () => {
	test("loads the open and ignored records and the rules, grouped by source and kind", () => {
		const s = loaded()
		s.expect(row("billing@northwind.io")).toExist().expect(button("Link 1 high-confidence")).toExist()
		expect(groupsOf(open).map(groupSummary)).toEqual([
			"Stripe customers · 2 · $1,110 MRR",
			"Maple groups · 1 · 3,410 events · 30d",
		])
		expect(s.get(Locator.tag("hz:tabBar")).props?.["tabs"]).toEqual([
			{ id: "all", label: "All", badge: 3 },
			{ id: "stripe", label: "Stripe", badge: 2 },
			{ id: "maple", label: "Maple", badge: 1 },
			{ id: "ignored", label: "Ignored", badge: 0 },
		])
	})

	test("Link takes the row off at once; a failure puts it back and says why", () => {
		const s = loaded().fire(nth(button("Link"), 0), "press")
		s.expectExact(LinkRecord.make({ organizationId, recordId: billing.id, accountId: northwind.id }))
			.expect(row("billing@northwind.io"))
			.toBeAbsent()
			.resolve(
				LinkRecord,
				M.FailedRecordAction({ recordId: billing.id, action: "link", reason: "NotFound" }),
			)
			.expectExact(
				ShowToast.make({
					toast: {
						intent: "error",
						title: "Couldn't link billing@northwind.io",
						description: "The record or the account no longer exists.",
					},
				}),
			)
			.resolve(ShowToast, Component.noop)
			.expect(row("billing@northwind.io"))
			.toExist()
	})

	test("the ⋯ menu ignores all matching a pattern", () => {
		expect(ignorePatternsOf(staging)).toEqual([
			{ key: "ignore_prefix", field: "external_id", pattern: "staging-*" },
		])
		const thirdMenu: Locator.Locator = {
			description: "the third row's More actions",
			all: (root) => byProp("menu", "label", "More actions").all(root).slice(2, 3),
		}
		loaded()
			.fire(thirdMenu, "select", { id: "ignore_prefix" })
			.expectExact(
				IgnoreRecord.make({
					organizationId,
					recordId: staging.id,
					rule: { field: "external_id", pattern: "staging-*" },
				}),
			)
			.resolve(IgnoreRecord, M.SucceededIgnoreWithRule({ recordId: staging.id, ignoredRecordIds: [] }))
			.expectExact(FetchIgnoreRules.make({ organizationId }))
			.expect(row("staging-acme"))
			.toBeAbsent()
	})

	test("Link N high-confidence links each to its suggestion and counts what failed", () => {
		loaded()
			.fire(button("Link 1 high-confidence"), "press")
			.expectExact(
				LinkRecords.make({
					organizationId,
					links: [{ recordId: billing.id, accountId: northwind.id }],
				}),
			)
			.resolve(
				LinkRecords,
				M.CompletedBulkAction({ action: "link", succeeded: [billing.id], failed: [] }),
			)
			.expectExact(
				ShowToast.make({ toast: { intent: "success", title: "Linked 1 record", description: null } }),
			)
			.resolve(ShowToast, Component.noop)
	})

	test("members load nothing", () => {
		Scene.start(UnmatchedPageNoDeps, {
			session: { ...session, member: { ...session.member!, role: "member" } },
		})
			.expect(byProp("emptyState", "title", "Only admins and owners resolve unmatched records"))
			.toExist()
	})

	test("ignoring one record sends no rule", () => {
		const s = loaded()
		const menus = s.all(Locator.tag("hz:menu")).filter((node) => node.props?.["label"] === "More actions")
		expect(menus.length).toBe(3)
		s.fire(nth(byProp("menu", "label", "More actions"), 0), "select", { id: "ignore" }).expectExact(
			IgnoreRecord.make({ organizationId, recordId: billing.id, rule: null }),
		)
	})

	// A "Load more" asked before a Retry must neither land on the lists the Retry reset, nor end a
	// newer "Load more" when it fails.
	describe("answers from before a Retry", () => {
		const page2 = record(4, { provider: "stripe", label: "late@page2.io" })
		const first = (generation: number, status: "open" | "ignored") =>
			FetchRecords.make({ organizationId, generation, status, cursor: null })
		const more = (generation: number) =>
			FetchRecords.make({ organizationId, generation, status: "open", cursor: "100" })
		const openPage = (generation: number) =>
			M.SucceededFetchRecords({
				generation,
				status: "open",
				isMore: false,
				items: open,
				nextCursor: "100",
				openCount: 4,
			})
		const isLoadingMore = (s: { get: (l: Locator.Locator) => Locator.Node }) =>
			s.get(button("Load more")).props?.["loading"] === true

		/** Loaded once with the ignored list failed; a Load more (generation 1) runs; then Retry. */
		const retriedDuringLoadMore = () =>
			Scene.start(UnmatchedPageNoDeps, { session })
				.subscription(LOAD, M.RequestedLoad({ organizationId, isAdmin: true }))
				.resolve(first(1, "open"), openPage(1))
				.resolve(
					first(1, "ignored"),
					M.FailedFetchRecords({
						generation: 1,
						status: "ignored",
						isMore: false,
						reason: "Offline",
					}),
				)
				.resolve(FetchIgnoreRules, M.SucceededFetchIgnoreRules({ rules: [] }))
				.subscription(ACCOUNTS, M.UpdatedAccounts({ accounts: [northwind, acme] }))
				.fire(button("Load more"), "press")
				.expectExact(more(1))
				.keepPending(more(1))
				.fire(Locator.tag("hz:tabBar"), "change", { id: "ignored" })
				.fire(button("Try again"), "press")
				.expectHas(first(2, "open"))
				.expectHas(first(2, "ignored"))
				.expectHas(FetchIgnoreRules.make({ organizationId }))

		test("a page that answers after the Retry is dropped; the Retry's pages show", () => {
			retriedDuringLoadMore()
				.resolve(
					more(1),
					M.SucceededFetchRecords({
						generation: 1,
						status: "open",
						isMore: true,
						items: [page2],
						nextCursor: null,
						openCount: 4,
					}),
				)
				.resolve(first(2, "open"), openPage(2))
				.resolve(
					first(2, "ignored"),
					M.SucceededFetchRecords({
						generation: 2,
						status: "ignored",
						isMore: false,
						items: [],
						nextCursor: null,
						openCount: 4,
					}),
				)
				.resolve(FetchIgnoreRules, M.SucceededFetchIgnoreRules({ rules: [] }))
				.fire(Locator.tag("hz:tabBar"), "change", { id: "all" })
				.expect(row("billing@northwind.io"))
				.toExist()
				.expect(row("late@page2.io"))
				.toBeAbsent()
		})

		test("its failure leaves the newer Load more running", () => {
			const s = retriedDuringLoadMore()
				.resolve(first(2, "open"), openPage(2))
				.keepPending(first(2, "ignored"))
				.keepPending(FetchIgnoreRules)
				.fire(Locator.tag("hz:tabBar"), "change", { id: "all" })
				.fire(button("Load more"), "press")
				.expectHas(more(2))
				.keepPending(more(2))
				.resolve(
					more(1),
					M.FailedFetchRecords({ generation: 1, status: "open", isMore: true, reason: "Offline" }),
				)
			// No error toast, and the newer Load more still shows its spinner.
			expect(s.current.pending.map((entry) => JSON.stringify(entry)).join()).not.toContain("ShowToast")
			expect(isLoadingMore(s.current)).toBe(true)
		})
	})
})
