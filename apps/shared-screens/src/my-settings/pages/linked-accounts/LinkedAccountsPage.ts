/**
 * `/$orgSlug/my-settings/linked-accounts`: the user's own Discord and Slack accounts, linked so synced
 * messages are attributed to them. Linking opens the provider's OAuth page (`ProviderPage`); its callback comes
 * back here with `?connection_status=&provider=` (the `callback` prop), which the page answers with a toast
 * and a clean URL. Unlinking asks first.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { HazelApiClient } from "@hazel/client-data"
import { IntegrationConnection } from "@hazel/domain/models"
import { OrganizationId, type UserId } from "@hazel/schema"
import { Tessera } from "@hazel/ui/vocabulary/index"
import { and, eq, inArray, isNull } from "@tanstack/db"
import { Effect, Layer, Match, Schema, Stream } from "effect"
import { liveQuery } from "../../../app/live"
import {
	BROWSER_NOT_OPENED,
	CONTINUE_IN_BROWSER,
	ProviderPage,
	ProviderPageOpened,
} from "../../../app/provider-page"
import { Navigate, ShowToast } from "../../../app/requests"
import { Session } from "../../../app/session"
import { errorToast, successToast } from "../../../modals/feedback"
import { CommonReason, type FailureMessage, reasonOf, toFailureMessage } from "../../../lib/failure-message"
import { showPlainToast } from "../../../lib/toast"
import { SettingsPage } from "../../components"

/** The chat platforms a user links their own account on. */
export const LinkedProvider = Schema.Literals(["discord", "slack"])
export type LinkedProvider = typeof LinkedProvider.Type
export const isLinkedProvider = Schema.is(LinkedProvider)

export const PROVIDER_NAMES = { discord: "Discord", slack: "Slack" } as const satisfies Record<
	LinkedProvider,
	string
>

/** A user-level connection row (`useUserIntegrationConnection`). */
export const AccountConnection = Schema.Struct({
	status: IntegrationConnection.ConnectionStatus,
	externalAccountName: Schema.NullOr(Schema.String),
})
export type AccountConnection = typeof AccountConnection.Type

export const AccountConnections = Schema.Struct({
	discord: Schema.NullOr(AccountConnection),
	slack: Schema.NullOr(AccountConnection),
})
export type AccountConnections = typeof AccountConnections.Type

/** The action in flight, one at a time: leaving for OAuth, asking before an unlink, or unlinking. */
export const Link = UiSchema.TaggedEnum({
	Idle: {},
	Linking: { provider: LinkedProvider },
	ConfirmingUnlink: { provider: LinkedProvider },
	Unlinking: { provider: LinkedProvider },
})
export type Link = typeof Link.Type

export const LinkFailure = Schema.Union([Schema.Literal("UnsupportedProvider"), CommonReason])
export type LinkFailure = typeof LinkFailure.Type
export const UnlinkFailure = Schema.Union([
	Schema.Literals(["NotConnected", "UnsupportedProvider"]),
	CommonReason,
])
export type UnlinkFailure = typeof UnlinkFailure.Type

export const LinkedAccountsMessage = UiSchema.TaggedEnum({
	/** Back from the provider's OAuth with its callback's query (`OAuthCallback`). */
	ReturnedFromOAuth: {
		connectionStatus: Schema.String,
		provider: Schema.String,
		errorCode: Schema.NullOr(Schema.String),
	},
	UpdatedConnections: { connections: AccountConnections },
	PressedLink: { provider: LinkedProvider },
	SucceededGetOAuthUrl: { url: Schema.String },
	FailedGetOAuthUrl: { provider: LinkedProvider, reason: LinkFailure },
	OpenedProviderPage: { opened: ProviderPageOpened },
	PressedUnlink: { provider: LinkedProvider },
	PressedCancelUnlink: {},
	PressedConfirmUnlink: {},
	SucceededDisconnect: { provider: LinkedProvider },
	FailedDisconnect: { provider: LinkedProvider, reason: UnlinkFailure },
})
export type LinkedAccountsMessage = typeof LinkedAccountsMessage.Type
const M = LinkedAccountsMessage

/** `integrations.getOAuthUrl` at the user's level: where the browser goes to link. */
export class GetOAuthUrl extends Command.Service<GetOAuthUrl>()("hazel/my-settings/GetOAuthUrl", {
	args: { orgId: OrganizationId, provider: LinkedProvider },
	success: LinkedAccountsMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelApiClient),
			(client) =>
				({ orgId, provider }) =>
					client.integrations
						.getOAuthUrl({ params: { orgId, provider }, query: { level: "user" } })
						.pipe(
							Effect.map((response) =>
								M.SucceededGetOAuthUrl({ url: response.authorizationUrl }),
							),
							Effect.catchTag("UnsupportedProviderError", () =>
								Effect.succeed(
									M.FailedGetOAuthUrl({ provider, reason: "UnsupportedProvider" }),
								),
							),
							// BOUNDARY: any other failure reads as its common reason.
							Effect.catch((error) =>
								Effect.succeed(M.FailedGetOAuthUrl({ provider, reason: reasonOf(error) })),
							),
						),
		),
	)
}

/** Opens the provider's OAuth page where the host shows it (`ProviderPage`). */
export class OpenProviderPage extends Command.Service<OpenProviderPage>()(
	"hazel/my-settings/OpenProviderPage",
	{ args: { href: Schema.String }, success: LinkedAccountsMessage },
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

export class DisconnectAccount extends Command.Service<DisconnectAccount>()(
	"hazel/my-settings/DisconnectAccount",
	{ args: { orgId: OrganizationId, provider: LinkedProvider }, success: LinkedAccountsMessage },
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelApiClient),
			(client) =>
				({ orgId, provider }) =>
					client.integrations
						.disconnect({ params: { orgId, provider }, query: { level: "user" } })
						.pipe(
							Effect.as(M.SucceededDisconnect({ provider })),
							Effect.catchTags({
								IntegrationNotConnectedError: () =>
									Effect.succeed(M.FailedDisconnect({ provider, reason: "NotConnected" })),
								UnsupportedProviderError: () =>
									Effect.succeed(
										M.FailedDisconnect({ provider, reason: "UnsupportedProvider" }),
									),
							}),
							// BOUNDARY: any other failure reads as its common reason.
							Effect.catch((error) =>
								Effect.succeed(M.FailedDisconnect({ provider, reason: reasonOf(error) })),
							),
						),
		),
	)
}

interface ConnectionRow {
	readonly provider: string
	readonly status: IntegrationConnection.ConnectionStatus
	readonly externalAccountName?: string | null
}

/** The user's own connections in the organization (`useUserIntegrationConnection`). */
export const accountConnectionsOf = (organizationId: OrganizationId, userId: UserId) =>
	liveQuery<ConnectionRow, LinkedAccountsMessage>(
		(data) => (q) =>
			q
				.from({ connection: data.collections.integrationConnectionCollection })
				.where(({ connection }) =>
					and(
						eq(connection.organizationId, organizationId),
						inArray(connection.provider, [...LinkedProvider.literals]),
						eq(connection.level, "user"),
						eq(connection.userId, userId),
						isNull(connection.deletedAt),
					),
				),
		(rows) => {
			const of = (provider: LinkedProvider): AccountConnection | null => {
				const row = rows.find((candidate) => candidate.provider === provider)
				return row === undefined
					? null
					: { status: row.status, externalAccountName: row.externalAccountName ?? null }
			}
			return M.UpdatedConnections({ connections: { discord: of("discord"), slack: of("slack") } })
		},
	)

/** The OAuth callback's query, as the route reads it. */
export const OAuthCallback = Schema.Struct({
	connectionStatus: Schema.NullOr(Schema.String),
	provider: Schema.NullOr(Schema.String),
	errorCode: Schema.NullOr(Schema.String),
})
export type OAuthCallback = typeof OAuthCallback.Type

export const LinkedAccountsProps = Schema.Struct({
	session: Session,
	callback: OAuthCallback,
	/** This page without the callback's query, for the clean URL. */
	href: Schema.String,
})
export type LinkedAccountsProps = typeof LinkedAccountsProps.Type

/** The backend's OAuth callback `error_code`s (`OAuthErrorCode`), in words; anything else is a retry hint. */
const callbackErrorText = (name: string, errorCode: string | null): string =>
	Match.value(errorCode).pipe(
		Match.when("token_exchange_failed", () => `Could not authenticate with ${name}. Please try again.`),
		Match.when("account_info_failed", () => `Could not fetch your ${name} account information.`),
		Match.when("db_error", () => "A database error occurred. Please try again."),
		Match.when("encryption_error", () => "A security error occurred. Please try again."),
		Match.when("invalid_state", () => "The link request expired. Please try again."),
		Match.orElse(() => "Please try again."),
	)

/** The callback's result: the clean URL with its toast, or nothing when the URL carries none. */
export const callbackNavigation = (callback: OAuthCallback, href: string) => {
	const { connectionStatus, provider, errorCode } = callback
	if (connectionStatus === null || provider === null || !isLinkedProvider(provider)) return null
	const name = PROVIDER_NAMES[provider]
	return Navigate.make({
		href,
		replace: true,
		toast:
			connectionStatus === "success"
				? successToast(`${name} account linked`)
				: errorToast({
						title: `Failed to link ${name} account`,
						description: callbackErrorText(name, errorCode),
					}),
	})
}

const unsupported = (provider: LinkedProvider): FailureMessage => {
	const name = PROVIDER_NAMES[provider]
	return { title: `${name} is not available`, description: `${name} linking is not supported right now.` }
}

export const LinkedAccountsModel = Schema.Struct({ connections: AccountConnections, link: Link })
export type LinkedAccountsModel = typeof LinkedAccountsModel.Type

const LinkedAccountsDef = Tessera.component({
	name: "LinkedAccountsPage",
	props: LinkedAccountsProps,
	model: LinkedAccountsModel,
	message: LinkedAccountsMessage,
	// After Back the page is not leaving or unlinking any more.
	restore: (model) => ({ ...model, link: Link.Idle() }),
})

type H = Parameters<Parameters<typeof LinkedAccountsDef.make>[0]["view"]>[0]

const accountCard = (h: H, model: LinkedAccountsModel, provider: LinkedProvider) => {
	const name = PROVIDER_NAMES[provider]
	const connection = model.connections[provider]
	const isConnected = connection?.status === "active"
	const link = model.link
	const isActing = link._tag !== "Idle"
	const isMine = link._tag !== "Idle" && link.provider === provider
	// One action at a time: every card waits while one runs.
	const action =
		isMine && link._tag === "ConfirmingUnlink"
			? h.stack.density("compact").children(
					h.text
						.role("caption")
						.children(
							`Unlink ${name}? Messages you send from ${name} will no longer be attributed to you.`,
						),
					h.stack
						.axis("horizontal")
						.density("compact")
						.children(
							h.button
								.label("Cancel")
								.variant("outline")
								.size("small")
								.on("press", M.PressedCancelUnlink()),
							h.button
								.label(`Unlink ${name}`)
								.variant("danger")
								.size("small")
								.on("press", M.PressedConfirmUnlink()),
						),
				)
			: isConnected
				? h.button
						.label(isMine && link._tag === "Unlinking" ? "Unlinking..." : "Unlink")
						.variant("outline")
						.size("small")
						.disabled(isActing)
						.loading(isMine && link._tag === "Unlinking")
						.on("press", M.PressedUnlink({ provider }))
				: h.button
						.label(isMine && link._tag === "Linking" ? "Redirecting..." : `Link ${name}`)
						.size("small")
						.disabled(isActing)
						.loading(isMine && link._tag === "Linking")
						.on("press", M.PressedLink({ provider }))
	return h.frame.key(provider).children(
		h.stack
			.axis("horizontal")
			.align("start")
			.children(
				// Brandfetch refuses hotlinked icons; the app ships each provider's logo.
				// HAZEL-GAP(p4-icon-tile-logo-fill): today's logo fills its 40px rounded square.
				h.iconTile.name("integration").image(`/images/integrations/${provider}.svg`),
				h.stack
					.density("tight")
					.align("start")
					.children(
						h.text.role("label").strong().children(name),
						h.text
							.role("caption")
							.tone("muted")
							.children(
								isConnected
									? `Linked as ${connection?.externalAccountName ?? `${name} account`}. Synced ${name} messages will be attributed to your Hazel account.`
									: `Link your ${name} account so synced messages from ${name} are attributed to you.`,
							),
						action,
					),
			),
	)
}

type Dollar = Component.Update<LinkedAccountsModel, LinkedAccountsMessage, never, LinkedAccountsProps>

const idle = ($: Dollar) => ({ ...$.model, link: Link.Idle() })
const failure = ($: Dollar, title: string, copy: FailureMessage) =>
	$.set(idle($)).run(ShowToast.make({ toast: errorToast({ title, description: copy.description }) }))

export const LinkedAccountsPageNoDeps = LinkedAccountsDef.make({
	init: () => ({ connections: { discord: null, slack: null }, link: Link.Idle() }),
	update: {
		// At mount, or a later redirect onto the open page (only its query changed).
		ReturnedFromOAuth: ($, callback) => {
			const navigation = callbackNavigation(callback, $.props.href)
			return navigation === null ? $.model : $.run(navigation)
		},
		UpdatedConnections: ($, { connections }) => $.evolve({ connections }),
		PressedLink: ($, { provider }) => {
			const orgId = $.props.session.organization?.id
			return orgId === undefined || $.model.link._tag !== "Idle"
				? $.model
				: $.evolve({ link: Link.Linking({ provider }) }).run(GetOAuthUrl.make({ orgId, provider }))
		},
		SucceededGetOAuthUrl: ($, { url }) => $.run(OpenProviderPage.make({ href: url })),
		// Leaving, `Linking` keeps the button pending until it has. With the provider in the browser the
		// page goes on, and the account shows once its row syncs.
		OpenedProviderPage: ($, { opened }) => {
			if (opened === "Here") return $.model
			return opened === "Failed"
				? failure($, BROWSER_NOT_OPENED.title, BROWSER_NOT_OPENED)
				: $.set(idle($)).run(
						showPlainToast("info", CONTINUE_IN_BROWSER.title, CONTINUE_IN_BROWSER.description),
					)
		},
		FailedGetOAuthUrl: ($, { provider, reason }) =>
			failure(
				$,
				`Failed to start ${PROVIDER_NAMES[provider]} linking flow`,
				toFailureMessage(reason, { UnsupportedProvider: unsupported(provider) }),
			),
		// Unlinking stops attributing synced messages to the user, so the first press asks.
		PressedUnlink: ($, { provider }) =>
			$.props.session.organization === null || $.model.link._tag !== "Idle"
				? $.model
				: $.evolve({ link: Link.ConfirmingUnlink({ provider }) }),
		PressedCancelUnlink: ($) => ($.model.link._tag === "ConfirmingUnlink" ? idle($) : $.model),
		PressedConfirmUnlink: ($) => {
			const link = $.model.link
			const orgId = $.props.session.organization?.id
			return orgId === undefined || link._tag !== "ConfirmingUnlink"
				? $.model
				: $.evolve({ link: Link.Unlinking({ provider: link.provider }) }).run(
						DisconnectAccount.make({ orgId, provider: link.provider }),
					)
		},
		SucceededDisconnect: ($, { provider }) =>
			$.set(idle($)).run(
				ShowToast.make({ toast: successToast(`${PROVIDER_NAMES[provider]} account unlinked`) }),
			),
		FailedDisconnect: ($, { provider, reason }) => {
			const name = PROVIDER_NAMES[provider]
			return failure(
				$,
				`Failed to unlink ${name} account`,
				toFailureMessage(reason, {
					NotConnected: {
						title: "Not linked",
						description: `This ${name} account is no longer linked.`,
					},
					UnsupportedProvider: unsupported(provider),
				}),
			)
		},
	},
	subscriptions: ({ props }) => {
		const organizationId = props.session.organization?.id ?? null
		const userId = props.session.user?.id ?? null
		const { connectionStatus, provider, errorCode } = props.callback
		return [
			connectionStatus === null || provider === null
				? null
				: Subscription.make(
						"oauthCallback",
						[connectionStatus, provider, errorCode],
						([status, from, code]) =>
							Stream.make(
								M.ReturnedFromOAuth({
									connectionStatus: status,
									provider: from,
									errorCode: code,
								}),
							),
					),
			Subscription.make("accountConnections", [organizationId, userId], ([orgId, id]) =>
				orgId === null || id === null ? Stream.empty : accountConnectionsOf(orgId, id),
			),
		]
	},
	view: (h, model) =>
		SettingsPage(
			h,
			{
				id: "my-settings-linked-accounts",
				title: "Linked accounts",
				subtitle: "Link your chat accounts so messages synced from them are attributed to you.",
			},
			h.stack
				.density("cozy")
				.children(...LinkedProvider.literals.map((provider) => accountCard(h, model, provider))),
		),
})

export const linkedAccountsLayer = Layer.mergeAll(
	GetOAuthUrl.layer,
	OpenProviderPage.layer,
	DisconnectAccount.layer,
)

/** The page with its Commands; the host provides `HazelApiClient` and `ClientData`. */
export const LinkedAccountsPage = LinkedAccountsPageNoDeps.pipe(Component.provide(linkedAccountsLayer))
