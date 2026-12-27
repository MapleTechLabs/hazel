/**
 * `/:org/settings/integrations/:integrationId`: one integration's connection for the workspace (OAuth, an API
 * key), its options and features. T3 Code's link is the member's own environment, shared as they choose;
 * Maple is its bot, installed from Maple and removed here. Back from a provider's OAuth
 * (`?connection_status=`), it says how it went.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { HazelApiClient, HazelRpc } from "@hazel/client-data"
import {
	ConnectApiKeyRequest,
	T3CodeConnectRequest,
	type T3CodeConnection,
	T3CodeSharing,
	T3CodeSharingMode,
} from "@hazel/domain/http"
import { IntegrationConnection } from "@hazel/domain/models"
import { BotId, OrganizationId, UserId } from "@hazel/schema"
import { Tessera, TextField } from "@hazel/ui/vocabulary/index"
import { and, eq, not } from "@tanstack/db"
import { DateTime, Effect, Layer, Schema, Stream } from "effect"
import { liveQuery } from "../../../../app/live"
import {
	BROWSER_NOT_OPENED,
	CONTINUE_IN_BROWSER,
	ProviderPage,
	ProviderPageOpened,
} from "../../../../app/provider-page"
import { Leave, Navigate } from "../../../../app/requests"
import { Session, type SessionMember } from "../../../../app/session"
import * as Confirm from "../../../../components/ConfirmAction"
import { errorToast, successToast } from "../../../../modals/feedback"
import {
	CommonReason,
	type FailureMessage,
	toFailureMessage,
	catchCommon,
} from "../../../../lib/failure-message"
import { featureCard, integrationLogo, sectionBody, sectionCard } from "../../../integrations/cards"
import { getIntegrationById, type ConfigOption, type Integration } from "../../../integrations/catalog"
import { Connection, connectionsStream, MAPLE_BOT_IDS } from "../../../integrations/data"
import {
	apiBaseUrlError,
	apiTokenError,
	effectiveStatus,
	environmentUrlError,
	errorMessageFromCode,
	formatDate,
	isExpiringSoon,
	isProvider,
	MapleInstall,
	mapleAlertsUrl,
	mapleInstallOf,
	mapleIntegrationUrl,
	type MapleRegion,
	matchingMembers,
	regionOf,
	T3CodeLink,
	T3CodeMember,
	WEBHOOK_INTEGRATIONS,
} from "./logic"
import { showPlainToast, showToast } from "../../../../lib/toast"

export const IntegrationProps = Schema.Struct({
	integrationId: Schema.String,
	/** The OAuth callback's `connection_status` and `error_code`, on the URL it came back to. */
	connectionStatus: Schema.NullOr(Schema.String),
	errorCode: Schema.NullOr(Schema.String),
	session: Session,
	nowMs: Schema.Finite,
})
export type IntegrationProps = typeof IntegrationProps.Type

/** What the connection panel waits for: the callback's sync, the OAuth URL or API key, a disconnect. */
export const Activity = Schema.Literals(["Idle", "Verifying", "Connecting"])
export type Activity = typeof Activity.Type

/** The link as `GET /integrations/t3code/:orgId` last returned it; refetched whenever its row syncs. */
export const T3CodeState = UiSchema.TaggedEnum({
	Loading: {},
	Loaded: { link: Schema.NullOr(T3CodeLink) },
	Failed: {},
})
export type T3CodeState = typeof T3CodeState.Type

/** A field and whether it has been edited or submitted (its error shows from then on). */
export const Field = Schema.Struct({ value: TextField.State, touched: Schema.Boolean })
export type Field = typeof Field.Type

const emptyField: Field = { value: TextField.empty, touched: false }

export const IntegrationModel = Schema.Struct({
	/** The org-level connection for this provider, if any. */
	connection: Schema.NullOr(Connection),
	activity: Activity,
	apiToken: Field,
	apiBaseUrl: Field,
	/** The Configuration toggles, local only as today. */
	enabledOptionIds: Schema.Array(Schema.String),
	t3Code: T3CodeState,
	environmentUrl: Field,
	/** The environment the server refused, in its words, under the field. */
	environmentRejection: Schema.NullOr(Schema.String),
	/** The other org members, for the "Specific members" picker. */
	t3CodeMembers: Schema.Array(T3CodeMember),
	memberSearch: TextField.State,
	/** The sharing PUT: shown at once, `Saving` until the latest request settles. */
	sharingSave: Schema.Literals(["Idle", "Saving", "Saved"]),
	/** The latest sharing PUT; an older one's result is ignored. */
	sharingRequestId: Schema.Finite,
	/** Maple's bot's install in this workspace, `null` when it is not installed. */
	mapleInstall: Schema.NullOr(MapleInstall),
	/** Remove from workspace (Maple): asks first, then runs. */
	uninstallMaple: Confirm.ConfirmState(Schema.Literal("maple")),
	/** Disconnect (OAuth, API key): asks first, then runs. Separate from Maple's, so one never confirms the other. */
	disconnect: Confirm.ConfirmState(Schema.Literal("connection")),
	/** T3 Code's Disconnect asks first; the target is the environment label. */
	disconnectT3Code: Confirm.ConfirmState(Schema.String),
})
export type IntegrationModel = typeof IntegrationModel.Type

/** What can go wrong fetching the OAuth URL or disconnecting, beyond the shared reasons. */
export const ProviderFailure = Schema.Union([
	Schema.Literals(["UnsupportedProvider", "NotConnected", "InvalidApiKey", "NotPermitted"]),
	CommonReason,
])
export type ProviderFailure = typeof ProviderFailure.Type

/** What can go wrong with T3 Code's link, beyond the shared reasons. */
export const T3CodeFailure = Schema.Union([Schema.Literal("NotConnected"), CommonReason])
export type T3CodeFailure = typeof T3CodeFailure.Type

export const UninstallMapleFailure = Schema.Union([
	Schema.Literals(["NotFound", "NoActiveOrganization", "NotPermitted"]),
	CommonReason,
])
export type UninstallMapleFailure = typeof UninstallMapleFailure.Type

export const IntegrationMessage = UiSchema.TaggedEnum({
	/** Back from the provider's OAuth: the callback's `connection_status` and `error_code`. */
	ReturnedFromOAuth: {
		status: Schema.Literals(["success", "error"]),
		errorCode: Schema.NullOr(Schema.String),
	},
	UpdatedConnection: { connection: Schema.NullOr(Connection) },
	UpdatedMapleInstall: { install: Schema.NullOr(MapleInstall) },
	PressedUninstallMaple: {},
	PressedConfirmUninstallMaple: {},
	PressedCancelRemoval: {},
	SucceededUninstallMaple: { botIds: Schema.Array(BotId), organizationId: OrganizationId },
	FailedUninstallMaple: { reason: UninstallMapleFailure },
	PressedConnect: {},
	SucceededGetOAuthUrl: { authorizationUrl: Schema.String },
	FailedGetOAuthUrl: { reason: ProviderFailure },
	OpenedProviderPage: { opened: ProviderPageOpened },
	PressedDisconnect: {},
	PressedConfirmDisconnect: {},
	SucceededDisconnect: {},
	FailedDisconnect: { reason: ProviderFailure },
	ChangedApiToken: { payload: TextField.ChangePayload },
	ChangedApiBaseUrl: { payload: TextField.ChangePayload },
	PressedConnectApiKey: {},
	SucceededConnectApiKey: { externalAccountName: Schema.NullOr(Schema.String) },
	FailedConnectApiKey: { reason: ProviderFailure },
	ToggledConfigOption: { optionId: Schema.String, checked: Schema.Boolean },
	ChangedT3CodeRow: {},
	SucceededGetT3CodeLink: { link: Schema.NullOr(T3CodeLink) },
	FailedGetT3CodeLink: { reason: CommonReason },
	PressedRetryT3CodeLink: {},
	UpdatedT3CodeMembers: { members: Schema.Array(T3CodeMember) },
	ChangedEnvironmentUrl: { payload: TextField.ChangePayload },
	PressedConnectEnvironment: {},
	PressedReconnectT3Code: {},
	RejectedT3CodeEnvironment: { message: Schema.String },
	FailedStartT3CodeConnect: { reason: CommonReason },
	PickedSharingMode: { selected: Schema.Array(Schema.String) },
	ToggledSharingMember: { userId: UserId, checked: Schema.Boolean },
	ChangedMemberSearch: { payload: TextField.ChangePayload },
	SucceededUpdateSharing: { requestId: Schema.Finite, link: Schema.NullOr(T3CodeLink) },
	FailedUpdateSharing: { requestId: Schema.Finite, reason: T3CodeFailure },
	PressedDisconnectT3Code: {},
	ConfirmedDisconnectT3Code: {},
	CancelledDisconnectT3Code: {},
	SucceededDisconnectT3Code: {},
	FailedDisconnectT3Code: { reason: T3CodeFailure },
})
export type IntegrationMessage = typeof IntegrationMessage.Type

const M = IntegrationMessage

// COMMANDS

const Provider = IntegrationConnection.IntegrationProvider
const target = { orgId: OrganizationId, provider: Provider }

/** Removes every Maple bot installed here (`bot.uninstall`); one already gone counts as removed. */
export class UninstallMaple extends Command.Service<UninstallMaple>()("hazel/integrations/UninstallMaple", {
	args: { botIds: Schema.Array(BotId), organizationId: OrganizationId },
	success: IntegrationMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelRpc),
			(rpc) =>
				({ botIds, organizationId }) =>
					Effect.forEach(
						botIds,
						(botId) =>
							rpc("bot.uninstall", { botId, organizationId }).pipe(
								Effect.asVoid,
								Effect.catchTag("BotNotFoundError", () => Effect.void),
							),
						{ discard: true },
					).pipe(
						Effect.as(M.SucceededUninstallMaple({ botIds, organizationId })),
						Effect.catchTags({
							ActiveOrganizationRequiredError: () =>
								Effect.succeed(M.FailedUninstallMaple({ reason: "NoActiveOrganization" })),
							UnauthorizedError: () =>
								Effect.succeed(M.FailedUninstallMaple({ reason: "NotPermitted" })),
						}),
						catchCommon((reason) => M.FailedUninstallMaple({ reason })),
					),
		),
	)
}

/** The provider's consent page for the organization (`getOAuthUrl`). */
export class GetOAuthUrl extends Command.Service<GetOAuthUrl>()("hazel/integrations/GetOAuthUrl", {
	args: target,
	success: IntegrationMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelApiClient),
			(client) => (params) =>
				client.integrations.getOAuthUrl({ params, query: { level: "organization" } }).pipe(
					Effect.map((response) =>
						M.SucceededGetOAuthUrl({ authorizationUrl: response.authorizationUrl }),
					),
					Effect.catchTags({
						UnsupportedProviderError: () =>
							Effect.succeed(M.FailedGetOAuthUrl({ reason: "UnsupportedProvider" })),
						UnauthorizedError: () =>
							Effect.succeed(M.FailedGetOAuthUrl({ reason: "NotPermitted" })),
					}),
					catchCommon((reason) => M.FailedGetOAuthUrl({ reason })),
				),
		),
	)
}

/** Opens the provider's consent page where the host shows it (`ProviderPage`). */
export class OpenProviderPage extends Command.Service<OpenProviderPage>()(
	"hazel/integrations/OpenProviderPage",
	{ args: { href: Schema.String }, success: IntegrationMessage },
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(ProviderPage),
			(page) =>
				({ href }) =>
					Effect.map(page.open(href), (opened) => M.OpenedProviderPage({ opened })),
		),
	)
}

export class Disconnect extends Command.Service<Disconnect>()("hazel/integrations/Disconnect", {
	args: target,
	success: IntegrationMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelApiClient),
			(client) => (params) =>
				client.integrations.disconnect({ params, query: { level: "organization" } }).pipe(
					Effect.as(M.SucceededDisconnect()),
					Effect.catchTags({
						IntegrationNotConnectedError: () =>
							Effect.succeed(M.FailedDisconnect({ reason: "NotConnected" })),
						UnsupportedProviderError: () =>
							Effect.succeed(M.FailedDisconnect({ reason: "UnsupportedProvider" })),
						UnauthorizedError: () =>
							Effect.succeed(M.FailedDisconnect({ reason: "NotPermitted" })),
					}),
					catchCommon((reason) => M.FailedDisconnect({ reason })),
				),
		),
	)
}

export class ConnectApiKey extends Command.Service<ConnectApiKey>()("hazel/integrations/ConnectApiKey", {
	args: { ...target, token: Schema.String, baseUrl: Schema.String },
	success: IntegrationMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelApiClient),
			(client) =>
				({ orgId, provider, token, baseUrl }) =>
					client.integrations
						.connectApiKey({
							params: { orgId, provider },
							payload: new ConnectApiKeyRequest({ token, baseUrl }),
						})
						.pipe(
							Effect.map((response) =>
								M.SucceededConnectApiKey({
									externalAccountName: response.externalAccountName,
								}),
							),
							Effect.catchTags({
								InvalidApiKeyError: () =>
									Effect.succeed(M.FailedConnectApiKey({ reason: "InvalidApiKey" })),
								UnsupportedProviderError: () =>
									Effect.succeed(M.FailedConnectApiKey({ reason: "UnsupportedProvider" })),
								UnauthorizedError: () =>
									Effect.succeed(M.FailedConnectApiKey({ reason: "NotPermitted" })),
								// The provider's API is down (503): the shared "unavailable" copy fits.
								IntegrationUnavailableError: () =>
									Effect.succeed(M.FailedConnectApiKey({ reason: "Unavailable" })),
							}),
							catchCommon((reason) => M.FailedConnectApiKey({ reason })),
						),
		),
	)
}

const toT3CodeLink = (connection: T3CodeConnection | null): T3CodeLink | null =>
	connection === null
		? null
		: {
				environmentLabel: connection.environmentLabel,
				environmentUrl: connection.environmentUrl,
				status: connection.status,
				expiresAtMs:
					connection.expiresAt === null ? null : DateTime.toEpochMillis(connection.expiresAt),
				connectedAtMs: DateTime.toEpochMillis(connection.connectedAt),
				sharing: connection.sharing,
			}

/** The member's own T3 Code link, with its environment and sharing (the synced row carries neither). */
export class GetT3CodeLink extends Command.Service<GetT3CodeLink>()("hazel/integrations/GetT3CodeLink", {
	args: { orgId: OrganizationId },
	success: IntegrationMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelApiClient),
			(client) =>
				({ orgId }) =>
					client.t3code.getT3CodeConnection({ params: { orgId } }).pipe(
						Effect.map((response) =>
							M.SucceededGetT3CodeLink({ link: toT3CodeLink(response.connection) }),
						),
						catchCommon((reason) => M.FailedGetT3CodeLink({ reason })),
					),
		),
	)
}

/** Registers Hazel with the environment and returns T3's sign-in page, which the page then opens. */
export class StartT3CodeConnect extends Command.Service<StartT3CodeConnect>()(
	"hazel/integrations/StartT3CodeConnect",
	{ args: { orgId: OrganizationId, environmentUrl: Schema.String }, success: IntegrationMessage },
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelApiClient),
			(client) =>
				({ orgId, environmentUrl }) =>
					client.t3code
						.startT3CodeConnect({
							params: { orgId },
							payload: new T3CodeConnectRequest({ environmentUrl }),
						})
						.pipe(
							Effect.map((response) =>
								M.SucceededGetOAuthUrl({ authorizationUrl: response.authorizationUrl }),
							),
							Effect.catchTags({
								T3CodeEnvironmentError: (error) =>
									Effect.succeed(M.RejectedT3CodeEnvironment({ message: error.message })),
							}),
							catchCommon((reason) => M.FailedStartT3CodeConnect({ reason })),
						),
		),
	)
}

export class UpdateT3CodeSharing extends Command.Service<UpdateT3CodeSharing>()(
	"hazel/integrations/UpdateT3CodeSharing",
	{
		args: { orgId: OrganizationId, requestId: Schema.Finite, sharing: T3CodeSharing },
		success: IntegrationMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelApiClient),
			(client) =>
				({ orgId, requestId, sharing }) =>
					client.t3code.updateT3CodeSharing({ params: { orgId }, payload: sharing }).pipe(
						Effect.map((response) =>
							M.SucceededUpdateSharing({ requestId, link: toT3CodeLink(response.connection) }),
						),
						Effect.catchTags({
							T3CodeNotConnectedError: () =>
								Effect.succeed(M.FailedUpdateSharing({ requestId, reason: "NotConnected" })),
						}),
						catchCommon((reason) => M.FailedUpdateSharing({ requestId, reason })),
					),
		),
	)
}

export class DisconnectT3Code extends Command.Service<DisconnectT3Code>()(
	"hazel/integrations/DisconnectT3Code",
	{ args: { orgId: OrganizationId }, success: IntegrationMessage },
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelApiClient),
			(client) =>
				({ orgId }) =>
					client.t3code.disconnectT3Code({ params: { orgId } }).pipe(
						Effect.as(M.SucceededDisconnectT3Code()),
						Effect.catchTags({
							T3CodeNotConnectedError: () =>
								Effect.succeed(M.FailedDisconnectT3Code({ reason: "NotConnected" })),
						}),
						catchCommon((reason) => M.FailedDisconnectT3Code({ reason })),
					),
		),
	)
}

export const integrationPageLayer = Layer.mergeAll(
	UninstallMaple.layer,
	GetOAuthUrl.layer,
	OpenProviderPage.layer,
	Disconnect.layer,
	ConnectApiKey.layer,
	GetT3CodeLink.layer,
	StartT3CodeConnect.layer,
	UpdateT3CodeSharing.layer,
	DisconnectT3Code.layer,
)

// HELPERS

const NOT_PERMITTED: FailureMessage = {
	title: "You can't change this",
	description: "Only admins and owners can manage this workspace's integrations.",
}

const UNSUPPORTED_PROVIDER = {
	title: "Unsupported provider",
	description: "This integration provider is not supported.",
}

const T3CODE_NOT_CONNECTED = {
	title: "T3 Code not linked",
	description: "Your T3 Code environment is already unlinked.",
}

/** The shown link, once loaded. */
export const t3CodeLinkOf = (model: IntegrationModel) =>
	model.t3Code._tag === "Loaded" ? model.t3Code.link : null

/** Whether the header reads "Connected": the member's link is active. */
export const isT3CodeConnected = (model: IntegrationModel, nowMs: number) => {
	const link = t3CodeLinkOf(model)
	return link !== null && effectiveStatus(link, nowMs) === "active"
}

const touched = (field: Field, payload: TextField.ChangePayload): Field => ({
	value: TextField.changed(field.value, payload),
	touched: true,
})

const isSharingMode = Schema.is(T3CodeSharingMode)

/**
 * What history saves. After Back, requests that were in flight are not running any more, and the
 * API token typed for Craft never reaches `history.state`.
 */
export const restoreIntegration = (model: IntegrationModel): IntegrationModel => ({
	...model,
	activity: model.activity === "Verifying" ? model.activity : ("Idle" as const),
	apiToken: emptyField,
	uninstallMaple: Confirm.failed(model.uninstallMaple),
	disconnect: Confirm.failed(model.disconnect),
	sharingSave: model.sharingSave === "Saving" ? ("Idle" as const) : model.sharingSave,
	disconnectT3Code: Confirm.failed(model.disconnectT3Code),
})

/** The OAuth callback's status, when the URL carries one. */
const callbackStatusOf = (status: string | null) =>
	status === "success" || status === "error" ? status : null

const IntegrationDef = Tessera.component({
	name: "IntegrationPage",
	props: IntegrationProps,
	model: IntegrationModel,
	message: IntegrationMessage,
	// After Back, requests that were in flight are not running any more.
	restore: (model) => restoreIntegration(model),
})

const organizationOf = ($: { readonly props: IntegrationProps }) => $.props.session.organization?.id ?? null

/** The org and provider a request targets, or nothing while the organization is unknown. */
const targetOf = ($: { readonly props: IntegrationProps }) => {
	const orgId = organizationOf($)
	const provider = $.props.integrationId
	return orgId !== null && isProvider(provider) ? { orgId, provider } : null
}

const nameOf = (integrationId: string) => getIntegrationById(integrationId)?.name ?? "integration"

/** Starts T3's sign-in for `environmentUrl`: the API registers Hazel with the environment first. */
const startT3CodeConnect = (environmentUrl: string) =>
	IntegrationDef.update(($) => {
		const orgId = organizationOf($)
		return orgId === null || $.model.activity !== "Idle"
			? $.model
			: $.evolve({ activity: () => "Connecting" as const }).run(
					StartT3CodeConnect.make({ orgId, environmentUrl }),
				)
	})

/** Shows `sharing` at once and saves it; only the latest request's result counts. */
const saveSharing = (sharing: T3CodeSharing) =>
	IntegrationDef.update(($) => {
		const link = t3CodeLinkOf($.model)
		const orgId = organizationOf($)
		if (link === null || orgId === null) return $.model
		const requestId = $.model.sharingRequestId + 1
		return $.evolve({
			t3Code: () => T3CodeState.Loaded({ link: { ...link, sharing } }),
			sharingSave: () => "Saving" as const,
			sharingRequestId: () => requestId,
		}).run(UpdateT3CodeSharing.make({ orgId, requestId, sharing }))
	})

const refetchT3CodeLink = IntegrationDef.update(($) => {
	const orgId = organizationOf($)
	return orgId === null ? $.model : $.run(GetT3CodeLink.make({ orgId }))
})

export const IntegrationPageNoDeps = IntegrationDef.make({
	init: ($) =>
		$.set({
			connection: null,
			activity: "Idle",
			apiToken: emptyField,
			apiBaseUrl: emptyField,
			enabledOptionIds: [],
			t3Code: T3CodeState.Loading(),
			environmentUrl: emptyField,
			environmentRejection: null,
			t3CodeMembers: [],
			memberSearch: TextField.empty,
			sharingSave: "Idle",
			sharingRequestId: 0,
			mapleInstall: null,
			uninstallMaple: Confirm.closed,
			disconnect: Confirm.closed,
			disconnectT3Code: Confirm.closed,
		}),
	update: {
		// The OAuth callback's redirect (at mount, or a later one on this page): say how it went and
		// clean the URL.
		ReturnedFromOAuth: ($, { status, errorCode }) => {
			const { integrationId, session } = $.props
			const integration = getIntegrationById(integrationId)
			if (integration === undefined) return $.model
			const isSuccess = status === "success"
			return (isSuccess ? $.evolve({ activity: () => "Verifying" as const }) : $).run(
				Navigate.make({
					href: `/${session.orgSlug ?? ""}/settings/integrations/${integrationId}`,
					replace: true,
					toast: isSuccess
						? successToast(
								`Connected to ${integration.name}`,
								"Your account has been successfully connected.",
							)
						: errorToast({
								title: `Failed to connect to ${integration.name}`,
								description: errorMessageFromCode(errorCode),
							}),
				}),
			)
		},
		UpdatedConnection: ($, { connection }) =>
			$.evolve({
				connection: () => connection,
				// Verified: a later disconnect shows Connect again, not "Verifying connection...".
				activity: (activity) =>
					activity === "Verifying" && connection?.isActive === true ? "Idle" : activity,
			}),
		UpdatedMapleInstall: ($, { install }) => $.evolve({ mapleInstall: () => install }),
		// Removing Maple or disconnecting affects the whole workspace: the first press asks.
		PressedUninstallMaple: ($) =>
			$.model.mapleInstall === null || organizationOf($) === null
				? $.model
				: $.evolve({ uninstallMaple: (state) => Confirm.ask(state, "maple" as const) }),
		PressedCancelRemoval: ($) => $.evolve({ uninstallMaple: Confirm.cancel, disconnect: Confirm.cancel }),
		PressedConfirmUninstallMaple: ($) => {
			const organizationId = organizationOf($)
			const install = $.model.mapleInstall
			const confirmed = Confirm.confirm($.model.uninstallMaple)
			return confirmed === undefined || install === null || organizationId === null
				? $.model
				: $.evolve({ uninstallMaple: () => confirmed[0] }).run(
						UninstallMaple.make({ botIds: install.botIds, organizationId }),
					)
		},
		// Cleared now rather than when the query catches up, and only in the workspace it was removed from.
		SucceededUninstallMaple: ($, { botIds, organizationId }) => {
			const settled = $.evolve({ uninstallMaple: () => Confirm.closed })
			return organizationId !== organizationOf($)
				? settled
				: settled
						.evolve({
							mapleInstall: (install) =>
								install !== null && botIds.includes(install.botId) ? null : install,
						})
						.run(showToast(successToast("Maple removed from this workspace")))
		},
		FailedUninstallMaple: ($, { reason }) =>
			$.evolve({ uninstallMaple: () => Confirm.closed }).run(
				showToast(
					errorToast(
						toFailureMessage(reason, {
							NotFound: {
								title: "Maple is not installed",
								description: "It may have already been removed from this workspace.",
							},
							NoActiveOrganization: {
								title: "No workspace selected",
								description: "Open a workspace and try again.",
							},
							NotPermitted: NOT_PERMITTED,
						}),
					),
				),
			),
		PressedConnect: ($) => {
			const request = targetOf($)
			return request === null || $.model.activity !== "Idle"
				? $.model
				: $.evolve({ activity: () => "Connecting" as const }).run(GetOAuthUrl.make(request))
		},
		// T3 Code's sign-in is finished where it started (its state is that browser's cookie), so the app
		// itself leaves for it.
		SucceededGetOAuthUrl: ($, { authorizationUrl }) =>
			$.props.integrationId === "t3code"
				? $.run(Leave.make({ href: authorizationUrl }))
				: $.run(OpenProviderPage.make({ href: authorizationUrl })),
		// Leaving, the page stays "Connecting" until it has. With the provider in the browser it goes on
		// here, and the connection shows once its row syncs.
		OpenedProviderPage: ($, { opened }) => {
			if (opened === "Here") return $.model
			return $.evolve({ activity: () => "Idle" as const }).run(
				opened === "Failed"
					? showToast(errorToast(BROWSER_NOT_OPENED))
					: showPlainToast("info", CONTINUE_IN_BROWSER.title, CONTINUE_IN_BROWSER.description),
			)
		},
		FailedGetOAuthUrl: ($, { reason }) =>
			$.evolve({ activity: () => "Idle" as const }).run(
				showToast(
					errorToast(
						toFailureMessage(reason, {
							UnsupportedProvider: UNSUPPORTED_PROVIDER,
							NotConnected: UNSUPPORTED_PROVIDER,
							InvalidApiKey: UNSUPPORTED_PROVIDER,
							NotPermitted: NOT_PERMITTED,
						}),
					),
				),
			),
		PressedDisconnect: ($) =>
			targetOf($) === null || $.model.activity !== "Idle"
				? $.model
				: $.evolve({ disconnect: (state) => Confirm.ask(state, "connection" as const) }),
		PressedConfirmDisconnect: ($) => {
			const request = targetOf($)
			const confirmed = Confirm.confirm($.model.disconnect)
			return confirmed === undefined || request === null || $.model.activity !== "Idle"
				? $.model
				: $.evolve({ disconnect: () => confirmed[0] }).run(Disconnect.make(request))
		},
		SucceededDisconnect: ($) => $.evolve({ disconnect: () => Confirm.closed }),
		FailedDisconnect: ($, { reason }) =>
			$.evolve({ disconnect: () => Confirm.closed }).run(
				showToast(
					errorToast(
						toFailureMessage(reason, {
							NotConnected: {
								title: "Integration not connected",
								description: "This integration is already disconnected.",
							},
							UnsupportedProvider: UNSUPPORTED_PROVIDER,
							InvalidApiKey: UNSUPPORTED_PROVIDER,
							NotPermitted: NOT_PERMITTED,
						}),
					),
				),
			),
		ChangedApiToken: ($, { payload }) => $.evolve({ apiToken: (field) => touched(field, payload) }),
		ChangedApiBaseUrl: ($, { payload }) => $.evolve({ apiBaseUrl: (field) => touched(field, payload) }),
		PressedConnectApiKey: ($) => {
			const request = targetOf($)
			if (request === null || $.model.activity !== "Idle") return $.model
			const token = $.model.apiToken.value.text
			const baseUrl = $.model.apiBaseUrl.value.text
			const validated = $.evolve({
				apiToken: (field) => ({ ...field, touched: true }),
				apiBaseUrl: (field) => ({ ...field, touched: true }),
			})
			return apiTokenError(token) !== null || apiBaseUrlError(baseUrl) !== null
				? validated
				: validated
						.evolve({ activity: () => "Connecting" as const })
						.run(ConnectApiKey.make({ ...request, token: token.trim(), baseUrl: baseUrl.trim() }))
		},
		SucceededConnectApiKey: ($, { externalAccountName }) =>
			$.evolve({ activity: () => "Idle" as const }).run(
				showToast(
					successToast(
						`Connected to ${nameOf($.props.integrationId)}`,
						`Connected as ${externalAccountName ?? "your space"}.`,
					),
				),
			),
		FailedConnectApiKey: ($, { reason }) =>
			$.evolve({ activity: () => "Idle" as const }).run(
				showToast(
					errorToast(
						toFailureMessage(reason, {
							InvalidApiKey: {
								title: "Invalid credentials",
								description: "Check the bearer token and base URL, then try again.",
							},
							UnsupportedProvider: {
								title: "Unsupported provider",
								description: "This integration does not support API key connections.",
							},
							NotConnected: UNSUPPORTED_PROVIDER,
							NotPermitted: NOT_PERMITTED,
						}),
					),
				),
			),
		ToggledConfigOption: ($, { optionId, checked }) =>
			$.evolve({
				enabledOptionIds: (ids) =>
					checked
						? [...ids.filter((id) => id !== optionId), optionId]
						: ids.filter((id) => id !== optionId),
			}),
		// The link's row synced (first load, the sign-in landing, a disconnect elsewhere): refetch it.
		ChangedT3CodeRow: ($) => $.combine(refetchT3CodeLink),
		SucceededGetT3CodeLink: ($, { link }) => {
			// A sharing save in flight keeps showing what the member picked.
			const pending = $.model.sharingSave === "Saving" ? t3CodeLinkOf($.model)?.sharing : undefined
			return $.evolve({
				t3Code: () =>
					T3CodeState.Loaded({
						link: link !== null && pending !== undefined ? { ...link, sharing: pending } : link,
					}),
				activity: (activity) =>
					activity === "Verifying" && link?.status === "active" ? "Idle" : activity,
			})
		},
		FailedGetT3CodeLink: ($, { reason }) =>
			$.model.t3Code._tag === "Loaded"
				? $.run(showToast(errorToast(toFailureMessage(reason, {}))))
				: $.evolve({ t3Code: () => T3CodeState.Failed() }),
		PressedRetryT3CodeLink: ($) =>
			$.combine((s) => s.evolve({ t3Code: () => T3CodeState.Loading() }), refetchT3CodeLink),
		UpdatedT3CodeMembers: ($, { members }) => $.evolve({ t3CodeMembers: () => members }),
		ChangedEnvironmentUrl: ($, { payload }) =>
			$.evolve({
				environmentUrl: (field) => touched(field, payload),
				environmentRejection: () => null,
			}),
		PressedConnectEnvironment: ($) => {
			const value = $.model.environmentUrl.value.text
			const validate = (s: typeof $) =>
				s.evolve({ environmentUrl: (field) => ({ ...field, touched: true }) })
			return environmentUrlError(value) === null
				? $.combine(validate, startT3CodeConnect(value.trim()))
				: validate($)
		},
		PressedReconnectT3Code: ($) => {
			const link = t3CodeLinkOf($.model)
			return link === null ? $.model : $.combine(startT3CodeConnect(link.environmentUrl))
		},
		// The address is not a T3 Code environment: say why under the input (a reconnect has none: a toast).
		RejectedT3CodeEnvironment: ($, { message }) =>
			t3CodeLinkOf($.model) === null
				? $.evolve({ activity: () => "Idle" as const, environmentRejection: () => message })
				: $.evolve({ activity: () => "Idle" as const }).run(
						showToast(
							errorToast({
								title: "Could not reach your T3 Code environment",
								description: message,
							}),
						),
					),
		FailedStartT3CodeConnect: ($, { reason }) =>
			$.evolve({ activity: () => "Idle" as const }).run(
				showToast(errorToast(toFailureMessage(reason, {}))),
			),
		PickedSharingMode: ($, { selected }) => {
			const link = t3CodeLinkOf($.model)
			const mode = selected[0]
			return link === null || mode === undefined || !isSharingMode(mode) || link.sharing.mode === mode
				? $.model
				: $.combine(saveSharing({ ...link.sharing, mode }))
		},
		ToggledSharingMember: ($, { userId, checked }) => {
			const link = t3CodeLinkOf($.model)
			if (link === null) return $.model
			const others = link.sharing.userIds.filter((id) => id !== userId)
			return $.combine(
				saveSharing({ mode: "members", userIds: checked ? [...others, userId] : others }),
			)
		},
		ChangedMemberSearch: ($, { payload }) =>
			$.evolve({ memberSearch: (search) => TextField.changed(search, payload) }),
		SucceededUpdateSharing: ($, { requestId, link }) =>
			requestId !== $.model.sharingRequestId
				? $.model
				: $.evolve({
						t3Code: () => T3CodeState.Loaded({ link }),
						sharingSave: () => "Saved" as const,
					}),
		// The latest save failed: toast and reload what the server holds.
		FailedUpdateSharing: ($, { requestId, reason }) =>
			requestId !== $.model.sharingRequestId
				? $.model
				: $.combine(
						(s) =>
							s
								.evolve({ sharingSave: () => "Idle" as const })
								.run(
									showToast(
										errorToast(
											toFailureMessage(reason, { NotConnected: T3CODE_NOT_CONNECTED }),
										),
									),
								),
						refetchT3CodeLink,
					),
		PressedDisconnectT3Code: ($) => {
			const link = t3CodeLinkOf($.model)
			return link === null
				? $.model
				: $.evolve({ disconnectT3Code: (state) => Confirm.ask(state, link.environmentLabel) })
		},
		ConfirmedDisconnectT3Code: ($) => {
			const orgId = organizationOf($)
			const confirmed = Confirm.confirm($.model.disconnectT3Code)
			if (orgId === null || confirmed === undefined) return $.model
			return $.evolve({ disconnectT3Code: () => confirmed[0] }).run(DisconnectT3Code.make({ orgId }))
		},
		CancelledDisconnectT3Code: ($) => $.evolve({ disconnectT3Code: Confirm.cancel }),
		SucceededDisconnectT3Code: ($) =>
			$.evolve({
				disconnectT3Code: () => Confirm.closed,
				t3Code: () => T3CodeState.Loaded({ link: null }),
				sharingSave: () => "Idle" as const,
			}).run(showToast(successToast("T3 Code unlinked"))),
		FailedDisconnectT3Code: ($, { reason }) =>
			$.evolve({ disconnectT3Code: Confirm.failed }).run(
				showToast(errorToast(toFailureMessage(reason, { NotConnected: T3CODE_NOT_CONNECTED }))),
			),
	},
	subscriptions: ({ props }) => {
		const organizationId = props.session.organization?.id ?? null
		const userId = props.session.user?.id ?? null
		const id = props.integrationId
		// The callback's query is not part of the page's key: a later redirect changes only these props.
		const callbackStatus = callbackStatusOf(props.connectionStatus)
		const callback =
			callbackStatus === null
				? null
				: Subscription.make(
						"oauthCallback",
						[callbackStatus, props.errorCode],
						([status, errorCode]) => Stream.make(M.ReturnedFromOAuth({ status, errorCode })),
					)
		if (organizationId === null) return [callback]
		return [
			callback,
			// The org-level connection for this provider (the first row, as today).
			isProvider(id)
				? Subscription.make("connection", [organizationId, id], ([org, provider]) =>
						connectionsStream(org, null, (connections) =>
							M.UpdatedConnection({
								connection:
									connections.find((connection) => connection.provider === provider) ??
									null,
							}),
						),
					)
				: null,
			// Maple's bot's install here, with its region.
			id === "maple"
				? Subscription.make("mapleBot", [organizationId], ([org]) =>
						liveQuery<
							{ readonly botId: BotId; readonly region: string | null },
							IntegrationMessage
						>(
							(data) => (q) =>
								q
									.from({ installation: data.collections.botInstallationCollection })
									.where(({ installation }) => eq(installation.organizationId, org))
									.select(({ installation }) => ({
										botId: installation.botId,
										region: installation.region,
									})),
							(rows) => M.UpdatedMapleInstall({ install: mapleInstallOf(MAPLE_BOT_IDS, rows) }),
						),
					)
				: null,
			// T3 Code links are the member's own; the row carries no environment or sharing, so each change refetches.
			id === "t3code" && userId !== null
				? Subscription.make("t3CodeLink", [organizationId, userId], ([org, member]) =>
						// Only the T3 Code link's row: another provider's change refetches nothing.
						connectionsStream(org, member, () => M.ChangedT3CodeRow(), "t3code"),
					)
				: null,
			id === "t3code" && userId !== null
				? Subscription.make("t3CodeMembers", [organizationId, userId], ([org, member]) =>
						liveQuery<
							{
								readonly userId: UserId
								readonly user: {
									readonly firstName: string
									readonly lastName: string
									readonly email: string
									readonly avatarUrl?: string | null
								}
							},
							IntegrationMessage
						>(
							(data) => (q) =>
								q
									.from({ member: data.collections.organizationMemberCollection })
									.where(({ member: row }) =>
										and(eq(row.organizationId, org), not(eq(row.userId, member))),
									)
									.innerJoin(
										{ user: data.collections.userCollection },
										({ member: row, user }) => eq(row.userId, user.id),
									)
									.where(({ user }) => eq(user.userType, "user"))
									.select(({ member: row, user }) => ({ userId: row.userId, user })),
							(rows) =>
								M.UpdatedT3CodeMembers({
									members: rows
										.map((row) => ({
											userId: row.userId,
											name:
												`${row.user.firstName} ${row.user.lastName}`.trim() ||
												row.user.email,
											email: row.user.email,
											avatarUrl: row.user.avatarUrl ?? null,
										}))
										.sort((a, b) => a.name.localeCompare(b.name)),
								}),
						),
					)
				: null,
		]
	},
	view: (h, model) => {
		const { integrationId, session, nowMs } = h.props
		const orgSlug = session.orgSlug ?? ""
		// An unknown id is a not-found page today (`notFound()` in the route's `beforeLoad`).
		const integration = getIntegrationById(integrationId)
		if (integration === undefined)
			return h.emptyState
				.key("integration-not-found")
				.title("Integration not found")
				.description("This integration does not exist.")
		// Maple's badge is its agent: installed here or not.
		const isWebhook = WEBHOOK_INTEGRATIONS.includes(integration.id) && integration.id !== "maple"
		const isConnected =
			integration.connectionType === "environment"
				? isT3CodeConnected(model, nowMs)
				: integration.id === "maple"
					? model.mapleInstall !== null
					: model.connection?.isActive === true
		return (
			h.stack
				.key(`integration:${integration.id}`)
				.density("relaxed")
				// HAZEL-GAP(p4-settings-page-column): today's `pageLayout` pads its column; `page` is 16px on every side.
				.inset("page")
				.children(
					h.link
						.key("back")
						.label("Back to integrations")
						.tone("muted")
						.icon("chevron-left")
						.href(`/${orgSlug}/settings/integrations`),
					header(h, integration, isWebhook ? null : isConnected),
					// HAZEL-GAP(p4-stack-gap-8): today's columns and cards are 32px apart; `relaxed` is 24px.
					// HAZEL-GAP(p4-container-aside): today the features card moves beside the cards (and sticks)
					// once the page's own column is 48rem wide (a container query); the settings content column
					// is narrower than that up to wide windows, so here it always stacks under them.
					h.stack
						.key("columns")
						.density("relaxed")
						.children(
							h.stack
								.key("main")
								.density("relaxed")
								.children(...mainColumn(h, integration, model)),
							featureCard(
								h,
								"features",
								"Features",
								integration.fullDescription,
								integration.features,
							),
						),
				)
		)
	},
})

/** The page with its Commands, over the host's `HazelRpc`, `HazelApiClient` and `ClientData`. */
export const IntegrationPage = IntegrationPageNoDeps.pipe(Component.provide(integrationPageLayer))

// VIEW

type H = Parameters<Parameters<typeof IntegrationDef.make>[0]["view"]>[0]

/** The logo, name, what it does, and (not for webhook integrations) whether the workspace is connected. */
// HAZEL-GAP(p5a-integration-logo): today's logo is a white 56pt `rounded-2xl` tile with a 32pt glyph.
const header = (h: H, integration: Integration, isConnected: boolean | null) =>
	h.stack
		.key("header")
		.axis("horizontal")
		.align("center")
		.density("cozy")
		.children(
			integrationLogo(h, integration),
			h.stack.density("tight").children(
				h.stack
					.axis("horizontal")
					.align("center")
					.density("compact")
					.wrap()
					.children(
						h.heading.size("large").children(integration.name),
						isConnected === null
							? null
							: h.badge
									.label(isConnected ? "Connected" : "Not connected")
									.tone(isConnected ? "success" : "neutral"),
					),
				h.text.role("label").tone("muted").children(integration.description),
			),
		)

type Role = SessionMember["role"] | undefined

/** The workspace's connection is its admins' and owners' to change; members see it. */
const canManage = (role: Role) => role === "admin" || role === "owner"

/** What only admins and owners get: nothing for a member, and that it loads until the role is known. */
const forManagers = <V>(h: H, role: Role, view: () => V) => {
	if (role === undefined) return h.progress.key("role").appearance("spinner").label("Loading...")
	return canManage(role) ? view() : null
}

const mainColumn = (h: H, integration: Integration, model: IntegrationModel) => {
	const hasOrganization = h.props.session.organization !== null
	const role = h.props.session.member?.role
	const isConnected = model.connection?.isActive === true
	if (integration.connectionType === "environment") return t3CodeColumn(h, integration, model)
	if (integration.id === "maple") return mapleColumn(h, model, role)
	// Webhook integrations are set up per channel (channel settings), so their page has no panel here.
	if (WEBHOOK_INTEGRATIONS.includes(integration.id) || !hasOrganization) return []
	if (integration.connectionType === "api-key")
		return [
			sectionCard(
				h,
				"connection",
				{ title: "Connection" },
				sectionBody(
					h,
					isConnected
						? connectedState(h, integration, model, { role, canConfigure: false })
						: (forManagers(h, role, () => apiKeyForm(h, integration, model)) ??
								notConnectedState(h, integration)),
				),
			),
		]
	const isVerifying = model.activity === "Verifying" && !isConnected
	return [
		sectionCard(
			h,
			"connection",
			{ title: "Connection" },
			sectionBody(
				h,
				isVerifying
					? verifyingState(h, integration)
					: isConnected
						? connectedState(h, integration, model, { role, canConfigure: true })
						: (forManagers(h, role, () =>
								disconnectedState(h, integration, model.activity === "Connecting"),
							) ?? notConnectedState(h, integration)),
			),
		),
		isConnected
			? sectionCard(
					h,
					"configuration",
					{ title: "Configuration" },
					h.stack
						.density("none")
						.children(
							...integration.configOptions.flatMap((option, index) => [
								index === 0 ? null : h.divider.key(`divider:${option.id}`),
								configRow(h, option, model.enabledOptionIds.includes(option.id)),
							]),
						),
				)
			: null,
	]
}

const verifyingState = (h: H, integration: Integration) =>
	h.stack
		.key("verifying")
		.align("center")
		.density("compact")
		.children(
			h.progress.appearance("spinner").label("Verifying connection..."),
			h.text
				.role("label")
				.tone("muted")
				.children(`Please wait while we verify your ${integration.name} connection.`),
		)

const disconnectedState = (h: H, integration: Integration, isConnecting: boolean) =>
	h.emptyState
		.key("disconnected")
		.icon("link")
		.title(`Connect your ${integration.name} account`)
		.description(`You'll be redirected to ${integration.name} to authorize the connection.`)
		.action(
			h.button
				.label(isConnecting ? "Connecting..." : `Connect with ${integration.name}`)
				.loading(isConnecting)
				.disabled(isConnecting)
				.on("press", M.PressedConnect()),
		)

/** What a member sees before an admin or owner has connected it. */
const notConnectedState = (h: H, integration: Integration) =>
	h.emptyState
		.key("not-connected")
		.icon("link")
		.title(`${integration.name} is not connected`)
		.description("Only admins and owners can connect it for this workspace.")

/** The second step of a workspace-wide removal: what it does, Cancel and the danger button. */
const removalConfirm = (
	h: H,
	options: Readonly<{ question: string; confirmLabel: string; onConfirm: IntegrationMessage }>,
) =>
	h.stack
		.key("removal")
		.density("compact")
		.children(
			h.text.role("label").children(options.question),
			h.stack
				.axis("horizontal")
				.density("compact")
				.children(
					h.button
						.label("Cancel")
						.variant("outline")
						.size("small")
						.on("press", M.PressedCancelRemoval()),
					h.button
						.label(options.confirmLabel)
						.variant("danger")
						.size("small")
						.on("press", options.onConfirm),
				),
		)

const connectedState = (
	h: H,
	integration: Integration,
	model: IntegrationModel,
	{ role, canConfigure }: Readonly<{ role: Role; canConfigure: boolean }>,
) => {
	const connection = model.connection
	const isConnecting = model.activity === "Connecting"
	const isDisconnecting = model.disconnect._tag === "Running"
	const action =
		canConfigure && integration.id === "github" && connection?.hasInstallationId === true
			? h.button
					.label(isConnecting ? "Redirecting..." : "Configure on GitHub")
					.icon("gear")
					.variant("secondary")
					.size("small")
					.loading(isConnecting)
					.disabled(isConnecting)
					.on("press", M.PressedConnect())
			: model.disconnect._tag === "Confirming"
				? removalConfirm(h, {
						question: `Disconnect ${integration.name} from this workspace?`,
						confirmLabel: `Disconnect ${integration.name}`,
						onConfirm: M.PressedConfirmDisconnect(),
					})
				: h.button
						.label(isDisconnecting ? "Disconnecting..." : "Disconnect")
						.variant("outline")
						.size("small")
						.loading(isDisconnecting)
						.disabled(isDisconnecting)
						.on("press", M.PressedDisconnect())
	return h.stack
		.key("connected")
		.axis("horizontal")
		.align("center")
		.density("cozy")
		.wrap()
		.children(
			h.iconTile.name("check").tone("success"),
			h.stack
				.density("tight")
				.children(
					h.text.role("label").strong().children(`Connected to ${integration.name}`),
					connection?.externalAccountName
						? h.text.role("caption").tone("muted").children(connection.externalAccountName)
						: null,
				),
			h.spacer,
			forManagers(h, role, () => action),
		)
}

const apiKeyForm = (h: H, integration: Integration, model: IntegrationModel) => {
	const isConnecting = model.activity === "Connecting"
	const tokenError = model.apiToken.touched ? apiTokenError(model.apiToken.value.text) : null
	const baseUrlError = model.apiBaseUrl.touched ? apiBaseUrlError(model.apiBaseUrl.value.text) : null
	return h.stack
		.key("api-key")
		.density("relaxed")
		.children(
			h.textField
				.key("api-token")
				.label("Bearer token")
				.placeholder("Enter your API token")
				.secret()
				.value(model.apiToken.value)
				.description(`You can find this in your ${integration.name} API settings.`)
				.error(tokenError ?? undefined)
				.on("change", (payload) => M.ChangedApiToken({ payload }))
				.on("submit", () => M.PressedConnectApiKey()),
			h.textField
				.key("api-base-url")
				.label("Base URL")
				.placeholder("https://connect.craft.do/links/{linkId}/api/v1")
				.inputKind("url")
				.value(model.apiBaseUrl.value)
				.description("The API endpoint URL for your space.")
				.error(baseUrlError ?? undefined)
				.on("change", (payload) => M.ChangedApiBaseUrl({ payload }))
				.on("submit", () => M.PressedConnectApiKey()),
			h.stack.axis("horizontal").children(
				h.button
					.label(isConnecting ? "Connecting..." : "Connect")
					.loading(isConnecting)
					.disabled(isConnecting || tokenError !== null || baseUrlError !== null)
					.on("press", M.PressedConnectApiKey()),
			),
		)
}

/** A Configuration row: a switch, or an input not wired yet (disabled, as today). */
const configRow = (h: H, option: ConfigOption, isEnabled: boolean) =>
	h.stack
		.key(option.id)
		.inset("page")
		.children(
			option.type === "toggle"
				? h.toggle
						.annotate(Tessera.Presentation, "adaptive")
						.label(option.label)
						.description(option.description)
						.checked(isEnabled)
						.on("change", ({ checked }) =>
							M.ToggledConfigOption({ optionId: option.id, checked }),
						)
				: h.textField
						.label(option.label)
						.description(option.description)
						.placeholder(option.placeholder ?? "")
						.disabled(),
		)

// T3 CODE

const REVOKE_NOTE = "You can also revoke Hazel's access in T3 Code under Settings → Sharing & access."

/** A numbered list of setup steps; a step's parts in `strong` are the labels to look for. */
// HAZEL-GAP(p4-ordered-list): today's steps lead with their number on a round muted 20pt badge.
const steps = (h: H, items: ReadonlyArray<ReadonlyArray<string | { readonly strong: string }>>) =>
	h.stack
		.key("steps")
		.density("compact")
		.children(
			...items.map((parts, index) =>
				h.text
					.key(`step:${index}`)
					.role("label")
					.tone("muted")
					.children(
						`${index + 1}. `,
						...parts.map((part) =>
							typeof part === "string"
								? part
								: h.text.strong().tone("default").children(part.strong),
						),
					),
			),
		)

const notLinked = (h: H, model: IntegrationModel) => {
	const isConnecting = model.activity === "Connecting"
	const error =
		model.environmentRejection ??
		(model.environmentUrl.touched ? environmentUrlError(model.environmentUrl.value.text) : null)
	return h.stack
		.key("not-linked")
		.density("relaxed")
		.children(
			h.stack
				.density("tight")
				.children(
					h.text.role("label").strong().children("Link your T3 Code environment"),
					h.text
						.role("label")
						.tone("muted")
						.children(
							"Then start and steer threads on your own machine with /t3 from any conversation.",
						),
				),
			steps(h, [
				["In T3 Code, open ", { strong: "Settings → Environments" }, "."],
				[
					"Click ",
					{ strong: "Copy MCP URL" },
					" on your environment, or copy its T3 Connect address.",
				],
				["Paste it below. You'll sign in to T3 Code to approve Hazel."],
			]),
			h.textField
				.key("t3code-environment-url")
				.label("Environment address")
				.placeholder("https://my-machine.t3.chat/mcp")
				.inputKind("url")
				.value(model.environmentUrl.value)
				.description("The link is yours alone: each member links their own machine.")
				.error(error ?? undefined)
				.on("change", (payload) => M.ChangedEnvironmentUrl({ payload }))
				.on("submit", () => M.PressedConnectEnvironment()),
			h.stack.axis("horizontal").children(
				h.button
					.label(isConnecting ? "Connecting..." : "Connect")
					.loading(isConnecting)
					.disabled(isConnecting)
					.on("press", M.PressedConnectEnvironment()),
			),
		)
}

const STATUS_COPY = {
	expired: {
		title: "Your T3 Code sign-in expired",
		body: "Hazel can't reach this environment until you sign in again. Reconnect to keep using /t3.",
	},
	revoked: {
		title: "Access was revoked in T3 Code",
		body: "Hazel can't reach this environment until you approve it again. Reconnect to keep using /t3.",
	},
	error: { title: "Hazel can't reach this environment", body: "Reconnect to sign in to T3 Code again." },
	suspended: { title: "This link is suspended", body: "Reconnect to sign in to T3 Code again." },
} satisfies Record<Exclude<T3CodeLink["status"], "active">, { readonly title: string; readonly body: string }>

const dateRow = (h: H, label: string, ms: number) =>
	h.stack
		.key(label)
		.axis("horizontal")
		.density("relaxed")
		.children(
			h.text.role("label").tone("muted").children(label),
			h.text.role("label").children(formatDate(ms)),
		)

const linked = (h: H, link: T3CodeLink, model: IntegrationModel) => {
	const nowMs = h.props.nowMs
	const status = effectiveStatus(link, nowMs)
	const isConnecting = model.activity === "Connecting"
	const isDisconnecting = model.disconnectT3Code._tag === "Running"
	const isActive = status === "active"
	const expiringSoon = isExpiringSoon(link, nowMs)
	return h.stack
		.key("linked")
		.density("cozy")
		.children(
			h.stack
				.axis("horizontal")
				.align("center")
				.density("cozy")
				.wrap()
				.children(
					h.iconTile.name(isActive ? "check" : "link").tone(isActive ? "success" : "neutral"),
					h.stack
						.density("tight")
						.children(
							h.text.role("label").strong().truncate().children(link.environmentLabel),
							h.text.role("code").tone("muted").truncate().children(link.environmentUrl),
						),
					h.spacer,
					h.stack
						.axis("horizontal")
						.density("compact")
						.children(
							isActive && !expiringSoon
								? null
								: h.button
										.label(isConnecting ? "Redirecting..." : "Reconnect")
										.variant(isActive ? "secondary" : "primary")
										.size("small")
										.loading(isConnecting)
										.disabled(isConnecting)
										.on("press", M.PressedReconnectT3Code()),
							h.button
								.label(isDisconnecting ? "Disconnecting..." : "Disconnect")
								.variant("danger")
								.size("small")
								.disabled(isDisconnecting)
								.on("press", M.PressedDisconnectT3Code()),
						),
				),
			status === "active"
				? expiringSoon && link.expiresAtMs !== null
					? h.banner
							.tone("warning")
							.title("Your T3 Code sign-in expires soon")
							.description(
								`T3 sign-ins last 30 days and can't be renewed in the background. It expires on ${formatDate(link.expiresAtMs)}; reconnect before then to keep using /t3.`,
							)
					: null
				: h.banner
						.tone("danger")
						.title(STATUS_COPY[status].title)
						.description(STATUS_COPY[status].body),
			h.stack
				.density("tight")
				.children(
					dateRow(h, "Connected", link.connectedAtMs),
					link.expiresAtMs === null
						? null
						: dateRow(h, link.expiresAtMs <= nowMs ? "Expired" : "Expires", link.expiresAtMs),
				),
			h.text.role("caption").tone("muted").children(REVOKE_NOTE),
		)
}

const SHARING_OPTIONS = [
	{ value: "private", label: "Only me", description: "Only you can drive this environment from Hazel." },
	{
		value: "organization",
		label: "Everyone in this organization",
		description: "Any member can start and steer threads on your machine.",
	},
	{ value: "members", label: "Specific members", description: "Only the members you pick below." },
] satisfies ReadonlyArray<{
	readonly value: T3CodeSharingMode
	readonly label: string
	readonly description: string
}>

const saveStatus = (h: H, model: IntegrationModel) =>
	model.sharingSave === "Saving"
		? h.progress.appearance("inline").label("Saving...")
		: model.sharingSave === "Saved"
			? h.text.role("caption").tone("muted").children("Saved")
			: null

// HAZEL-GAP(p4-item-avatar-small): today each member row leads with a 24pt avatar beside the checkbox.
const memberPicker = (h: H, model: IntegrationModel, selected: ReadonlyArray<string>) => {
	const members = matchingMembers(model.t3CodeMembers, model.memberSearch.text)
	return h.stack
		.key("members")
		.density("compact")
		.children(
			h.searchField
				.placeholder("Search members...")
				.value(model.memberSearch)
				.on("change", (payload) => M.ChangedMemberSearch({ payload })),
			members.length === 0
				? h.text
						.role("label")
						.tone("muted")
						.children(
							model.t3CodeMembers.length === 0 ? "No other members yet." : "No members match.",
						)
				: h.frame.surface("flush").children(
						...members.flatMap((member, index) => [
							index === 0 ? null : h.divider.key(`divider:${member.userId}`),
							h.stack
								.key(member.userId)
								.inset("bar")
								.children(
									h.toggle
										.appearance("checkbox")
										.label(member.name)
										.description(member.email)
										.checked(selected.includes(member.userId))
										.on("change", ({ checked }) =>
											M.ToggledSharingMember({ userId: member.userId, checked }),
										),
								),
						]),
					),
			h.text
				.role("caption")
				.tone("muted")
				.children(
					selected.length === 0
						? "No one else yet: pick the members who may drive it."
						: `${selected.length} ${selected.length === 1 ? "member" : "members"} may drive it.`,
				),
		)
}

const sharing = (h: H, link: T3CodeLink, model: IntegrationModel) =>
	h.stack
		.key("sharing")
		.density("cozy")
		.children(
			h.stack
				.axis("horizontal")
				.align("start")
				.density("cozy")
				.children(
					h.text
						.role("label")
						.tone("muted")
						.children(
							"Whoever can drive it runs agents on your machine with the access you granted T3 Code when you signed in. Every action is posted in the Hazel thread.",
						),
					h.spacer,
					saveStatus(h, model),
				),
			h.choiceGroup
				.label("Who can drive your environment")
				.labelHidden()
				.options(SHARING_OPTIONS)
				.selected([link.sharing.mode])
				.on("change", ({ selected }) => M.PickedSharingMode({ selected })),
			link.sharing.mode === "members" ? memberPicker(h, model, link.sharing.userIds) : null,
		)

const t3CodeBody = (h: H, integration: Integration, model: IntegrationModel) =>
	T3CodeState.match(model.t3Code, {
		Loading: () => h.progress.key("loading").appearance("spinner").label("Loading your link..."),
		Failed: () =>
			h.emptyState
				.key("failed")
				.icon("link")
				.title("Couldn't load your T3 Code link")
				.description("Check your connection and try again.")
				.action(
					h.button
						.label("Try again")
						.variant("secondary")
						.size("small")
						.on("press", M.PressedRetryT3CodeLink()),
				),
		Loaded: ({ link }) =>
			model.activity === "Verifying" && link?.status !== "active"
				? verifyingState(h, integration)
				: link === null
					? notLinked(h, model)
					: linked(h, link, model),
	})

const t3CodeColumn = (h: H, integration: Integration, model: IntegrationModel) => {
	const link = t3CodeLinkOf(model)
	return [
		sectionCard(
			h,
			"environment",
			{ title: "Your environment" },
			sectionBody(h, t3CodeBody(h, integration, model)),
		),
		link === null
			? null
			: sectionCard(h, "sharing", { title: "Sharing" }, sectionBody(h, sharing(h, link, model))),
		Confirm.confirmDialog(h, model.disconnectT3Code, {
			key: "t3code-disconnect",
			title: "Disconnect T3 Code",
			description: `Hazel will stop driving ${Confirm.targetOf(model.disconnectT3Code) ?? ""}. Threads already posted stay in Hazel. ${REVOKE_NOTE}`,
			confirmLabel: "Disconnect",
			runningLabel: "Disconnecting...",
			confirmed: M.ConfirmedDisconnectT3Code(),
			cancelled: M.CancelledDisconnectT3Code(),
		}),
	]
}

// MAPLE

// HAZEL-GAP(p4-button-href): today's Maple links are buttons (primary or outline) opening a new tab.
const mapleLink = (h: H, label: string, href: string) => h.link.key(label).label(label).href(href)

/** "On Maple's EU region?": the same place in the other instance. */
const euLink = (h: H, label: string, href: string) =>
	h.stack
		.key(`eu:${label}`)
		.axis("horizontal")
		.align("center")
		.density("snug")
		.children(
			h.text.role("caption").tone("muted").children("On Maple's EU region?"),
			h.link.label(label).tone("inline").href(href),
		)

const agentPanel = (h: H, model: IntegrationModel, role: Role) => {
	const install = model.mapleInstall
	const isUninstallingMaple = model.uninstallMaple._tag === "Running"
	if (install === null)
		return sectionCard(
			h,
			"agent",
			{ title: "AI agent" },
			sectionBody(
				h,
				h.text
					.role("label")
					.tone("muted")
					.children(
						"Ask Maple about your services right here: mention @Maple in a channel and it investigates your traces, logs and errors, then answers in a thread.",
					),
				steps(h, [
					["Open the Hazel integration in Maple and click Connect."],
					["Pick this workspace and approve the install."],
					["Mention @Maple in any channel."],
				]),
				mapleLink(h, "Connect in Maple", mapleIntegrationUrl("us")),
				euLink(h, "Connect in Maple EU", mapleIntegrationUrl("eu")),
			),
		)
	const region = regionOf(install)
	return sectionCard(
		h,
		"agent",
		{ title: "AI agent" },
		sectionBody(
			h,
			h.banner
				.tone("success")
				.description(
					"Maple is installed in this workspace. Mention @Maple in any channel and it answers in a thread.",
				),
			h.text
				.role("label")
				.tone("muted")
				.children(
					"Ask about errors, slow endpoints, traces and logs. When Maple proposes a change, anyone here can approve it with the buttons on its message.",
				),
			h.stack
				.axis("horizontal")
				.align("center")
				.density("cozy")
				.wrap()
				.children(
					mapleLink(h, "Manage in Maple", mapleIntegrationUrl(region ?? "us")),
					forManagers(h, role, () =>
						model.uninstallMaple._tag === "Confirming"
							? null
							: h.button
									.label(isUninstallingMaple ? "Removing..." : "Remove from workspace")
									.variant("outline")
									.size("small")
									.loading(isUninstallingMaple)
									.disabled(isUninstallingMaple)
									.on("press", M.PressedUninstallMaple()),
					),
				),
			model.uninstallMaple._tag === "Confirming" && canManage(role)
				? removalConfirm(h, {
						question: "Remove Maple from this workspace? @Maple stops answering in its channels.",
						confirmLabel: "Remove Maple",
						onConfirm: M.PressedConfirmUninstallMaple(),
					})
				: null,
			// An install that names its region links straight there; an older one offers both.
			region === null ? euLink(h, "Manage in Maple EU", mapleIntegrationUrl("eu")) : null,
		),
	)
}

const alertsPanel = (h: H, region: MapleRegion | null) =>
	sectionCard(
		h,
		"alerts",
		{ title: "Alerts" },
		sectionBody(
			h,
			h.text
				.role("label")
				.tone("muted")
				.children(
					"Maple posts alerts through the same bot when error rates spike, latency degrades or a custom rule trips. Once the bot is installed, pick the channels in Maple's alert routing.",
				),
			mapleLink(h, "Set up alerts in Maple", mapleAlertsUrl(region ?? "us")),
			region === null ? euLink(h, "Set up alerts in Maple EU", mapleAlertsUrl("eu")) : null,
		),
	)

/** Maple's main column: the agent, then alerts. */
const mapleColumn = (h: H, model: IntegrationModel, role: Role) => [
	agentPanel(h, model, role),
	alertsPanel(h, model.mapleInstall === null ? null : regionOf(model.mapleInstall)),
]
