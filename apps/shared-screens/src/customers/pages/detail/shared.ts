// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * What the customer page's five tabs share (today's `page/customers/detail/{parts,data}.ts`): the
 * props the page hands each tab, the notes and metrics live queries, the series reads, paged lists,
 * and the small views every tab draws alike.
 */
import { Query } from "@effect/ui"
import { HazelRpc, liveQueryStream } from "@hazel/client-data"
import * as Customers from "@hazel/domain/customers"
import { CustomerAccountId, CustomerNoteId, CustomerSignalId, OrganizationId, UserId } from "@hazel/schema"
import type { Hazel } from "@hazel/ui/vocabulary/index"
import { and, eq, isNull } from "@tanstack/db"
import { Effect, Schema, type Stream } from "effect"
import { parseMarkdown } from "../../../chat/rich-text"
import { CommonReason, reasonOf } from "../../../modals/feedback"
import { formatDate } from "../../data/format"
import { AccountRow, type CustomersData, MemberRow, msOf, withCustomersSourceIn } from "../../data/queries"

// PROPS

/** What the page hands every tab: the account, its detail once it answers, and who reads. */
export const TabProps = Schema.Struct({
	organizationId: OrganizationId,
	orgSlug: Schema.String,
	organizationName: Schema.String,
	userId: Schema.NullOr(UserId),
	account: AccountRow,
	/** The primary this account is an environment of; null for a primary or a standalone account. */
	primary: Schema.NullOr(AccountRow),
	/** `customers.account.detail`, once it answers. */
	detail: Schema.NullOr(Customers.AccountDetail),
	members: Schema.Array(MemberRow),
	connectedProviders: Schema.Array(Customers.CustomerProvider),
	nowMs: Schema.Finite,
	isMobile: Schema.Boolean,
})
export type TabProps = typeof TabProps.Type

export const memberOf = (props: TabProps, id: UserId | null): MemberRow | null =>
	id === null ? null : (props.members.find((member) => member.id === id) ?? null)

// NOTES

/** A note as the tabs keep it. */
export const NoteRow = Schema.Struct({
	id: CustomerNoteId,
	accountId: CustomerAccountId,
	authorUserId: UserId,
	body: Schema.String,
	pinned: Schema.Boolean,
	signalId: Schema.NullOr(CustomerSignalId),
	editedAtMs: Schema.NullOr(Schema.Finite),
	createdAtMs: Schema.Finite,
})
export type NoteRow = typeof NoteRow.Type

const toNoteRow = (note: Customers.Note): NoteRow => ({
	id: note.id,
	accountId: note.accountId,
	authorUserId: note.authorUserId,
	body: note.body,
	pinned: note.pinned,
	signalId: note.signalId,
	editedAtMs: note.editedAt === null ? null : msOf(note.editedAt),
	createdAtMs: msOf(note.createdAt),
})

/** The account's live notes, newest first. */
export const notesStream =
	(data: CustomersData) =>
	<Message>(
		organizationId: OrganizationId,
		accountId: CustomerAccountId,
		toMessage: (notes: ReadonlyArray<NoteRow>) => Message,
	): Stream.Stream<Message> =>
		withCustomersSourceIn(data)(
			organizationId,
			liveQueryStream<Customers.Note, Message>(
				(q) =>
					q
						.from({ note: data.collections.customerNoteCollection })
						.where(({ note }) =>
							and(
								eq(note.organizationId, organizationId),
								eq(note.accountId, accountId),
								isNull(note.deletedAt),
							),
						)
						.orderBy(({ note }) => note.createdAt, "desc"),
				(rows) => toMessage(rows.map(toNoteRow)),
			),
		)

/** Pinned first, then newest. */
export const sortedNotes = (notes: ReadonlyArray<NoteRow>): ReadonlyArray<NoteRow> =>
	[...notes].sort((left, right) =>
		left.pinned === right.pinned ? right.createdAtMs - left.createdAtMs : left.pinned ? -1 : 1,
	)

/** A note's markdown as `richText` blocks; a note names no users, so mentions read as written. */
export const noteBlocks = (body: string) =>
	parseMarkdown(body, { user: () => undefined, group: () => undefined })

// METRICS

/** A metric the usage chart can show; `unit` is the one set by hand, else the source's. */
export const MetricRow = Schema.Struct({
	key: Schema.String,
	name: Schema.String,
	unit: Schema.NullOr(Schema.String),
	provider: Schema.NullOr(Customers.CustomerProvider),
})
export type MetricRow = typeof MetricRow.Type

/** The org's metric definitions, by name. */
export const metricsStream =
	(data: CustomersData) =>
	<Message>(
		organizationId: OrganizationId,
		toMessage: (metrics: ReadonlyArray<MetricRow>) => Message,
	): Stream.Stream<Message> =>
		withCustomersSourceIn(data)(
			organizationId,
			liveQueryStream<Customers.MetricDefinition, Message>(
				(q) =>
					q
						.from({ metric: data.collections.customerMetricDefinitionCollection })
						.where(({ metric }) => eq(metric.organizationId, organizationId))
						.orderBy(({ metric }) => metric.name, "asc"),
				(rows) =>
					toMessage(
						rows
							// The 30-day rollup reads like a duplicate of daily actives on a daily chart.
							.filter((row) => row.key !== "active_users_30d")
							.map((row) => ({
								key: row.key,
								name: row.name,
								unit: row.customUnit ?? row.unit,
								provider: row.provider,
							})),
					),
			),
		)

// SERIES

/**
 * `customers.account.series`: daily (or monthly) values of `metricKeys` over `range`. `attempt` counts
 * "Try again": a failed read is asked again under a new key.
 */
export class GetAccountSeries extends Query.Service<GetAccountSeries>()("hazel/customers/GetAccountSeries", {
	args: {
		organizationId: OrganizationId,
		accountId: CustomerAccountId,
		metricKeys: Schema.Array(Schema.String),
		range: Customers.CustomersRange,
		attempt: Schema.Int,
	},
	success: Schema.Array(Customers.MetricSeries),
	error: CommonReason,
	staleTime: "1 minute",
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			return ({ organizationId, accountId, metricKeys, range }) =>
				rpc("customers.account.series", { organizationId, accountId, metricKeys, range }).pipe(
					Effect.map(({ series }) => series),
					Effect.tapError((error) => Effect.logWarning("customer series failed", error)),
					Effect.mapError(reasonOf),
				)
		}),
	)
}

// PAGED LISTS

export const PageStatus = Schema.Literals(["Idle", "Loading", "Loaded", "Failed"])
export type PageStatus = typeof PageStatus.Type

/** A paged list: the pages so far, the next cursor, and whether a page is on its way. */
export const paged = <S extends Schema.Top>(item: S) =>
	Schema.Struct({ items: Schema.Array(item), nextCursor: Schema.NullOr(Schema.String), status: PageStatus })
export type Paged<A> = Readonly<{ items: ReadonlyArray<A>; nextCursor: string | null; status: PageStatus }>

export const LOADING_PAGE = { items: [], nextCursor: null, status: "Loading" } as const

export const PAGE_SIZE = 50

/** The page request for `cursor` (none: the first). */
export const pageArgs = (cursor: string | null) =>
	cursor === null ? { limit: PAGE_SIZE } : { cursor, limit: PAGE_SIZE }

/**
 * Appends a page, skipping rows already shown: offset paging repeats a row when one is added in front
 * between two pages.
 */
export const appendPage = <A>(
	current: Paged<A>,
	page: Readonly<{ items: ReadonlyArray<A>; nextCursor: string | null }>,
	idOf: (item: A) => string,
): Paged<A> => {
	const seen = new Set(current.items.map(idOf))
	return {
		items: [...current.items, ...page.items.filter((item) => !seen.has(idOf(item)))],
		nextCursor: page.nextCursor,
		status: "Loaded",
	}
}

/** Nothing to ask for: a page is on its way, or the last one loaded. A failed page is asked again. */
export const isPageSettled = (list: Paged<unknown>) =>
	list.status === "Loading" || (list.status !== "Failed" && list.nextCursor === null)

// VIEWS

type Child<Msg> = Hazel.NoTextInput<Msg>

/** A section's title row, with an aside (a link, the range picker) at its end. */
export const sectionTitle = <Msg>(h: Hazel.H<Msg>, title: string, aside?: Child<Msg> | null) =>
	h.stack
		.axis("horizontal")
		.align("center")
		.wrap()
		.children(
			h.heading.children(title),
			aside === undefined || aside === null ? null : h.spacer,
			aside === undefined || aside === null ? null : aside,
		)

/**
 * A load-more or retry row under a paged list: the summary, or what failed, and its button. Null
 * while nothing more is to load and nothing to say.
 */
export const pageFooter = <Msg>(
	h: Hazel.H<Msg>,
	options: Readonly<{
		status: PageStatus
		hasMore: boolean
		label: string
		onMore: Msg
		summary?: string
		/** Nothing loaded yet: a failure is the first page's, not "more". */
		isEmpty: boolean
		failure: string
	}>,
) =>
	options.status === "Idle" ||
	(!options.hasMore && options.status !== "Failed" && options.summary === undefined)
		? null
		: h.stack
				.key("footer")
				.axis("horizontal")
				.align("center")
				.inset("bar")
				.children(
					h.text
						.role("label")
						.tone("muted")
						.children(
							options.status === "Failed"
								? options.isEmpty
									? options.failure
									: "Couldn't load more."
								: (options.summary ?? ""),
						),
					h.spacer,
					options.hasMore || options.status === "Failed"
						? h.button
								.label(
									options.status === "Loading"
										? "Loading…"
										: options.status === "Failed"
											? "Try again"
											: options.label,
								)
								.variant("outline")
								.size("small")
								.disabled(options.status === "Loading")
								.on("press", options.onMore)
						: null,
				)

/** `14:02` within the last day, else the date. */
export const eventTime = (event: Customers.Event, nowMs: number): string => {
	const at = msOf(event.occurredAt)
	return nowMs - at < 86_400_000
		? new Date(at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
		: formatDate(new Date(at), { now: new Date(nowMs) })
}

/** Who did it: a member by name, else the source. */
export const actorOf = (props: TabProps, event: Customers.Event): string =>
	memberOf(props, event.actorUserId)?.name ??
	(event.provider === "hazel" ? "Hazel" : event.provider[0].toUpperCase() + event.provider.slice(1))
