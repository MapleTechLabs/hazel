// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The customer page's Users tab (today's `page/customers/detail/users-tab.ts` and
 * `other-accounts.ts`): who uses the product, who went quiet, who never started; each user's other
 * customers; and "Sign in as" for a granted member while a source that can impersonate is connected.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { integrationOf } from "@hazel/customer-integrations"
import { HazelRpc } from "@hazel/client-data"
import * as Customers from "@hazel/domain/customers"
import { CustomerAccountId, CustomerContactId, OrganizationId } from "@hazel/schema"
import { Hazel, TextField } from "@hazel/ui/vocabulary/index"
import type { Content } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Match, Predicate, Schema } from "effect"
import { withData } from "../../../app/live"
import { CommonReason, commonCopy, type ErrorCopy, reasonOf } from "../../../modals/feedback"
import { formatCount, formatDate, formatRelative } from "../../data/format"
import { impersonationSource } from "../../data/providers"
import { makeCustomerQueries, msOf } from "../../data/queries"
import { customerHref } from "../../detail/model"
import { stageBadge } from "../../ui/badges"
import { companyLogo, personAvatar } from "../../ui/identity"
import { appendPage, isPageSettled, LOADING_PAGE, pageArgs, pageFooter, paged, TabProps } from "./shared"
import { TabEvents } from "./events"

// MODEL

export const ContactFilter = Schema.Literals(["all", "active", "dormant", "never_active"])
export type ContactFilter = typeof ContactFilter.Type

/**
 * Why signing in as a customer's user failed: the provider would not (`Refused`, with its own
 * explanation), the user has no grant (`NotAllowed`), the contact is gone, or a common reason.
 */
export const ImpersonationFailure = Schema.Union([
	Schema.Literals(["NotAllowed", "NotFound"]),
	Schema.TaggedStruct("Refused", { message: Schema.String }),
	CommonReason,
])
export type ImpersonationFailure = typeof ImpersonationFailure.Type

/** Where the "Sign in as" request is: asking for the link, the one-time link, or why not. */
export const ImpersonationState = Schema.Union([
	Schema.TaggedStruct("Asking", {}),
	Schema.TaggedStruct("Ready", { url: Schema.String }),
	Schema.TaggedStruct("Failed", { reason: ImpersonationFailure }),
])
export type ImpersonationState = typeof ImpersonationState.Type

/** The "Sign in as" dialog. */
export const Impersonation = Schema.Struct({
	/** Which press this dialog is for: an answer to an earlier one (closed since) is dropped. */
	attempt: Schema.Int,
	contactId: CustomerContactId,
	name: Schema.String,
	state: ImpersonationState,
})
export type Impersonation = typeof Impersonation.Type

export const UsersModel = Schema.Struct({
	contacts: paged(Customers.ContactRow),
	filter: ContactFilter,
	search: TextField.State,
	/** The user whose other customers show. */
	otherAccountsOf: Schema.NullOr(CustomerContactId),
	/** The user may sign in as this customer's users (`customer_impersonators`). */
	isImpersonator: Schema.Boolean,
	impersonationAttempts: Schema.Int,
	/** Dropped when the dialog closes: the link is good once, for a minute. */
	impersonation: Schema.NullOr(Impersonation),
})
export type UsersModel = typeof UsersModel.Type

export const UsersMessage = UiSchema.TaggedEnum({
	UpdatedIsImpersonator: { isImpersonator: Schema.Boolean },
	SucceededFetchContacts: { page: Customers.Page(Customers.ContactRow) },
	FailedFetchContacts: {},
	PressedMore: {},
	ChangedSearch: { payload: TextField.ChangePayload },
	PickedFilter: { selected: Schema.Array(Schema.String) },
	PressedOtherAccounts: { contactId: CustomerContactId },
	DismissedOtherAccounts: {},
	PressedCopy: { text: Schema.String, label: Schema.String },
	PressedImpersonate: { contactId: CustomerContactId, name: Schema.String },
	DismissedImpersonation: {},
	SucceededImpersonation: { attempt: Schema.Int, url: Schema.String },
	FailedImpersonation: { attempt: Schema.Int, failure: ImpersonationFailure },
})
export type UsersMessage = typeof UsersMessage.Type
const M = UsersMessage

// COMMANDS

const target = { organizationId: OrganizationId, accountId: CustomerAccountId }

/** A page of the customer's contacts with their 30-day activity. */
export class FetchContacts extends Command.Service<FetchContacts>()("hazel/customers/detail/FetchContacts", {
	args: { ...target, cursor: Schema.NullOr(Schema.String) },
	success: UsersMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			return ({ cursor, ...args }) =>
				rpc("customers.contacts.list", { ...args, ...pageArgs(cursor) }).pipe(
					Effect.map((page) => M.SucceededFetchContacts({ page })),
					Effect.tapError((error) => Effect.logWarning("customer contacts failed", error)),
					Effect.orElseSucceed(() => M.FailedFetchContacts()),
				)
		}),
	)
}

/**
 * A one-time sign-in link as the contact's user (valid for a minute). `UnauthorizedError` here means
 * no grant, not a lost session.
 */
export class StartImpersonation extends Command.Service<StartImpersonation>()(
	"hazel/customers/detail/StartImpersonation",
	{
		args: { organizationId: OrganizationId, contactId: CustomerContactId, attempt: Schema.Int },
		success: UsersMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			return ({ organizationId, contactId, attempt }) =>
				rpc("customers.impersonation.start", { organizationId, contactId }).pipe(
					Effect.map(({ data }) => M.SucceededImpersonation({ attempt, url: data.url })),
					Effect.tapError((error) => Effect.logWarning("impersonation failed", error)),
					Effect.catchTags({
						CustomerImpersonationError: ({ message }) =>
							Effect.succeed(
								M.FailedImpersonation({ attempt, failure: { _tag: "Refused", message } }),
							),
						CustomersNotFoundError: () =>
							Effect.succeed(M.FailedImpersonation({ attempt, failure: "NotFound" })),
					}),
					Effect.catch((error) =>
						Effect.succeed(
							M.FailedImpersonation({
								attempt,
								failure: Predicate.isTagged(error, "UnauthorizedError")
									? "NotAllowed"
									: reasonOf(error),
							}),
						),
					),
				)
		}),
	)
}

// COMPONENT

const UsersTabDef = Hazel.component({
	name: "CustomerUsersTab",
	props: TabProps,
	model: UsersModel,
	message: UsersMessage,
	events: TabEvents,
})

type H = Parameters<Parameters<typeof UsersTabDef.make>[0]["view"]>[0]
type ContactRow = Customers.ContactRow

const DAY_MS = 86_400_000

const STATUS = {
	active: {
		label: "Active",
		tone: "success",
		dot: "success",
		hint: "seen in the last 30 days",
		chart: "new",
	},
	dormant: {
		label: "Dormant",
		tone: "warning",
		dot: "warning",
		hint: "not seen for 30+ days",
		chart: "contraction",
	},
	never_active: {
		label: "Never active",
		tone: "neutral",
		dot: "muted",
		hint: "joined, no product activity",
		chart: "neutral",
	},
} as const satisfies Record<
	Customers.ContactActivityStatus,
	{
		label: string
		tone: "success" | "warning" | "neutral"
		dot: "success" | "warning" | "muted"
		hint: string
		chart: Content.ChartTone
	}
>

const STATUSES = ["active", "dormant", "never_active"] as const

const FILTER_LABEL = {
	all: "All",
	active: "Active",
	dormant: "Dormant",
	never_active: "Never active",
} as const satisfies Record<ContactFilter, string>

/** The loaded contacts per status. */
/** What the counts and the search read of a row. */
type Listed = Pick<ContactRow, "status"> & Readonly<{ contact: Pick<Customers.Contact, "name" | "email"> }>

export const contactCounts = (rows: ReadonlyArray<Listed>): Readonly<Record<ContactFilter, number>> => {
	const counts = { all: rows.length, active: 0, dormant: 0, never_active: 0 }
	for (const row of rows) counts[row.status] += 1
	return counts
}

/** The rows the filter and search keep. */
export const visibleContacts = <R extends Listed>(
	rows: ReadonlyArray<R>,
	filter: ContactFilter,
	search: string,
): ReadonlyArray<R> => {
	const query = search.trim().toLowerCase()
	return rows.filter(
		(row) =>
			(filter === "all" || row.status === filter) &&
			(query === "" ||
				(row.contact.name ?? "").toLowerCase().includes(query) ||
				(row.contact.email ?? "").toLowerCase().includes(query)),
	)
}

/** Impersonate shows for a granted user while a source that can impersonate is connected. */
const canImpersonate = (model: UsersModel, props: TabProps): boolean =>
	model.isImpersonator &&
	props.connectedProviders.some((provider) => integrationOf(provider)?.capabilities.impersonation === true)

const nameOf = (contact: Customers.Contact) => contact.name ?? contact.email ?? "Unknown"

const copyButton = (h: H, text: string, label: string, target: string) =>
	h.button
		.key(`copy:${target}`)
		.label(`Copy ${target}`)
		.icon("copy")
		.iconOnly()
		.variant("ghost")
		.size("xsmall")
		.on("press", M.PressedCopy({ text, label }))

// SUMMARY

const summary = (h: H, rows: ReadonlyArray<ContactRow>) => {
	const { account, isMobile } = h.props
	const counts = contactCounts(rows)
	const count = h.stack
		.key("count")
		.density("none")
		.children(
			h.text.role("caption").tone("muted").children("Users"),
			h.text.role("display").strong().numeric().children(formatCount(account.contactCount)),
		)
	const split = h.stack
		.key("split")
		.density("compact")
		.children(
			h.chart
				.kind("distribution")
				.label("Users by activity")
				.series(
					STATUSES.map((status) => ({
						key: status,
						label: STATUS[status].label,
						tone: STATUS[status].chart,
						values: [counts[status]],
					})),
				)
				.labels(["Users"]),
			h.stack
				.axis(isMobile ? "vertical" : "horizontal")
				.density(isMobile ? "tight" : "cozy")
				.wrap()
				.children(
					...STATUSES.map((status) =>
						h.stack
							.key(status)
							.axis("horizontal")
							.density("snug")
							.align("center")
							.children(
								h.text
									.role("caption")
									.strong()
									// HAZEL-GAP(pk6-dot-text): today only the dot takes the status colour; `text.dot` tints the run too.
									.tone(STATUS[status].dot)
									.dot()
									.children(`${counts[status]} ${STATUS[status].label.toLowerCase()}`),
								h.text.role("caption").tone("muted").children(STATUS[status].hint),
							),
					),
				),
		)
	const seats =
		account.seatsLimit === null
			? null
			: h.stack
					.key("seats")
					.density("none")
					.align(isMobile ? "stretch" : "end")
					.children(
						h.text.role("caption").tone("muted").children("Seats"),
						h.text
							.role(isMobile ? "title" : "label")
							.strong()
							.numeric()
							.children(
								account.seatsUsed === null
									? `${formatCount(account.seatsLimit)} seats`
									: `${formatCount(account.seatsUsed)} of ${formatCount(account.seatsLimit)} used`,
							),
					)
	// A phone puts the seats under the count and the split; wider, they sit at the row's end.
	const row = (...children: ReadonlyArray<ReturnType<typeof h.stack.children> | null>) =>
		h.stack
			.axis("horizontal")
			.align("center")
			.density("relaxed")
			.children(...children)
	return h.frame
		.key("summary")
		.children(
			isMobile
				? h.stack.density("relaxed").children(row(count, split), seats)
				: row(count, split, seats),
		)
}

/** The champion went quiet: who, since when, and how to reach them. */
const championBanner = (h: H, rows: ReadonlyArray<ContactRow>) => {
	const { detail, nowMs } = h.props
	const account = detail?.account
	if (account === undefined || account.championContactId === null || account.championInactiveSince === null)
		return null
	const champion =
		[...rows, ...(detail?.contactsToReach ?? [])].find(
			(row) => row.contact.id === account.championContactId,
		)?.contact ?? null
	const since = msOf(account.championInactiveSince)
	const days = Math.floor((nowMs - since) / DAY_MS)
	const name = champion?.name ?? champion?.email ?? "Your champion"
	const email = champion?.email ?? null
	return h.banner
		.key("champion")
		.tone("warning")
		.title("Your champion went quiet.")
		.description(
			`${name} was the most active user before ${formatDate(new Date(since), { now: new Date(nowMs) })} and has not been seen for ${days} day${days === 1 ? "" : "s"}.`,
		)
		.actions(
			email === null
				? null
				: h.button
						.label("Copy email")
						.icon("copy")
						.variant("outline")
						.size("xsmall")
						.on("press", M.PressedCopy({ text: email, label: "Email" })),
		)
}

// OTHER ACCOUNTS

const otherName = (account: Customers.ContactOtherAccount) =>
	account.environment === null ? account.name : `${account.name} · ${account.environment}`

// HAZEL-GAP(pk6-other-accounts-logos): today's trigger leads with up to three overlapping company logos; here it names the first.
const otherAccounts = (h: H, model: UsersModel, row: ContactRow) => {
	const accounts = row.otherAccounts
	const [first] = accounts
	if (first === undefined) return null
	const { props } = h
	const count = accounts.length
	return h.popover
		.key("other-accounts")
		.open(model.otherAccountsOf === row.contact.id)
		.anchor(
			h.button
				.label(`Also in ${otherName(first)}${count > 1 ? ` +${count - 1}` : ""}`)
				.variant("outline")
				.size("xsmall")
				.on("press", M.PressedOtherAccounts({ contactId: row.contact.id })),
		)
		.on("dismiss", M.DismissedOtherAccounts())
		.children(
			h.text
				.role("caption")
				.strong()
				.tone("muted")
				.children(`Also in ${count} other ${count === 1 ? "customer" : "customers"}`),
			...accounts.map((account) =>
				h.item
					.key(account.accountId)
					.title(otherName(account))
					.subtitle(
						[
							account.role,
							account.lastSeenAt === null
								? "Never seen"
								: `Seen ${formatRelative(account.lastSeenAt, new Date(props.nowMs))}`,
						]
							.filter((part) => part !== null)
							.join(" · "),
					)
					.href(customerHref(props.orgSlug, account.accountId, "users"))
					.leading(companyLogo(h, { name: account.name, logoUrl: account.logoUrl, size: "sm" }))
					.trailing(stageBadge(h, account.lifecycleStage)),
			),
		)
}

// TABLE

// HAZEL-GAP(pk6-table-container-columns): today the Email, Role, Sign-ins and Activity columns show
// only once the table itself is wide (container queries, `@6xl` to `2xl`), which beside the app's
// sidebar is only on very wide screens; `table` hides optional columns by size class alone, so
// here the table keeps today's usual columns and the email under the name.
const COLUMNS = (impersonate: boolean): ReadonlyArray<Content.TableColumn> => [
	{ key: "user", label: "User", width: "fill" },
	{ key: "status", label: "Status", width: "regular", optional: true },
	{ key: "seen", label: "Last seen", width: "regular" },
	...(impersonate
		? [{ key: "impersonate", label: "", align: "end" as const, width: "regular" as const }]
		: []),
]

const lastSeen = (h: H, contact: Customers.Contact) => {
	const now = new Date(h.props.nowMs)
	if (contact.lastSeenAt === null)
		return h.stack.density("none").children(
			h.text.role("label").children("Never"),
			contact.joinedAt === null
				? null
				: h.text
						.role("caption")
						.tone("muted")
						.children(`Joined ${formatDate(contact.joinedAt, { now })}`),
		)
	return h.stack
		.density("none")
		.children(
			h.text.role("label").children(formatRelative(contact.lastSeenAt, now)),
			h.text.role("caption").tone("muted").children(formatDate(contact.lastSeenAt, { now })),
		)
}

/** The title and email under the name; a phone keeps the email only. */
const subtitle = (h: H, contact: Customers.Contact) => {
	const { title, email } = contact
	if (title === null && email === null) return null
	const line = [h.props.isMobile && email !== null ? null : title, email]
		.filter((part) => part !== null)
		.join(" · ")
	return h.stack
		.axis("horizontal")
		.align("center")
		.density("tight")
		.children(
			h.text.role("caption").tone("muted").truncate().children(line),
			email === null ? null : copyButton(h, email, "Email", email),
		)
}

const userRow = (
	h: H,
	model: UsersModel,
	row: ContactRow,
	championId: string | null,
	impersonate: boolean,
) => {
	const { contact } = row
	const cell = (column: string, content: unknown) => h.tableCell.column(column).children(content as never)
	return h.tableRow
		.key(contact.id)
		.title(nameOf(contact))
		.children(
			cell(
				"user",
				h.stack
					.axis("horizontal")
					.align("center")
					.density("cozy")
					.children(
						// A phone gives the name the avatar's width.
						h.props.isMobile
							? null
							: personAvatar(h, { name: nameOf(contact), avatarUrl: contact.avatarUrl }, "md"),
						h.stack.density("none").children(
							h.stack
								.axis("horizontal")
								.align("center")
								.density("compact")
								.wrap()
								.children(
									h.text.role("label").strong().truncate().children(nameOf(contact)),
									contact.id === championId
										? h.badge.tone("warning").icon("star").label("Champion")
										: null,
									otherAccounts(h, model, row),
								),
							subtitle(h, contact),
						),
					),
			),
			cell(
				"status",
				h.stack
					.axis("horizontal")
					.children(h.badge.tone(STATUS[row.status].tone).label(STATUS[row.status].label)),
			),
			cell("seen", lastSeen(h, contact)),
			impersonate
				? cell(
						"impersonate",
						h.button
							.label("Impersonate")
							.icon("user")
							.variant("outline")
							.size("xsmall")
							.on(
								"press",
								M.PressedImpersonate({ contactId: contact.id, name: nameOf(contact) }),
							),
					)
				: null,
		)
}

// IMPERSONATION

const failureCopy = (failure: ImpersonationFailure, name: string): ErrorCopy =>
	typeof failure === "object"
		? { title: `Couldn't sign in as ${name}`, description: failure.message }
		: failure === "NotAllowed"
			? {
					title: "You're not allowed to impersonate",
					description: `An admin can let you in the ${impersonationSource.name} data source's settings.`,
				}
			: failure === "NotFound"
				? { title: "This user is gone", description: "They were removed from the customer." }
				: commonCopy(failure)

const impersonateDialog = (h: H, impersonation: Impersonation) => {
	const { state } = impersonation
	return h.dialog
		.key("impersonate")
		.open(true)
		.title(`Sign in as ${impersonation.name}`)
		.description(
			"The link works once, for one minute; you are signed out of their app in this browser first.",
		)
		.on("dismiss", M.DismissedImpersonation())
		.actions(
			h.button.label("Close").variant("outline").on("press", M.DismissedImpersonation()),
			state._tag === "Ready" ? h.link.label("Open their app").href(state.url) : null,
		)
		.children(
			Match.value(state).pipe(
				Match.tagsExhaustive({
					Asking: () =>
						h.progress
							.style("spinner")
							.label(`Asking ${impersonationSource.name} for a sign-in link…`),
					Ready: () =>
						h.text
							.role("label")
							.tone("muted")
							.children("Each sign-in is logged for your admins."),
					Failed: ({ reason }) => {
						const copy = failureCopy(reason, impersonation.name)
						return h.banner.tone("danger").title(copy.title).description(copy.description)
					},
				}),
			),
		)
}

// UPDATE

/** The dialog with press `attempt`'s answer, unless it was closed (or pressed again) since. */
const answered = (
	impersonation: Impersonation | null,
	attempt: number,
	state: ImpersonationState,
): Impersonation | null =>
	impersonation !== null && impersonation.attempt === attempt && impersonation.state._tag === "Asking"
		? { ...impersonation, state }
		: impersonation

const fetchMore = (props: TabProps, cursor: string | null) =>
	FetchContacts.make({ organizationId: props.organizationId, accountId: props.account.id, cursor })

export const UsersTabNoDeps = UsersTabDef.make({
	init: ($) =>
		$.set({
			contacts: LOADING_PAGE,
			filter: "all",
			search: TextField.empty,
			otherAccountsOf: null,
			isImpersonator: false,
			impersonationAttempts: 0,
			impersonation: null,
		}).run(fetchMore($.props, null)),
	update: {
		UpdatedIsImpersonator: ($, { isImpersonator }) => $.evolve({ isImpersonator }),
		SucceededFetchContacts: ($, { page }) =>
			$.evolve({ contacts: (contacts) => appendPage(contacts, page, (row) => row.contact.id) }),
		FailedFetchContacts: ($) =>
			$.evolve({ contacts: (contacts) => ({ ...contacts, status: "Failed" as const }) }),
		PressedMore: ($) =>
			isPageSettled($.model.contacts)
				? $.model
				: $.evolve({ contacts: (contacts) => ({ ...contacts, status: "Loading" as const }) }).run(
						fetchMore($.props, $.model.contacts.nextCursor),
					),
		ChangedSearch: ($, { payload }) => $.evolve({ search: (field) => TextField.changed(field, payload) }),
		PickedFilter: ($, { selected }) => {
			const filter = ContactFilter.literals.find(
				(literal) => literal !== $.model.filter && selected.includes(literal),
			)
			return filter === undefined ? $.model : $.evolve({ filter })
		},
		PressedOtherAccounts: ($, { contactId }) =>
			$.evolve({ otherAccountsOf: (open) => (open === contactId ? null : contactId) }),
		DismissedOtherAccounts: ($) => $.evolve({ otherAccountsOf: null }),
		PressedCopy: ($, { text, label }) => $.emit(TabEvents.RequestedCopy({ text, label })),
		PressedImpersonate: ($, { contactId, name }) => {
			const attempt = $.model.impersonationAttempts + 1
			return $.evolve({
				impersonationAttempts: attempt,
				impersonation: { attempt, contactId, name, state: { _tag: "Asking" } },
			}).run(StartImpersonation.make({ organizationId: $.props.organizationId, contactId, attempt }))
		},
		DismissedImpersonation: ($) => $.evolve({ impersonation: null }),
		SucceededImpersonation: ($, { attempt, url }) =>
			$.evolve({ impersonation: (open) => answered(open, attempt, { _tag: "Ready", url }) }),
		FailedImpersonation: ($, { attempt, failure }) =>
			$.evolve({
				impersonation: (open) => answered(open, attempt, { _tag: "Failed", reason: failure }),
			}),
	},
	subscriptions: ({ props }) => [
		Subscription.make(
			"isImpersonator",
			[props.organizationId, props.userId],
			([organizationId, userId]) =>
				withData((data) =>
					makeCustomerQueries(data).impersonatorsStream(organizationId, (impersonators) =>
						M.UpdatedIsImpersonator({
							isImpersonator: impersonators.some((row) => row.userId === userId),
						}),
					),
				),
		),
	],
	view: (h, model) => {
		const { props } = h
		const items = model.contacts.items
		const counts = contactCounts(items)
		const rows = visibleContacts(items, model.filter, model.search.text)
		const championId = props.detail?.account.championContactId ?? null
		const impersonate = canImpersonate(model, props)
		const isFirstLoad = model.contacts.status === "Loading" && items.length === 0
		return h.stack
			.key("users")
			.density("regular")
			.children(
				summary(h, items),
				championBanner(h, items),
				h.stack
					.key("controls")
					.axis("horizontal")
					.align("center")
					.density("compact")
					.wrap()
					.children(
						h.searchField
							.placeholder("Search name or email…")
							.value(model.search)
							.width("regular")
							.on("change", (payload) => M.ChangedSearch({ payload })),
						// A row keeps the choice group at its own width (it fills its line alone).
						h.stack.axis("horizontal").children(
							h.choiceGroup
								.label("Users by status")
								.labelHidden()
								.style("segmented")
								.options(
									ContactFilter.literals.map((filter) => ({
										value: filter,
										label: FILTER_LABEL[filter],
										badge: counts[filter],
									})),
								)
								.selected([model.filter])
								.on("change", ({ selected }) => M.PickedFilter({ selected })),
						),
					),
				h.frame
					.key("table")
					.surface("flush")
					.children(
						h.table
							.label("Users")
							.columns(COLUMNS(impersonate))
							.loading(isFirstLoad)
							.loadingRows(8)
							.children(...rows.map((row) => userRow(h, model, row, championId, impersonate))),
						model.contacts.status === "Loaded" && rows.length === 0
							? h.emptyState.key("empty").title("No user matches.")
							: null,
						pageFooter(h, {
							status: model.contacts.status,
							hasMore: model.contacts.nextCursor !== null,
							label: "Load more users",
							onMore: M.PressedMore(),
							isEmpty: items.length === 0,
							failure: "Couldn't load users.",
							summary: `${formatCount(items.length)} of ${formatCount(props.account.contactCount)} users`,
						}),
					),
				model.impersonation === null ? null : impersonateDialog(h, model.impersonation),
			)
	},
})

export const usersTabLayer = Layer.mergeAll(FetchContacts.layer, StartImpersonation.layer)

/** The tab on the host's RPC client and data. */
export const UsersTab = UsersTabNoDeps.pipe(Component.provide(usersTabLayer))
