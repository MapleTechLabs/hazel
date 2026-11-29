// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * `/:org/channels/:channelId/settings/integrations` (the deleted Foldkit `page/channel-settings/
 * integrations`): what posts into the channel. GitHub's repositories and the RSS feeds (each paused,
 * resumed or removed from its menu), OpenStatus and Railway (a webhook each, its URL shown once), and
 * the channel's own webhooks with the form that creates one.
 */
import { getBrandfetchIcon } from "../../../settings/integrations/catalog"
import { RssSubscription } from "@hazel/domain/models"
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { HazelRpc } from "@hazel/client-data"
import { ClientDataConfig, Clipboard } from "@hazel/client-data/platform"
import {
	ChannelId,
	ChannelWebhookId,
	GitHubSubscriptionId,
	OrganizationId,
	RssSubscriptionId,
} from "@hazel/schema"
import { Hazel, TextField } from "@hazel/ui/vocabulary/index"
import type { MenuGroups } from "@hazel/ui/vocabulary/content"
import { Cause, DateTime, Duration, Effect, Layer, Option, Schema } from "effect"
import { type AppToast, Navigate, ShowToast } from "../../../app/requests"
import { Session } from "../../../app/session"
import * as Confirm from "../../../components/ConfirmAction"
import { formatDistanceToNow } from "../../../lib/format-distance"
import { CommonReason, copyOf, errorToast, reasonOf, successToast } from "../../../modals/feedback"
import { connectionsStream } from "../../../settings/integrations/data"
import { webhookNameError } from "../../name-rules"
import { isRetryable, pageHeader } from "../../ui"

export const Webhook = Schema.Struct({
	id: ChannelWebhookId,
	name: Schema.String,
	avatarUrl: Schema.NullOr(Schema.String),
	tokenSuffix: Schema.String,
	isEnabled: Schema.Boolean,
	lastUsedAtMs: Schema.NullOr(Schema.Finite),
})
export type Webhook = typeof Webhook.Type

export const RssFeed = Schema.Struct({
	id: RssSubscriptionId,
	feedUrl: Schema.String,
	feedTitle: Schema.NullOr(Schema.String),
	feedIconUrl: Schema.NullOr(Schema.String),
	consecutiveErrors: Schema.Finite,
	isEnabled: Schema.Boolean,
	pollingIntervalMinutes: Schema.Finite,
})
export type RssFeed = typeof RssFeed.Type

export const GitHubRepo = Schema.Struct({
	id: GitHubSubscriptionId,
	repositoryFullName: Schema.String,
	enabledEvents: Schema.Array(Schema.String),
	branchFilter: Schema.NullOr(Schema.String),
	isEnabled: Schema.Boolean,
})
export type GitHubRepo = typeof GitHubRepo.Type

/** What can go wrong with a request scoped to the channel (the lists, creating a webhook). */
export const ChannelRequestFailure = Schema.Union([Schema.Literal("ChannelNotFound"), CommonReason])
export type ChannelRequestFailure = typeof ChannelRequestFailure.Type

/** What can go wrong toggling or deleting a row (or a provider's webhook). */
export const RowActionFailure = Schema.Union([Schema.Literal("NotFound"), CommonReason])
export type RowActionFailure = typeof RowActionFailure.Type

const channelRequestCopy = (reason: ChannelRequestFailure) =>
	copyOf(reason, {
		ChannelNotFound: { title: "Channel not found", description: "This channel may have been deleted." },
	})

/**
 * A fetched list: `rows` once loaded (a reload keeps them), the latest failure, and the latest
 * request's `version` (an older answer is dropped).
 */
const listOf = <S extends Schema.Top>(item: S) =>
	Schema.Struct({
		version: Schema.Finite,
		rows: Schema.NullOr(Schema.Array(item)),
		failure: Schema.NullOr(ChannelRequestFailure),
	})

export const RowKind = Schema.Literals(["webhook", "rss", "github"])
export type RowKind = typeof RowKind.Type

export const Provider = Schema.Literals(["openstatus", "railway"])
export type Provider = typeof Provider.Type

/** The provider card's action: connecting, toggling, the 3 s "Confirm?" before a delete, or deleting. */
export const CardAction = Schema.Literals(["Idle", "Connecting", "Toggling", "ConfirmingDelete", "Deleting"])
export type CardAction = typeof CardAction.Type

export const ProviderCard = Schema.Struct({
	action: CardAction,
	/** Bumped per "Confirm?", so only the latest 3 s timeout disarms it. */
	confirmVersion: Schema.Finite,
	/** The webhook's token, shown once after Connect. */
	createdToken: Schema.NullOr(Schema.String),
})
export type ProviderCard = typeof ProviderCard.Type

export const CreateForm = Schema.Struct({
	isExpanded: Schema.Boolean,
	name: TextField.State,
	/** The name shows its rule's message once edited or submitted. */
	nameTouched: Schema.Boolean,
	description: TextField.State,
	avatarUrl: TextField.State,
	/**
	 * Filling the form in, creating the webhook (Cancel waits for it, so the one-time token it
	 * answers with never lands on a form the user closed), or showing that token.
	 */
	phase: Schema.Union([
		Schema.TaggedStruct("Editing", {}),
		Schema.TaggedStruct("Submitting", {}),
		Schema.TaggedStruct("Created", { token: Schema.String, webhookUrl: Schema.String }),
	]),
})
export type CreateForm = typeof CreateForm.Type

const emptyCreateForm: CreateForm = {
	isExpanded: false,
	name: TextField.empty,
	nameTouched: false,
	description: TextField.empty,
	avatarUrl: TextField.empty,
	phase: { _tag: "Editing" },
}

/** The row a delete confirmation is about. */
export const RowTarget = Schema.Struct({ kind: RowKind, id: Schema.String })
export type RowTarget = typeof RowTarget.Type

export const ChannelIntegrationsProps = Schema.Struct({
	channelId: ChannelId,
	session: Session,
	nowMs: Schema.Finite,
})
export type ChannelIntegrationsProps = typeof ChannelIntegrationsProps.Type

export const ChannelIntegrationsModel = Schema.Struct({
	/** The API's origin: a webhook's URL is under it. */
	apiUrl: Schema.String,
	isGitHubConnected: Schema.Boolean,
	webhooks: listOf(Webhook),
	rss: listOf(RssFeed),
	github: listOf(GitHubRepo),
	togglingRowIds: Schema.Array(Schema.String),
	remove: Confirm.ConfirmState(RowTarget),
	providers: Schema.Struct({ openstatus: ProviderCard, railway: ProviderCard }),
	createForm: CreateForm,
})
export type ChannelIntegrationsModel = typeof ChannelIntegrationsModel.Type

export const ChannelIntegrationsMessage = UiSchema.TaggedEnum({
	ReadApiUrl: { apiUrl: Schema.String },
	UpdatedGitHubConnection: { isConnected: Schema.Boolean },
	SucceededListWebhooks: { version: Schema.Finite, rows: Schema.Array(Webhook) },
	SucceededListRss: { version: Schema.Finite, rows: Schema.Array(RssFeed) },
	SucceededListGitHub: { version: Schema.Finite, rows: Schema.Array(GitHubRepo) },
	FailedList: { kind: RowKind, version: Schema.Finite, reason: ChannelRequestFailure },
	PressedRetryList: { kind: RowKind },
	PressedConnectGitHub: {},
	SelectedRowAction: { kind: RowKind, rowId: Schema.String, id: Schema.String },
	SucceededRowAction: { kind: RowKind, rowId: Schema.String, title: Schema.String },
	FailedRowAction: { kind: RowKind, rowId: Schema.String, reason: RowActionFailure },
	ConfirmedRemove: {},
	CancelledRemove: {},
	PressedCopy: { value: Schema.String, title: Schema.String, failure: Schema.String },
	CompletedCopy: {},
	PressedConnectProvider: { provider: Provider },
	SucceededConnectProvider: { provider: Provider, token: Schema.String },
	FailedConnectProvider: { provider: Provider, reason: ChannelRequestFailure },
	PressedToggleProvider: { provider: Provider },
	PressedDeleteProvider: { provider: Provider },
	ElapsedConfirmDelay: { provider: Provider, version: Schema.Finite },
	SucceededProviderAction: { provider: Provider, title: Schema.String },
	FailedProviderAction: { provider: Provider, reason: RowActionFailure },
	PressedDismissProviderToken: { provider: Provider },
	PressedExpandCreateForm: {},
	PressedCancelCreateForm: {},
	ChangedCreateName: { payload: TextField.ChangePayload },
	ChangedCreateDescription: { payload: TextField.ChangePayload },
	ChangedCreateAvatarUrl: { payload: TextField.ChangePayload },
	PressedCreateWebhook: {},
	SucceededCreateWebhook: { token: Schema.String, webhookUrl: Schema.String },
	FailedCreateWebhook: { reason: ChannelRequestFailure },
	PressedDismissToken: {},
})
export type ChannelIntegrationsMessage = typeof ChannelIntegrationsMessage.Type

const M = ChannelIntegrationsMessage

export const INTEGRATION_CONFIG = {
	openstatus: {
		name: "OpenStatus",
		description: "Receive monitor alerts in this channel",
		webhookDescription: "OpenStatus monitor alerts",
		urlSuffix: "openstatus",
		docsUrl: "https://docs.openstatus.dev/alerting/providers/webhook/",
		logoDomain: "openstatus.dev",
	},
	railway: {
		name: "Railway",
		description: "Receive deployment alerts in this channel",
		webhookDescription: "Railway deployment alerts",
		urlSuffix: "railway",
		docsUrl: "https://docs.railway.com/guides/webhooks",
		logoDomain: "railway.com",
	},
} satisfies Readonly<
	Record<
		Provider,
		{
			readonly name: string
			readonly description: string
			readonly webhookDescription: string
			readonly urlSuffix: string
			readonly docsUrl: string
			readonly logoDomain: string
		}
	>
>

/** `getProviderIconUrl(provider)`: Brandfetch at 64 px, dark theme. */
export const providerLogoUrl = (provider: Provider) =>
	getBrandfetchIcon(INTEGRATION_CONFIG[provider].logoDomain, { size: 64, type: "icon" })

// COMMANDS

const msOf = (date: unknown): number | null =>
	date === null || date === undefined
		? null
		: DateTime.isDateTime(date)
			? DateTime.toEpochMillis(date)
			: new Date(date as string | Date).getTime()

/** A request's failures the page does not name, as their common reason; an interrupt stays one. */
const orCommon =
	<Msg>(onFailure: (reason: CommonReason) => Msg) =>
	<A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | Msg, never, R> =>
		// BOUNDARY: every failure but the request's own named ones reads as its common reason.
		Effect.catchCause(effect, (cause) =>
			Cause.hasInterruptsOnly(cause)
				? Effect.interrupt
				: Effect.succeed(onFailure(reasonOf(Option.getOrUndefined(Cause.findErrorOption(cause))))),
		)

/** The API's origin, where a webhook's URL points. */
export class ReadApiUrl extends Command.Service<ReadApiUrl>()("hazel/channel-integrations/ReadApiUrl", {
	args: {},
	success: ChannelIntegrationsMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(ClientDataConfig),
			(config) => () => Effect.succeed(M.ReadApiUrl({ apiUrl: config.apiUrl })),
		),
	)
}

const listArgs = { channelId: ChannelId, version: Schema.Finite }

/** A list's failure: the channel gone, or a common reason. */
const listFailed = (kind: RowKind, version: number) =>
	Effect.catchTags({
		ChannelNotFoundError: () =>
			Effect.succeed(M.FailedList({ kind, version, reason: "ChannelNotFound" })),
	})

export class ListWebhooks extends Command.Service<ListWebhooks>()("hazel/channel-integrations/ListWebhooks", {
	args: listArgs,
	success: ChannelIntegrationsMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelRpc),
			(rpc) =>
				({ channelId, version }) =>
					rpc("channelWebhook.list", { channelId }).pipe(
						Effect.map((response) =>
							M.SucceededListWebhooks({
								version,
								rows: response.data.map((webhook) => ({
									id: webhook.id,
									name: webhook.name,
									avatarUrl: webhook.avatarUrl ?? null,
									tokenSuffix: webhook.tokenSuffix,
									isEnabled: webhook.isEnabled,
									lastUsedAtMs: msOf(webhook.lastUsedAt),
								})),
							}),
						),
						listFailed("webhook", version),
						orCommon((reason) => M.FailedList({ kind: "webhook", version, reason })),
					),
		),
	)
}

export class ListRss extends Command.Service<ListRss>()("hazel/channel-integrations/ListRss", {
	args: listArgs,
	success: ChannelIntegrationsMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelRpc),
			(rpc) =>
				({ channelId, version }) =>
					rpc("rssSubscription.list", { channelId }).pipe(
						Effect.map((response) =>
							M.SucceededListRss({
								version,
								rows: response.data.map((feed) => ({
									id: feed.id,
									feedUrl: feed.feedUrl,
									feedTitle: feed.feedTitle,
									feedIconUrl: feed.feedIconUrl,
									consecutiveErrors: feed.consecutiveErrors,
									isEnabled: feed.isEnabled,
									pollingIntervalMinutes: feed.pollingIntervalMinutes,
								})),
							}),
						),
						listFailed("rss", version),
						orCommon((reason) => M.FailedList({ kind: "rss", version, reason })),
					),
		),
	)
}

export class ListGitHub extends Command.Service<ListGitHub>()("hazel/channel-integrations/ListGitHub", {
	args: listArgs,
	success: ChannelIntegrationsMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelRpc),
			(rpc) =>
				({ channelId, version }) =>
					rpc("githubSubscription.list", { channelId }).pipe(
						Effect.map((response) =>
							M.SucceededListGitHub({
								version,
								rows: response.data.map((repo) => ({
									id: repo.id,
									repositoryFullName: repo.repositoryFullName,
									enabledEvents: [...repo.enabledEvents],
									branchFilter: repo.branchFilter,
									isEnabled: repo.isEnabled,
								})),
							}),
						),
						listFailed("github", version),
						orCommon((reason) => M.FailedList({ kind: "github", version, reason })),
					),
		),
	)
}

/** Each row kind's success copy. */
const ROW_COPY = {
	webhook: {
		toggled: (isEnabled: boolean) => (isEnabled ? "Webhook enabled" : "Webhook disabled"),
		deleted: "Webhook deleted",
	},
	rss: {
		toggled: (isEnabled: boolean) => (isEnabled ? "Feed resumed" : "Feed paused"),
		deleted: "Feed removed",
	},
	github: {
		toggled: (isEnabled: boolean) => (isEnabled ? "Subscription enabled" : "Subscription disabled"),
		deleted: "Subscription removed",
	},
} as const

/** `isEnabled: null` deletes the row; otherwise it sets the row's enabled flag. */
export class RunRowAction extends Command.Service<RunRowAction>()("hazel/channel-integrations/RunRowAction", {
	args: {
		kind: RowKind,
		rowId: Schema.String,
		organizationId: OrganizationId,
		isEnabled: Schema.NullOr(Schema.Boolean),
	},
	success: ChannelIntegrationsMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(Effect.service(HazelRpc), (rpc) => ({ kind, rowId, organizationId, isEnabled }) => {
			const request =
				kind === "webhook"
					? isEnabled === null
						? rpc("channelWebhook.delete", { id: ChannelWebhookId.make(rowId), organizationId })
						: rpc("channelWebhook.update", {
								id: ChannelWebhookId.make(rowId),
								organizationId,
								isEnabled,
							})
					: kind === "rss"
						? isEnabled === null
							? rpc("rssSubscription.delete", {
									id: RssSubscriptionId.make(rowId),
									organizationId,
								})
							: rpc("rssSubscription.update", {
									id: RssSubscriptionId.make(rowId),
									organizationId,
									isEnabled,
								})
						: isEnabled === null
							? rpc("githubSubscription.delete", {
									id: GitHubSubscriptionId.make(rowId),
									organizationId,
								})
							: rpc("githubSubscription.update", {
									id: GitHubSubscriptionId.make(rowId),
									organizationId,
									isEnabled,
								})
			const notFound = () => Effect.succeed(M.FailedRowAction({ kind, rowId, reason: "NotFound" }))
			return (request as Effect.Effect<unknown, { readonly _tag: string }>).pipe(
				Effect.as(
					M.SucceededRowAction({
						kind,
						rowId,
						title:
							isEnabled === null ? ROW_COPY[kind].deleted : ROW_COPY[kind].toggled(isEnabled),
					}),
				),
				Effect.catchIf(
					(error) =>
						error._tag === "ChannelWebhookNotFoundError" ||
						error._tag === "RssSubscriptionNotFoundError" ||
						error._tag === "GitHubSubscriptionNotFoundError",
					notFound,
				),
				orCommon((reason) => M.FailedRowAction({ kind, rowId, reason })),
			)
		}),
	)
}

export class ConnectProvider extends Command.Service<ConnectProvider>()(
	"hazel/channel-integrations/ConnectProvider",
	{ args: { channelId: ChannelId, provider: Provider }, success: ChannelIntegrationsMessage },
) {
	static readonly layer = this.toLayer(
		Effect.map(Effect.service(HazelRpc), (rpc) => ({ channelId, provider }) => {
			const config = INTEGRATION_CONFIG[provider]
			return rpc("channelWebhook.create", {
				channelId,
				name: config.name,
				description: config.webhookDescription,
				avatarUrl: providerLogoUrl(provider),
				integrationProvider: provider,
			}).pipe(
				Effect.map((result) => M.SucceededConnectProvider({ provider, token: result.token })),
				Effect.catchTags({
					ChannelNotFoundError: () =>
						Effect.succeed(M.FailedConnectProvider({ provider, reason: "ChannelNotFound" })),
				}),
				orCommon((reason) => M.FailedConnectProvider({ provider, reason })),
			)
		}),
	)
}

/** The provider card's Enable/Disable and Delete (`isEnabled: null`). */
export class RunProviderAction extends Command.Service<RunProviderAction>()(
	"hazel/channel-integrations/RunProviderAction",
	{
		args: {
			provider: Provider,
			webhookId: ChannelWebhookId,
			organizationId: OrganizationId,
			isEnabled: Schema.NullOr(Schema.Boolean),
		},
		success: ChannelIntegrationsMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelRpc),
			(rpc) =>
				({ provider, webhookId, organizationId, isEnabled }) => {
					const name = INTEGRATION_CONFIG[provider].name
					return (
						isEnabled === null
							? rpc("channelWebhook.delete", { id: webhookId, organizationId })
							: rpc("channelWebhook.update", { id: webhookId, organizationId, isEnabled })
					).pipe(
						Effect.as(
							M.SucceededProviderAction({
								provider,
								title:
									isEnabled === null
										? `${name} disconnected`
										: `${name} ${isEnabled ? "enabled" : "disabled"}`,
							}),
						),
						Effect.catchTags({
							ChannelWebhookNotFoundError: () =>
								Effect.succeed(M.FailedProviderAction({ provider, reason: "NotFound" })),
						}),
						orCommon((reason) => M.FailedProviderAction({ provider, reason })),
					)
				},
		),
	)
}

/** The 3 s a "Confirm?" stays armed. */
export class WaitForConfirmReset extends Command.Service<WaitForConfirmReset>()(
	"hazel/channel-integrations/WaitForConfirmReset",
	{ args: { provider: Provider, version: Schema.Finite }, success: ChannelIntegrationsMessage },
) {
	static readonly layer = this.toLayer(
		Effect.succeed(({ provider, version }) =>
			Effect.sleep(Duration.seconds(3)).pipe(Effect.as(M.ElapsedConfirmDelay({ provider, version }))),
		),
	)
}

export class CreateWebhook extends Command.Service<CreateWebhook>()(
	"hazel/channel-integrations/CreateWebhook",
	{
		args: {
			channelId: ChannelId,
			name: Schema.String,
			description: Schema.String,
			avatarUrl: Schema.String,
		},
		success: ChannelIntegrationsMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelRpc),
			(rpc) =>
				({ channelId, name, description, avatarUrl }) =>
					rpc("channelWebhook.create", {
						channelId,
						name,
						description: description || undefined,
						avatarUrl: avatarUrl || undefined,
					}).pipe(
						Effect.map((result) =>
							M.SucceededCreateWebhook({ token: result.token, webhookUrl: result.webhookUrl }),
						),
						Effect.catchTags({
							ChannelNotFoundError: () =>
								Effect.succeed(M.FailedCreateWebhook({ reason: "ChannelNotFound" })),
						}),
						orCommon((reason) => M.FailedCreateWebhook({ reason })),
					),
		),
	)
}

/** Copies `value` and says how it went. */
export class CopyText extends Command.Service<CopyText>()("hazel/channel-integrations/CopyText", {
	args: { value: Schema.String, title: Schema.String, failure: Schema.String },
	success: ChannelIntegrationsMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.all([Effect.service(Clipboard), Effect.service(ShowToast)]),
			([clipboard, show]) =>
				({ value, title, failure }) =>
					clipboard.write(value).pipe(
						Effect.match({
							onSuccess: () => successToast(title),
							onFailure: (): AppToast => ({
								intent: "error",
								title: failure,
								description: null,
							}),
						}),
						Effect.flatMap((toast) => show({ toast })),
						Effect.as(M.CompletedCopy()),
					),
		),
	)
}

export const channelIntegrationsLayer = Layer.mergeAll(
	ReadApiUrl.layer,
	ListWebhooks.layer,
	ListRss.layer,
	ListGitHub.layer,
	RunRowAction.layer,
	ConnectProvider.layer,
	RunProviderAction.layer,
	WaitForConfirmReset.layer,
	CreateWebhook.layer,
	CopyText.layer,
)

// HELPERS

const toastOf = (toast: AppToast) => ShowToast.make({ toast })

/** A list's rows, or none while it has no data. */
export const itemsOf = <A>(list: { readonly rows: ReadonlyArray<A> | null }): ReadonlyArray<A> =>
	list.rows ?? []

/** The webhook the provider card manages (the channel's webhook named after it). */
export const providerWebhook = (model: ChannelIntegrationsModel, provider: Provider) =>
	itemsOf(model.webhooks).find((webhook) => webhook.name === INTEGRATION_CONFIG[provider].name) ?? null

/** The channel's own webhooks: every one but the providers'. */
export const customWebhooks = (model: ChannelIntegrationsModel) =>
	itemsOf(model.webhooks).filter((webhook) => webhook.name !== "OpenStatus" && webhook.name !== "Railway")

const idleCard: ProviderCard = { action: "Idle", confirmVersion: 0, createdToken: null }

const ROW_NOUNS = {
	webhook: { title: "Webhook not found", noun: "webhook" },
	rss: { title: "Subscription not found", noun: "subscription" },
	github: { title: "Subscription not found", noun: "subscription" },
} satisfies Readonly<Record<RowKind, { readonly title: string; readonly noun: string }>>

const rowActionCopy = (kind: RowKind, isToggle: boolean, reason: RowActionFailure) => {
	const { title, noun } = ROW_NOUNS[kind]
	return copyOf(reason, {
		NotFound: {
			title,
			description: isToggle
				? `This ${noun} may have been deleted.`
				: `This ${noun} may have already been deleted.`,
		},
	})
}

/** The row menu's ids: `toggle` and `remove` (GitHub's `edit` is not built yet, as today). */
export const rowMenu = (
	kind: RowKind,
	isEnabled: boolean,
	isToggling: boolean,
	labels: Readonly<{ enable: string; disable: string; remove: string }>,
): MenuGroups => [
	{
		entries: [
			{
				id: "toggle",
				label: isEnabled ? labels.disable : labels.enable,
				icon: kind === "webhook" ? undefined : isEnabled ? "pause" : "play",
				disabled: isToggling,
			},
		],
	},
	{ entries: [{ id: "remove", label: labels.remove, icon: "trash", destructive: true }] },
]

/**
 * What history saves. After Back, requests that were in flight are not running any more; `init`'s
 * lists run again at version 1 (so the saved counters go back to where `init` starts them, or its
 * answers would be dropped as stale), and GitHub's list loads again once its connection is known.
 * A created webhook's token is shown once: it never reaches `history.state`.
 */
export const restoreChannelIntegrations = (model: ChannelIntegrationsModel): ChannelIntegrationsModel => ({
	...model,
	webhooks: { ...model.webhooks, version: 1 },
	rss: { ...model.rss, version: 1 },
	isGitHubConnected: false,
	github: { ...model.github, version: 0 },
	togglingRowIds: [],
	remove: Confirm.failed(model.remove),
	providers: { openstatus: idleCard, railway: idleCard },
	createForm: { ...model.createForm, phase: { _tag: "Editing" } },
})

const ChannelIntegrationsDef = Hazel.component({
	name: "ChannelIntegrationsPage",
	props: ChannelIntegrationsProps,
	model: ChannelIntegrationsModel,
	message: ChannelIntegrationsMessage,
	restore: restoreChannelIntegrations,
})

const organizationOf = ($: { readonly props: ChannelIntegrationsProps }) =>
	$.props.session.organization?.id ?? null

/** Lists `kind` again; the shown rows stay meanwhile and only the latest answer lands. */
const reload = (kind: RowKind) =>
	ChannelIntegrationsDef.update(($) => {
		const { channelId } = $.props
		const field = kind === "webhook" ? "webhooks" : kind
		const version = $.model[field].version + 1
		const next = $.evolve({ [field]: (list: { readonly version: number }) => ({ ...list, version }) })
		return kind === "webhook"
			? next.run(ListWebhooks.make({ channelId, version }))
			: kind === "rss"
				? next.run(ListRss.make({ channelId, version }))
				: next.run(ListGitHub.make({ channelId, version }))
	})

const withCard = (provider: Provider, f: (card: ProviderCard) => ProviderCard) =>
	ChannelIntegrationsDef.update(($) =>
		$.evolve({ providers: (providers) => ({ ...providers, [provider]: f(providers[provider]) }) }),
	)

const withForm = (f: (form: CreateForm) => CreateForm) =>
	ChannelIntegrationsDef.update(($) => $.evolve({ createForm: f }))

/** Toggle and Delete start from a resting card; an armed "Confirm?" is a resting card too. */
const isResting = (card: ProviderCard) => card.action === "Idle" || card.action === "ConfirmingDelete"

const isRemoving = (state: Confirm.ConfirmState<RowTarget>, kind: RowKind, rowId: string) =>
	state._tag === "Running" && state.target.kind === kind && state.target.id === rowId

/** The row's action settled: its toggle stops, and its removal closes on success or asks again. */
const settleRow = (kind: RowKind, rowId: string, isSuccess: boolean) =>
	ChannelIntegrationsDef.update(($) =>
		$.evolve({
			togglingRowIds: (ids) => ids.filter((id) => id !== rowId),
			remove: (state) =>
				isRemoving(state, kind, rowId) ? (isSuccess ? Confirm.closed : Confirm.failed(state)) : state,
		}),
	)

export const ChannelIntegrationsPageNoDeps = ChannelIntegrationsDef.make({
	init: ($) => {
		const { channelId } = $.props
		const list = { version: 1, rows: null, failure: null }
		return $.set({
			apiUrl: "",
			isGitHubConnected: false,
			webhooks: list,
			rss: list,
			// Nothing to load until the GitHub connection is known to exist.
			github: { version: 0, rows: null, failure: null },
			togglingRowIds: [],
			remove: Confirm.closed,
			providers: { openstatus: idleCard, railway: idleCard },
			createForm: emptyCreateForm,
		})
			.run(ReadApiUrl.make({}))
			.run(ListWebhooks.make({ channelId, version: 1 }))
			.run(ListRss.make({ channelId, version: 1 }))
	},
	update: {
		ReadApiUrl: ($, { apiUrl }) => $.evolve({ apiUrl: () => apiUrl }),
		UpdatedGitHubConnection: ($, { isConnected }) =>
			isConnected === $.model.isGitHubConnected
				? $.model
				: isConnected
					? $.combine((s) => s.evolve({ isGitHubConnected: () => true }), reload("github"))
					: // The card hides the list; a request in flight is dropped by the version bump.
						$.evolve({
							isGitHubConnected: () => false,
							github: (list) => ({ version: list.version + 1, rows: null, failure: null }),
						}),
		SucceededListWebhooks: ($, { version, rows }) =>
			version !== $.model.webhooks.version
				? $.model
				: $.evolve({ webhooks: () => ({ version, rows, failure: null }) }),
		SucceededListRss: ($, { version, rows }) =>
			version !== $.model.rss.version
				? $.model
				: $.evolve({ rss: () => ({ version, rows, failure: null }) }),
		SucceededListGitHub: ($, { version, rows }) =>
			version !== $.model.github.version
				? $.model
				: $.evolve({ github: () => ({ version, rows, failure: null }) }),
		// A failure keeps the rows it had, and says so above them with a retry.
		FailedList: ($, { kind, version, reason }) => {
			const field = kind === "webhook" ? "webhooks" : kind
			return version !== $.model[field].version
				? $.model
				: $.evolve({
						[field]: (list: { readonly version: number }) => ({ ...list, failure: reason }),
					})
		},
		PressedRetryList: ($, { kind }) => $.combine(reload(kind)),
		PressedConnectGitHub: ($) =>
			$.run(
				Navigate.make({
					href: `/${$.props.session.orgSlug ?? ""}/settings/integrations/github`,
					replace: false,
				}),
			),
		SelectedRowAction: ($, { kind, rowId, id }) => {
			if (id === "remove")
				return $.evolve({ remove: (state) => Confirm.ask(state, { kind, id: rowId }) })
			const organizationId = organizationOf($)
			if (id !== "toggle" || organizationId === null || $.model.togglingRowIds.includes(rowId))
				return $.model
			const rows: ReadonlyArray<{ readonly id: string; readonly isEnabled: boolean }> =
				kind === "webhook"
					? itemsOf($.model.webhooks)
					: kind === "rss"
						? itemsOf($.model.rss)
						: itemsOf($.model.github)
			const isEnabled = rows.find((row) => row.id === rowId)?.isEnabled ?? false
			return $.evolve({ togglingRowIds: (ids) => [...ids, rowId] }).run(
				RunRowAction.make({ kind, rowId, organizationId, isEnabled: !isEnabled }),
			)
		},
		SucceededRowAction: ($, { kind, rowId, title }) =>
			$.combine(settleRow(kind, rowId, true), (s) => s.run(toastOf(successToast(title))), reload(kind)),
		FailedRowAction: ($, { kind, rowId, reason }) =>
			$.combine(settleRow(kind, rowId, false), (s) =>
				s.run(
					toastOf(errorToast(rowActionCopy(kind, $.model.togglingRowIds.includes(rowId), reason))),
				),
			),
		ConfirmedRemove: ($) => {
			const confirmed = Confirm.confirm($.model.remove)
			const organizationId = organizationOf($)
			if (confirmed === undefined || organizationId === null) return $.model
			const [running, target] = confirmed
			return $.evolve({ remove: () => running }).run(
				RunRowAction.make({ kind: target.kind, rowId: target.id, organizationId, isEnabled: null }),
			)
		},
		CancelledRemove: ($) => $.evolve({ remove: Confirm.cancel }),
		PressedCopy: ($, copy) => $.run(CopyText.make(copy)),
		CompletedCopy: ($) => $.model,
		PressedConnectProvider: ($, { provider }) =>
			$.model.providers[provider].action !== "Idle"
				? $.model
				: $.combine(
						withCard(provider, (card) => ({ ...card, action: "Connecting" })),
						(s) => s.run(ConnectProvider.make({ channelId: $.props.channelId, provider })),
					),
		SucceededConnectProvider: ($, { provider, token }) =>
			$.combine(
				withCard(provider, (card) => ({ ...card, action: "Idle", createdToken: token })),
				(s) => s.run(toastOf(successToast(`${INTEGRATION_CONFIG[provider].name} connected`))),
				reload("webhook"),
			),
		FailedConnectProvider: ($, { provider, reason }) =>
			$.combine(
				withCard(provider, (card) => ({ ...card, action: "Idle" })),
				(s) => s.run(toastOf(errorToast(channelRequestCopy(reason)))),
			),
		PressedToggleProvider: ($, { provider }) => {
			const webhook = providerWebhook($.model, provider)
			const organizationId = organizationOf($)
			return webhook === null || organizationId === null || !isResting($.model.providers[provider])
				? $.model
				: $.combine(
						withCard(provider, (card) => ({ ...card, action: "Toggling" })),
						(s) =>
							s.run(
								RunProviderAction.make({
									provider,
									webhookId: webhook.id,
									organizationId,
									isEnabled: !webhook.isEnabled,
								}),
							),
					)
		},
		// The first press arms "Confirm?" for 3 s; the second deletes.
		PressedDeleteProvider: ($, { provider }) => {
			const webhook = providerWebhook($.model, provider)
			const organizationId = organizationOf($)
			const card = $.model.providers[provider]
			if (webhook === null || organizationId === null) return $.model
			if (card.action === "ConfirmingDelete")
				return $.combine(
					withCard(provider, (current) => ({ ...current, action: "Deleting" })),
					(s) =>
						s.run(
							RunProviderAction.make({
								provider,
								webhookId: webhook.id,
								organizationId,
								isEnabled: null,
							}),
						),
				)
			if (card.action !== "Idle") return $.model
			const version = card.confirmVersion + 1
			return $.combine(
				withCard(provider, (current) => ({
					...current,
					action: "ConfirmingDelete",
					confirmVersion: version,
				})),
				(s) => s.run(WaitForConfirmReset.make({ provider, version })),
			)
		},
		ElapsedConfirmDelay: ($, { provider, version }) =>
			$.combine(
				withCard(provider, (card) =>
					card.action === "ConfirmingDelete" && card.confirmVersion === version
						? { ...card, action: "Idle" }
						: card,
				),
			),
		SucceededProviderAction: ($, { provider, title }) =>
			$.combine(
				withCard(provider, (card) => ({ ...card, action: "Idle" })),
				(s) => s.run(toastOf(successToast(title))),
				reload("webhook"),
			),
		FailedProviderAction: ($, { provider, reason }) =>
			$.combine(
				withCard(provider, (card) => ({ ...card, action: "Idle" })),
				(s) =>
					s.run(
						toastOf(
							errorToast(
								copyOf(reason, {
									NotFound: {
										title: "Webhook not found",
										description: "This webhook may have been deleted.",
									},
								}),
							),
						),
					),
			),
		PressedDismissProviderToken: ($, { provider }) =>
			$.combine(withCard(provider, (card) => ({ ...card, createdToken: null }))),
		PressedExpandCreateForm: ($) => $.combine(withForm((form) => ({ ...form, isExpanded: true }))),
		PressedCancelCreateForm: ($) =>
			$.model.createForm.phase._tag === "Submitting"
				? $.model
				: $.combine(withForm((form) => ({ ...form, isExpanded: false }))),
		ChangedCreateName: ($, { payload }) =>
			$.combine(
				withForm((form) => ({
					...form,
					name: TextField.changed(form.name, payload),
					nameTouched: true,
				})),
			),
		ChangedCreateDescription: ($, { payload }) =>
			$.combine(
				withForm((form) => ({ ...form, description: TextField.changed(form.description, payload) })),
			),
		ChangedCreateAvatarUrl: ($, { payload }) =>
			$.combine(
				withForm((form) => ({ ...form, avatarUrl: TextField.changed(form.avatarUrl, payload) })),
			),
		PressedCreateWebhook: ($) => {
			const form = $.model.createForm
			if (form.phase._tag !== "Editing") return $.model
			// Submitting an untouched name shows its rule's message instead of sending.
			if (webhookNameError(form.name.text) !== null)
				return $.evolve({ createForm: () => ({ ...form, nameTouched: true }) })
			return $.evolve({
				createForm: () => ({ ...form, nameTouched: true, phase: { _tag: "Submitting" as const } }),
			}).run(
				CreateWebhook.make({
					channelId: $.props.channelId,
					name: form.name.text,
					description: form.description.text,
					avatarUrl: form.avatarUrl.text,
				}),
			)
		},
		SucceededCreateWebhook: ($, { token, webhookUrl }) =>
			$.combine(
				withForm((form) => ({ ...form, phase: { _tag: "Created" as const, token, webhookUrl } })),
				(s) => s.run(toastOf(successToast("Webhook created successfully"))),
				reload("webhook"),
			),
		FailedCreateWebhook: ($, { reason }) =>
			$.combine(
				withForm((form) => ({ ...form, phase: { _tag: "Editing" as const } })),
				(s) => s.run(toastOf(errorToast(channelRequestCopy(reason)))),
			),
		PressedDismissToken: ($) => $.evolve({ createForm: () => emptyCreateForm }),
	},
	subscriptions: ({ props }) => {
		const organizationId = props.session.organization?.id ?? null
		return organizationId === null
			? []
			: [
					Subscription.make("gitHubConnection", [organizationId], ([org]) =>
						connectionsStream(org, null, (connections) =>
							M.UpdatedGitHubConnection({
								isConnected:
									connections.find((connection) => connection.provider === "github")
										?.isActive === true,
							}),
						),
					),
				]
	},
	view: (h, model) =>
		h.stack
			.key("channel-settings-integrations")
			.density("relaxed")
			.children(
				pageHeader(h, {
					title: "Integrations",
					subtitle: "Connect external services to this channel.",
				}),
				h.stack
					.key("cards")
					.density("regular")
					.children(
						gitHubCard(h, model),
						rssCard(h, model),
						providerCard(h, model, "openstatus"),
						providerCard(h, model, "railway"),
						webhooksCard(h, model),
						// HAZEL-GAP(p4-dashed-card): today's note is a dashed, muted card with a plus tile.
						h.frame
							.key("coming-soon")
							.surface("muted")
							.children(
								h.stack
									.axis("horizontal")
									.align("center")
									.density("cozy")
									.children(
										h.iconTile.name("plus"),
										h.stack
											.density("tight")
											.children(
												h.text
													.role("label")
													.strong()
													.tone("muted")
													.children("More integrations coming soon"),
												h.text
													.role("label")
													.tone("muted")
													.children("Slack, Linear, and more"),
											),
									),
							),
					),
				removeDialog(h, model),
			),
})

/** The page with its Commands, over the host's `HazelRpc`, `ClientData`, `ClientDataConfig` and `Clipboard`. */
export const ChannelIntegrationsPage = ChannelIntegrationsPageNoDeps.pipe(
	Component.provide(channelIntegrationsLayer),
)

// VIEW

type H = Parameters<Parameters<typeof ChannelIntegrationsDef.make>[0]["view"]>[0]
type Child = Hazel.NoTextInput<ChannelIntegrationsMessage>

/** A card: the mark, the name (and a count), what it does, and its action, then the body. */
// HAZEL-GAP(p4-settings-card-header): today's header is `px-5 py-4` over a hairline; `bar` is `px-4 py-3`.
const card = (
	h: H,
	key: string,
	header: Readonly<{ mark: Child; title: string; extra?: Child; description: string; action?: Child }>,
	...body: ReadonlyArray<Child>
) =>
	h.frame
		.key(key)
		.surface(body.length === 0 ? "card" : "flush")
		.children(
			h.stack
				.key("header")
				.axis("horizontal")
				.align("center")
				.density("cozy")
				.wrap()
				.inset(body.length === 0 ? "none" : "page")
				.children(
					header.mark,
					h.stack
						.density("tight")
						.children(
							h.stack
								.axis("horizontal")
								.align("center")
								.density("compact")
								.children(h.text.role("label").strong().children(header.title), header.extra),
							h.text.role("label").tone("muted").children(header.description),
						),
					header.action === undefined ? null : h.spacer,
					header.action,
				),
			...(body.length === 0
				? []
				: [
						h.divider.key("rule"),
						h.stack
							.key("body")
							.inset("page")
							.density("cozy")
							.children(...body),
					]),
		)

const listFailure = (h: H, kind: RowKind, reason: ChannelRequestFailure) => {
	const copy = channelRequestCopy(reason)
	return h.banner
		.key("failure")
		.tone("danger")
		.title(copy.title)
		.description(copy.description ?? "")
		.actions(
			reason !== "ChannelNotFound" && isRetryable(reason)
				? h.button
						.label("Try again")
						.variant("outline")
						.size("small")
						.on("press", M.PressedRetryList({ kind }))
				: null,
		)
}

/** A list's body: the spinner on first load, the failure with a retry (above the rows it had), the rows or the empty note. */
const listBody = <A>(
	h: H,
	kind: RowKind,
	list: { readonly rows: ReadonlyArray<A> | null; readonly failure: ChannelRequestFailure | null },
	empty: Readonly<{ title: string; description?: string }>,
	row: (item: A) => Child,
	rows: ReadonlyArray<A> | null = list.rows,
): ReadonlyArray<Child> => {
	if (rows === null)
		return list.failure === null
			? [h.progress.key("loading").style("spinner").label("Loading...")]
			: [listFailure(h, kind, list.failure)]
	return [
		list.failure === null ? null : listFailure(h, kind, list.failure),
		rows.length === 0
			? // HAZEL-GAP(p4-dashed-card): today's empty note is a dashed box.
				h.emptyState.key("empty").title(empty.title).description(empty.description)
			: h.stack
					.key("rows")
					.density("compact")
					.children(...rows.map(row)),
	]
}

const rowMenuButton = (h: H, kind: RowKind, rowId: string, entries: MenuGroups) =>
	h.menu
		.label("Subscription actions")
		.entries(entries)
		.trigger(
			h.button
				.label("Subscription actions")
				.icon("dots-vertical")
				.iconOnly()
				.variant("ghost")
				.size("small"),
		)
		.on("select", ({ id }) => M.SelectedRowAction({ kind, rowId, id }))

// GITHUB

const EVENT_LABELS = new Map([
	["push", "Push"],
	["pull_request", "Pull requests"],
	["issues", "Issues"],
	["release", "Releases"],
	["deployment_status", "Deployments"],
	["workflow_run", "Workflows"],
	["star", "Stars"],
])

const gitHubRow = (h: H, model: ChannelIntegrationsModel, repo: GitHubRepo) => {
	const labels = repo.enabledEvents.map((event) => EVENT_LABELS.get(event) ?? event)
	const remaining = repo.enabledEvents.length - 3
	return h.frame
		.key(repo.id)
		.surface("row")
		.children(
			h.stack
				.axis("horizontal")
				.align("center")
				.density("cozy")
				.children(
					h.iconTile.name("github").size("small"),
					h.stack.density("tight").children(
						h.stack
							.axis("horizontal")
							.align("center")
							.density("compact")
							.children(
								h.text.role("label").strong().truncate().children(repo.repositoryFullName),
								h.badge
									.label(repo.isEnabled ? "Active" : "Disabled")
									.tone(repo.isEnabled ? "success" : "neutral")
									.size("small"),
							),
						h.text
							.role("caption")
							.tone("muted")
							.truncate()
							.children(
								`${labels.slice(0, 3).join(", ")}${remaining > 0 ? ` +${remaining} more` : ""}${repo.branchFilter ? ` · ${repo.branchFilter}` : ""}`,
							),
					),
					h.spacer,
					rowMenuButton(
						h,
						"github",
						repo.id,
						rowMenu("github", repo.isEnabled, model.togglingRowIds.includes(repo.id), {
							enable: "Enable",
							disable: "Disable",
							remove: "Remove",
						}),
					),
				),
		)
}

// HAZEL-GAP(p4-icon-tile-brand): today's GitHub mark is Brandfetch's symbol on a 40pt rounded image.
const gitHubCard = (h: H, model: ChannelIntegrationsModel) => {
	const mark = h.iconTile.name("github")
	const description = "Receive repository events in this channel"
	if (!model.isGitHubConnected)
		return card(h, "github", {
			mark,
			title: "GitHub",
			description,
			action: h.button
				.label("Connect GitHub")
				.variant("secondary")
				.size("small")
				.on("press", M.PressedConnectGitHub()),
		})
	const repos = itemsOf(model.github)
	// HAZEL-GAP(p4-unbuilt-modal): today's "Add repo" opens nothing either (its modal is not built yet).
	return card(
		h,
		"github",
		{
			mark,
			title: "GitHub",
			extra:
				repos.length > 0
					? h.badge.label(`${repos.length} repos`).tone("success").size("small")
					: null,
			description,
		},
		...listBody(
			h,
			"github",
			model.github,
			{
				title: "No repositories subscribed",
				description: "Add a repository to receive events in this channel",
			},
			(repo) => gitHubRow(h, model, repo),
		),
	)
}

// RSS

const INTERVAL_LABELS = new Map([
	[5, "5 min"],
	[15, "15 min"],
	[30, "30 min"],
	[60, "1 hr"],
])

// HAZEL-GAP(p4-icon-tile-brand): today's RSS mark is the orange feed glyph on its tint; no `IconName` draws it.
const rssMark = (h: H, size: "regular" | "small") => h.iconTile.name("megaphone").tone("warning").size(size)

const rssRow = (h: H, model: ChannelIntegrationsModel, feed: RssFeed) => {
	const interval = INTERVAL_LABELS.get(feed.pollingIntervalMinutes) ?? `${feed.pollingIntervalMinutes} min`
	return h.frame
		.key(feed.id)
		.surface("row")
		.children(
			h.stack
				.axis("horizontal")
				.align("center")
				.density("cozy")
				.children(
					feed.feedIconUrl ? h.iconTile.image(feed.feedIconUrl).size("small") : rssMark(h, "small"),
					h.stack.density("tight").children(
						h.stack
							.axis("horizontal")
							.align("center")
							.density("compact")
							.children(
								h.text
									.role("label")
									.strong()
									.truncate()
									.children(feed.feedTitle || feed.feedUrl),
								feed.isEnabled ? null : h.badge.label("Paused").size("small"),
								feed.consecutiveErrors > 0
									? h.badge
											.label(
												// Polling stopped on its own (#699): pausing and resuming restarts it.
												RssSubscription.isAutoDisabled(feed)
													? `Stopped after ${feed.consecutiveErrors} errors`
													: `${feed.consecutiveErrors} ${feed.consecutiveErrors === 1 ? "error" : "errors"}`,
											)
											.tone("danger")
											.size("small")
									: null,
							),
						h.text
							.role("caption")
							.tone("muted")
							.truncate()
							.children(`${feed.feedUrl} · ${interval}`),
					),
					h.spacer,
					rowMenuButton(
						h,
						"rss",
						feed.id,
						rowMenu("rss", feed.isEnabled, model.togglingRowIds.includes(feed.id), {
							enable: "Resume",
							disable: "Pause",
							remove: "Remove",
						}),
					),
				),
		)
}

const rssCard = (h: H, model: ChannelIntegrationsModel) => {
	const feeds = itemsOf(model.rss)
	// HAZEL-GAP(p4-unbuilt-modal): today's "Add feed" opens nothing either (its modal is not built yet).
	return card(
		h,
		"rss",
		{
			mark: rssMark(h, "regular"),
			title: "RSS Feeds",
			extra:
				feeds.length > 0
					? h.badge
							.label(`${feeds.length} ${feeds.length === 1 ? "feed" : "feeds"}`)
							.tone("success")
							.size("small")
					: null,
			description: "Subscribe to RSS and Atom feeds",
		},
		...listBody(
			h,
			"rss",
			model.rss,
			{
				title: "No RSS feeds subscribed",
				description: "Add a feed to receive new articles in this channel",
			},
			(feed) => rssRow(h, model, feed),
		),
	)
}

// OPENSTATUS AND RAILWAY

const readonlyUrl = (
	h: H,
	key: string,
	label: string,
	value: string,
	copy: { readonly title: string; readonly failure: string } | null,
) =>
	h.textField
		.key(key)
		.label(label)
		.value(TextField.set(TextField.empty, value))
		.readOnly()
		.monospace()
		.copyable(copy !== null)
		.on("copy", M.PressedCopy({ value, title: copy?.title ?? "", failure: copy?.failure ?? "" }))

const providerCard = (h: H, model: ChannelIntegrationsModel, provider: Provider) => {
	const config = INTEGRATION_CONFIG[provider]
	const state = model.providers[provider]
	const webhook = providerWebhook(model, provider)
	// HAZEL-GAP(p4-icon-tile-brand): today's logo is a 40pt rounded image; `iconTile` puts it on the neutral tile.
	const mark = h.iconTile.image(providerLogoUrl(provider))
	// Just created: the token is shown once.
	if (state.createdToken !== null && webhook !== null) {
		const fullUrl = `${model.apiUrl}/webhooks/incoming/${webhook.id}/${state.createdToken}/${config.urlSuffix}`
		return card(
			h,
			provider,
			{
				mark,
				title: config.name,
				extra: h.badge.label("Connected").tone("success").size("small"),
				description: config.description,
			},
			h.banner
				.tone("warning")
				.description("Copy this URL now. The token won't be shown again.")
				.actions(
					h.link.label("View setup instructions").href(config.docsUrl),
					h.button
						.label("Done")
						.variant("secondary")
						.size("small")
						.on("press", M.PressedDismissProviderToken({ provider })),
				)
				.children(
					readonlyUrl(h, "url", "Webhook URL", fullUrl, {
						title: "URL copied",
						failure: "Failed to copy",
					}),
				),
		)
	}
	if (webhook === null) {
		const isConnecting = state.action === "Connecting"
		return card(h, provider, {
			mark,
			title: config.name,
			description: config.description,
			action: h.button
				.label(isConnecting ? "Connecting..." : "Connect")
				.size("small")
				.disabled(isConnecting)
				.on("press", M.PressedConnectProvider({ provider })),
		})
	}
	const isConfirming = state.action === "ConfirmingDelete"
	return card(
		h,
		provider,
		{
			mark,
			title: config.name,
			extra: h.badge
				.label(webhook.isEnabled ? "Active" : "Disabled")
				.tone(webhook.isEnabled ? "success" : "neutral")
				.size("small"),
			description:
				webhook.lastUsedAtMs === null
					? config.description
					: `${config.description} · Last alert ${formatDistanceToNow(webhook.lastUsedAtMs, h.props.nowMs)}`,
			action: h.stack
				.axis("horizontal")
				.density("compact")
				.children(
					h.button
						.label(webhook.isEnabled ? "Disable" : "Enable")
						.variant("outline")
						.size("small")
						.on("press", M.PressedToggleProvider({ provider })),
					h.button
						.label(isConfirming ? "Confirm?" : "Delete")
						.variant(isConfirming ? "danger" : "outline")
						.size("small")
						.disabled(state.action === "Deleting")
						.on("press", M.PressedDeleteProvider({ provider })),
				),
		},
		// The token is not stored: the URL shows its last characters; a new URL needs a reconnect.
		// HAZEL-GAP(p4-copy-field): today's button beside the URL only says "Delete and reconnect to get a new URL".
		readonlyUrl(
			h,
			"url",
			"Webhook URL",
			`${model.apiUrl}/webhooks/incoming/${webhook.id}/****${webhook.tokenSuffix}/${config.urlSuffix}`,
			null,
		),
	)
}

// CUSTOM WEBHOOKS

// HAZEL-GAP(p4-item-avatar-small): today's row leads with the webhook's 32pt avatar (a webhook glyph when none).
const webhookRow = (h: H, model: ChannelIntegrationsModel, webhook: Webhook) => {
	const url = `${model.apiUrl}/webhooks/incoming/${webhook.id}/`
	return h.frame
		.key(webhook.id)
		.surface("row")
		.children(
			h.stack
				.axis("horizontal")
				.align("center")
				.density("cozy")
				.children(
					webhook.avatarUrl === null
						? h.iconTile.name("webhook").size("small")
						: h.avatar
								.name(webhook.name)
								.initials(webhook.name.slice(0, 1).toUpperCase())
								.src(webhook.avatarUrl)
								.size("small"),
					h.stack.density("tight").children(
						h.stack
							.axis("horizontal")
							.align("center")
							.density("compact")
							.children(
								h.text.role("label").strong().truncate().children(webhook.name),
								h.badge
									.label(webhook.isEnabled ? "Active" : "Disabled")
									.tone(webhook.isEnabled ? "success" : "neutral")
									.size("small"),
							),
						h.text
							.role("caption")
							.tone("muted")
							.children(
								`****${webhook.tokenSuffix}${webhook.lastUsedAtMs === null ? "" : ` · ${formatDistanceToNow(webhook.lastUsedAtMs, h.props.nowMs)}`}`,
							),
					),
					h.spacer,
					h.button
						.label("Copy webhook URL")
						.icon("copy")
						.iconOnly()
						.variant("ghost")
						.size("small")
						.on(
							"press",
							M.PressedCopy({ value: url, title: "URL copied", failure: "Failed to copy" }),
						),
					rowMenuButton(
						h,
						"webhook",
						webhook.id,
						rowMenu("webhook", webhook.isEnabled, model.togglingRowIds.includes(webhook.id), {
							enable: "Enable",
							disable: "Disable",
							remove: "Delete",
						}),
					),
				),
		)
}

/** The token and URL, shown once after Create. */
const tokenDisplay = (h: H, created: { readonly token: string; readonly webhookUrl: string }) =>
	h.banner
		.key("created")
		.tone("warning")
		.title("Make sure to copy your token now. You won't be able to see it again!")
		.actions(
			h.button.label("Done").variant("secondary").size("small").on("press", M.PressedDismissToken()),
		)
		.children(
			h.textField
				.key("token")
				.label("Token")
				.value(TextField.set(TextField.empty, created.token))
				.readOnly()
				.monospace()
				.secret()
				.copyable()
				.on(
					"copy",
					M.PressedCopy({
						value: created.token,
						title: "Token copied",
						failure: "Failed to copy to clipboard",
					}),
				),
			readonlyUrl(h, "webhook-url", "Webhook URL", created.webhookUrl, {
				title: "URL copied",
				failure: "Failed to copy to clipboard",
			}),
		)

const createForm = (h: H, form: CreateForm) => {
	if (form.phase._tag === "Created") return tokenDisplay(h, form.phase)
	if (!form.isExpanded)
		return h.stack
			.key("create")
			.axis("horizontal")
			.children(
				h.button
					.label("Create webhook")
					.icon("plus")
					.variant("secondary")
					.on("press", M.PressedExpandCreateForm()),
			)
	const nameError = form.nameTouched ? webhookNameError(form.name.text) : null
	const isSubmitting = form.phase._tag === "Submitting"
	return h.frame
		.key("create-form")
		.surface("inset")
		.children(
			h.stack.density("regular").children(
				h.textField
					.key("webhook-name")
					.label("Name")
					.description("A display name for this webhook")
					.placeholder("My webhook")
					.value(form.name)
					.error(nameError ?? undefined)
					.on("change", (payload) => M.ChangedCreateName({ payload }))
					.on("submit", () => M.PressedCreateWebhook()),
				h.textArea
					.key("webhook-description")
					.label("Description")
					.description("Optional description for this webhook")
					.placeholder("Describe what this webhook is used for...")
					.value(form.description)
					.on("change", (payload) => M.ChangedCreateDescription({ payload })),
				h.textField
					.key("webhook-avatar")
					.label("Avatar URL")
					.description("Optional avatar image URL for the webhook bot")
					.placeholder("https://example.com/avatar.png")
					.value(form.avatarUrl)
					.on("change", (payload) => M.ChangedCreateAvatarUrl({ payload }))
					.on("submit", () => M.PressedCreateWebhook()),
				h.stack
					.axis("horizontal")
					.density("compact")
					.children(
						h.button
							.label("Cancel")
							.variant("outline")
							.disabled(isSubmitting)
							.on("press", M.PressedCancelCreateForm()),
						h.button
							.label(isSubmitting ? "Creating..." : "Create webhook")
							.disabled(isSubmitting || nameError !== null)
							.on("press", M.PressedCreateWebhook()),
					),
			),
		)
}

const webhooksCard = (h: H, model: ChannelIntegrationsModel) => {
	const regular = customWebhooks(model)
	return card(
		h,
		"webhooks",
		{
			mark: h.iconTile.name("webhook"),
			title: "Custom webhooks",
			extra: regular.length > 0 ? h.badge.label(String(regular.length)).size("small") : null,
			description: "Allow external services to post messages",
		},
		...listBody(
			h,
			"webhook",
			model.webhooks,
			{ title: "No webhooks yet" },
			(webhook) => webhookRow(h, model, webhook),
			model.webhooks.rows === null ? null : regular,
		),
		createForm(h, model.createForm),
	)
}

const CONFIRM_COPY = {
	webhook: {
		title: "Delete webhook?",
		description: "This webhook URL will stop working immediately.",
		action: "Delete",
	},
	rss: {
		title: "Remove feed?",
		description: "This will stop posting updates from this RSS feed.",
		action: "Remove",
	},
	github: {
		title: "Remove subscription?",
		description: "This will stop posting GitHub events to this channel.",
		action: "Remove",
	},
} satisfies Readonly<Record<RowKind, { title: string; description: string; action: string }>>

const removeDialog = (h: H, model: ChannelIntegrationsModel) => {
	const copy = CONFIRM_COPY[Confirm.targetOf(model.remove)?.kind ?? "webhook"]
	return Confirm.confirmDialog(h, model.remove, {
		key: "integration-row-remove",
		title: copy.title,
		description: copy.description,
		confirmLabel: copy.action,
		runningLabel: copy.action,
		confirmed: M.ConfirmedRemove(),
		cancelled: M.CancelledRemove(),
	})
}
