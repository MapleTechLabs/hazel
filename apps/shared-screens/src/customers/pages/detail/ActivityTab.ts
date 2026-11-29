// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The customer page's Activity tab (today's `page/customers/detail/activity-tab.ts`): the year at a
 * glance as a calendar of daily active users, then the timeline by day, filtered by source and type,
 * paged.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { integrations } from "@hazel/customer-integrations"
import { HazelRpc } from "@hazel/client-data"
import * as Customers from "@hazel/domain/customers"
import { CustomerAccountId, OrganizationId } from "@hazel/schema"
import { Hazel } from "@hazel/ui/vocabulary/index"
import type { Content } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Schema } from "effect"
import { withData } from "../../../app/live"
import { formatDayLong } from "../../data/format"
import { sourceLabel } from "../../data/providers"
import { msOf } from "../../data/queries"
import { sourceMark } from "../../ui/identity"
import { eventDetail } from "./event-detail"
import {
	appendPage,
	GetAccountSeries,
	isPageSettled,
	LOADING_PAGE,
	memberOf,
	noteBlocks,
	NoteRow,
	notesStream,
	pageArgs,
	pageFooter,
	paged,
	TabProps,
} from "./shared"

// MODEL

export const EventType = Schema.Literals(["all", "billing", "signals", "contacts", "notes"])
export type EventType = typeof EventType.Type

/** `customers.events.list` type prefixes per filter. */
export const EVENT_TYPE_PREFIXES = {
	all: [],
	billing: ["invoice.", "subscription."],
	signals: ["signal."],
	contacts: ["contact."],
	notes: ["note."],
} as const satisfies Record<EventType, ReadonlyArray<string>>

const ALL_SOURCES = "all"

export const ActivityModel = Schema.Struct({
	events: paged(Customers.Event.Schema),
	provider: Schema.NullOr(Customers.CustomerSource),
	type: EventType,
	/** Each filter change asks again; an answer for older filters is dropped. */
	filterVersion: Schema.Int,
	notes: Schema.NullOr(Schema.Array(NoteRow)),
	selectedDay: Schema.NullOr(Schema.String),
	yearAttempt: Schema.Int,
})
export type ActivityModel = typeof ActivityModel.Type

export const ActivityMessage = UiSchema.TaggedEnum({
	UpdatedNotes: { notes: Schema.Array(NoteRow) },
	SucceededFetchEvents: { version: Schema.Int, page: Customers.Page(Customers.Event.Schema) },
	FailedFetchEvents: { version: Schema.Int },
	PressedMore: {},
	PickedSource: { selected: Schema.Array(Schema.String) },
	SelectedType: { id: Schema.String },
	SelectedDay: { date: Schema.String },
	PressedRetryYear: {},
})
export type ActivityMessage = typeof ActivityMessage.Type
const M = ActivityMessage

// COMMANDS

/** A page of the account's timeline, newest first; `version` names the filters it was asked for. */
export class FetchEvents extends Command.Service<FetchEvents>()("hazel/customers/detail/FetchEvents", {
	args: {
		organizationId: OrganizationId,
		accountId: CustomerAccountId,
		version: Schema.Int,
		providers: Schema.Array(Customers.CustomerSource),
		types: Schema.Array(Schema.String),
		cursor: Schema.NullOr(Schema.String),
	},
	success: ActivityMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			return ({ version, cursor, ...args }) =>
				// Empty lists filter nothing, as absent ones do.
				rpc("customers.events.list", { ...args, ...pageArgs(cursor) }).pipe(
					Effect.map((page) => M.SucceededFetchEvents({ version, page })),
					Effect.tapError((error) => Effect.logWarning("customer events failed", error)),
					Effect.orElseSucceed(() => M.FailedFetchEvents({ version })),
				)
		}),
	)
}

// COMPONENT

const ActivityTabDef = Hazel.component({
	name: "CustomerActivityTab",
	props: TabProps,
	model: ActivityModel,
	message: ActivityMessage,
	queries: {
		year: {
			query: GetAccountSeries,
			args: ({ props, model }) => ({
				organizationId: props.organizationId,
				accountId: props.account.id,
				metricKeys: ["active_users"],
				range: "12m" as const,
				attempt: model.yearAttempt,
			}),
		},
	},
})

type H = Parameters<Parameters<typeof ActivityTabDef.make>[0]["view"]>[0]

const TYPE_LABEL = {
	all: "All events",
	billing: "Billing",
	signals: "Signals",
	contacts: "Contacts",
	notes: "Notes",
} as const satisfies Record<EventType, string>

const SOURCES: ReadonlyArray<Customers.CustomerSource> = [
	...integrations.map((integration) => integration.id),
	"hazel",
]

const dayFormat = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric" })
const timeFormat = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })

const dayKey = (ms: number) => new Date(ms).toDateString()

/** `Today`, `Yesterday`, else the weekday; with the date beside it. */
export const dayHeading = (ms: number, nowMs: number): readonly [string, string] => {
	const [weekday = "", ...rest] = dayFormat.format(ms).split(", ")
	const date = rest.join(", ")
	if (dayKey(ms) === dayKey(nowMs)) return ["Today", `${weekday.slice(0, 3)}, ${date}`]
	if (dayKey(ms) === dayKey(nowMs - 86_400_000)) return ["Yesterday", date]
	return [weekday, date]
}

/** None for zero, else a quarter of the busiest day's value per step: any activity shows. */
export const heatLevel = (value: number, max: number): Content.HeatmapDay["level"] =>
	value <= 0 || max <= 0 ? 0 : (Math.min(4, Math.max(1, Math.ceil((value / max) * 4))) as 1 | 2 | 3 | 4)

const activeUsers = (count: number) =>
	`${count === 0 ? "No" : count} active ${count === 1 ? "user" : "users"}`

// CALENDAR

/** The year at a glance: a day's square shaded by how many of the account's people were active. */
// HAZEL-GAP(pk6-heatmap-caption): today's key reads "Each square is a day, shaded by its active users" beside the legend; here the caption sits over the calendar's own legend.
const yearCalendar = (h: H, model: ActivityModel) => {
	const result = h.queries.year
	const points = result._tag === "Success" ? (result.value[0]?.points ?? []) : undefined
	const activeDays = points?.filter((point) => point.value > 0).length ?? 0
	const busiest = points?.reduce<Customers.SeriesPoint | undefined>(
		(most, point) => (point.value > (most?.value ?? 0) ? point : most),
		undefined,
	)
	const title =
		points === undefined
			? "Activity in the last year"
			: activeDays === 0
				? "No activity in the last year"
				: `${activeDays} active ${activeDays === 1 ? "day" : "days"} in the last year`
	const detail =
		busiest === undefined
			? null
			: `Busiest on ${formatDayLong(busiest.day)}, ${activeUsers(busiest.value).toLowerCase()}`
	const max = Math.max(0, ...(points ?? []).map((point) => point.value))
	return h.stack
		.key("calendar")
		.density("cozy")
		.children(
			h.stack
				.density("none")
				.children(
					h.heading.children(title),
					detail === null ? null : h.text.role("label").tone("muted").children(detail),
				),
			points === undefined
				? result._tag === "Failure"
					? h.emptyState
							.key("failed")
							.title("Couldn't load activity.")
							.action(
								h.button
									.label("Try again")
									.variant("outline")
									.size("small")
									.on("press", M.PressedRetryYear()),
							)
					: h.progress.key("loading").style("spinner").label("Loading activity...")
				: h.heatmap
						.key("heatmap")
						.label(
							`Daily active users over the last year: ${[title, ...(detail === null ? [] : [detail])].join(". ")}`,
						)
						.days(
							points.map((point) => ({
								date: point.day,
								level: heatLevel(point.value, max),
								// The heatmap's tooltip adds the day itself.
								label: activeUsers(point.value),
							})),
						)
						.selected(model.selectedDay ?? undefined)
						.on("select", ({ date }) => M.SelectedDay({ date })),
			h.text.role("caption").tone("muted").children("Each square is a day, shaded by its active users"),
		)
}

// FILTERS

const filters = (h: H, model: ActivityModel) =>
	h.stack
		.key("filters")
		.axis("horizontal")
		.align("center")
		.density("compact")
		.wrap()
		.children(
			// A row keeps the choice group at its own width (it fills its line alone).
			// HAZEL-GAP(pk6-segment-logo): today each source segment leads with its 14pt logo; a
			// choice option's `image` draws a picture over the label, so the segments name the source only.
			h.stack.axis("horizontal").children(
				h.choiceGroup
					.label("Source")
					.labelHidden()
					.style("segmented")
					.options([
						{ value: ALL_SOURCES, label: "All" },
						...SOURCES.map((source) => ({ value: source, label: sourceLabel(source) })),
					])
					.selected([model.provider ?? ALL_SOURCES])
					.on("change", ({ selected }) => M.PickedSource({ selected })),
			),
			h.menu
				.key("type")
				.label("Type")
				.entries([
					{
						entries: EventType.literals.map((type) => ({
							id: type,
							label: TYPE_LABEL[type],
							checked: type === model.type,
						})),
					},
				])
				.trigger(
					h.button
						.detail("Type")
						.label(TYPE_LABEL[model.type])
						.trailingIcon("chevron-down")
						.variant("outline")
						.size("small"),
				)
				.on("select", ({ id }) => M.SelectedType({ id })),
		)

// TIMELINE

const eventRow = (h: H, model: ActivityModel, event: Customers.Event) => {
	const { props } = h
	const actor = memberOf(props, event.actorUserId)?.name ?? null
	const { summary, quote } = eventDetail(event, {
		notes: model.notes,
		nameOf: (userId) => memberOf(props, userId)?.name ?? null,
		nowMs: props.nowMs,
		currency: props.account.currency,
	})
	const byline = [actor ?? sourceLabel(event.provider), ...(summary === null ? [] : [summary])]
	return h.stack
		.key(event.id)
		.axis("horizontal")
		.align("start")
		.density("cozy")
		.children(
			sourceMark(h, event.provider, { size: "xs" }),
			h.stack.density("compact").children(
				h.stack
					.axis("horizontal")
					.align("start")
					.children(
						h.stack
							.density("none")
							.children(
								h.text.role("label").strong().children(event.title),
								h.text.role("caption").tone("muted").children(byline.join(" · ")),
							),
						h.spacer,
						h.text
							.role("caption")
							.tone("muted")
							.numeric()
							.children(timeFormat.format(msOf(event.occurredAt))),
					),
				quote === null
					? null
					: h.frame
							.key("quote")
							.surface("muted")
							.children(h.richText.blocks(noteBlocks(quote))),
			),
		)
}

const timeline = (h: H, model: ActivityModel) => {
	const { items, status } = model.events
	const groups = new Map<string, Array<Customers.Event>>()
	for (const event of items) {
		const key = dayKey(msOf(event.occurredAt))
		groups.set(key, [...(groups.get(key) ?? []), event])
	}
	return h.stack
		.key("timeline")
		.density("regular")
		.children(
			status === "Loading" && items.length === 0
				? h.progress.key("loading").style("spinner").label("Loading events...")
				: null,
			status === "Loaded" && items.length === 0
				? h.emptyState.key("empty").title("No events match.")
				: null,
			...[...groups.entries()].map(([key, events]) => {
				const [first] = events
				const [day, date] =
					first === undefined ? ["", ""] : dayHeading(msOf(first.occurredAt), h.props.nowMs)
				return h.stack
					.key(key)
					.density("cozy")
					.children(
						h.stack
							.axis("horizontal")
							.align("center")
							.density("compact")
							.children(
								h.heading.children(day),
								h.text.role("label").tone("muted").children(date),
							),
						h.divider,
						...events.map((event) => eventRow(h, model, event)),
					)
			}),
			pageFooter(h, {
				status,
				hasMore: model.events.nextCursor !== null,
				label: "Show older events",
				onMore: M.PressedMore(),
				isEmpty: items.length === 0,
				failure: "Couldn't load events.",
			}),
		)
}

// UPDATE

const fetchPage = (props: TabProps, model: ActivityModel, cursor: string | null) =>
	FetchEvents.make({
		organizationId: props.organizationId,
		accountId: props.account.id,
		version: model.filterVersion,
		providers: model.provider === null ? [] : [model.provider],
		types: EVENT_TYPE_PREFIXES[model.type],
		cursor,
	})

const isSource = Schema.is(Customers.CustomerSource)

export const ActivityTabNoDeps = ActivityTabDef.make({
	init: ($) => {
		const model: ActivityModel = {
			events: LOADING_PAGE,
			provider: null,
			type: "all",
			filterVersion: 0,
			notes: null,
			selectedDay: null,
			yearAttempt: 0,
		}
		return $.set(model).run(fetchPage($.props, model, null))
	},
	update: {
		UpdatedNotes: ($, { notes }) => $.evolve({ notes: () => notes }),
		SucceededFetchEvents: ($, { version, page }) =>
			version === $.model.filterVersion
				? $.evolve({ events: (events) => appendPage(events, page, (event) => event.id) })
				: $.model,
		FailedFetchEvents: ($, { version }) =>
			version === $.model.filterVersion
				? $.evolve({ events: (events) => ({ ...events, status: "Failed" as const }) })
				: $.model,
		PressedMore: ($) =>
			isPageSettled($.model.events)
				? $.model
				: $.evolve({ events: (events) => ({ ...events, status: "Loading" as const }) }).run(
						fetchPage($.props, $.model, $.model.events.nextCursor),
					),
		PickedSource: ($, { selected }) => {
			const current = $.model.provider ?? ALL_SOURCES
			const picked = selected.find((value) => value !== current)
			if (picked === undefined) return $.model
			const provider = picked === ALL_SOURCES ? null : isSource(picked) ? picked : $.model.provider
			const next = {
				...$.model,
				provider,
				events: LOADING_PAGE,
				filterVersion: $.model.filterVersion + 1,
			}
			return $.set(next).run(fetchPage($.props, next, null))
		},
		SelectedType: ($, { id }) => {
			const type = EventType.literals.find((literal) => literal === id)
			if (type === undefined || type === $.model.type) return $.model
			const next = { ...$.model, type, events: LOADING_PAGE, filterVersion: $.model.filterVersion + 1 }
			return $.set(next).run(fetchPage($.props, next, null))
		},
		SelectedDay: ($, { date }) => $.evolve({ selectedDay: date }),
		PressedRetryYear: ($) => $.evolve({ yearAttempt: (attempt) => attempt + 1 }),
	},
	subscriptions: ({ props }) => [
		// The quotes of note events.
		Subscription.make("notes", [props.organizationId, props.account.id], ([organizationId, accountId]) =>
			withData((data) =>
				notesStream(data)(organizationId, CustomerAccountId.make(accountId), (notes) =>
					M.UpdatedNotes({ notes }),
				),
			),
		),
	],
	view: (h, model) =>
		h.stack
			.key("activity")
			.density("relaxed")
			.children(yearCalendar(h, model), filters(h, model), timeline(h, model)),
})

export const activityTabLayer = Layer.mergeAll(FetchEvents.layer, GetAccountSeries.layer)

/** The tab on the host's RPC client and data. */
export const ActivityTab = ActivityTabNoDeps.pipe(Component.provide(activityTabLayer))
