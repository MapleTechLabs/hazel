// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The customer page's Overview tab (today's `page/customers/detail/overview-tab.ts`), read top to
 * bottom as "what needs me, how are they doing, what happened": the open signals with their actions,
 * one strip of numbers, support in a line, usage, then pinned notes and recent activity.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { integrationOf } from "@hazel/customer-integrations"
import { ClientData, HazelRpc } from "@hazel/client-data"
import * as Customers from "@hazel/domain/customers"
import { CustomerSignalId, OrganizationId, UserId } from "@hazel/schema"
import { Hazel } from "@hazel/ui/vocabulary/index"
import type { Content } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Schema } from "effect"
import { withData } from "../../../app/live"
import { Navigate, ShowToast } from "../../../app/requests"
import { errorToast } from "../../../modals/feedback"
import { makeCustomerActions } from "../../data/actions"
import {
	formatCount,
	formatDate,
	formatDay,
	formatDayLong,
	formatDeltaPct,
	formatRelative,
	formatWeekdayTime,
} from "../../data/format"
import { accountLabelOf } from "../../data/groups"
import { makeIssueData, IssueRow } from "../../data/issues"
import { makeCustomerQueries, SignalRow } from "../../data/queries"
import { IssueSlaRow, makeSlaQueries, overdueByMs } from "../../data/sla"
import { isSnoozeKey, SNOOZE_KEYS, snoozeUntil } from "../../queue/menus"
import { failureCopy, failureOf, SignalAction, SignalActionFailure } from "../../queue/actions"
import { rangePicker } from "../../ui/filter-bar"
import { personLabel, sourceMark } from "../../ui/identity"
import { queueAction } from "../../ui/queue-row"
import { customerHref } from "../../detail/model"
import { formatResponse, formatWithin, GetSupportReport } from "../support/report"
import {
	actorOf,
	eventTime,
	GetAccountSeries,
	memberOf,
	MetricRow,
	metricsStream,
	noteBlocks,
	NoteRow,
	notesStream,
	sectionTitle,
	sortedNotes,
	TabProps,
} from "./shared"

// MODEL

export const OverviewModel = Schema.Struct({
	/** Live rows; null until each query answers. */
	signals: Schema.NullOr(Schema.Array(SignalRow)),
	notes: Schema.NullOr(Schema.Array(NoteRow)),
	metrics: Schema.Array(MetricRow),
	supportIssues: Schema.NullOr(Schema.Array(IssueRow)),
	supportSlas: Schema.Array(IssueSlaRow),
	usageMetric: Schema.String,
	usageRange: Customers.CustomersRange,
	/** Counts "Try again" on the Support line's first response. */
	supportAttempt: Schema.Int,
})
export type OverviewModel = typeof OverviewModel.Type

export const OverviewMessage = UiSchema.TaggedEnum({
	UpdatedSignals: { signals: Schema.Array(SignalRow) },
	UpdatedNotes: { notes: Schema.Array(NoteRow) },
	UpdatedMetrics: { metrics: Schema.Array(MetricRow) },
	UpdatedSupportIssues: { issues: Schema.Array(IssueRow) },
	UpdatedSupportSlas: { slas: Schema.Array(IssueSlaRow) },
	SelectedMetric: { id: Schema.String },
	SelectedRange: { range: Customers.CustomersRange },
	SelectedSnooze: { signalId: CustomerSignalId, id: Schema.String },
	SelectedDone: { signalId: CustomerSignalId, id: Schema.String },
	SelectedMore: { signalId: CustomerSignalId, id: Schema.String },
	PressedRetrySupport: {},
	PressedFullTimeline: {},
	FailedSignalAction: { action: SignalAction, reason: SignalActionFailure },
})
export type OverviewMessage = typeof OverviewMessage.Type
const M = OverviewMessage

// COMMANDS

const Silent = Schema.Union([OverviewMessage, Component.Noop])

const settled = (action: SignalAction) =>
	Effect.match({
		onSuccess: (): OverviewMessage | Component.Noop => Component.noop,
		onFailure: (error: unknown): OverviewMessage | Component.Noop =>
			M.FailedSignalAction({ action, reason: failureOf(error) }),
	})

/** One signal action, optimistic: snooze until, done with an outcome, or (un)assign. */
export class ActOnSignal extends Command.Service<ActOnSignal>()("hazel/customers/detail/ActOnSignal", {
	args: {
		organizationId: OrganizationId,
		userId: UserId,
		signalId: CustomerSignalId,
		action: Schema.Union([
			Schema.TaggedStruct("Snooze", { untilMs: Schema.Finite }),
			Schema.TaggedStruct("Done", { outcome: Customers.SignalOutcome }),
			Schema.TaggedStruct("Assign", { assigneeUserId: Schema.NullOr(UserId) }),
		]),
	},
	success: Silent,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const data = yield* ClientData
			const rpc = yield* HazelRpc
			const { assignSignalAction, markSignalDoneAction, snoozeSignalAction } = makeCustomerActions(data)
			return ({ organizationId, userId, signalId, action }) => {
				const target = { organizationId, signalId }
				const run =
					action._tag === "Snooze"
						? Effect.asVoid(
								snoozeSignalAction({ ...target, userId, until: new Date(action.untilMs) }),
							)
						: action._tag === "Done"
							? Effect.asVoid(
									markSignalDoneAction({ ...target, userId, outcome: action.outcome }),
								)
							: Effect.asVoid(
									assignSignalAction({ ...target, assigneeUserId: action.assigneeUserId }),
								)
				return run.pipe(
					Effect.provideService(HazelRpc, rpc),
					Effect.tapCause((cause) => Effect.logWarning("signal action failed", cause)),
					settled(action._tag === "Snooze" ? "snooze" : action._tag === "Done" ? "done" : "assign"),
				)
			}
		}),
	)
}

// COMPONENT

const OverviewTabDef = Hazel.component({
	name: "CustomerOverviewTab",
	props: TabProps,
	model: OverviewModel,
	message: OverviewMessage,
	queries: {
		usage: {
			query: GetAccountSeries,
			args: ({ props, model }) => ({
				organizationId: props.organizationId,
				accountId: props.account.id,
				metricKeys: [model.usageMetric],
				range: model.usageRange,
				attempt: 0,
			}),
		},
		// The 30-day Support report: this customer's row is the median first response.
		support: {
			query: GetSupportReport,
			args: ({ props, model }) => ({
				organizationId: props.organizationId,
				range: "30d" as const,
				attempt: model.supportAttempt,
			}),
		},
	},
})

type H = Parameters<Parameters<typeof OverviewTabDef.make>[0]["view"]>[0]

// SIGNALS

const SNOOZE_LABEL = { tomorrow: "Tomorrow", in_3_days: "In 3 days", next_week: "Next week" } as const

const OUTCOME_LABEL = {
	contacted: "Contacted",
	fixed: "Fixed",
	not_an_issue: "Not an issue",
	other: "Other",
} as const satisfies Record<Customers.SignalOutcome, string>

const ASSIGN_ME = "assign_me"
const UNASSIGN = "unassign"
const OPEN_QUEUE = "open_queue"

// HAZEL-GAP(pk6-menu-entry-hint): today each snooze option shows its wake time at the row's end; here it follows the label.
const snoozeEntries = (nowMs: number): Content.MenuGroups => [
	{
		entries: SNOOZE_KEYS.map((key) => ({
			id: key,
			label: `${SNOOZE_LABEL[key]} · ${formatWeekdayTime(snoozeUntil(key, new Date(nowMs)))}`,
		})),
	},
]

const doneEntries: Content.MenuGroups = [
	{
		entries: Customers.SignalOutcome.literals.map((outcome) => ({
			id: outcome,
			label: OUTCOME_LABEL[outcome],
		})),
	},
]

const moreEntries: Content.MenuGroups = [
	{
		entries: [
			{ id: ASSIGN_ME, label: "Assign to me" },
			{ id: UNASSIGN, label: "Unassign" },
		],
	},
	{ entries: [{ id: OPEN_QUEUE, label: "Open in Needs attention" }] },
]

const SEVERITY_RANK = { high: 0, medium: 1, low: 2 } as const satisfies Record<
	Customers.SignalSeverity,
	number
>

/** Open first, then the most severe, then the newest. */
const byUrgency = (left: SignalRow, right: SignalRow): number =>
	(left.status === "snoozed" ? 1 : 0) - (right.status === "snoozed" ? 1 : 0) ||
	SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity] ||
	right.openedAtMs - left.openedAtMs

/**
 * Open and snoozed signals of this account: its own, and on an environment the customer-wide ones its
 * primary holds (not the primary's own environment-level ones).
 */
export const openSignalsOf = (
	signals: ReadonlyArray<SignalRow>,
	accountId: string,
	primaryId: string | null,
): ReadonlyArray<SignalRow> =>
	signals
		.filter(
			(signal) =>
				(signal.status === "open" || signal.status === "snoozed") &&
				(signal.accountId === accountId ||
					(signal.accountId === primaryId &&
						!Customers.ENVIRONMENT_TEMPLATES.includes(signal.template))),
		)
		.toSorted(byUrgency)

const signalRow = (h: H, signal: SignalRow, index: number) => {
	const { props } = h
	const now = new Date(props.nowMs)
	const assignee =
		signal.assigneeUserId === null || signal.assigneeUserId === props.account.ownerUserId
			? null
			: memberOf(props, signal.assigneeUserId)
	return h.stack
		.key(signal.id)
		.density("compact")
		.children(
			index === 0 ? null : h.divider,
			h.stack
				.axis("horizontal")
				.align("center")
				.density("compact")
				.wrap()
				.children(
					h.badge.style("plain").severity(signal.severity),
					h.text.role("label").strong().children(signal.title),
					h.text
						.role("caption")
						.tone("muted")
						.children(
							signal.status === "snoozed" && signal.snoozedUntilMs !== null
								? `snoozed until ${formatDate(new Date(signal.snoozedUntilMs), { now })}`
								: formatDate(new Date(signal.openedAtMs), { now }),
						),
				),
			h.text.role("label").tone("subtle").children(signal.reason),
			h.stack
				.axis("horizontal")
				.align("center")
				.density("snug")
				.wrap()
				.children(
					h.menu
						.key("snooze")
						.label("Snooze")
						.entries(snoozeEntries(props.nowMs))
						.trigger(
							queueAction(h, {
								label: signal.status === "snoozed" ? "Change snooze" : "Snooze",
								icon: "clock",
							}),
						)
						.on("select", ({ id }) => M.SelectedSnooze({ signalId: signal.id, id })),
					h.menu
						.key("done")
						.label("Done")
						.entries(doneEntries)
						.trigger(queueAction(h, { label: "Done", icon: "check" }))
						.on("select", ({ id }) => M.SelectedDone({ signalId: signal.id, id })),
					h.menu
						.key("more")
						.label("More actions")
						.entries(moreEntries)
						.trigger(queueAction(h, { label: "More actions", icon: "dots", iconOnly: true }))
						.on("select", ({ id }) => M.SelectedMore({ signalId: signal.id, id })),
					// The owner is in the header; an assignee is worth naming only when it is someone else.
					assignee === null ? null : h.spacer,
					assignee === null ? null : personLabel(h, assignee),
				),
		)
}

/** What needs someone, first on the page; left out with nothing open. */
const attentionSection = (h: H, model: OverviewModel) => {
	const { props } = h
	const signals = openSignalsOf(model.signals ?? [], props.account.id, props.primary?.id ?? null)
	if (signals.length === 0) return null
	return h.frame.key("attention").children(
		h.stack
			.axis("horizontal")
			.align("center")
			.children(
				h.text
					.role("caption")
					.tone("muted")
					.children(
						signals.length === 1
							? "Needs attention"
							: `Needs attention · ${formatCount(signals.length)}`,
					),
				h.spacer,
				h.link.key("queue").label("Queue").href(`/${props.orgSlug}/customers/attention`),
			),
		props.primary === null
			? null
			: h.stack
					.key("primary-note")
					.axis("horizontal")
					.density("tight")
					.wrap()
					.children(
						h.text
							.role("label")
							.tone("muted")
							.children("Customer-wide signals are raised on its primary,"),
						h.link
							.tone("inline")
							.label(accountLabelOf(props.primary))
							.href(customerHref(props.orgSlug, props.primary.id)),
					),
		...signals.map((signal, index) => signalRow(h, signal, index)),
	)
}

// PULSE

const pulseStat = (
	h: H,
	options: Readonly<{
		id: string
		label: string
		value: string
		suffix?: string
		detail?: string
		tone?: "success" | "danger"
	}>,
) =>
	h.stack
		.key(options.id)
		.density("none")
		.children(
			h.text.role("caption").tone("muted").truncate().children(options.label),
			h.stack
				.axis("horizontal")
				.align("center")
				.density("tight")
				.children(
					h.text
						.role("title")
						.strong()
						.numeric()
						.tone(options.tone ?? "default")
						.children(options.value),
					options.suffix === undefined
						? null
						: h.text.role("label").tone("muted").numeric().children(options.suffix),
				),
			options.detail === undefined
				? null
				: h.text.role("caption").tone("muted").truncate().children(options.detail),
		)

// HAZEL-GAP(pk6-pulse-hairlines): today's three cells share one card split by hairlines (two and one on a phone); here they are a grid in one card, one column on a phone.
const pulse = (h: H) => {
	const { account, detail, nowMs } = h.props
	const trend = account.activeUsersTrendPct
	const lastActiveName =
		detail?.contactsToReach.find((row) => row.contact.id === detail.account.lastActiveContactId)?.contact
			.name ?? undefined
	return h.frame.key("pulse").children(
		h.grid
			.columns("3")
			.density("cozy")
			.children(
				pulseStat(h, {
					id: "active-users",
					label: "Active users",
					value: formatCount(account.activeUsers30d),
					suffix: `/ ${formatCount(account.contactCount)}`,
					detail: "Last 30 days",
				}),
				pulseStat(h, {
					id: "usage-trend",
					label: "Usage",
					value: trend === null ? "—" : formatDeltaPct(Math.round(trend)),
					tone:
						trend === null || Math.abs(trend) < 5 ? undefined : trend < 0 ? "danger" : "success",
					detail: "7d vs prior 28d",
				}),
				pulseStat(h, {
					id: "last-active",
					label: "Last active",
					value:
						account.lastActiveAtMs === null
							? "Never"
							: formatRelative(new Date(account.lastActiveAtMs), new Date(nowMs)),
					detail: lastActiveName ?? undefined,
				}),
			),
	)
}

// SUPPORT

/**
 * Open issues, how many are overdue (live), and the median first response over 30 days, in one
 * line. Left out for a customer with no support history.
 */
const supportLine = (h: H, model: OverviewModel) => {
	const { props } = h
	const issues = model.supportIssues ?? []
	const report = h.queries.support
	const row =
		report._tag === "Success"
			? (report.value.byAccount.find((entry) => entry.key === props.account.id) ?? null)
			: null
	if (issues.length === 0 && row === null) return null
	const open = issues.filter((issue) => issue.status !== "closed")
	const slasById = new Map(model.supportSlas.map((sla) => [sla.id, sla]))
	const overdue = open.filter((issue) => overdueByMs(slasById.get(issue.id), props.nowMs) !== null).length
	const part = (key: string, value: string, label: string, tone?: "danger") =>
		h.stack
			.key(key)
			.axis("horizontal")
			.align("center")
			.density("snug")
			.children(
				h.text
					.role("label")
					.strong()
					.numeric()
					.tone(tone ?? "default")
					.children(value),
				h.text.role("label").tone("muted").children(label),
			)
	return h.frame.key("support").children(
		h.stack
			.axis("horizontal")
			.align("center")
			.density("cozy")
			.wrap()
			.children(
				h.text.role("label").strong().children("Support"),
				part("open", formatCount(open.length), open.length === 1 ? "open issue" : "open issues"),
				part("overdue", formatCount(overdue), "overdue", overdue > 0 ? "danger" : undefined),
				report._tag === "Failure"
					? h.button
							.key("retry")
							.label("First response couldn't load · Retry")
							.icon("refresh")
							.variant("ghost")
							.size("xsmall")
							.on("press", M.PressedRetrySupport())
					: part(
							"response",
							report._tag === "Success"
								? formatResponse(row?.firstResponse.medianMs ?? null)
								: "…",
							row?.firstResponse.withinPct == null
								? "median first response · 30d"
								: `median first response · ${formatWithin(row.firstResponse.withinPct)} in SLA`,
						),
				h.spacer,
				h.link.key("inbox").label("Support inbox").href(`/${props.orgSlug}/customers/inbox`),
			),
	)
}

// USAGE

const DEFAULT_METRIC = { key: "active_users", name: "Active users", unit: null, provider: null } as const

const metricEntries = (metrics: ReadonlyArray<MetricRow>, selected: string): Content.MenuGroups => [
	{
		entries: (metrics.length === 0 ? [DEFAULT_METRIC] : metrics).map((metric) => ({
			id: metric.key,
			label: metric.name,
			checked: metric.key === selected,
		})),
	},
]

const usageSection = (h: H, model: OverviewModel) => {
	const { props } = h
	const result = h.queries.usage
	const series = result._tag === "Success" ? result.value[0] : undefined
	const metric = model.metrics.find((row) => row.key === model.usageMetric)
	const metricName = series?.name ?? metric?.name ?? DEFAULT_METRIC.name
	// Built-ins read plainly by name; a source's metric needs its unit.
	const unit = metric?.provider == null ? null : metric.unit
	const unitSource =
		metric?.provider != null &&
		unit === null &&
		integrationOf(metric.provider)?.capabilities.meteredLimits === true
			? metric.provider
			: null
	const points = series?.points ?? []
	const values = points.map((point) => point.value)
	// HAZEL-GAP(pk6-chart-unit): today's tooltip and axis carry the metric's unit (`12 GB`); `chart` formats plain numbers.
	return h.stack
		.key("usage")
		.density("cozy")
		.children(
			sectionTitle(
				h,
				"Usage",
				h.stack
					.axis("horizontal")
					.align("center")
					.density("compact")
					.wrap()
					.children(
						h.menu
							.key("metric")
							.label("Metric")
							.entries(metricEntries(model.metrics, model.usageMetric))
							.trigger(
								h.button
									.label(metricName)
									.detail(unit ?? undefined)
									.trailingIcon("chevron-down")
									.variant("outline")
									.size("xsmall"),
							)
							.on("select", ({ id }) => M.SelectedMetric({ id })),
						unitSource === null
							? null
							: h.link
									.key("set-unit")
									.label("Set unit")
									.href(`/${props.orgSlug}/customers/settings/sources/${unitSource}`),
						rangePicker(h, {
							selected: model.usageRange,
							onSelect: (range) => M.SelectedRange({ range }),
							caption: null,
						}),
					),
			),
			result._tag === "Failure"
				? h.emptyState.key("usage-failed").title("Couldn't load usage.")
				: series === undefined
					? h.chart.key("usage-loading").kind("stackedBar").size("small").loading()
					: values.every((value) => value === 0)
						? h.emptyState.key("usage-empty").title("No usage recorded in this range.")
						: h.chart
								.key("usage-chart")
								.kind("stackedBar")
								.size("small")
								.label(`${metricName}${unit === null ? "" : ` (${unit})`}, daily`)
								.series([{ key: "value", label: metricName, tone: "series1", values }])
								.labels(points.map((point) => formatDay(point.day)))
								.headings(points.map((point) => formatDayLong(point.day))),
		)
}

// ACTIVITY

/** Pinned notes, then the latest events: one feed, the way the Activity tab reads in full. */
const activitySection = (h: H, model: OverviewModel) => {
	const { props } = h
	const now = new Date(props.nowMs)
	const pinned = sortedNotes(model.notes ?? [])
		.filter((note) => note.pinned)
		.slice(0, 3)
	const events = props.detail?.recentEvents ?? []
	return h.stack
		.key("activity")
		.density("compact")
		.children(
			sectionTitle(
				h,
				"Activity",
				h.button
					.key("full-timeline")
					.label("Full timeline")
					.variant("quiet")
					.size("xsmall")
					.on("press", M.PressedFullTimeline()),
			),
			...pinned.map((note) =>
				h.frame
					.key(note.id)
					.surface("muted")
					.children(
						h.stack
							.axis("horizontal")
							.align("start")
							.density("cozy")
							.children(
								h.icon.name("pin"),
								h.stack.density("tight").children(
									h.richText.key("body").blocks(noteBlocks(note.body)),
									h.text
										.role("caption")
										.tone("muted")
										.children(
											`${memberOf(props, note.authorUserId)?.name ?? "Someone"} · ${formatDate(new Date(note.createdAtMs), { now })}`,
										),
								),
							),
					),
			),
			events.length === 0
				? h.text
						.key("no-events")
						.role("label")
						.tone("muted")
						.children(props.detail === null ? "Loading…" : "No activity yet.")
				: h.stack
						.key("events")
						.density("none")
						.children(
							...events.map((event) =>
								h.stack
									.key(event.id)
									.axis("horizontal")
									.align("center")
									.density("cozy")
									.children(
										sourceMark(h, event.provider, { size: "xs" }),
										h.text.role("label").truncate().children(event.title),
										h.spacer,
										h.text
											.role("caption")
											.tone("muted")
											.children(
												`${actorOf(props, event)} · ${eventTime(event, props.nowMs)}`,
											),
									),
							),
						),
		)
}

// UPDATE

const writerOf = (props: TabProps) =>
	props.userId === null ? null : { organizationId: props.organizationId, userId: props.userId }

const patchSignal = (
	model: OverviewModel,
	signalId: CustomerSignalId,
	patch: (signal: SignalRow) => SignalRow,
): OverviewModel["signals"] =>
	model.signals?.map((signal) => (signal.id === signalId ? patch(signal) : signal)) ?? null

export const OverviewTabNoDeps = OverviewTabDef.make({
	init: () => ({
		signals: null,
		notes: null,
		metrics: [],
		supportIssues: null,
		supportSlas: [],
		usageMetric: "active_users",
		usageRange: "30d" as const,
		supportAttempt: 0,
	}),
	update: {
		UpdatedSignals: ($, { signals }) => $.evolve({ signals: () => signals }),
		UpdatedNotes: ($, { notes }) => $.evolve({ notes: () => notes }),
		UpdatedMetrics: ($, { metrics }) => $.evolve({ metrics: () => metrics }),
		UpdatedSupportIssues: ($, { issues }) => $.evolve({ supportIssues: () => issues }),
		UpdatedSupportSlas: ($, { slas }) => $.evolve({ supportSlas: () => slas }),
		SelectedMetric: ($, { id }) => $.evolve({ usageMetric: id }),
		SelectedRange: ($, { range }) => $.evolve({ usageRange: range }),
		PressedRetrySupport: ($) => $.evolve({ supportAttempt: (attempt) => attempt + 1 }),
		PressedFullTimeline: ($) =>
			$.run(
				Navigate.make({
					href: customerHref($.props.orgSlug, $.props.account.id, "activity"),
					replace: false,
				}),
			),
		SelectedSnooze: ($, { signalId, id }) => {
			const writer = writerOf($.props)
			if (writer === null || !isSnoozeKey(id)) return $.model
			const untilMs = snoozeUntil(id, new Date($.props.nowMs)).getTime()
			return $.evolve({
				signals: (signals) =>
					patchSignal({ ...$.model, signals }, signalId, (row) => ({
						...row,
						status: "snoozed",
						snoozedUntilMs: untilMs,
						snoozedAtMs: $.props.nowMs,
						snoozedByUserId: writer.userId,
					})),
			}).run(ActOnSignal.make({ ...writer, signalId, action: { _tag: "Snooze", untilMs } }))
		},
		SelectedDone: ($, { signalId, id }) => {
			const writer = writerOf($.props)
			const outcome = Customers.SignalOutcome.literals.find((literal) => literal === id)
			if (writer === null || outcome === undefined) return $.model
			return $.evolve({
				signals: (signals) =>
					patchSignal({ ...$.model, signals }, signalId, (row) => ({
						...row,
						status: "done",
						outcome,
						resolvedAtMs: $.props.nowMs,
						resolvedByUserId: writer.userId,
					})),
			}).run(ActOnSignal.make({ ...writer, signalId, action: { _tag: "Done", outcome } }))
		},
		SelectedMore: ($, { signalId, id }) => {
			const writer = writerOf($.props)
			if (id === OPEN_QUEUE)
				return $.run(
					Navigate.make({ href: `/${$.props.orgSlug}/customers/attention`, replace: false }),
				)
			if (writer === null || (id !== ASSIGN_ME && id !== UNASSIGN)) return $.model
			const assigneeUserId = id === ASSIGN_ME ? writer.userId : null
			return $.evolve({
				signals: (signals) =>
					patchSignal({ ...$.model, signals }, signalId, (row) => ({ ...row, assigneeUserId })),
			}).run(ActOnSignal.make({ ...writer, signalId, action: { _tag: "Assign", assigneeUserId } }))
		},
		FailedSignalAction: ($, { action, reason }) =>
			$.run(
				ShowToast.make({
					toast: errorToast(failureCopy(action, reason)),
				}),
			),
	},
	subscriptions: ({ props }) => {
		const { organizationId } = props
		const accountId = props.account.id
		return [
			Subscription.make("signals", [organizationId], () =>
				withData((data) =>
					makeCustomerQueries(data).signalsStream(organizationId, (signals) =>
						M.UpdatedSignals({ signals }),
					),
				),
			),
			Subscription.make("notes", [organizationId, accountId], () =>
				withData((data) =>
					notesStream(data)(organizationId, accountId, (notes) => M.UpdatedNotes({ notes })),
				),
			),
			Subscription.make("metrics", [organizationId], () =>
				withData((data) =>
					metricsStream(data)(organizationId, (metrics) => M.UpdatedMetrics({ metrics })),
				),
			),
			Subscription.make("supportIssues", [organizationId, accountId], () =>
				withData((data) =>
					makeIssueData(data).accountIssuesStream(organizationId, accountId, (issues) =>
						M.UpdatedSupportIssues({ issues }),
					),
				),
			),
			Subscription.make("supportSlas", [organizationId, accountId], () =>
				withData((data) =>
					makeSlaQueries(data).accountIssueSlasStream(organizationId, accountId, (slas) =>
						M.UpdatedSupportSlas({ slas }),
					),
				),
			),
		]
	},
	view: (h, model) =>
		h.stack
			.key("overview")
			.density("relaxed")
			.children(
				attentionSection(h, model),
				h.stack.key("numbers").density("cozy").children(pulse(h), supportLine(h, model)),
				usageSection(h, model),
				activitySection(h, model),
			),
})

export const overviewTabLayer = Layer.mergeAll(
	GetAccountSeries.layer,
	GetSupportReport.layer,
	ActOnSignal.layer,
)

/** The tab on the host's data and RPC client. */
export const OverviewTab = OverviewTabNoDeps.pipe(Component.provide(overviewTabLayer))
