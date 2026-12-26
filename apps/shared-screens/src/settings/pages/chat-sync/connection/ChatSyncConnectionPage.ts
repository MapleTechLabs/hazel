/**
 * `/:org/settings/chat-sync/:connectionId`: one Slack or Discord connection, its channel links (pause,
 * resume, direction, remove), the link dialog (an external channel, an existing or a new Hazel channel, the
 * direction and history), and Disconnect. After a link, the customer suggestion for the newly mirrored
 * channel.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { ClientData, HazelRpc } from "@hazel/client-data"
import { ChannelId, OrganizationId, SyncChannelLinkId, SyncConnectionId, UserId } from "@hazel/schema"
import { Tessera, TextField } from "@hazel/ui/vocabulary/index"
import type { MenuGroups } from "@hazel/ui/vocabulary/content"
import { eq, inArray, or } from "@tanstack/db"
import { Effect, Layer, Schema } from "effect"
import { liveQuery } from "../../../../app/live"
import { Navigate } from "../../../../app/requests"
import { Session } from "../../../../app/session"
import * as Confirm from "../../../../components/ConfirmAction"
import { SuggestionPrompt } from "../../../../customers/ui/SuggestionPrompt"
import { errorToast, successToast } from "../../../../modals/feedback"
import { catchCommonWith, toFailureMessage } from "../../../../lib/failure-message"
import { ChatSyncBackend } from "../../../chat-sync/backend"
import { chatSyncBackendLayer } from "../../../chat-sync/backend-live"
import {
	ChannelLink,
	ChatSyncProvider,
	CommonReason,
	Connection,
	CreateLinkFailure,
	createLinkFailureCopy,
	DeleteConnectionFailure,
	directionLabel,
	ExternalChannel,
	filterByName,
	formatSyncedAt,
	HazelChannel,
	HistoryImport,
	historyLimitOf,
	isRetryable,
	LinkFailure,
	NOT_PERMITTED,
	linkFailureCopy,
	ListLinksFailure,
	listLinksFailureCopy,
	newChannelNameOf,
	PROVIDERS,
	ResourceFailure,
	resourceFailureCopy,
	STATUS,
	SyncDirection,
} from "../../../chat-sync/model"
import { featureCard, sectionBody, sectionCard } from "../../../integrations/cards"
import { showToast } from "../../../../lib/toast"

export const ChatSyncConnectionProps = Schema.Struct({
	connectionId: SyncConnectionId,
	session: Session,
})
export type ChatSyncConnectionProps = typeof ChatSyncConnectionProps.Type

/** The connection list, searched for this one: `null` when it is not in it. */
export const Lookup = UiSchema.TaggedEnum({
	Loading: {},
	Loaded: { connection: Schema.NullOr(Connection) },
	Failed: { reason: CommonReason },
})
export type Lookup = typeof Lookup.Type

/** The links; a reload keeps the shown ones (`Loaded`), a failed first list shows its reason. */
export const Links = UiSchema.TaggedEnum({
	Loading: {},
	Loaded: { links: Schema.Array(ChannelLink) },
	Failed: { reason: ListLinksFailure },
})
export type Links = typeof Links.Type

/** The connection workspace's channels, for the link dialog. */
export const Externals = UiSchema.TaggedEnum({
	Loading: {},
	Loaded: { channels: Schema.Array(ExternalChannel) },
	Failed: { reason: ResourceFailure },
})
export type Externals = typeof Externals.Type

export const HazelChannelMode = Schema.Literals(["existing", "new"])
export type HazelChannelMode = typeof HazelChannelMode.Type

/** The link dialog: the picked channels, a new channel's name, the direction and history. */
export const LinkForm = Schema.Struct({
	externalChannelId: Schema.NullOr(Schema.String),
	mode: HazelChannelMode,
	hazelChannelId: Schema.NullOr(ChannelId),
	/** What the Hazel picker's search holds: its "Create #name" row names the new channel. */
	hazelQuery: Schema.String,
	newChannelName: TextField.State,
	/** The new channel's name follows the picked external channel until it is edited. */
	isNameEdited: Schema.Boolean,
	direction: SyncDirection,
	history: HistoryImport,
	/** Creating the new Hazel channel, then linking; the dialog stays open on a failure to retry. */
	submission: Schema.Literals(["Idle", "CreatingChannel", "Linking"]),
})
export type LinkForm = typeof LinkForm.Type

export const LinkTarget = Schema.Struct({ id: SyncChannelLinkId, name: Schema.String })
export type LinkTarget = typeof LinkTarget.Type

export const ChatSyncConnectionModel = Schema.Struct({
	connection: Lookup,
	links: Links,
	/** Bumped per links request (every change reloads); an older list is dropped. */
	linksVersion: Schema.Finite,
	/** Links with a pause, resume or direction change in flight; a repeat is ignored. */
	updating: Schema.Array(SyncChannelLinkId),
	/** The linked Hazel channels' names, by id. */
	channelNames: Schema.Record(Schema.String, Schema.String),
	/** The organization's public and private channels, for the link dialog. */
	hazelChannels: Schema.Array(HazelChannel),
	externals: Externals,
	form: Schema.NullOr(LinkForm),
	removeLink: Confirm.ConfirmState(LinkTarget),
	disconnect: Confirm.ConfirmState(SyncConnectionId),
	/** The channel just linked: who it looks like (`customers.channel.suggestions`). */
	suggestion: Schema.NullOr(Schema.Struct({ channelId: ChannelId, channelName: Schema.String })),
})
export type ChatSyncConnectionModel = typeof ChatSyncConnectionModel.Type

export const LinkChange = UiSchema.TaggedEnum({
	Active: { isActive: Schema.Boolean },
	Direction: { direction: SyncDirection },
})
export type LinkChange = typeof LinkChange.Type

export const ChatSyncConnectionMessage = UiSchema.TaggedEnum({
	SucceededConnection: { organizationId: OrganizationId, connection: Schema.NullOr(Connection) },
	FailedConnection: { organizationId: OrganizationId, reason: CommonReason },
	PressedRetryConnection: {},
	SucceededLinks: { version: Schema.Finite, links: Schema.Array(ChannelLink) },
	FailedLinks: { version: Schema.Finite, reason: ListLinksFailure },
	PressedRetryLinks: {},
	SucceededExternals: { workspaceId: Schema.String, channels: Schema.Array(ExternalChannel) },
	FailedExternals: { workspaceId: Schema.String, reason: ResourceFailure },
	PressedRetryExternals: {},
	UpdatedChannelNames: { names: Schema.Record(Schema.String, Schema.String) },
	UpdatedHazelChannels: { channels: Schema.Array(HazelChannel) },
	// Disconnect
	PressedDisconnect: {},
	ConfirmedDisconnect: {},
	CancelledDisconnect: {},
	SucceededDisconnect: {},
	FailedDisconnect: { reason: DeleteConnectionFailure },
	// A link's menu
	SelectedLinkAction: { linkId: SyncChannelLinkId, id: Schema.String },
	SucceededUpdateLink: { linkId: SyncChannelLinkId, title: Schema.String },
	FailedUpdateLink: { linkId: SyncChannelLinkId, reason: LinkFailure },
	ConfirmedRemoveLink: {},
	CancelledRemoveLink: {},
	SucceededRemoveLink: {},
	FailedRemoveLink: { reason: LinkFailure },
	// The link dialog
	PressedLinkChannel: {},
	DismissedLinkForm: {},
	PickedExternal: { value: Schema.String },
	PickedMode: { selected: Schema.Array(Schema.String) },
	PickedHazel: { value: Schema.String },
	QueriedHazel: { text: Schema.String },
	PressedCreateFromSearch: {},
	ChangedNewChannelName: { payload: TextField.ChangePayload },
	PickedDirection: { selected: Schema.Array(Schema.String) },
	PickedHistory: { selected: Schema.Array(Schema.String) },
	PressedCreateLink: {},
	SucceededCreateChannel: { channel: HazelChannel },
	FailedCreateChannel: {
		toast: Schema.Struct({ title: Schema.String, description: Schema.NullOr(Schema.String) }),
	},
	SucceededCreateLink: { channel: HazelChannel, title: Schema.String },
	FailedCreateLink: { reason: CreateLinkFailure },
})
export type ChatSyncConnectionMessage = typeof ChatSyncConnectionMessage.Type

const M = ChatSyncConnectionMessage

// COMMANDS

const withBackend = <Args, A>(
	run: (backend: ChatSyncBackend["Service"], args: Args) => Effect.Effect<A>,
): Effect.Effect<(args: Args) => Effect.Effect<A>, never, ChatSyncBackend> =>
	Effect.map(Effect.service(ChatSyncBackend), (backend) => (args: Args) => run(backend, args))

/** Lists the organization's connections to find this one. */
export class LoadConnection extends Command.Service<LoadConnection>()("hazel/chat-sync/LoadConnection", {
	args: { organizationId: OrganizationId, connectionId: SyncConnectionId },
	success: ChatSyncConnectionMessage,
}) {
	static readonly layer = this.toLayer(
		withBackend((backend, { organizationId, connectionId }) =>
			backend.list(organizationId).pipe(
				Effect.match({
					onSuccess: (list) =>
						M.SucceededConnection({
							organizationId,
							connection: list.connections.find((each) => each.id === connectionId) ?? null,
						}),
					onFailure: (reason) => M.FailedConnection({ organizationId, reason }),
				}),
			),
		),
	)
}

export class ListLinks extends Command.Service<ListLinks>()("hazel/chat-sync/ListLinks", {
	args: { organizationId: OrganizationId, syncConnectionId: SyncConnectionId, version: Schema.Finite },
	success: ChatSyncConnectionMessage,
}) {
	static readonly layer = this.toLayer(
		withBackend((backend, { organizationId, syncConnectionId, version }) =>
			backend.listChannelLinks(organizationId, syncConnectionId).pipe(
				Effect.match({
					onSuccess: (links) => M.SucceededLinks({ version, links }),
					onFailure: (reason) => M.FailedLinks({ version, reason }),
				}),
			),
		),
	)
}

export class ListExternals extends Command.Service<ListExternals>()("hazel/chat-sync/ListExternals", {
	args: { organizationId: OrganizationId, provider: ChatSyncProvider, workspaceId: Schema.String },
	success: ChatSyncConnectionMessage,
}) {
	static readonly layer = this.toLayer(
		withBackend((backend, { organizationId, provider, workspaceId }) =>
			backend.listExternalChannels(organizationId, provider, workspaceId).pipe(
				Effect.match({
					onSuccess: (channels) => M.SucceededExternals({ workspaceId, channels }),
					onFailure: (reason) => M.FailedExternals({ workspaceId, reason }),
				}),
			),
		),
	)
}

export class Disconnect extends Command.Service<Disconnect>()("hazel/chat-sync/Disconnect", {
	args: { organizationId: OrganizationId, syncConnectionId: SyncConnectionId },
	success: ChatSyncConnectionMessage,
}) {
	static readonly layer = this.toLayer(
		withBackend((backend, { organizationId, syncConnectionId }) =>
			backend.deleteConnection(organizationId, syncConnectionId).pipe(
				Effect.match({
					onSuccess: () => M.SucceededDisconnect(),
					onFailure: (reason) => M.FailedDisconnect({ reason }),
				}),
			),
		),
	)
}

export class RemoveLink extends Command.Service<RemoveLink>()("hazel/chat-sync/RemoveLink", {
	args: { organizationId: OrganizationId, syncChannelLinkId: SyncChannelLinkId },
	success: ChatSyncConnectionMessage,
}) {
	static readonly layer = this.toLayer(
		withBackend((backend, { organizationId, syncChannelLinkId }) =>
			backend.deleteChannelLink(organizationId, syncChannelLinkId).pipe(
				Effect.match({
					onSuccess: () => M.SucceededRemoveLink(),
					onFailure: (reason) => M.FailedRemoveLink({ reason }),
				}),
			),
		),
	)
}

/** Pause, resume, or a new direction; the toast names what changed. */
export class UpdateLink extends Command.Service<UpdateLink>()("hazel/chat-sync/UpdateLink", {
	args: {
		organizationId: OrganizationId,
		syncChannelLinkId: SyncChannelLinkId,
		provider: ChatSyncProvider,
		change: LinkChange,
	},
	success: ChatSyncConnectionMessage,
}) {
	static readonly layer = this.toLayer(
		withBackend((backend, { organizationId, syncChannelLinkId, provider, change }) =>
			backend.updateChannelLink({ organizationId, syncChannelLinkId, change }).pipe(
				Effect.match({
					onSuccess: () =>
						M.SucceededUpdateLink({
							linkId: syncChannelLinkId,
							title: LinkChange.match(change, {
								Active: ({ isActive }) =>
									isActive ? "Channel link resumed" : "Channel link paused",
								Direction: ({ direction }) =>
									`Sync direction updated to ${directionLabel(direction, provider)}`,
							}),
						}),
					onFailure: (reason) => M.FailedUpdateLink({ linkId: syncChannelLinkId, reason }),
				}),
			),
		),
	)
}

export class CreateLink extends Command.Service<CreateLink>()("hazel/chat-sync/CreateLink", {
	args: {
		organizationId: OrganizationId,
		syncConnectionId: SyncConnectionId,
		hazelChannel: HazelChannel,
		externalChannel: ExternalChannel,
		direction: SyncDirection,
		historyLimit: Schema.Finite,
	},
	success: ChatSyncConnectionMessage,
}) {
	static readonly layer = this.toLayer(
		withBackend((backend, { hazelChannel, externalChannel, ...payload }) =>
			backend
				.createChannelLink({
					...payload,
					hazelChannelId: hazelChannel.id,
					externalChannelId: externalChannel.id,
					externalChannelName: externalChannel.name,
				})
				.pipe(
					Effect.match({
						onSuccess: () =>
							M.SucceededCreateLink({
								channel: hazelChannel,
								title:
									payload.historyLimit > 0
										? `Linked #${hazelChannel.name} to #${externalChannel.name}. Importing recent messages…`
										: `Linked #${hazelChannel.name} to #${externalChannel.name}`,
							}),
						onFailure: (reason) => M.FailedCreateLink({ reason }),
					}),
				),
		),
	)
}

/** A failed create's toast: its reason's copy. */
const failedCreateChannel = (reason: CommonReason) => {
	const copy = toFailureMessage(reason)
	return M.FailedCreateChannel({ toast: { title: copy.title, description: copy.description ?? null } })
}

/** The link dialog's "New channel": a public Hazel channel the link then targets. */
export class CreateHazelChannel extends Command.Service<CreateHazelChannel>()(
	"hazel/chat-sync/CreateHazelChannel",
	{
		args: { organizationId: OrganizationId, currentUserId: UserId, name: Schema.String },
		success: ChatSyncConnectionMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.all([Effect.service(ClientData), Effect.service(HazelRpc)]),
			([data, rpc]) =>
				({ organizationId, currentUserId, name }) =>
					data.actions
						.createChannelAction({
							organizationId,
							currentUserId,
							name,
							icon: null,
							type: "public",
							parentChannelId: null,
						})
						.pipe(
							Effect.map((result) =>
								M.SucceededCreateChannel({ channel: { id: result.data.channelId, name } }),
							),
							// A refused request reads as unexpected; every other failure as its common reason.
							Effect.catchTag("InvalidChannelRequestError", () =>
								Effect.succeed(failedCreateChannel("Unexpected")),
							),
							catchCommonWith((reason) => Effect.succeed(failedCreateChannel(reason))),
							Effect.provideService(HazelRpc, rpc),
						),
		),
	)
}

export const chatSyncConnectionLayer = Layer.mergeAll(
	LoadConnection.layer,
	ListLinks.layer,
	ListExternals.layer,
	Disconnect.layer,
	RemoveLink.layer,
	UpdateLink.layer,
	CreateLink.layer,
	CreateHazelChannel.layer,
)

// HELPERS

export const foundConnection = (model: ChatSyncConnectionModel): Connection | null =>
	model.connection._tag === "Loaded" ? model.connection.connection : null

export const listedLinks = (model: ChatSyncConnectionModel): ReadonlyArray<ChannelLink> =>
	model.links._tag === "Loaded" ? model.links.links : []

const emptyForm: LinkForm = {
	externalChannelId: null,
	mode: "existing",
	hazelChannelId: null,
	hazelQuery: "",
	newChannelName: TextField.empty,
	isNameEdited: false,
	direction: "both",
	history: "none",
	submission: "Idle",
}

export const isSubmitting = (form: LinkForm) => form.submission !== "Idle"

const externalOf = (model: ChatSyncConnectionModel, form: LinkForm): ExternalChannel | null =>
	model.externals._tag !== "Loaded" || form.externalChannelId === null
		? null
		: (model.externals.channels.find((channel) => channel.id === form.externalChannelId) ?? null)

const hazelOf = (model: ChatSyncConnectionModel, form: LinkForm): HazelChannel | null =>
	form.hazelChannelId === null
		? null
		: (model.hazelChannels.find((channel) => channel.id === form.hazelChannelId) ?? null)

/** Both sides are chosen: a picked or named Hazel channel, and a picked external channel. */
export const isLinkReady = (model: ChatSyncConnectionModel, form: LinkForm): boolean =>
	externalOf(model, form) !== null &&
	(form.mode === "new"
		? newChannelNameOf(form.newChannelName.text).length > 0
		: hazelOf(model, form) !== null)

const isDirection = Schema.is(SyncDirection)
const isHistory = Schema.is(HistoryImport)
const isMode = Schema.is(HazelChannelMode)

/** The link menu's ids: `direction:<direction>`, `toggle`, `remove`. */
export const linkMenu = (link: ChannelLink, provider: ChatSyncProvider): MenuGroups => [
	{
		entries: [
			{
				id: "direction",
				label: "Change direction",
				icon: "refresh",
				entries: SyncDirection.literals.map((direction) => ({
					id: `direction:${direction}`,
					label: directionLabel(direction, provider),
					checked: direction === link.direction,
				})),
			},
			{
				id: "toggle",
				label: link.isActive ? "Pause sync" : "Resume sync",
				icon: link.isActive ? "pause" : "play",
			},
		],
	},
	{ entries: [{ id: "remove", label: "Remove link", icon: "trash", destructive: true }] },
]

/**
 * What history saves. After Back, requests that were in flight are not running any more: `init`'s
 * links list runs again at version 1 (so the counter goes back there, or its answer would be
 * dropped as stale), and a channel list still loading loads again once the connection answers.
 */
export const restoreChatSyncConnection = (model: ChatSyncConnectionModel): ChatSyncConnectionModel => ({
	...model,
	linksVersion: 1,
	connection: model.externals._tag === "Loading" ? Lookup.Loading() : model.connection,
	updating: [],
	form: model.form === null ? null : { ...model.form, submission: "Idle" as const },
	removeLink: Confirm.failed(model.removeLink),
	disconnect: Confirm.failed(model.disconnect),
})

const ChatSyncConnectionDef = Tessera.component({
	name: "ChatSyncConnectionPage",
	props: ChatSyncConnectionProps,
	model: ChatSyncConnectionModel,
	message: ChatSyncConnectionMessage,
	restore: restoreChatSyncConnection,
})

const organizationOf = ($: { readonly props: ChatSyncConnectionProps }) =>
	$.props.session.organization?.id ?? null

/** `setRefreshKey(k => k + 1)`: the links load again, the shown ones stay meanwhile. */
const reloadLinks = ChatSyncConnectionDef.update(($) => {
	const organizationId = organizationOf($)
	if (organizationId === null) return $.model
	const version = $.model.linksVersion + 1
	return $.evolve({ linksVersion: () => version }).run(
		ListLinks.make({ organizationId, syncConnectionId: $.props.connectionId, version }),
	)
})

const requestExternals = ChatSyncConnectionDef.update(($) => {
	const organizationId = organizationOf($)
	const connection = foundConnection($.model)
	if (organizationId === null || connection === null) return $.model
	return $.evolve({ externals: () => Externals.Loading() }).run(
		ListExternals.make({
			organizationId,
			provider: connection.provider,
			workspaceId: connection.externalWorkspaceId,
		}),
	)
})

/** Links the Hazel channel to the picked external channel. */
const linkTo = (channel: HazelChannel) =>
	ChatSyncConnectionDef.update(($) => {
		const form = $.model.form
		const organizationId = organizationOf($)
		const external = form === null ? null : externalOf($.model, form)
		if (form === null || external === null || organizationId === null) return $.model
		return $.evolve({ form: () => ({ ...form, submission: "Linking" as const }) }).run(
			CreateLink.make({
				organizationId,
				syncConnectionId: $.props.connectionId,
				hazelChannel: channel,
				externalChannel: external,
				direction: form.direction,
				historyLimit: historyLimitOf(form.history, form.direction),
			}),
		)
	})

/** "New channel" creates the Hazel channel first (`SucceededCreateChannel` then links it). */
const submitLink = ChatSyncConnectionDef.update(($) => {
	const form = $.model.form
	if (form === null || isSubmitting(form) || !isLinkReady($.model, form)) return $.model
	if (form.mode === "existing") {
		const channel = hazelOf($.model, form)
		return channel === null ? $.model : $.combine(linkTo(channel))
	}
	const organizationId = organizationOf($)
	const user = $.props.session.user
	if (organizationId === null || user === null) return $.model
	return $.evolve({ form: () => ({ ...form, submission: "CreatingChannel" as const }) }).run(
		CreateHazelChannel.make({
			organizationId,
			currentUserId: user.id,
			name: newChannelNameOf(form.newChannelName.text),
		}),
	)
})

const updateForm = (f: (form: LinkForm) => LinkForm) =>
	ChatSyncConnectionDef.update(($) => {
		const form = $.model.form
		return form === null || isSubmitting(form) ? $.model : $.evolve({ form: () => f(form) })
	})

const listHref = (orgSlug: string) => `/${orgSlug}/settings/chat-sync`

export const ChatSyncConnectionPageNoDeps = ChatSyncConnectionDef.make({
	init: ($) => {
		const organizationId = $.props.session.organization?.id ?? null
		const started = $.set({
			connection: Lookup.Loading(),
			links: Links.Loading(),
			linksVersion: 1,
			updating: [],
			channelNames: {},
			hazelChannels: [],
			externals: Externals.Loading(),
			form: null,
			removeLink: Confirm.closed,
			disconnect: Confirm.closed,
			suggestion: null,
		})
		return organizationId === null
			? started
			: started.run(LoadConnection.make({ organizationId, connectionId: $.props.connectionId })).run(
					ListLinks.make({
						organizationId,
						syncConnectionId: $.props.connectionId,
						version: 1,
					}),
				)
	},
	update: {
		SucceededConnection: ($, { organizationId, connection }) => {
			if (organizationId !== organizationOf($)) return $.model
			const previous = foundConnection($.model)
			const found = (s: typeof $) => s.evolve({ connection: () => Lookup.Loaded({ connection }) })
			// The link dialog's channels: once the connection is found, for its workspace.
			return connection === null || previous?.externalWorkspaceId === connection.externalWorkspaceId
				? found($)
				: $.combine(found, requestExternals)
		},
		// A failed list is an error to show (and retry), not a missing connection.
		FailedConnection: ($, { organizationId, reason }) =>
			organizationId !== organizationOf($)
				? $.model
				: $.model.connection._tag === "Loaded"
					? $.run(showToast(errorToast(toFailureMessage(reason, {}))))
					: $.evolve({ connection: () => Lookup.Failed({ reason }) }),
		PressedRetryConnection: ($) => {
			const organizationId = organizationOf($)
			return organizationId === null
				? $.model
				: $.evolve({ connection: () => Lookup.Loading() }).run(
						LoadConnection.make({ organizationId, connectionId: $.props.connectionId }),
					)
		},
		SucceededLinks: ($, { version, links }) =>
			version !== $.model.linksVersion ? $.model : $.evolve({ links: () => Links.Loaded({ links }) }),
		// A failed first list shows the error with a retry; a failed reload keeps the shown links.
		FailedLinks: ($, { version, reason }) =>
			version !== $.model.linksVersion
				? $.model
				: $.model.links._tag === "Loaded"
					? $.run(showToast(errorToast(listLinksFailureCopy(reason))))
					: $.evolve({ links: () => Links.Failed({ reason }) }),
		PressedRetryLinks: ($) => $.combine((s) => s.evolve({ links: () => Links.Loading() }), reloadLinks),
		SucceededExternals: ($, { workspaceId, channels }) =>
			foundConnection($.model)?.externalWorkspaceId !== workspaceId
				? $.model
				: $.evolve({ externals: () => Externals.Loaded({ channels }) }),
		FailedExternals: ($, { workspaceId, reason }) =>
			foundConnection($.model)?.externalWorkspaceId !== workspaceId
				? $.model
				: $.evolve({ externals: () => Externals.Failed({ reason }) }),
		PressedRetryExternals: ($) => $.combine(requestExternals),
		UpdatedChannelNames: ($, { names }) => $.evolve({ channelNames: () => names }),
		UpdatedHazelChannels: ($, { channels }) => $.evolve({ hazelChannels: () => channels }),
		PressedDisconnect: ($) =>
			$.evolve({ disconnect: (state) => Confirm.ask(state, $.props.connectionId) }),
		ConfirmedDisconnect: ($) => {
			const confirmed = Confirm.confirm($.model.disconnect)
			const organizationId = organizationOf($)
			if (confirmed === undefined || organizationId === null) return $.model
			const [running, syncConnectionId] = confirmed
			return $.evolve({ disconnect: () => running }).run(
				Disconnect.make({ organizationId, syncConnectionId }),
			)
		},
		CancelledDisconnect: ($) => $.evolve({ disconnect: Confirm.cancel }),
		SucceededDisconnect: ($) =>
			$.evolve({ disconnect: () => Confirm.closed }).run(
				Navigate.make({
					href: listHref($.props.session.orgSlug ?? ""),
					replace: false,
					toast: successToast("Connection deleted"),
				}),
			),
		FailedDisconnect: ($, { reason }) =>
			$.evolve({ disconnect: Confirm.failed }).run(
				showToast(
					errorToast(
						toFailureMessage(reason, {
							NotFound: {
								title: "Connection not found",
								description: "This connection may have already been deleted.",
							},
							NotPermitted: NOT_PERMITTED,
						}),
					),
				),
			),
		SelectedLinkAction: ($, { linkId, id }) => {
			const link = listedLinks($.model).find((candidate) => candidate.id === linkId)
			const connection = foundConnection($.model)
			const organizationId = organizationOf($)
			if (link === undefined || connection === null || organizationId === null) return $.model
			if (id === "remove")
				return $.evolve({
					removeLink: (state) => Confirm.ask(state, { id: link.id, name: link.externalName }),
				})
			const direction = id.startsWith("direction:") ? id.slice("direction:".length) : null
			const change =
				id === "toggle"
					? LinkChange.Active({ isActive: !link.isActive })
					: direction !== null && isDirection(direction)
						? LinkChange.Direction({ direction })
						: null
			// One change per link at a time.
			if (change === null || $.model.updating.includes(link.id)) return $.model
			return $.evolve({ updating: (ids) => [...ids, link.id] }).run(
				UpdateLink.make({
					organizationId,
					syncChannelLinkId: link.id,
					provider: connection.provider,
					change,
				}),
			)
		},
		SucceededUpdateLink: ($, { linkId, title }) =>
			$.combine(
				(s) =>
					s
						.evolve({ updating: (ids) => ids.filter((id) => id !== linkId) })
						.run(showToast(successToast(title))),
				reloadLinks,
			),
		FailedUpdateLink: ($, { linkId, reason }) =>
			$.evolve({ updating: (ids) => ids.filter((id) => id !== linkId) }).run(
				showToast(errorToast(linkFailureCopy(reason))),
			),
		ConfirmedRemoveLink: ($) => {
			const confirmed = Confirm.confirm($.model.removeLink)
			const organizationId = organizationOf($)
			if (confirmed === undefined || organizationId === null) return $.model
			const [running, target] = confirmed
			return $.evolve({ removeLink: () => running }).run(
				RemoveLink.make({ organizationId, syncChannelLinkId: target.id }),
			)
		},
		CancelledRemoveLink: ($) => $.evolve({ removeLink: Confirm.cancel }),
		SucceededRemoveLink: ($) =>
			$.combine(
				(s) =>
					s
						.evolve({ removeLink: () => Confirm.closed })
						.run(showToast(successToast("Channel link removed"))),
				reloadLinks,
			),
		FailedRemoveLink: ($, { reason }) =>
			$.evolve({ removeLink: Confirm.failed }).run(showToast(errorToast(linkFailureCopy(reason)))),
		PressedLinkChannel: ($) => ($.model.form === null ? $.evolve({ form: () => emptyForm }) : $.model),
		// `handleClose`: a closed dialog has an empty form; a running link keeps it, so its answer lands.
		DismissedLinkForm: ($) =>
			$.model.form !== null && isSubmitting($.model.form) ? $.model : $.evolve({ form: () => null }),
		PickedExternal: ($, { value }) => {
			const channel =
				$.model.externals._tag === "Loaded"
					? $.model.externals.channels.find((each) => each.id === value)
					: undefined
			return channel === undefined
				? $.model
				: $.combine(
						updateForm((form) => ({
							...form,
							externalChannelId: channel.id,
							newChannelName: form.isNameEdited
								? form.newChannelName
								: TextField.set(form.newChannelName, newChannelNameOf(channel.name)),
						})),
					)
		},
		PickedMode: ($, { selected }) => {
			const mode = selected[0]
			return mode === undefined || !isMode(mode)
				? $.model
				: $.combine(updateForm((form) => ({ ...form, mode })))
		},
		PickedHazel: ($, { value }) => {
			const channel = $.model.hazelChannels.find((each) => each.id === value)
			return channel === undefined
				? $.model
				: $.combine(updateForm((form) => ({ ...form, hazelChannelId: channel.id, hazelQuery: "" })))
		},
		QueriedHazel: ($, { text }) =>
			$.model.form === null
				? $.model
				: $.evolve({ form: (form) => form && { ...form, hazelQuery: text } }),
		// The Hazel search's "Create #name" row: a new channel named after the search.
		PressedCreateFromSearch: ($) =>
			$.combine(
				updateForm((form) => ({
					...form,
					mode: "new",
					newChannelName: TextField.set(form.newChannelName, newChannelNameOf(form.hazelQuery)),
					isNameEdited: true,
					hazelQuery: "",
				})),
			),
		ChangedNewChannelName: ($, { payload }) =>
			$.combine(
				updateForm((form) => ({
					...form,
					newChannelName: TextField.changed(form.newChannelName, payload),
					isNameEdited: true,
				})),
			),
		PickedDirection: ($, { selected }) => {
			const direction = selected[0]
			return direction === undefined || !isDirection(direction)
				? $.model
				: $.combine(updateForm((form) => ({ ...form, direction })))
		},
		PickedHistory: ($, { selected }) => {
			const history = selected[0]
			return history === undefined || !isHistory(history)
				? $.model
				: $.combine(updateForm((form) => ({ ...form, history })))
		},
		PressedCreateLink: ($) => $.combine(submitLink),
		// The channel exists now: a failed link retries against it rather than creating another.
		SucceededCreateChannel: ($, { channel }) => {
			const form = $.model.form
			// Closed while the channel was created: nothing is left to link.
			if (form === null)
				return $.run(showToast(successToast(`Created #${channel.name}`, "It isn't linked yet.")))
			return $.combine(
				(s) =>
					s.evolve({
						form: () => ({
							...form,
							mode: "existing" as const,
							hazelChannelId: channel.id,
							newChannelName: TextField.set(form.newChannelName, ""),
							isNameEdited: false,
						}),
						// The live query may not have it yet: the picker shows it at once.
						hazelChannels: (channels) =>
							channels.some((each) => each.id === channel.id)
								? channels
								: [...channels, channel],
					}),
				linkTo(channel),
			)
		},
		FailedCreateChannel: ($, { toast }) =>
			$.evolve({ form: (form) => form && { ...form, submission: "Idle" as const } }).run(
				showToast({ intent: "error", title: toast.title, description: toast.description }),
			),
		// `onSuccess()` reloads the links, then `handleClose()`; then who the channel looks like.
		SucceededCreateLink: ($, { channel, title }) =>
			$.combine(
				(s) =>
					s
						.evolve({
							form: () => null,
							suggestion: () => ({ channelId: channel.id, channelName: channel.name }),
						})
						.run(showToast(successToast(title))),
				reloadLinks,
			),
		FailedCreateLink: ($, { reason }) => {
			const connection = foundConnection($.model)
			if (connection === null) return $.model
			return $.evolve({ form: (form) => form && { ...form, submission: "Idle" as const } }).run(
				showToast(errorToast(createLinkFailureCopy(connection.provider, reason))),
			)
		},
	},
	subscriptions: ({ props, model }) => {
		const organizationId = props.session.organization?.id ?? null
		const linked = [...new Set(listedLinks(model).map((link) => link.hazelChannelId))].sort()
		return [
			linked.length === 0
				? null
				: Subscription.make("channelNames", [linked.join(",")], () =>
						liveQuery<HazelChannel, ChatSyncConnectionMessage>(
							(data) => (q) =>
								q
									.from({ channel: data.collections.channelCollection })
									.where(({ channel }) => inArray(channel.id, linked))
									.select(({ channel }) => ({ id: channel.id, name: channel.name })),
							(rows) =>
								M.UpdatedChannelNames({
									names: Object.fromEntries(rows.map((row) => [row.id, row.name])),
								}),
						),
					),
			// The link dialog's public and private channels, once the connection is found.
			organizationId === null || foundConnection(model) === null
				? null
				: Subscription.make("hazelChannels", [organizationId], ([org]) =>
						liveQuery<HazelChannel, ChatSyncConnectionMessage>(
							(data) => (q) =>
								q
									.from({ channel: data.collections.channelCollection })
									.where(({ channel }) => eq(channel.organizationId, org))
									.where(({ channel }) =>
										or(eq(channel.type, "public"), eq(channel.type, "private")),
									)
									.select(({ channel }) => ({ id: channel.id, name: channel.name })),
							(rows) =>
								M.UpdatedHazelChannels({
									channels: rows.map((row) => ({ id: row.id, name: row.name })),
								}),
						),
					),
		]
	},
	view: (h, model) => {
		const orgSlug = h.props.session.orgSlug ?? ""
		return (
			h.stack
				.key("chat-sync-connection")
				.density("relaxed")
				// HAZEL-GAP(p4-settings-page-column): today's `pageLayout` pads its column; `page` is 16px on every side.
				.inset("page")
				.children(
					backLink(h, orgSlug),
					...Lookup.match(model.connection, {
						Loading: () => [
							h.progress.key("loading").appearance("spinner").label("Loading connection..."),
						],
						Failed: ({ reason }) => [loadFailed(h, reason, orgSlug)],
						Loaded: ({ connection }) =>
							connection === null ? [notFound(h, orgSlug)] : detail(h, model, connection),
					}),
				)
		)
	},
})

/** The page with its Commands and chat sync's host, over `HazelRpc`, `HazelApiClient` and `ClientData`. */
export const ChatSyncConnectionPage = ChatSyncConnectionPageNoDeps.pipe(
	Component.provide(chatSyncConnectionLayer.pipe(Layer.provideMerge(chatSyncBackendLayer))),
)

// VIEW

type H = Parameters<Parameters<typeof ChatSyncConnectionDef.make>[0]["view"]>[0]

const backLink = (h: H, orgSlug: string) =>
	h.link.key("back").label("Back to chat sync").tone("muted").icon("chevron-left").href(listHref(orgSlug))

const goBack = (h: H, orgSlug: string) =>
	// HAZEL-GAP(p4-button-href): today's "Go back" is a secondary button; a link stands in.
	h.link.label("Go back").href(listHref(orgSlug))

const notFound = (h: H, orgSlug: string) =>
	h.emptyState
		.key("not-found")
		.title("Connection not found")
		.description("This sync connection may have been deleted.")
		.action(goBack(h, orgSlug))

/** The connection list failed: say why, "Try again" when it may pass, never "not found". */
const loadFailed = (h: H, reason: CommonReason, orgSlug: string) => {
	const copy = toFailureMessage(reason, {})
	return h.emptyState
		.key("failed")
		.title("Failed to load connection")
		.description(copy.description ?? copy.title)
		.action(
			h.stack
				.axis("horizontal")
				.density("compact")
				.children(
					isRetryable(reason)
						? h.button.label("Try again").on("press", M.PressedRetryConnection())
						: null,
					goBack(h, orgSlug),
				),
		)
}

const detail = (h: H, model: ChatSyncConnectionModel, connection: Connection) => {
	const provider = PROVIDERS[connection.provider]
	const { organization, member } = h.props.session
	return [
		header(h, connection),
		// HAZEL-GAP(p4-stack-gap-8): today's columns and cards are 32px apart; `relaxed` is 24px.
		h.grid
			.key("columns")
			.columns("aside")
			.density("relaxed")
			.children(
				h.stack
					.key("main")
					.density("relaxed")
					.children(
						connectionCard(h, connection),
						// Only an org member reaches Customers.
						model.suggestion === null || organization === null || member === null
							? null
							: SuggestionPrompt(h, {
									key: `suggestion:${model.suggestion.channelId}`,
									props: {
										organizationId: organization.id,
										channelId: model.suggestion.channelId,
										subject: `#${model.suggestion.channelName}`,
									},
								}),
						linksCard(h, model, connection),
					),
				featureCard(
					h,
					"about",
					"About chat sync",
					`Chat sync keeps messages in sync between Hazel and ${provider.name}. Messages sent in either platform are automatically mirrored to the linked channel, including edits and deletions.`,
					FEATURES,
				),
			),
		linkDialog(h, model, connection),
		Confirm.confirmDialog(h, model.removeLink, {
			key: "remove-link",
			title: "Remove channel link",
			description: `Are you sure you want to remove the link to ${Confirm.targetOf(model.removeLink)?.name ?? ""}? Messages will stop syncing between these channels.`,
			confirmLabel: "Remove link",
			runningLabel: "Removing...",
			confirmed: M.ConfirmedRemoveLink(),
			cancelled: M.CancelledRemoveLink(),
		}),
		Confirm.confirmDialog(h, model.disconnect, {
			key: "disconnect",
			title: `Disconnect from ${provider.name}`,
			description: `Are you sure you want to disconnect ${connection.displayName}? All channel links will be removed and messages will stop syncing. This action cannot be undone.`,
			confirmLabel: "Disconnect",
			runningLabel: "Disconnecting...",
			confirmed: M.ConfirmedDisconnect(),
			cancelled: M.CancelledDisconnect(),
		}),
	]
}

export const FEATURES = [
	"Bidirectional message sync",
	"Thread and reply support",
	"Real-time message delivery",
	"Per-channel direction control",
	"Automatic deduplication",
	"Edit and delete sync",
]

const BADGE_TONES = {
	success: "success",
	warning: "warning",
	danger: "danger",
	muted: "neutral",
} as const

/** The provider's mark, the workspace's name and id, and the connection's status. */
// HAZEL-GAP(p4-icon-tile-brand): today's mark is the brand's colour logo on a 64pt tinted, ringed tile.
const header = (h: H, connection: Connection) => {
	const provider = PROVIDERS[connection.provider]
	const status = STATUS[connection.status]
	return h.stack
		.key("header")
		.axis("horizontal")
		.align("center")
		.density("cozy")
		.children(
			h.iconTile.name(provider.icon),
			h.stack.density("tight").children(
				h.stack
					.axis("horizontal")
					.align("center")
					.density("compact")
					.wrap()
					.children(
						h.heading.size("large").children(connection.displayName),
						h.badge
							.label(status.label)
							.tone(BADGE_TONES[status.tone as keyof typeof BADGE_TONES]),
					),
				h.text
					.role("label")
					.tone("muted")
					.children(`${provider.workspaceIdLabel}: ${connection.externalWorkspaceId}`),
			),
		)
}

const connectionCard = (h: H, connection: Connection) => {
	const isError = connection.status === "error"
	return sectionCard(
		h,
		"connection",
		{ title: "Connection" },
		sectionBody(
			h,
			h.stack
				.axis("horizontal")
				.align(isError ? "start" : "center")
				.density("cozy")
				.children(
					h.iconTile.name(isError ? "warning" : "check").tone(isError ? "danger" : "success"),
					h.stack.density("tight").children(
						h.text
							.role("label")
							.strong()
							.children(
								isError
									? "Connection error"
									: `Connected to ${PROVIDERS[connection.provider].name}`,
							),
						h.text
							.role(isError ? "label" : "caption")
							.tone("muted")
							.children(
								isError
									? connection.errorMessage ||
											"An unknown error occurred with this connection."
									: connection.lastSyncedAtMs === null
										? "Waiting for first sync"
										: `Last synced ${formatSyncedAt(connection.lastSyncedAtMs)}`,
							),
					),
					h.spacer,
					h.button
						.label(isError ? "Remove" : "Disconnect")
						.variant("danger")
						.size("small")
						.on("press", M.PressedDisconnect()),
				),
		),
	)
}

const linkChannelButton = (h: H, variant: "primary" | "secondary") =>
	h.button
		.label("Link channel")
		.icon("plus")
		.variant(variant)
		.size("small")
		.on("press", M.PressedLinkChannel())

const PERMISSION = {
	allowed: { label: "Webhook", tone: "success" },
	denied: { label: "Bot fallback", tone: "warning" },
	unknown: { label: "Checking", tone: "neutral" },
} as const

/** `ChannelLinkRow`: the Hazel channel, the direction, the external channel, its state and menu. */
// HAZEL-GAP(p4-item-subtitle-icons): today's row draws the direction's arrow in a muted pill between the
// two channels, the provider's logo before the external one; here the direction is words in the subtitle.
const linkRow = (h: H, model: ChatSyncConnectionModel, link: ChannelLink, provider: ChatSyncProvider) => {
	const { hasWebhookIdentity, name } = PROVIDERS[provider]
	const permission = PERMISSION[link.webhookPermission]
	return h.item
		.key(link.id)
		.title(`# ${model.channelNames[link.hazelChannelId] || "Unknown channel"}`)
		.subtitle(`${directionLabel(link.direction, provider)} · ${name}: #${link.externalName}`)
		.trailing(
			h.stack
				.axis("horizontal")
				.align("center")
				.density("compact")
				.children(
					// How Discord posts for this link; Slack always posts as the author.
					hasWebhookIdentity
						? h.badge.label(permission.label).tone(permission.tone).size("small")
						: null,
					h.badge
						.label(link.isActive ? "Active" : "Paused")
						.tone(link.isActive ? "success" : "neutral")
						.size("small"),
					h.menu
						.label("Channel link actions")
						.entries(linkMenu(link, provider))
						.trigger(
							h.button
								.label("Channel link actions")
								.icon("dots-vertical")
								.iconOnly()
								.variant("ghost")
								.size("small"),
						)
						.on("select", ({ id }) => M.SelectedLinkAction({ linkId: link.id, id })),
				),
		)
}

const linksCard = (h: H, model: ChatSyncConnectionModel, connection: Connection) => {
	const links = listedLinks(model)
	const body = Links.match(model.links, {
		Loading: () => sectionBody(h, h.progress.appearance("spinner").label("Loading channel links...")),
		Failed: ({ reason }) => {
			const copy = listLinksFailureCopy(reason)
			return h.emptyState
				.title("Failed to load channel links")
				.description(copy.description ?? copy.title)
				.action(
					isRetryable(reason)
						? h.button
								.label("Try again")
								.variant("secondary")
								.size("small")
								.on("press", M.PressedRetryLinks())
						: null,
				)
		},
		Loaded: () =>
			links.length === 0
				? h.emptyState
						.icon("link")
						.title("No channels linked")
						.description(
							`Link a Hazel channel to a ${PROVIDERS[connection.provider].name} channel to start syncing messages.`,
						)
						.action(linkChannelButton(h, "primary"))
				: h.stack
						.density("none")
						.children(
							...links.flatMap((link, index) => [
								index === 0 ? null : h.divider.key(`divider:${link.id}`),
								linkRow(h, model, link, connection.provider),
							]),
						),
	})
	return sectionCard(
		h,
		"links",
		{
			title: "Channel links",
			badge: links.length > 0 ? String(links.length) : undefined,
			action: linkChannelButton(h, "secondary"),
		},
		body,
	)
}

// THE LINK DIALOG

const HISTORY_LABELS = { none: "None", "100": "Last 100", "500": "Last 500" } satisfies Record<
	HistoryImport,
	string
>

const directionSummary = (direction: SyncDirection, provider: ChatSyncProvider): string => {
	const { name } = PROVIDERS[provider]
	if (direction === "hazel_to_external")
		return `Hazel messages are posted to ${name}. ${name} messages stay in ${name}.`
	if (direction === "external_to_hazel")
		return `${name} messages are posted to Hazel. Hazel messages stay in Hazel.`
	return "Messages sync both ways."
}

const historySummary = (history: HistoryImport, provider: ChatSyncProvider): string => {
	const { name } = PROVIDERS[provider]
	return history === "none"
		? "Only messages sent from now on are synced."
		: `The latest ${history} ${name} messages are copied in with their original times, without notifying anyone. Thread replies stay in ${name}.`
}

/** The picker's channels; one already linked says so. */
// HAZEL-GAP(p4-picker-inline-list): today both pickers are a search over an always-open list in one
// box, the pick then shown as a row with "Change"; `select` `searchable` is the combobox.
const externalPicker = (h: H, model: ChatSyncConnectionModel, form: LinkForm, provider: ChatSyncProvider) => {
	const { name, copy } = PROVIDERS[provider]
	const linked = new Set(listedLinks(model).map((link) => link.externalName))
	const picker = Externals.match(model.externals, {
		Loading: () => h.progress.appearance("spinner").label(`Loading ${name} channels...`),
		Failed: ({ reason }) => {
			const failure = resourceFailureCopy(provider, reason, "channels")
			return h.banner
				.tone("warning")
				.title(failure.title)
				.description(failure.description ?? "")
				.actions(
					isRetryable(reason)
						? h.button
								.label("Try again")
								.variant("secondary")
								.size("small")
								.on("press", M.PressedRetryExternals())
						: null,
				)
		},
		Loaded: ({ channels }) =>
			h.select
				.label(`${name} Channel`)
				.placeholder(`Search ${name} channels...`)
				.searchable()
				.disabled(isSubmitting(form))
				.options(
					channels.map((channel) => ({
						value: channel.id,
						label: `# ${channel.name}`,
						description: linked.has(channel.name) ? "Linked" : undefined,
					})),
				)
				.value(form.externalChannelId ?? "")
				.on("change", ({ value }) => M.PickedExternal({ value })),
	})
	return h.stack
		.key("external")
		.density("compact")
		.children(
			model.externals._tag === "Loaded"
				? null
				: h.text.role("label").strong().children(`${name} Channel`),
			picker,
			copy.channelNote === null
				? null
				: h.text.role("caption").tone("muted").children(copy.channelNote),
		)
}

const hazelSection = (h: H, model: ChatSyncConnectionModel, form: LinkForm, provider: ChatSyncProvider) => {
	const linked = new Set<string>(listedLinks(model).map((link) => link.hazelChannelId))
	const query = newChannelNameOf(form.hazelQuery)
	const hasExactMatch = model.hazelChannels.some(
		(channel) => channel.name.toLowerCase() === query.toLowerCase(),
	)
	const name = newChannelNameOf(form.newChannelName.text)
	const clash = model.hazelChannels.find((channel) => channel.name.toLowerCase() === name.toLowerCase())
	return h.stack
		.key("hazel")
		.density("compact")
		.children(
			h.choiceGroup
				.label("Hazel channel")
				.appearance("segmented")
				.disabled(isSubmitting(form))
				.options([
					{ value: "existing", label: "Existing" },
					{ value: "new", label: "New channel" },
				])
				.selected([form.mode])
				.on("change", ({ selected }) => M.PickedMode({ selected })),
			form.mode === "new"
				? h.textField
						.key("new-name")
						.label("New channel name")
						.placeholder("channel-name")
						.prefix("#")
						.disabled(isSubmitting(form))
						.value(form.newChannelName)
						.description(
							clash !== undefined
								? `#${clash.name} already exists. Choose it under Existing to link it instead.`
								: name.length === 0
									? `Name the channel ${PROVIDERS[provider].name} messages arrive in.`
									: `Creates a public channel, #${name}, and links it.`,
						)
						.on("change", (payload) => M.ChangedNewChannelName({ payload }))
				: h.select
						.key("existing")
						.label("Existing channel")
						.placeholder("Search channels...")
						.searchable()
						.disabled(isSubmitting(form))
						.options(
							filterByName(model.hazelChannels, "").map((channel) => ({
								value: channel.id,
								label: `# ${channel.name}`,
								description: linked.has(channel.id) ? "Linked" : undefined,
							})),
						)
						.value(form.hazelChannelId ?? "")
						.footer(
							query.length === 0 || hasExactMatch
								? null
								: h.button
										.label(`Create #${query}`)
										.icon("plus")
										.variant("ghost")
										.size("small")
										.on("press", M.PressedCreateFromSearch()),
						)
						.on("query", ({ text }) => M.QueriedHazel({ text }))
						.on("change", ({ value }) => M.PickedHazel({ value })),
		)
}

// HAZEL-GAP(p4-choice-icons): today's direction segments lead with their arrow glyphs.
const directionSection = (h: H, form: LinkForm, provider: ChatSyncProvider) =>
	h.choiceGroup
		.key("direction")
		.label("Sync direction")
		.description(directionSummary(form.direction, provider))
		.appearance("segmented")
		.disabled(isSubmitting(form))
		.options(
			SyncDirection.literals.map((value) => ({
				value,
				label: value === "both" ? "Both directions" : directionLabel(value, provider),
			})),
		)
		.selected([form.direction])
		.on("change", ({ selected }) => M.PickedDirection({ selected }))

/** Shown only while the direction brings external messages into Hazel. */
const historySection = (h: H, form: LinkForm, provider: ChatSyncProvider) =>
	h.choiceGroup
		.key("history")
		.label("Message history")
		.description(historySummary(form.history, provider))
		.appearance("segmented")
		.disabled(isSubmitting(form))
		.options(HistoryImport.literals.map((value) => ({ value, label: HISTORY_LABELS[value] })))
		.selected([form.history])
		.on("change", ({ selected }) => M.PickedHistory({ selected }))

const submitLabel = (form: LinkForm): string =>
	form.submission === "CreatingChannel"
		? "Creating channel..."
		: form.submission === "Linking"
			? "Linking..."
			: form.mode === "new"
				? "Create and link"
				: "Link channel"

const linkDialog = (h: H, model: ChatSyncConnectionModel, connection: Connection) => {
	const form = model.form
	const provider = connection.provider
	const submitting = form !== null && isSubmitting(form)
	return h.dialog
		.key("link-channel")
		.open(form !== null)
		.size("large")
		.title("Link channel")
		.description(`Mirror messages between a ${PROVIDERS[provider].name} channel and a Hazel channel.`)
		.on("dismiss", M.DismissedLinkForm())
		.children(
			...(form === null
				? []
				: [
						externalPicker(h, model, form, provider),
						hazelSection(h, model, form, provider),
						directionSection(h, form, provider),
						form.direction === "hazel_to_external" ? null : historySection(h, form, provider),
					]),
		)
		.actions(
			h.button.key("cancel").label("Cancel").variant("secondary").on("press", M.DismissedLinkForm()),
			h.button
				.key("submit")
				.label(form === null ? "Link channel" : submitLabel(form))
				.loading(submitting)
				.disabled(
					form === null ||
						submitting ||
						!isLinkReady(model, form) ||
						model.externals._tag !== "Loaded",
				)
				.on("press", M.PressedCreateLink()),
		)
}
