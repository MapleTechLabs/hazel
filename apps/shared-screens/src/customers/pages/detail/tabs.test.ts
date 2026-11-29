// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Component, Subscription } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import * as Customers from "@hazel/domain/customers"
import {
	CustomerAccountId,
	CustomerContactId,
	CustomerNoteId,
	CustomerSignalId,
	CustomerSignalRuleId,
	OrganizationId,
	UserId,
} from "@hazel/schema"
import { Schema } from "effect"
import { describe, expect, test } from "vitest"
import { Navigate, ShowToast } from "../../../app/requests"
import type { AccountRow, SignalRow } from "../../data/queries"
import { renewingSubscriptionOf } from "../../detail/model"
import { dayHeading, heatLevel } from "./ActivityTab"
import { monthly, paymentIssue } from "./BillingTab"
import { NotesMessage, NotesTabNoDeps, WriteNote } from "./NotesTab"
import { ActOnSignal, OverviewMessage, OverviewTabNoDeps, openSignalsOf } from "./OverviewTab"
import type { NoteRow, TabProps } from "./shared"
import {
	contactCounts,
	FetchContacts,
	StartImpersonation,
	UsersMessage,
	UsersTabNoDeps,
	visibleContacts,
} from "./UsersTab"

/** The customer page's tabs: what each shows, and the writes their controls start. */

const NOW = Date.parse("2026-11-26T15:00:00Z")
const DAY = 86_400_000
const orgId = OrganizationId.make("00000001-0000-4000-8000-000000000001")
const ada = UserId.make("00000001-0000-4000-8000-0000000000a1")
const accountId = CustomerAccountId.make("000000c1-0000-4000-8000-000000000002")
const primaryId = CustomerAccountId.make("000000c1-0000-4000-8000-000000000001")

const account: AccountRow = {
	id: accountId,
	name: "Northwind Labs",
	domain: null,
	logoUrl: null,
	company: null,
	companyCheckedAtMs: null,
	ownerUserId: null,
	lifecycleStage: "active",
	planName: "Business",
	mrrMinor: 129_900,
	currency: "USD",
	trialListMrrMinor: null,
	trialEndsAtMs: null,
	seatsUsed: 18,
	seatsLimit: 25,
	contactCount: 12,
	activeUsers30d: 3,
	activeUsersTrendPct: null,
	openRiskHigh: 0,
	openRiskMedium: 0,
	openRiskLow: 0,
	openOpportunities: 0,
	firstSeenAtMs: NOW - 400 * DAY,
	lastActiveAtMs: NOW - DAY,
	customerSinceMs: null,
	churnedAtMs: null,
	tags: [],
	featureFlags: {},
	primaryAccountId: null,
	environment: null,
	attentionMutedAtMs: null,
	attentionMutedUntilMs: null,
	attentionMutedByUserId: null,
}

const props: TabProps = {
	organizationId: orgId,
	orgSlug: "hazel",
	organizationName: "Hazel",
	userId: ada,
	account,
	primary: null,
	detail: null,
	members: [{ id: ada, name: "Ada Lovelace", email: "ada@hazel.test", avatarUrl: null }],
	connectedProviders: [],
	nowMs: NOW,
	isMobile: false,
}

const byProp = (tag: string, name: string, value: unknown): Locator.Locator => ({
	description: `<hz:${tag} ${name}=${JSON.stringify(value)}>`,
	all: (root) => Locator.all(root, Locator.tag(`hz:${tag}`)).filter((node) => node.props?.[name] === value),
})
const button = (label: string) => byProp("button", "label", label)

const signal = (n: number, overrides: Partial<SignalRow> = {}): SignalRow => ({
	id: CustomerSignalId.make(`000000d1-0000-4000-8000-00000000000${n}`),
	accountId,
	ruleId: CustomerSignalRuleId.make("000000d2-0000-4000-8000-000000000001"),
	template: "usage_drop",
	kind: "risk",
	severity: "medium",
	status: "open",
	title: `Signal ${n}`,
	reason: "Usage fell",
	evidence: {
		_tag: "last_active",
		step: 0,
		lastActiveAt: null,
		daysInactive: 30,
		priorActiveUsers: 3,
		contactId: null,
		contactName: null,
		contactEmail: null,
	},
	priorityScore: 1,
	openedAtMs: NOW - n * DAY,
	assigneeUserId: null,
	snoozedUntilMs: null,
	snoozedByUserId: null,
	snoozedAtMs: null,
	snoozeNote: null,
	resolvedAtMs: null,
	resolvedByUserId: null,
	outcome: null,
	resolutionNote: null,
	dismissReason: null,
	closedAtMs: null,
	...overrides,
})

describe("overview", () => {
	test("open and snoozed signals of the account, open first, then the most severe", () => {
		const rows = [
			signal(1, { status: "snoozed", severity: "high" }),
			signal(2, { severity: "low" }),
			signal(3, { severity: "high" }),
			signal(4, { status: "done" }),
			signal(5, { accountId: primaryId, template: "usage_drop" }),
		]
		expect(openSignalsOf(rows, accountId, null).map((row) => row.title)).toEqual([
			"Signal 3",
			"Signal 2",
			"Signal 1",
		])
		// On an environment, the primary's customer-wide signals show too.
		expect(openSignalsOf(rows, accountId, primaryId).map((row) => row.title)).toContain("Signal 5")
	})

	test("Done marks the signal at once and runs the write; Full timeline opens Activity", () => {
		const open = signal(1)
		Scene.start(OverviewTabNoDeps, props)
			.keepPending("usage")
			.keepPending("support")
			.subscription(
				Subscription.keyOf("signals", [orgId]),
				OverviewMessage.UpdatedSignals({ signals: [open] }),
			)
			.fire(byProp("menu", "label", "Done"), "select", { id: "fixed" })
			.expectExact(
				ActOnSignal.make({
					organizationId: orgId,
					userId: ada,
					signalId: open.id,
					action: { _tag: "Done", outcome: "fixed" },
				}),
			)
			.resolve(ActOnSignal, Component.noop)
			.expect(byProp("menu", "label", "Done"))
			.toBeAbsent()
			.fire(button("Full timeline"), "press")
			.expectExact(
				Navigate.make({ href: `/hazel/customers/${accountId}?tab=activity`, replace: false }),
			)
	})
})

const contactRow = (
	n: number,
	status: Customers.ContactActivityStatus,
	name: string,
	email: string,
): Customers.ContactRow =>
	Schema.decodeSync(Customers.ContactRow)({
		contact: {
			id: `000000cb-0000-4000-8000-00000000000${n}`,
			accountId,
			email,
			name,
			avatarUrl: null,
			title: null,
			role: null,
			isBillingContact: false,
			joinedAt: null,
			firstActiveAt: null,
			lastSeenAt: null,
			lastSignInAt: null,
			signInCount30d: 0,
			eventCount30d: 0,
			attributes: {},
			fieldSources: {},
			createdAt: "2026-11-01T00:00:00.000Z",
			updatedAt: "2026-11-01T00:00:00.000Z",
			deletedAt: null,
		},
		status,
		activity: [],
		otherAccounts: [],
	})

describe("users", () => {
	const rows = [
		contactRow(1, "active", "Lena Fischer", "lena@northwind.io"),
		contactRow(2, "dormant", "Paul Becker", "paul@northwind.io"),
		contactRow(3, "never_active", "Sara Koch", "sara@northwind.io"),
	]

	test("counts per status, and the filter and search narrow the rows", () => {
		expect(contactCounts(rows)).toEqual({ all: 3, active: 1, dormant: 1, never_active: 1 })
		expect(visibleContacts(rows, "dormant", "").map((row) => row.contact.name)).toEqual(["Paul Becker"])
		expect(visibleContacts(rows, "all", "SARA@").map((row) => row.contact.name)).toEqual(["Sara Koch"])
	})

	test("Sign in as asks once and drops an answer for a dialog closed since", () => {
		const [row] = rows
		if (row === undefined) throw new Error("no row")
		Scene.start(UsersTabNoDeps, { ...props, connectedProviders: ["clerk"] })
			.resolve(
				FetchContacts,
				UsersMessage.SucceededFetchContacts({ page: { items: rows, nextCursor: null } }),
			)
			.subscription(
				Subscription.keyOf("isImpersonator", [orgId, ada]),
				UsersMessage.UpdatedIsImpersonator({ isImpersonator: true }),
			)
			.fire(
				{ ...button("Impersonate"), all: (root) => button("Impersonate").all(root).slice(0, 1) },
				"press",
			)
			.expectExact(
				StartImpersonation.make({ organizationId: orgId, contactId: row.contact.id, attempt: 1 }),
			)
			.keepPending(StartImpersonation)
			.fire(button("Close"), "press")
			.resolve(
				StartImpersonation,
				UsersMessage.SucceededImpersonation({ attempt: 1, url: "https://x" }),
			)
			.expect(byProp("dialog", "title", "Sign in as Lena Fischer"))
			.toBeAbsent()
	})
})

describe("billing", () => {
	test("the payment issue is an overdue open invoice, else a subscription in arrears", () => {
		const detail = {
			openInvoices: [{ dueAt: new Date(NOW - 3 * DAY) }],
			subscriptions: [{ status: "past_due" as const }],
		}
		expect(paymentIssue(detail, NOW)?.daysOverdue).toBe(3)
		// Due a few hours ago reads one day overdue, not zero.
		expect(
			paymentIssue({ ...detail, openInvoices: [{ dueAt: new Date(NOW - 3_600_000) }] }, NOW)
				?.daysOverdue,
		).toBe(1)
		expect(
			paymentIssue({ openInvoices: [], subscriptions: [{ status: "active" as const }] }, NOW),
		).toBeNull()
		expect(paymentIssue({ ...detail, openInvoices: [] }, NOW)?.daysOverdue).toBe(0)
	})

	test("MRR history keeps each month's last value", () => {
		expect(
			monthly([
				{ day: "2026-10-01", value: 1 },
				{ day: "2026-10-31", value: 2 },
				{ day: "2026-11-01", value: 3 },
			]),
		).toEqual([
			{ day: "2026-10-31", value: 2 },
			{ day: "2026-11-01", value: 3 },
		])
	})

	test("the side panel's renewal: a billing subscription beats a paused or unpaid one; never a canceled one", () => {
		const sub = (status: Customers.SubscriptionStatus, planName: string) => ({ status, planName })
		expect(renewingSubscriptionOf([sub("paused", "A"), sub("active", "B")])?.planName).toBe("B")
		expect(renewingSubscriptionOf([sub("unpaid", "A"), sub("paused", "B")])?.planName).toBe("A")
		expect(renewingSubscriptionOf([sub("canceled", "A")])).toBeUndefined()
	})
})

describe("activity", () => {
	test("a day's level is a quarter of the busiest day per step; any activity shows", () => {
		expect([0, 1, 5, 10].map((value) => heatLevel(value, 10))).toEqual([0, 1, 2, 4])
		expect(heatLevel(3, 0)).toBe(0)
	})

	test("days read Today, Yesterday, else their weekday", () => {
		expect(dayHeading(NOW, NOW)[0]).toBe("Today")
		expect(dayHeading(NOW - DAY, NOW)[0]).toBe("Yesterday")
		expect(dayHeading(NOW - 3 * DAY, NOW)[0]).toBe("Monday")
	})
})

const note = (n: number, overrides: Partial<NoteRow> = {}): NoteRow => ({
	id: CustomerNoteId.make(`000000c9-0000-4000-8000-00000000000${n}`),
	accountId,
	authorUserId: ada,
	body: `Note ${n}`,
	pinned: false,
	signalId: null,
	editedAtMs: null,
	createdAtMs: NOW - n * DAY,
	...overrides,
})

describe("notes", () => {
	const notesKey = Subscription.keyOf("notes", [orgId, accountId])

	test("Save note writes it and clears the composer; a failed save puts the text back", () => {
		Scene.start(NotesTabNoDeps, props)
			.subscription(notesKey, NotesMessage.UpdatedNotes({ notes: [note(1, { pinned: true })] }))
			.fire(byProp("textArea", "label", "New note"), "change", { value: "Call them", rev: 1, edit: 0 })
			.fire(button("Save note"), "press")
			.expectExact(
				WriteNote.make({
					organizationId: orgId,
					write: { _tag: "Create", accountId, authorUserId: ada, body: "Call them", pinned: false },
				}),
			)
			.resolve(
				WriteNote,
				NotesMessage.FailedNoteAction({
					action: "create",
					title: "Something went wrong",
					description: "Please try again.",
					draft: { noteId: null, body: "Call them" },
				}),
			)
			.expectExact(
				ShowToast.make({
					toast: {
						intent: "error",
						title: "Something went wrong",
						description: "Please try again.",
					},
				}),
			)
			.expect(byProp("textArea", "label", "New note"))
			.toExist()
	})

	test("Delete asks first, then removes the note at once", () => {
		const own = note(2)
		Scene.start(NotesTabNoDeps, props)
			.subscription(notesKey, NotesMessage.UpdatedNotes({ notes: [own] }))
			.fire(button("Delete"), "press")
			.expect(byProp("dialog", "title", "Delete this note?"))
			.toExist()
			.fire(button("Delete note"), "press")
			.expectExact(WriteNote.make({ organizationId: orgId, write: { _tag: "Delete", noteId: own.id } }))
			.resolve(WriteNote, Component.noop)
			.expect(byProp("dialog", "title", "Delete this note?"))
			.toBeAbsent()
	})
})
