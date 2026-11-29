// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The customer page's Billing tab (today's `page/customers/detail/billing-tab.ts`): a payment issue,
 * the subscriptions, the MRR history and the invoices.
 */
import { Command, Component, UiSchema } from "@effect/ui"
import { billingProviders, invoiceProviders } from "@hazel/customer-integrations"
import { HazelRpc } from "@hazel/client-data"
import * as Customers from "@hazel/domain/customers"
import { CHECKOUT_ABANDONED } from "@hazel/domain/customers"
import { CustomerAccountId, OrganizationId } from "@hazel/schema"
import { Hazel } from "@hazel/ui/vocabulary/index"
import type { BadgeStyle, BadgeTone, Content } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Schema } from "effect"
import { formatDate, formatMoney, formatMonthLong, formatMonthShort } from "../../data/format"
import { providerOf, safeSourceUrl, sourcesLabel } from "../../data/providers"
import { msOf } from "../../data/queries"
import { stageBadge } from "../../ui/badges"
import { TabEvents } from "./events"
import {
	appendPage,
	GetAccountSeries,
	isPageSettled,
	LOADING_PAGE,
	pageArgs,
	pageFooter,
	paged,
	sectionTitle,
	TabProps,
} from "./shared"

// MODEL

export const BillingModel = Schema.Struct({
	invoices: paged(Customers.Invoice.Schema),
	mrrAttempt: Schema.Int,
})
export type BillingModel = typeof BillingModel.Type

export const BillingMessage = UiSchema.TaggedEnum({
	SucceededFetchInvoices: { page: Customers.Page(Customers.Invoice.Schema) },
	FailedFetchInvoices: {},
	PressedMore: {},
	PressedRetryMrr: {},
	PressedCopy: { text: Schema.String, label: Schema.String },
})
export type BillingMessage = typeof BillingMessage.Type
const M = BillingMessage

// COMMANDS

/** A page of the customer's invoices, newest first. */
export class FetchInvoices extends Command.Service<FetchInvoices>()("hazel/customers/detail/FetchInvoices", {
	args: {
		organizationId: OrganizationId,
		accountId: CustomerAccountId,
		cursor: Schema.NullOr(Schema.String),
	},
	success: BillingMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			return ({ cursor, ...args }) =>
				rpc("customers.invoices.list", { ...args, ...pageArgs(cursor) }).pipe(
					Effect.map((page) => M.SucceededFetchInvoices({ page })),
					Effect.tapError((error) => Effect.logWarning("customer invoices failed", error)),
					Effect.orElseSucceed(() => M.FailedFetchInvoices()),
				)
		}),
	)
}

// COMPONENT

const BillingTabDef = Hazel.component({
	name: "CustomerBillingTab",
	props: TabProps,
	model: BillingModel,
	message: BillingMessage,
	events: TabEvents,
	queries: {
		mrr: {
			query: GetAccountSeries,
			args: ({ props, model }) => ({
				organizationId: props.organizationId,
				accountId: props.account.id,
				metricKeys: ["mrr"],
				range: "12m" as const,
				attempt: model.mrrAttempt,
			}),
		},
	},
})

type H = Parameters<Parameters<typeof BillingTabDef.make>[0]["view"]>[0]
type Look = Readonly<{ label: string; tone: BadgeTone; style: BadgeStyle }>

const DAY_MS = 86_400_000

const INTERVAL_LABEL = { month: "Monthly", year: "Yearly", other: "Custom" } as const

const SUBSCRIPTION_STATUS = {
	trialing: { label: "Trialing", tone: "info", style: "solid" },
	active: { label: "Active", tone: "success", style: "solid" },
	past_due: { label: "Past due", tone: "warning", style: "solid" },
	unpaid: { label: "Unpaid", tone: "danger", style: "solid" },
	paused: { label: "Paused", tone: "neutral", style: "solid" },
	canceled: { label: "Canceled", tone: "neutral", style: "outline" },
} as const satisfies Record<Customers.SubscriptionStatus, Look>

const INVOICE_STATUS = {
	draft: { label: "Draft", tone: "neutral", style: "outline" },
	open: { label: "Open", tone: "danger", style: "solid" },
	paid: { label: "Paid", tone: "success", style: "solid" },
	uncollectible: { label: "Uncollectible", tone: "danger", style: "solid" },
	void: { label: "Void", tone: "neutral", style: "solid" },
	upcoming: { label: "Upcoming", tone: "neutral", style: "outline" },
} as const satisfies Record<Customers.InvoiceStatus, Look>

const badgeOf = (h: H, look: Look) => h.badge.tone(look.tone).style(look.style).label(look.label)

/** An open invoice past its due date, or a subscription in arrears: the billing banner. */
export const paymentIssue = <
	I extends Pick<Customers.Invoice, "dueAt">,
	S extends Pick<Customers.Subscription, "status">,
>(
	detail: Readonly<{ openInvoices: ReadonlyArray<I>; subscriptions: ReadonlyArray<S> }>,
	nowMs: number,
) => {
	const msOrNull = (date: Customers.Invoice["dueAt"]) => (date === null ? null : msOf(date))
	const invoice =
		detail.openInvoices.find((entry) => {
			const due = msOrNull(entry.dueAt)
			return due !== null && due < nowMs
		}) ?? null
	const subscription =
		detail.subscriptions.find((entry) => entry.status === "past_due" || entry.status === "unpaid") ?? null
	if (invoice === null && subscription === null) return null
	// Due earlier today is a day overdue, not "0 days".
	const due = invoice === null ? null : msOrNull(invoice.dueAt)
	return {
		invoice,
		subscription,
		daysOverdue: due === null ? 0 : Math.max(1, Math.floor((nowMs - due) / DAY_MS)),
	}
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

// BANNER

const banner = (h: H, detail: Customers.AccountDetail) => {
	const { nowMs } = h.props
	const issue = paymentIssue(detail, nowMs)
	if (issue === null) return null
	const now = new Date(nowMs)
	const { invoice } = issue
	const billingEmail =
		detail.contactsToReach.find((row) => row.contact.isBillingContact)?.contact.email ??
		(typeof detail.account.attributes["billingEmail"] === "string"
			? detail.account.attributes["billingEmail"]
			: null)
	const recordLink = [
		...(invoice === null ? [] : [{ provider: invoice.provider, url: invoice.hostedUrl }]),
		...invoiceProviders.map((provider) => ({
			provider,
			url: detail.refs.find((ref) => ref.provider === provider)?.externalUrl ?? null,
		})),
	].flatMap(({ provider, url }) => {
		const href = safeSourceUrl(provider, url)
		return href === null ? [] : [{ href, label: `Open in ${providerOf(provider).name}` }]
	})[0]
	const title =
		invoice === null
			? `The subscription is ${issue.subscription?.status.replace("_", " ")}`
			: `Invoice ${invoice.number === null ? "" : `${invoice.number} `}for ${formatMoney(invoice.amountDueMinor, invoice.currency, { cents: true })} failed ${plural(invoice.attemptCount, "time")} and is ${plural(issue.daysOverdue, "day")} overdue`
	const details = [
		invoice?.declineReason ?? null,
		invoice?.nextRetryAt == null
			? null
			: `The provider tries again on ${formatDate(invoice.nextRetryAt, { now })}.`,
	].filter((part) => part !== null)
	return h.banner
		.key("payment")
		.tone("danger")
		.title(title)
		.description(details.length === 0 ? undefined : details.join("\n"))
		.actions(
			billingEmail === null
				? null
				: h.button
						.label("Copy billing email")
						.icon("copy")
						.variant("outline")
						.size("xsmall")
						.on("press", M.PressedCopy({ text: billingEmail, label: "Billing email" })),
			recordLink === undefined ? null : h.link.label(recordLink.label).href(recordLink.href),
		)
}

// SUBSCRIPTIONS

const fact = (h: H, label: string, value: string, tone?: "danger") =>
	h.stack
		.key(label)
		.density("tight")
		.children(
			h.text.role("caption").tone("muted").children(label),
			h.text
				.role("label")
				.tone(tone ?? "default")
				.children(value),
		)

const subscriptionCard = (h: H, subscription: Customers.Subscription, overdue: Customers.Invoice | null) => {
	const now = new Date(h.props.nowMs)
	const abandoned =
		subscription.status === "canceled" && subscription.cancellationReason === CHECKOUT_ABANDONED
	const status: Look = abandoned
		? { label: "Checkout abandoned", tone: "neutral", style: "outline" }
		: SUBSCRIPTION_STATUS[subscription.status]
	const date = (value: Customers.Subscription["startedAt"]) =>
		value === null ? "—" : formatDate(value, { now, withYear: true })
	return h.frame.key(subscription.id).children(
		h.stack
			.axis("horizontal")
			.align("start")
			.children(
				h.stack.density("tight").children(
					h.text.role("caption").tone("muted").children("Subscription"),
					h.stack
						.axis("horizontal")
						.align("center")
						.density("compact")
						.wrap()
						.children(
							h.heading.children(subscription.planName ?? "Unnamed plan"),
							badgeOf(h, status),
						),
				),
				h.spacer,
				h.stack
					.density("none")
					.align("end")
					.children(
						h.stack
							.axis("horizontal")
							.align("center")
							.density("tight")
							.children(
								h.text
									.role("title")
									.strong()
									.numeric()
									.children(formatMoney(subscription.mrrMinor, subscription.currency)),
								h.text.role("caption").tone("muted").children("MRR"),
							),
						h.stack
							.axis("horizontal")
							.align("center")
							.density("tight")
							.children(
								h.text.role("code").tone("muted").children(subscription.externalId),
								h.button
									.label("Copy Subscription ID")
									.icon("copy")
									.iconOnly()
									.variant("ghost")
									.size("xsmall")
									.on(
										"press",
										M.PressedCopy({
											text: subscription.externalId,
											label: "Subscription ID",
										}),
									),
							),
					),
			),
		h.divider,
		// HAZEL-GAP(pk6-facts-grid): today's eight facts sit in a grid split by hairlines, two columns on a phone; here a grid of label-over-value stacks, one column on a phone.
		h.grid
			.columns("4")
			.density("cozy")
			.children(
				fact(h, "Interval", INTERVAL_LABEL[subscription.interval]),
				fact(h, "Seats", String(subscription.quantity)),
				fact(h, "Current period ends", abandoned ? "—" : date(subscription.currentPeriodEnd)),
				overdue === null
					? fact(h, "Started", abandoned ? "—" : date(subscription.startedAt))
					: fact(
							h,
							"Amount overdue",
							formatMoney(overdue.amountDueMinor - overdue.amountPaidMinor, overdue.currency, {
								cents: true,
							}),
							"danger",
						),
				fact(h, "Cancel at period end", subscription.cancelAtPeriodEnd ? "Yes" : "No"),
				fact(
					h,
					"Payment method",
					subscription.paymentMethod?.last4
						? `${subscription.paymentMethod.brand ?? "Card"} •••• ${subscription.paymentMethod.last4}`
						: "—",
				),
				fact(h, "Trial ends", date(subscription.trialEndsAt)),
				fact(
					h,
					abandoned ? "Abandoned" : "Canceled",
					subscription.canceledAt === null
						? "—"
						: `${date(subscription.canceledAt)}${!abandoned && subscription.cancellationReason ? ` · ${subscription.cancellationReason}` : ""}`,
				),
			),
	)
}

// MRR HISTORY

/** The last value of each month (MRR is a level, not a flow). */
export const monthly = (
	points: ReadonlyArray<Customers.SeriesPoint>,
): ReadonlyArray<Customers.SeriesPoint> => {
	const byMonth = new Map<string, Customers.SeriesPoint>()
	for (const point of points) byMonth.set(point.day.slice(0, 7), point)
	return [...byMonth.values()]
}

const mrrHistory = (h: H) => {
	const result = h.queries.mrr
	const series = result._tag === "Success" ? result.value[0] : undefined
	const months = monthly(series?.points ?? [])
	const currency = h.props.account.currency
	const first = months[0]?.value ?? 0
	const last = months.at(-1)?.value ?? 0
	const change = last - first
	return h.frame.key("mrr").children(
		sectionTitle(h, "MRR history", h.text.role("caption").tone("muted").children("Last 12 months")),
		result._tag === "Failure"
			? h.emptyState
					.key("failed")
					.title("Couldn't load the MRR history.")
					.action(
						h.button
							.label("Try again")
							.variant("outline")
							.size("small")
							.on("press", M.PressedRetryMrr()),
					)
			: series === undefined
				? h.chart.key("loading").kind("stackedBar").size("medium").loading()
				: h.stack
						.key("history")
						.density("cozy")
						.children(
							h.stack
								.key("net")
								.density("none")
								.children(
									h.text.role("caption").tone("muted").children("Net change, 12 months"),
									h.text
										.role("title")
										.strong()
										.numeric()
										.tone(change > 0 ? "success" : change < 0 ? "danger" : "default")
										.children(
											`${formatMoney(change, currency, { signed: true })}${first === 0 ? "" : ` (${Math.round((change / first) * 100)}%)`}`,
										),
								),
							h.chart
								.key("chart")
								.kind("stackedBar")
								.size("medium")
								.label("MRR at the end of each month, last 12 months")
								.format("currency")
								.currency(currency)
								.series([
									{
										key: "mrr",
										label: "MRR",
										tone: "series1",
										values: months.map((point) => point.value),
									},
								])
								.labels(months.map((point) => formatMonthShort(point.day)))
								.headings(months.map((point) => formatMonthLong(point.day))),
						),
	)
}

// INVOICES

const INVOICE_COLUMNS: ReadonlyArray<Content.TableColumn> = [
	{ key: "number", label: "Invoice", width: "regular" },
	{ key: "status", label: "Status", width: "regular" },
	{ key: "amount", label: "Amount", align: "end", width: "regular" },
	{ key: "issued", label: "Issued", width: "regular", optional: true },
	{ key: "due", label: "Due", width: "regular", optional: true },
	{ key: "paid", label: "Paid", width: "fill", optional: true },
]

const invoiceRow = (h: H, invoice: Customers.Invoice) => {
	const now = new Date(h.props.nowMs)
	const date = (value: Customers.Invoice["dueAt"]) =>
		value === null ? "—" : formatDate(value, { now, withYear: true })
	const cell = (column: string, content: unknown) => h.tableCell.column(column).children(content as never)
	const href = safeSourceUrl(invoice.provider, invoice.hostedUrl)
	const number = invoice.number ?? "—"
	return h.tableRow
		.key(invoice.id)
		.title(invoice.number ?? "Invoice")
		.children(
			cell(
				"number",
				invoice.status === "upcoming"
					? h.text.role("label").tone("muted").children("Upcoming")
					: href === null
						? h.text.role("label").children(number)
						: h.link.label(number).href(href),
			),
			cell("status", h.stack.axis("horizontal").children(badgeOf(h, INVOICE_STATUS[invoice.status]))),
			cell(
				"amount",
				h.text
					.role("label")
					.numeric()
					.children(formatMoney(invoice.amountDueMinor, invoice.currency, { cents: true })),
			),
			cell("issued", h.text.role("label").children(date(invoice.issuedAt))),
			cell("due", h.text.role("label").children(date(invoice.dueAt))),
			cell(
				"paid",
				invoice.paidAt !== null
					? h.text
							.role("label")
							.children(
								`${date(invoice.paidAt)}${invoice.attemptCount > 1 ? ` · attempt ${invoice.attemptCount}` : ""}`,
							)
					: invoice.status === "open"
						? h.text
								.role("label")
								.tone("danger")
								.children(`Unpaid · ${plural(invoice.attemptCount, "failed attempt")}`)
						: h.text.role("label").tone("muted").children("—"),
			),
		)
}

const invoicesCard = (h: H, model: BillingModel, detail: Customers.AccountDetail) => {
	const upcoming = detail.upcomingInvoice
	const rows = [
		...(upcoming === null ? [] : [upcoming]),
		...model.invoices.items.filter((invoice) => invoice.id !== upcoming?.id),
	]
	return h.frame
		.key("invoices")
		.surface("flush")
		.children(
			h.stack.inset("bar").children(
				h.stack
					.axis("horizontal")
					.align("center")
					.density("compact")
					.children(
						h.heading.children("Invoices"),
						h.text.role("label").tone("muted").numeric().children(String(rows.length)),
					),
			),
			h.table
				.label("Invoices")
				.columns(INVOICE_COLUMNS)
				.loading(model.invoices.status === "Loading" && model.invoices.items.length === 0)
				.loadingRows(5)
				.children(...rows.map((invoice) => invoiceRow(h, invoice))),
			model.invoices.status === "Loaded" && rows.length === 0
				? h.emptyState.key("empty").title("No invoices yet.")
				: null,
			pageFooter(h, {
				status: model.invoices.status,
				hasMore: model.invoices.nextCursor !== null,
				label: "Show more",
				onMore: M.PressedMore(),
				isEmpty: model.invoices.items.length === 0,
				failure: "Couldn't load invoices.",
			}),
		)
}

// UPDATE

const fetchPage = (props: TabProps, cursor: string | null) =>
	FetchInvoices.make({ organizationId: props.organizationId, accountId: props.account.id, cursor })

export const BillingTabNoDeps = BillingTabDef.make({
	init: ($) => $.set({ invoices: LOADING_PAGE, mrrAttempt: 0 }).run(fetchPage($.props, null)),
	update: {
		SucceededFetchInvoices: ($, { page }) =>
			$.evolve({ invoices: (invoices) => appendPage(invoices, page, (invoice) => invoice.id) }),
		FailedFetchInvoices: ($) =>
			$.evolve({ invoices: (invoices) => ({ ...invoices, status: "Failed" as const }) }),
		PressedMore: ($) =>
			isPageSettled($.model.invoices)
				? $.model
				: $.evolve({ invoices: (invoices) => ({ ...invoices, status: "Loading" as const }) }).run(
						fetchPage($.props, $.model.invoices.nextCursor),
					),
		PressedRetryMrr: ($) => $.evolve({ mrrAttempt: (attempt) => attempt + 1 }),
		PressedCopy: ($, { text, label }) => $.emit(TabEvents.RequestedCopy({ text, label })),
	},
	view: (h, model) => {
		const { detail, account } = h.props
		if (detail === null)
			return h.progress.key("billing-loading").style("spinner").label("Loading billing...")
		const issue = paymentIssue(detail, h.props.nowMs)
		return h.stack
			.key("billing")
			.density("regular")
			.children(
				banner(h, detail),
				...(detail.subscriptions.length === 0
					? [
							h.frame
								.key("no-subscription")
								.surface("inset")
								.children(
									h.stack
										.axis("horizontal")
										.align("center")
										.density("cozy")
										.children(
											stageBadge(h, account.lifecycleStage),
											h.text
												.role("label")
												.tone("muted")
												.children(
													`No subscription from ${sourcesLabel(billingProviders)} for this customer.`,
												),
										),
								),
						]
					: detail.subscriptions.map((subscription) =>
							subscriptionCard(
								h,
								subscription,
								issue?.invoice?.subscriptionId === subscription.id ? issue.invoice : null,
							),
						)),
				mrrHistory(h),
				invoicesCard(h, model, detail),
			)
	},
})

export const billingTabLayer = Layer.mergeAll(FetchInvoices.layer, GetAccountSeries.layer)

/** The tab on the host's RPC client. */
export const BillingTab = BillingTabNoDeps.pipe(Component.provide(billingTabLayer))
