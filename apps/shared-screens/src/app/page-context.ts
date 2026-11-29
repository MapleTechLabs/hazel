// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * What a page says the member is looking at, for the AI assistant (`Assistant.Context`, sent with
 * each message). A page that knows more than its route (a channel's name, a customer's) reports it
 * to the `PageContext` owner the app draws around its pages:
 *
 * `reads: { pageContext: { owner: PageContext, optional: true, report: (model, props) => context } }`
 *
 * The report goes away with the page. Any other page gets its route's context (the app's).
 */
import { UiSchema } from "@effect/ui"
import { Assistant } from "@hazel/domain/models"
import type { ChannelId, CustomerAccountId } from "@hazel/schema"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Option, Schema } from "effect"
import { AppRoute, type CustomerTab, hrefOf } from "./route"

const MAX_LABEL = 200
const MAX_PATH = 500
const MAX_ENTITIES = 10

/** The context within the API's limits. */
export const bounded = (context: Assistant.Context): Assistant.Context => ({
	...context,
	label: context.label.slice(0, MAX_LABEL),
	path: context.path.slice(0, MAX_PATH),
	entities: context.entities.slice(0, MAX_ENTITIES),
})

const TAB_LABELS = {
	overview: "Overview",
	users: "Users",
	billing: "Billing",
	activity: "Activity",
	notes: "Notes",
} satisfies Record<CustomerTab, string>

/** An entity the page names; its name only once known. */
const entityOf = (kind: string, id: string, name: string | null): Assistant.ContextEntity =>
	name === null ? { kind, id } : { kind, id, name }

/** A customer's page: "Acme · Billing". `name` is null until the account row syncs. */
export const customerContext = (
	orgSlug: string,
	account: Readonly<{ id: CustomerAccountId; name: string | null }>,
	tab: CustomerTab,
): Assistant.Context =>
	bounded({
		label: `${account.name ?? "Customer"} · ${TAB_LABELS[tab]}`,
		path: hrefOf(
			AppRoute.CustomerDetail({
				orgSlug,
				accountId: account.id,
				tab: tab === "overview" ? Option.none() : Option.some(tab),
			}),
		),
		route: "CustomerDetail",
		entities: [entityOf("customer", account.id, account.name)],
	})

/** A chat channel: "#general". `name` is null until the channel row syncs. */
export const channelContext = (
	orgSlug: string,
	channel: Readonly<{ id: ChannelId; name: string | null }>,
): Assistant.Context =>
	bounded({
		label: channel.name === null ? "Channel" : `#${channel.name}`,
		path: hrefOf(AppRoute.ChatChannel({ orgSlug, channelId: channel.id })),
		route: "ChatChannel",
		entities: [entityOf("channel", channel.id, channel.name)],
	})

export const PageContextMessage = UiSchema.TaggedEnum({
	Collected: { contexts: Schema.Array(Schema.NullOr(Assistant.Context)) },
})
export type PageContextMessage = typeof PageContextMessage.Type

/** The context the pages below describe now (null: none says anything, the route's applies). */
export const PageContextEvents = UiSchema.TaggedEnum({
	Changed: { context: Schema.NullOr(Assistant.Context) },
})
export type PageContextEvents = typeof PageContextEvents.Type

/** Collects what the pages below report; drawn by the app around its routed page. */
export const PageContext = Hazel.component({
	name: "PageContext",
	model: Schema.Struct({}),
	message: PageContextMessage,
	events: PageContextEvents,
	shares: {
		value: () => ({}),
		collects: {
			schema: Schema.NullOr(Assistant.Context),
			onChange: (contexts) => PageContextMessage.Collected({ contexts }),
		},
	},
}).make({
	init: () => ({}),
	update: ($, { contexts }) =>
		$.emit(PageContextEvents.Changed({ context: contexts.find((context) => context !== null) ?? null })),
	parts: () => ({}),
})
