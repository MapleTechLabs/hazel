/** The Customers tools: read only, through the same Customers RPCs the app calls. */
import {
	type Account,
	type AccountDetail,
	type ContactRow,
	CustomersRange,
	type Event as CustomerEvent,
	type Invoice,
	type Kpi,
	LifecycleStage,
	type OverviewResult,
	type Signal,
} from "@hazel/domain/customers"
import { CustomerAccountId, type OrganizationId } from "@hazel/schema"
import { DateTime, Effect, Schema } from "effect"
import type { HazelRpcTag } from "../../../rpc/dispatch"
import { resolveTarget } from "../../../rpc/routing"
import { formatMoney } from "../../../worker/objects/customers/facts"
import { argLimit, decodeOrgId, forward, obj, str, type Tool, type ToolContext, toolError } from "../shared"

const decodeAccountId = Schema.decodeUnknownOption(CustomerAccountId)

const argOrg = (args: Record<string, unknown>) =>
	Effect.fromOption(decodeOrgId(args.organization_id), () =>
		toolError("organization_id must be an organization id (UUID) from list_organizations"),
	)
const argAccount = (args: Record<string, unknown>) =>
	Effect.fromOption(decodeAccountId(args.customer_id), () =>
		toolError("customer_id must be a customer id (UUID) from list_customers"),
	)
const optAccount = (args: Record<string, unknown>) =>
	args.customer_id === undefined || args.customer_id === null
		? Effect.succeed<CustomerAccountId | undefined>(undefined)
		: argAccount(args)
/** A page request: `limit` clamped, `cursor` as the previous answer's `next_cursor`. */
const pageArgs = (args: Record<string, unknown>, fallback: number): PageRequestPayload => {
	const page: PageRequestPayload = { limit: argLimit(args, fallback, 100) }
	if (typeof args.cursor === "string" && args.cursor !== "") page.cursor = args.cursor
	return page
}
/** A Customers page request (`PageRequest` in `@hazel/domain/customers`). */
interface PageRequestPayload {
	limit: number
	cursor?: string
}

/** `customers.accounts.list`'s payload, as far as `list_customers` fills it. */
interface AccountsListPayload extends PageRequestPayload {
	query?: string
	lifecycleStages?: ReadonlyArray<LifecycleStage>
}

/** `customers.signals.open` and `customers.events.list`: one account's, or the org's. */
interface TimelinePayload extends PageRequestPayload {
	accountId?: CustomerAccountId
	types?: ReadonlyArray<string>
}

/** `customers.account.detail`, `customers.contacts.list`, `customers.invoices.list`: one account's. */
interface AccountPayload {
	accountId: CustomerAccountId
	limit?: number
	cursor?: string
}

/** What a customers tool sends, besides the `organizationId` every Customers RPC takes. */
type CustomersReadPayload =
	| { readonly range: CustomersRange }
	| AccountsListPayload
	| TimelinePayload
	| AccountPayload

/** `customers.events.list`'s bounds on `types`. */
const MAX_EVENT_TYPES = 20
const MAX_EVENT_TYPE_LENGTH = 100

/** Event type prefixes: refused when out of bounds, never dropped (a dropped one widens the filter). */
const argEventTypes = (args: Record<string, unknown>) => {
	const raw = args.types
	if (raw === undefined || raw === null) return Effect.succeed<ReadonlyArray<string>>([])
	if (
		!Array.isArray(raw) ||
		raw.length > MAX_EVENT_TYPES ||
		!raw.every((type) => typeof type === "string" && type !== "" && type.length <= MAX_EVENT_TYPE_LENGTH)
	)
		return Effect.fail(
			toolError(
				`types must be a list of at most ${MAX_EVENT_TYPES} prefixes, each 1 to ${MAX_EVENT_TYPE_LENGTH} characters`,
			),
		)
	return Effect.succeed<ReadonlyArray<string>>(raw)
}

/** One literal or a list of them, each one of `allowed`; none given is undefined. */
const optLiterals = <L extends string>(
	args: Record<string, unknown>,
	key: string,
	allowed: ReadonlyArray<L>,
) => {
	const raw = args[key]
	if (raw === undefined || raw === null) return Effect.succeed<ReadonlyArray<L> | undefined>(undefined)
	const values: ReadonlyArray<unknown> = Array.isArray(raw) ? raw : [raw]
	const known = values.filter((value): value is L => allowed.includes(value as L))
	if (known.length !== values.length)
		return Effect.fail(toolError(`${key} must be one or more of ${allowed.join(", ")}`))
	return Effect.succeed<ReadonlyArray<L> | undefined>(known)
}

const isoOf = (at: Date | DateTime.Utc | null | undefined) =>
	at === null || at === undefined ? null : at instanceof Date ? at.toISOString() : DateTime.formatIso(at)

/** Minor units as the currency writes them, e.g. `$1,234.50`. */
const money = formatMoney

/** The object without its null, undefined and empty-list fields: less for the agent to read. */
const compact = (value: Record<string, unknown>) =>
	Object.fromEntries(
		Object.entries(value).filter(
			([, field]) =>
				field !== null && field !== undefined && !(Array.isArray(field) && field.length === 0),
		),
	)

/**
 * A Customers read RPC as the user, the way the app calls it: routed like the RPC (members of the
 * organization only, `rpc/routing.ts`), then run in the org's `CustomersObject`, whose handler
 * authorizes the user again (`customer_members`).
 */
const customersRead = Effect.fn("Mcp.customersRead")(function* <A>(
	ctx: ToolContext,
	tag: HazelRpcTag,
	organizationId: OrganizationId,
	payload: CustomersReadPayload,
) {
	const full = { ...payload, organizationId }
	const target = yield* resolveTarget(tag, full, ctx.user).pipe(
		Effect.catchTags({
			RouteRefusedError: () => Effect.fail(toolError("The user is not a member of this organization")),
			RoutingError: (error) => Effect.fail(toolError(error.message)),
			DatabaseError: (error) =>
				Effect.logError("MCP customers routing failed", { error: error.message }).pipe(
					Effect.andThen(Effect.fail(toolError("Hazel is unavailable; try again shortly"))),
				),
		}),
	)
	if (target.kind !== "customers") return yield* toolError(`${tag} is not a Customers read`)
	return yield* forward<A>(target, tag, full)
})

const customerRow = (account: Account) =>
	compact({
		id: account.id,
		name: account.name,
		domains: account.domains,
		plan: account.planName,
		mrr: money(account.mrrMinor, account.currency),
		lifecycle_stage: account.lifecycleStage,
		last_active_at: isoOf(account.lastActiveAt),
		active_users_30d: account.activeUsers30d,
		open_risks: account.openRiskHigh + account.openRiskMedium + account.openRiskLow,
		open_opportunities: account.openOpportunities || null,
		environment: account.environment,
		primary_customer_id: account.primaryAccountId,
	})

const signalRow = (signal: Signal) =>
	compact({
		id: signal.id,
		customer_id: signal.accountId,
		kind: signal.kind,
		severity: signal.severity,
		status: signal.status,
		title: signal.title,
		reason: signal.reason === "" ? null : signal.reason,
		opened_at: isoOf(signal.openedAt),
		snoozed_until: isoOf(signal.snoozedUntil),
		assignee_user_id: signal.assigneeUserId,
	})

const invoiceRow = (invoice: Invoice) =>
	compact({
		id: invoice.id,
		number: invoice.number,
		status: invoice.status,
		provider: invoice.provider,
		amount_due: money(invoice.amountDueMinor, invoice.currency),
		amount_paid: money(invoice.amountPaidMinor, invoice.currency),
		issued_at: isoOf(invoice.issuedAt),
		due_at: isoOf(invoice.dueAt),
		paid_at: isoOf(invoice.paidAt),
		attempt_count: invoice.attemptCount || null,
		next_retry_at: isoOf(invoice.nextRetryAt),
		decline_reason: invoice.declineReason,
		url: invoice.hostedUrl,
	})

const contactRow = (row: ContactRow) =>
	compact({
		id: row.contact.id,
		name: row.contact.name,
		email: row.contact.email,
		title: row.contact.title,
		role: row.contact.role,
		billing_contact: row.contact.isBillingContact || null,
		status: row.status,
		active_days_30d: row.activity.filter((point) => point.value > 0).length,
		sign_ins_30d: row.contact.signInCount30d,
		events_30d: row.contact.eventCount30d,
		last_seen_at: isoOf(row.contact.lastSeenAt),
	})

const eventRow = (event: CustomerEvent) =>
	compact({
		occurred_at: isoOf(event.occurredAt),
		customer_id: event.accountId,
		provider: event.provider,
		type: event.type,
		title: event.title,
		contact_id: event.contactId,
	})

/** A Customers history page (`Page` in `@hazel/domain/customers`). */
interface PageOf<A> {
	readonly items: ReadonlyArray<A>
	readonly nextCursor: string | null
}

/** A page as a tool answers it: the list always (empty too), `next_cursor` only when there is more. */
const pageOut = <A, R>(key: string, page: PageOf<A>, row: (a: A) => R) =>
	page.nextCursor === null
		? { [key]: page.items.map(row) }
		: { [key]: page.items.map(row), next_cursor: page.nextCursor }

const customerDetail = (detail: AccountDetail, signals: PageOf<Signal>) => {
	const { account } = detail
	return {
		customer: compact({
			...customerRow(account),
			lifecycle_stage_set_by_hand: account.lifecycleStageOverride === null ? null : true,
			owner_user_id: account.ownerUserId,
			tags: account.tags,
			seats_used: account.seatsUsed,
			seats_limit: account.seatsLimit,
			contact_count: account.contactCount,
			active_users_trend_pct: account.activeUsersTrendPct,
			first_seen_at: isoOf(account.firstSeenAt),
			customer_since: isoOf(account.customerSince),
			trial_ends_at: isoOf(account.trialEndsAt),
			churned_at: isoOf(account.churnedAt),
			champion_inactive_since: isoOf(account.championInactiveSince),
			left_out_of_needs_attention: account.attentionMutedAt === null ? null : true,
		}),
		/** Daily active users, oldest first, the last 30 days. */
		active_users_30d_daily: detail.activeUsersSeries.map((point) => point.value),
		open_signals: signals.items.map(signalRow),
		// Left out (undefined) when every open signal is shown.
		more_open_signals:
			signals.nextCursor === null
				? undefined
				: `Not all shown: call list_customer_signals with this customer_id and cursor "${signals.nextCursor}" for the rest`,
		subscriptions: detail.subscriptions.map((sub) =>
			compact({
				plan: sub.planName,
				status: sub.status,
				provider: sub.provider,
				mrr: money(sub.mrrMinor, sub.currency),
				interval: sub.interval,
				quantity: sub.quantity,
				started_at: isoOf(sub.startedAt),
				trial_ends_at: isoOf(sub.trialEndsAt),
				current_period_end: isoOf(sub.currentPeriodEnd),
				cancels_at_period_end: sub.cancelAtPeriodEnd || null,
				canceled_at: isoOf(sub.canceledAt),
				cancellation_reason: sub.cancellationReason,
			}),
		),
		upcoming_invoice: detail.upcomingInvoice === null ? null : invoiceRow(detail.upcomingInvoice),
		open_invoices: detail.openInvoices.map(invoiceRow),
		company: account.companyProfile === null ? null : compact({ ...account.companyProfile, colors: [] }),
		contacts_to_reach: detail.contactsToReach.map(contactRow),
		recent_events: detail.recentEvents.map(eventRow),
		links: detail.refs.flatMap((ref) =>
			ref.externalUrl === null ? [] : [{ provider: ref.provider, url: ref.externalUrl }],
		),
	}
}

const kpiOut = (kpi: Kpi | null, currency?: string) =>
	kpi === null
		? null
		: compact({
				value: currency === undefined ? kpi.value : money(kpi.value, currency),
				previous:
					kpi.previous === null || currency === undefined
						? kpi.previous
						: money(kpi.previous, currency),
				change_pct: kpi.deltaPct,
			})

const overviewOut = (overview: OverviewResult) => {
	const { currency, kpis } = overview
	const movement = (key: "new" | "expansion" | "reactivation" | "contraction" | "churn" | "net") =>
		money(
			overview.mrrMovements.reduce((sum, bucket) => sum + bucket[key], 0),
			currency,
		)
	const brief = (row: OverviewResult["recentNew"][number]) =>
		compact({
			customer_id: row.accountId,
			name: row.name,
			plan: row.planName,
			mrr: money(row.mrrMinor, currency),
			at: isoOf(row.at),
		})
	const mover = (row: OverviewResult["topMovers"]["gainers"][number]) => ({
		customer_id: row.accountId,
		name: row.name,
		avg_daily_active_users: row.currentAvg,
		previous_avg: row.previousAvg,
		change_pct: row.changePct,
	})
	return {
		range: overview.range,
		/** Every amount below: the organization's reporting currency, not each customer's own. */
		reporting_currency: currency,
		has_billing_data: overview.hasData.billing,
		has_activity_data: overview.hasData.activity,
		kpis: compact({
			mrr: kpiOut(kpis.mrrMinor, currency),
			paying_customers: kpiOut(kpis.payingCustomers),
			active_customers: kpiOut(kpis.activeCustomers),
			weekly_active_users: kpiOut(kpis.wau),
			monthly_active_users: kpiOut(kpis.mau),
			revenue_collected: kpiOut(kpis.revenueMinor, currency),
			churned_customers: kpiOut(kpis.logoChurn),
			mrr_at_high_risk: kpiOut(kpis.atRiskMrrMinor, currency),
			net_revenue_retention_pct: kpiOut(kpis.nrrPct),
		}),
		// Without billing data there were no movements to measure: none, not zeros.
		mrr_movements: overview.hasData.billing
			? {
					new: movement("new"),
					expansion: movement("expansion"),
					reactivation: movement("reactivation"),
					contraction: movement("contraction"),
					churn: movement("churn"),
					net: movement("net"),
				}
			: null,
		usage_gainers: overview.topMovers.gainers.map(mover),
		usage_decliners: overview.topMovers.decliners.map(mover),
		recent_churn: overview.recentChurn.map(brief),
		recent_new: overview.recentNew.map(brief),
		new_trials: overview.newTrials.map((trial) => ({ ...brief(trial), status: trial.status })),
	}
}

const orgArg = str("The organization, from list_organizations")
const pageSchema = (fallback: number) => ({
	limit: { type: "integer", minimum: 1, maximum: 100, description: `How many (default ${fallback})` },
	cursor: str("next_cursor from the previous page"),
})

export const customerTools: ReadonlyArray<Tool> = [
	{
		name: "customers_overview",
		title: "Customers overview",
		description:
			"An organization's customer KPIs over a range: MRR, paying and active customers, churn, revenue, net retention, MRR movements, biggest usage gainers and decliners, recent churn, new customers and trials. Amounts are in the organization's reporting currency; has_billing_data and has_activity_data say which data exists.",
		scopes: ["customers:read"],
		readOnly: true,
		inputSchema: obj(
			{
				organization_id: orgArg,
				range: { type: "string", enum: [...CustomersRange.literals], description: "Default 30d" },
			},
			["organization_id"],
		),
		run: Effect.fn("Mcp.customersOverview")(function* (args, ctx) {
			const organizationId = yield* argOrg(args)
			const range = (yield* optLiterals(args, "range", CustomersRange.literals))?.[0] ?? "30d"
			return overviewOut(
				yield* customersRead<OverviewResult>(ctx, "customers.overview", organizationId, {
					range,
				}),
			)
		}),
	},
	{
		name: "list_customers",
		title: "List customers",
		description:
			"An organization's customer accounts, highest MRR first: plan, MRR, lifecycle stage, last activity and open risk count. Filter by name or domain, or lifecycle stage.",
		scopes: ["customers:read"],
		readOnly: true,
		inputSchema: obj(
			{
				organization_id: orgArg,
				query: str("Name or domain contains this"),
				lifecycle_stage: {
					type: "array",
					items: { type: "string", enum: [...LifecycleStage.literals] },
					description: "Only these lifecycle stages",
				},
				...pageSchema(25),
			},
			["organization_id"],
		),
		run: Effect.fn("Mcp.listCustomers")(function* (args, ctx) {
			const organizationId = yield* argOrg(args)
			const lifecycleStages = yield* optLiterals(args, "lifecycle_stage", LifecycleStage.literals)
			const query = typeof args.query === "string" ? args.query.trim().slice(0, 200) : ""
			const payload: AccountsListPayload = pageArgs(args, 25)
			if (query !== "") payload.query = query
			if (lifecycleStages !== undefined) payload.lifecycleStages = lifecycleStages
			const page = yield* customersRead<PageOf<Account>>(
				ctx,
				"customers.accounts.list",
				organizationId,
				payload,
			)
			return pageOut("customers", page, customerRow)
		}),
	},
	{
		name: "get_customer",
		title: "Get customer",
		description:
			"One customer in full: usage trend, open risks and opportunities, subscriptions, upcoming and unpaid invoices, company profile, who to reach, recent activity and links to the billing and auth providers.",
		scopes: ["customers:read"],
		readOnly: true,
		inputSchema: obj({ organization_id: orgArg, customer_id: str("The customer, from list_customers") }, [
			"organization_id",
			"customer_id",
		]),
		run: Effect.fn("Mcp.getCustomer")(function* (args, ctx) {
			const organizationId = yield* argOrg(args)
			const accountId = yield* argAccount(args)
			const detail = yield* customersRead<AccountDetail>(
				ctx,
				"customers.account.detail",
				organizationId,
				{
					accountId,
				},
			)
			const signals = yield* customersRead<PageOf<Signal>>(
				ctx,
				"customers.signals.open",
				organizationId,
				{
					accountId,
					limit: 20,
				},
			)
			return customerDetail(detail, signals)
		}),
	},
	{
		name: "list_customer_signals",
		title: "List customer signals",
		description:
			"Open risks and opportunities (the Needs attention queue), highest priority first: one customer's, or the whole organization's when customer_id is omitted.",
		scopes: ["customers:read"],
		readOnly: true,
		inputSchema: obj(
			{ organization_id: orgArg, customer_id: str("Only this customer's"), ...pageSchema(25) },
			["organization_id"],
		),
		run: Effect.fn("Mcp.listCustomerSignals")(function* (args, ctx) {
			const organizationId = yield* argOrg(args)
			const accountId = yield* optAccount(args)
			const payload: TimelinePayload = pageArgs(args, 25)
			if (accountId !== undefined) payload.accountId = accountId
			const page = yield* customersRead<PageOf<Signal>>(
				ctx,
				"customers.signals.open",
				organizationId,
				payload,
			)
			return pageOut("signals", page, signalRow)
		}),
	},
	{
		name: "list_customer_contacts",
		title: "List customer contacts",
		description:
			"A customer's people, most recently active first: title, role, billing contact, active / dormant / never active, and their activity over 30 days.",
		scopes: ["customers:read"],
		readOnly: true,
		inputSchema: obj(
			{
				organization_id: orgArg,
				customer_id: str("The customer, from list_customers"),
				...pageSchema(25),
			},
			["organization_id", "customer_id"],
		),
		run: Effect.fn("Mcp.listCustomerContacts")(function* (args, ctx) {
			const organizationId = yield* argOrg(args)
			const accountId = yield* argAccount(args)
			const page = yield* customersRead<PageOf<ContactRow>>(
				ctx,
				"customers.contacts.list",
				organizationId,
				{
					accountId,
					...pageArgs(args, 25),
				},
			)
			return pageOut("contacts", page, contactRow)
		}),
	},
	{
		name: "list_customer_events",
		title: "List customer events",
		description:
			"The activity timeline, newest first (billing, sign-ups, signals, notes...): one customer's, or the whole organization's when customer_id is omitted. types filters by type prefix, e.g. invoice. or signal.opened.",
		scopes: ["customers:read"],
		readOnly: true,
		inputSchema: obj(
			{
				organization_id: orgArg,
				customer_id: str("Only this customer's"),
				types: {
					type: "array",
					items: { type: "string", minLength: 1, maxLength: MAX_EVENT_TYPE_LENGTH },
					maxItems: MAX_EVENT_TYPES,
					description: `Type prefixes to keep (at most ${MAX_EVENT_TYPES}, each 1 to ${MAX_EVENT_TYPE_LENGTH} characters)`,
				},
				...pageSchema(25),
			},
			["organization_id"],
		),
		run: Effect.fn("Mcp.listCustomerEvents")(function* (args, ctx) {
			const organizationId = yield* argOrg(args)
			const accountId = yield* optAccount(args)
			const types = yield* argEventTypes(args)
			const payload: TimelinePayload = pageArgs(args, 25)
			if (accountId !== undefined) payload.accountId = accountId
			if (types.length > 0) payload.types = types
			const page = yield* customersRead<PageOf<CustomerEvent>>(
				ctx,
				"customers.events.list",
				organizationId,
				payload,
			)
			return pageOut("events", page, eventRow)
		}),
	},
	{
		name: "list_customer_invoices",
		title: "List customer invoices",
		description:
			"A customer's invoices, newest first: amounts due and paid, status, due and paid dates, failed payment attempts and decline reasons.",
		scopes: ["customers:read"],
		readOnly: true,
		inputSchema: obj(
			{
				organization_id: orgArg,
				customer_id: str("The customer, from list_customers"),
				...pageSchema(20),
			},
			["organization_id", "customer_id"],
		),
		run: Effect.fn("Mcp.listCustomerInvoices")(function* (args, ctx) {
			const organizationId = yield* argOrg(args)
			const accountId = yield* argAccount(args)
			const page = yield* customersRead<PageOf<Invoice>>(
				ctx,
				"customers.invoices.list",
				organizationId,
				{
					accountId,
					...pageArgs(args, 20),
				},
			)
			return pageOut("invoices", page, invoiceRow)
		}),
	},
]
