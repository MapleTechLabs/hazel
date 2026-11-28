// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Component } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import { ChannelId, CustomerIssueId, MessageId, UserId } from "@hazel/schema"
import { describe, expect, test } from "vitest"
import { Navigate, ShowToast } from "../../../app/requests"
import { byProp, organizationId, session, subscriptionKey } from "../../../modals/test-support"
import type { IssueRow } from "../../data/issues"
import { account, accountId, ada, grace, HOUR, members, NOW } from "../../queue/test-rows"
import { FocusSearch, InboxMessage as M, InboxPageNoDeps, UpdateIssue } from "./InboxPage"

/** The Support inbox (`/:org/customers/inbox`): tabs, order, filters, triage keys and menus. */

const ISSUES = subscriptionKey("issues", organizationId)
const ACCOUNTS = subscriptionKey("accounts", organizationId)
const MEMBERS = subscriptionKey("members", organizationId)
const KEYS = subscriptionKey("queueKeys", true)

const issueId = (n: number) => CustomerIssueId.make(`0000c042-0000-4000-8000-00000000000${n}`)
const channel = ChannelId.make("0000c040-0000-4000-8000-000000000001")

const issue = (n: number, accountN: number, overrides: Partial<IssueRow> = {}): IssueRow => ({
	id: issueId(n),
	accountId: accountId(accountN),
	sourceChannelId: channel,
	rootMessageId: MessageId.make(`0000c043-0000-4000-8000-00000000000${n}`),
	threadChannelId: null,
	joinedMessageIds: [],
	openedByUserId: UserId.make("0000c041-0000-4000-8000-000000000001"),
	createdByUserId: null,
	title: `Issue ${n}`,
	status: "new",
	triage: null,
	triagedByUserId: null,
	priority: "none",
	assigneeUserId: null,
	tags: [],
	openedAtMs: NOW - n * HOUR,
	firstCustomerMessageAtMs: NOW - n * HOUR,
	lastCustomerMessageAtMs: NOW - n * HOUR,
	firstTeamReplyAtMs: null,
	lastTeamReplyAtMs: null,
	lastMessageAtMs: NOW - n * HOUR,
	closedAtMs: null,
	reopenCount: 0,
	messageCount: 1,
	...overrides,
})

const accounts = [account(1), account(2)]
const issues = [
	issue(1, 1),
	issue(2, 2, { priority: "urgent" }),
	issue(3, 1, { status: "waiting_on_customer" }),
	issue(4, 2, { assigneeUserId: grace }),
	issue(5, 1, { status: "on_hold" }),
	issue(6, 2, { status: "closed", closedAtMs: NOW - HOUR }),
	issue(7, 1, { status: "closed", triage: "chatter", closedAtMs: NOW - HOUR }),
]

const row = (title: string) => byProp("tableRow", "title", title)
const button = (label: string) => byProp("button", "label", label)
const titles = (s: { readonly all: (locator: Locator.Locator) => ReadonlyArray<Locator.Node> }) =>
	s.all(Locator.tag("hz:tableRow")).map((node) => node.props?.["title"])
const current = (s: { readonly all: (locator: Locator.Locator) => ReadonlyArray<Locator.Node> }) =>
	s.all(Locator.tag("hz:tableRow")).find((node) => node.props?.["current"] === true)?.props?.["title"]

const loaded = () =>
	Scene.start(InboxPageNoDeps, { session, nowMs: NOW })
		.subscription(ISSUES, M.UpdatedIssues({ issues }))
		.subscription(ACCOUNTS, M.UpdatedAccounts({ accounts }))
		.subscription(MEMBERS, M.UpdatedMembers({ members }))

describe("Support inbox", () => {
	test("Open lists mine and unassigned: waiting on us first, by priority, then longest waiting", () => {
		const s = loaded()
		expect(titles(s)).toEqual(["Account 2: Issue 2", "Account 1: Issue 1", "Account 1: Issue 3"])
		expect(s.get(Locator.tag("hz:tabBar")).props?.["tabs"]).toEqual([
			{ id: "open", label: "Open", badge: 3 },
			{ id: "on_hold", label: "On hold", badge: 1 },
			{ id: "closed", label: "Closed", badge: 1 },
			{ id: "filtered", label: "Filtered", badge: 1 },
		])
		expect(s.get(byProp("screen", "title", "Support inbox")).props?.["subtitle"]).toBe(
			"3 open issues · 2 waiting on us",
		)
	})

	test("removing the assignee chip shows a teammate's; a search that matches nothing offers to clear", () => {
		const s = loaded().fire(button("Mine or unassigned"), "remove")
		s.expect(row("Account 2: Issue 4")).toExist()
		s.fire(Locator.tag("hz:searchField"), "change", { value: "zzz", rev: 1, edit: 0 })
			.expect(byProp("emptyState", "title", "No matches"))
			.toExist()
			.fire(button("Clear search and filters"), "press")
			.expect(row("Account 2: Issue 2"))
			.toExist()
	})

	test("x files the selected issue: it leaves Open for Filtered, and says so once the server agrees", () => {
		const s = loaded().subscription(KEYS, M.PressedInboxKey({ key: "next" }))
		expect(current(s)).toBe("Account 2: Issue 2")
		s.subscription(KEYS, M.PressedInboxKey({ key: "notSupport" })).expectExact(
			UpdateIssue.make({
				organizationId,
				issueId: issueId(2),
				actor: ada,
				action: "file",
				triage: "chatter",
			}),
		)
		expect(current(s)).toBe("Account 1: Issue 1")
		s.resolve(UpdateIssue, M.SucceededIssueAction({ issueId: issueId(2), action: "file" }))
			.expectExact(
				ShowToast.make({
					toast: { intent: "success", title: "Filed as not support", description: "Issue 2" },
				}),
			)
			.resolve(ShowToast, Component.noop)
	})

	test("the Status menu closes the issue; a failed change toasts why", () => {
		loaded()
			.fire(row("Account 1: Issue 1"), "press")
			.fire(byProp("menu", "label", "Status"), "select", { id: "closed" })
			.expectExact(
				UpdateIssue.make({
					organizationId,
					issueId: issueId(1),
					actor: ada,
					action: "close",
					status: "closed",
				}),
			)
			.resolve(
				UpdateIssue,
				M.FailedIssueAction({ issueId: issueId(1), action: "close", reason: "NotFound" }),
			)
			.expectExact(
				ShowToast.make({
					toast: {
						intent: "error",
						title: "Couldn't close the issue",
						description: "It was removed in the meantime.",
					},
				}),
			)
			.resolve(ShowToast, Component.noop)
	})

	test("Enter opens the issue's channel, o its customer, / focuses the search", () => {
		loaded()
			.subscription(KEYS, M.PressedInboxKey({ key: "open" }))
			.expectExact(Navigate.make({ href: `/hazel/chat/${channel}`, replace: false }))
			.resolve(Navigate, Component.noop)
			.subscription(KEYS, M.PressedInboxKey({ key: "openCustomer" }))
			.expectExact(Navigate.make({ href: `/hazel/customers/${accountId(2)}`, replace: false }))
			.resolve(Navigate, Component.noop)
			.subscription(KEYS, M.PressedInboxKey({ key: "search" }))
			.expectExact(FocusSearch.make({}))
			.resolve(FocusSearch, Component.noop)
	})

	test("an empty Open tab is inbox zero and offers every assignee", () => {
		Scene.start(InboxPageNoDeps, { session, nowMs: NOW })
			.subscription(ISSUES, M.UpdatedIssues({ issues: [issue(4, 2, { assigneeUserId: grace })] }))
			.subscription(ACCOUNTS, M.UpdatedAccounts({ accounts }))
			.expect(byProp("emptyState", "title", "Inbox zero"))
			.toExist()
			.fire(button("Show all assignees · 1 open"), "press")
			.expect(row("Account 2: Issue 4"))
			.toExist()
	})
})
