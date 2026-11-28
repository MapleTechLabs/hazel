import type { FixtureServer } from "../fixture-socket"
import type { PageFixture } from "../page-fixture"
import { adaUserId, designChannelId, generalChannelId, orgId, userRows } from "../snapshot"

/**
 * `/hazel/customers/<Northwind>`: three customers (Northwind between Acme and Umbrella, so prev and
 * next both go somewhere), Northwind enriched and linked to #general and #design, with tags, flags,
 * a note, a Stripe record and an active subscription.
 */

const NOW = Date.parse("2026-11-26T15:00:00Z")
const DAY = 24 * 60 * 60 * 1000
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString()

const id = (group: number, index: number) =>
	`${group.toString(16).padStart(8, "0")}-0000-4000-8000-${index.toString(16).padStart(12, "0")}`

export const northwindId = id(0xc1, 2)
const graceUserId = userRows[1]?.id ?? adaUserId

const company = {
	domain: "northwind.io",
	name: "Northwind Labs",
	description: "Northwind builds logistics software for mid-size shippers: routing, tracking and billing.",
	industry: "Software",
	subindustry: "Logistics software",
	employeeRange: "51-200",
	employeeCount: 140,
	headquarters: {
		street: null,
		city: "Berlin",
		region: null,
		postalCode: null,
		country: "Germany",
		countryCode: "DE",
	},
	foundedYear: 2017,
	companyType: "private",
	operatingStatus: null,
	stock: null,
	funding: {
		stage: "series_b",
		totalUsd: 42_000_000,
		rounds: [{ type: "series_b", date: "2025-03-12", amountUsd: 30_000_000 }],
	},
	revenue: { minUsd: 10_000_000, maxUsd: 25_000_000 },
	socials: [],
	pages: [],
	colors: [],
	logoUrl: null,
}

const account = (
	index: number,
	name: string,
	overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> => ({
	id: id(0xc1, index),
	organizationId: orgId,
	name,
	domains: [],
	logoUrl: null,
	ownerUserId: null,
	lifecycleStage: "active",
	lifecycleStageOverride: null,
	planName: "Team",
	mrrMinor: 49_000,
	currency: "USD",
	trialListMrrMinor: null,
	trialEndsAt: null,
	seatsUsed: null,
	seatsLimit: null,
	contactCount: 4,
	activeUsers30d: 3,
	activeUsersTrendPct: null,
	openRiskHigh: 0,
	openRiskMedium: 0,
	openRiskLow: 0,
	openOpportunities: 0,
	championContactId: null,
	championInactiveSince: null,
	lastActiveContactId: null,
	firstSeenAt: at(400),
	lastActiveAt: at(1),
	customerSince: at(380),
	churnedAt: null,
	tags: [],
	attributes: {},
	featureFlags: {},
	attentionMutedAt: null,
	attentionMutedUntil: null,
	attentionMutedByUserId: null,
	fieldSources: {},
	primaryAccountId: null,
	environment: null,
	companyProfile: null,
	companyCheckedAt: null,
	createdAt: at(400),
	updatedAt: at(1),
	deletedAt: null,
	...overrides,
})

const northwind = account(2, "Northwind Labs", {
	domains: ["northwind.io"],
	ownerUserId: graceUserId,
	planName: "Business",
	mrrMinor: 129_900,
	seatsUsed: 18,
	seatsLimit: 25,
	contactCount: 12,
	tags: ["enterprise", "eu"],
	attributes: { region: "EU", plan: "business" },
	featureFlags: { new_billing: true, beta_routing: true, legacy_export: false },
	fieldSources: { lifecycleStage: "stripe", region: "stripe" },
	companyProfile: company,
	companyCheckedAt: at(3),
})

const accounts = [account(1, "Acme Robotics"), northwind, account(3, "Umbrella Health", { mrrMinor: 0 })]

const subscription = {
	id: id(0xc5, 1),
	accountId: northwindId,
	provider: "stripe",
	externalId: "sub_northwind",
	planName: "Business",
	status: "active",
	mrrMinor: 129_900,
	listMrrMinor: null,
	currency: "USD",
	interval: "month",
	quantity: 1,
	startedAt: at(380),
	trialEndsAt: null,
	currentPeriodEnd: new Date(NOW + 12 * DAY).toISOString(),
	cancelAtPeriodEnd: false,
	canceledAt: null,
	cancellationReason: null,
	paymentMethod: null,
	createdAt: at(380),
	updatedAt: at(10),
}

const ref = {
	id: id(0xc6, 1),
	connectionId: id(0xc7, 1),
	provider: "stripe",
	entityType: "account",
	entityId: northwindId,
	accountId: northwindId,
	externalId: "cus_Northwind42",
	name: "Northwind Labs GmbH",
	externalUrl: "https://dashboard.stripe.com/customers/cus_Northwind42",
	matchMethod: "domain",
	matchedByUserId: null,
	matchedAt: at(380),
	lastSyncedAt: at(0.1),
	staleAt: null,
	createdAt: at(380),
	updatedAt: at(0.1),
}

const links = [generalChannelId, designChannelId].map((channelId, index) => ({
	id: id(0xc8, index + 1),
	organizationId: orgId,
	accountId: northwindId,
	channelId,
	linkedBy: index === 0 ? adaUserId : null,
	createdAt: at(30),
	updatedAt: at(30),
	deletedAt: null,
}))

const notes = [
	{
		id: id(0xc9, 1),
		organizationId: orgId,
		accountId: northwindId,
		authorUserId: adaUserId,
		body: "Renewal call booked for December. They want SSO before then.",
		pinned: true,
		signalId: null,
		editedAt: null,
		createdAt: at(2),
		updatedAt: at(2),
		deletedAt: null,
	},
]

const flags = ["new_billing", "beta_routing", "legacy_export", "dark_launch"].map((key, index) => ({
	id: id(0xca, index + 1),
	organizationId: orgId,
	key,
	createdBy: adaUserId,
	createdAt: at(60),
}))

export const seedCustomers = (server: FixtureServer) => {
	server.write("customers", orgId, "customer_accounts", accounts)
	server.write("customers", orgId, "customer_channel_links", links)
	server.write("customers", orgId, "customer_notes", notes)
	server.write("customers", orgId, "customer_feature_flags", flags)
}

const fixture: PageFixture = {
	seed: seedCustomers,
	rpcs: {
		"customers.account.detail": () => ({
			account: northwind,
			refs: [ref],
			subscriptions: [subscription],
			upcomingInvoice: null,
			openInvoices: [],
			activeUsersSeries: [],
			contactsToReach: [],
			recentEvents: [],
		}),
		"customers.channel.suggestions": () => ({ items: [] }),
		"customers.account.series": () => ({ series: [] }),
	},
}

export default fixture

// THE TABS (`customer-detail-users`, `-billing`, `-activity`, `-notes`)

/** `YYYY-MM-DD`, `daysAgo` days before the pinned clock. */
const dayOf = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString().slice(0, 10)

/** A deterministic wave, so both sides draw the same bars. */
const wave = (index: number, base: number, swing: number) =>
	Math.max(0, Math.round(base + swing * Math.sin(index / 3) + ((index * 7) % 5)))

const daily = (days: number, value: (index: number) => number) =>
	Array.from({ length: days }, (_, index) => ({ day: dayOf(days - 1 - index), value: value(index) }))

const series = (metricKey: string, name: string, points: ReadonlyArray<object>) => ({
	metricKey,
	name,
	unit: null,
	points,
	limit: null,
})

const contact = (
	index: number,
	name: string,
	email: string,
	overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> => ({
	id: id(0xcb, index),
	accountId: northwindId,
	email,
	name,
	avatarUrl: null,
	title: null,
	role: "member",
	isBillingContact: false,
	joinedAt: at(200),
	firstActiveAt: at(190),
	lastSeenAt: at(index),
	lastSignInAt: at(index),
	signInCount30d: 20 - index,
	eventCount30d: 140 - index * 9,
	attributes: {},
	fieldSources: {},
	createdAt: at(200),
	updatedAt: at(1),
	deletedAt: null,
	...overrides,
})

const contactRows = [
	{
		contact: contact(1, "Lena Fischer", "lena@northwind.io", { title: "Head of Ops", role: "admin" }),
		status: "active",
		activity: daily(30, (index) => wave(index, 4, 3)),
		otherAccounts: [
			{
				accountId: id(0xc1, 1),
				name: "Acme Robotics",
				logoUrl: null,
				environment: null,
				lifecycleStage: "active",
				role: "member",
				lastSeenAt: at(5),
			},
		],
	},
	{
		contact: contact(2, "Jonas Weber", "jonas@northwind.io", { title: "Engineer" }),
		status: "active",
		activity: daily(30, (index) => (index % 4 === 0 ? 0 : wave(index, 2, 2))),
		otherAccounts: [],
	},
	{
		contact: contact(3, "Mia Schulz", "mia@northwind.io", { isBillingContact: true, role: "billing" }),
		status: "active",
		activity: daily(30, (index) => (index % 6 === 0 ? 1 : 0)),
		otherAccounts: [],
	},
	{
		contact: contact(40, "Paul Becker", "paul@northwind.io", { lastSeenAt: at(40), signInCount30d: 0 }),
		status: "dormant",
		activity: daily(30, () => 0),
		otherAccounts: [],
	},
	{
		contact: contact(5, "Sara Koch", "sara@northwind.io", {
			lastSeenAt: null,
			lastSignInAt: null,
			firstActiveAt: null,
			signInCount30d: 0,
			eventCount30d: 0,
		}),
		status: "never_active",
		activity: daily(30, () => 0),
		otherAccounts: [],
	},
]

const invoice = (index: number, monthsAgo: number, overrides: Partial<Record<string, unknown>> = {}) => ({
	id: id(0xcc, index),
	accountId: northwindId,
	subscriptionId: id(0xc5, 1),
	provider: "stripe",
	externalId: `in_northwind_${index}`,
	number: `NW-${String(1040 + index)}`,
	status: "paid",
	amountDueMinor: 129_900,
	amountPaidMinor: 129_900,
	currency: "USD",
	issuedAt: at(monthsAgo * 30 + 18),
	dueAt: at(monthsAgo * 30 + 4),
	paidAt: at(monthsAgo * 30 + 4),
	attemptCount: 1,
	nextRetryAt: null,
	declineReason: null,
	hostedUrl: `https://invoice.stripe.com/i/northwind_${index}`,
	createdAt: at(monthsAgo * 30 + 18),
	updatedAt: at(monthsAgo * 30 + 4),
	...overrides,
})

const invoices = [
	invoice(6, 0, { attemptCount: 2 }),
	invoice(5, 1),
	invoice(4, 2),
	invoice(3, 3),
	invoice(2, 4, { amountDueMinor: 99_000, amountPaidMinor: 99_000 }),
]

const event = (
	index: number,
	hoursAgo: number,
	provider: string,
	type: string,
	title: string,
	data: Record<string, unknown> = {},
	actorUserId: string | null = null,
) => ({
	id: id(0xcd, index),
	accountId: northwindId,
	contactId: null,
	provider,
	type,
	title,
	data,
	occurredAt: new Date(NOW - hoursAgo * 60 * 60 * 1000).toISOString(),
	externalId: null,
	actorUserId,
	createdAt: new Date(NOW - hoursAgo * 60 * 60 * 1000).toISOString(),
})

const events = [
	event(1, 3, "hazel", "note.created", "Note added", { noteId: notes[0]?.id }, adaUserId),
	event(2, 26, "stripe", "invoice.paid", "Invoice NW-1046 paid", { amountMinor: 129_900, currency: "USD" }),
	event(3, 30, "hazel", "signal.done", "Seats near limit marked done", { outcome: "contacted" }, adaUserId),
	event(4, 74, "stripe", "subscription.plan_changed", "Plan changed to Business", {
		fromMrrMinor: 99_000,
		toMrrMinor: 129_900,
	}),
	event(5, 98, "hazel", "contact.joined", "Sara Koch joined"),
]

const year = daily(365, (index) => (index % 7 === 5 || index % 7 === 6 ? 0 : wave(index, 3, 4)))
const months = Array.from({ length: 12 }, (_, index) => ({
	day: dayOf((11 - index) * 30),
	value: index < 4 ? 99_000 : 129_900,
}))

/** The overview's data plus each tab's: users, invoices, events, the MRR and activity series. */
export const tabsFixture: PageFixture = {
	seed: (server) => {
		seedCustomers(server)
		server.write("customers", orgId, "customer_notes", [
			...notes,
			{
				...notes[0],
				id: id(0xc9, 2),
				authorUserId: graceUserId,
				body: "Asked about **SAML** and an EU data residency addendum.\n\n- Legal reviewing the DPA\n- Follow up next week",
				pinned: false,
				createdAt: at(9),
				updatedAt: at(9),
			},
		])
	},
	rpcs: {
		...fixture.rpcs,
		"customers.contacts.list": () => ({ items: contactRows, nextCursor: null }),
		"customers.invoices.list": () => ({ items: invoices, nextCursor: null }),
		"customers.events.list": () => ({ items: events, nextCursor: null }),
		"customers.account.series": (payload) => {
			const keys = Array.isArray(payload.metricKeys) ? payload.metricKeys : []
			if (keys.includes("mrr")) return { series: [series("mrr", "MRR", months)] }
			if (payload.range === "12m") return { series: [series("active_users", "Active users", year)] }
			return {
				series: [
					series(
						"active_users",
						"Active users",
						daily(30, (index) => wave(index, 3, 2)),
					),
				],
			}
		},
	},
}
