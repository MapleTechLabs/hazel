// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * `/$orgSlug/my-settings/agents` (today's `page/my-settings/agents`): the MCP URL an agent connects
 * with, personal tokens (each shown once, when created) and the agents that act for the user, each
 * revoked after a second press. The HTTP API's `agentAccess` group, on the app's API client.
 */
import { Command, Component, UiSchema } from "@effect/ui"
import { HazelApiClient } from "@hazel/client-data"
import { Clipboard } from "@hazel/client-data/platform"
import { type AgentGrantInfo, AgentScope, CreateAgentTokenRequest } from "@hazel/domain/http"
import { AgentGrantId } from "@hazel/schema"
import { Hazel, TextField } from "@hazel/ui/vocabulary/index"
import { DateTime, Effect, Layer, Match, Schema } from "effect"
import { ShowToast } from "../../../app/requests"
import { formatDistanceStrict } from "../../../lib/format-distance"
import { CommonReason, commonCopy, errorToast, reasonOf, successToast } from "../../../modals/feedback"
import { SettingsPage, SettingsRow } from "../../components"

/** One agent that may act for the user, as the page lists it. */
export const Grant = Schema.Struct({
	id: AgentGrantId,
	kind: Schema.Literals(["oauth", "token"]),
	name: Schema.String,
	scopes: Schema.Array(AgentScope),
	createdAtMs: Schema.Finite,
	lastUsedAtMs: Schema.NullOr(Schema.Finite),
})
export type Grant = typeof Grant.Type

export const Grants = UiSchema.TaggedEnum({
	Loading: {},
	Loaded: { grants: Schema.Array(Grant), mcpUrl: Schema.String },
	Failed: { reason: CommonReason },
})
export type Grants = typeof Grants.Type

/** A new token's access: read only, read and write, or read only with the Customers area. */
export const TokenAccess = Schema.Literals(["read", "write", "read_customers"])
export type TokenAccess = typeof TokenAccess.Type

/** A token just created: shown once, then gone (only its hash is kept). */
export const CreatedToken = Schema.Struct({ name: Schema.String, token: Schema.String })
export type CreatedToken = typeof CreatedToken.Type

export const CopyTarget = Schema.Literals(["McpUrl", "Token"])
export type CopyTarget = typeof CopyTarget.Type

/** The longest token name the API takes (`CreateAgentTokenRequest`). */
export const TOKEN_NAME_MAX = 80

export const AgentsMessage = UiSchema.TaggedEnum({
	SucceededFetchGrants: { grants: Schema.Array(Grant), mcpUrl: Schema.String },
	FailedFetchGrants: { reason: CommonReason },
	PressedRetry: {},
	PressedRevoke: { grantId: AgentGrantId },
	PressedCancelRevoke: {},
	PressedConfirmRevoke: { grantId: AgentGrantId },
	SucceededRevoke: { grantId: AgentGrantId },
	FailedRevoke: { reason: CommonReason },
	ChangedTokenName: { payload: TextField.ChangePayload },
	SelectedTokenAccess: { selected: Schema.Array(Schema.String) },
	PressedCreateToken: {},
	SucceededCreateToken: { token: CreatedToken, grant: Grant },
	FailedCreateToken: { reason: CommonReason },
	PressedDismissToken: {},
	PressedCopy: { target: CopyTarget, text: Schema.String },
	SucceededCopy: { target: CopyTarget },
	FailedCopy: {},
})
export type AgentsMessage = typeof AgentsMessage.Type
const M = AgentsMessage

const toGrant = (grant: AgentGrantInfo): Grant => ({
	id: grant.id,
	kind: grant.kind,
	name: grant.name,
	scopes: grant.scopes,
	createdAtMs: DateTime.toEpochMillis(grant.createdAt),
	lastUsedAtMs: grant.lastUsedAt === null ? null : DateTime.toEpochMillis(grant.lastUsedAt),
})

export class FetchAgentGrants extends Command.Service<FetchAgentGrants>()(
	"hazel/my-settings/FetchAgentGrants",
	{ args: {}, success: AgentsMessage },
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelApiClient),
			(client) => () =>
				client.agentAccess.listAgentGrants().pipe(
					Effect.map((response) =>
						M.SucceededFetchGrants({
							grants: response.grants.map(toGrant),
							mcpUrl: response.mcpUrl,
						}),
					),
					// BOUNDARY: every failure reads as its common reason.
					Effect.catch((error) => Effect.succeed(M.FailedFetchGrants({ reason: reasonOf(error) }))),
				),
		),
	)
}

export class RevokeAgentGrant extends Command.Service<RevokeAgentGrant>()(
	"hazel/my-settings/RevokeAgentGrant",
	{ args: { grantId: AgentGrantId }, success: AgentsMessage },
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelApiClient),
			(client) =>
				({ grantId }) =>
					client.agentAccess.revokeAgentGrant({ params: { grantId } }).pipe(
						Effect.as(M.SucceededRevoke({ grantId })),
						// Already gone: the list drops it all the same.
						Effect.catchTag("AgentGrantNotFoundError", () =>
							Effect.succeed(M.SucceededRevoke({ grantId })),
						),
						// BOUNDARY: any other failure reads as its common reason.
						Effect.catch((error) => Effect.succeed(M.FailedRevoke({ reason: reasonOf(error) }))),
					),
		),
	)
}

const SCOPES_OF = {
	read: ["messages:read"],
	write: ["messages:read", "messages:write"],
	read_customers: ["messages:read", "customers:read"],
} as const satisfies Record<TokenAccess, ReadonlyArray<AgentScope>>

export class CreateAgentToken extends Command.Service<CreateAgentToken>()(
	"hazel/my-settings/CreateAgentToken",
	{ args: { name: Schema.String, access: TokenAccess }, success: AgentsMessage },
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelApiClient),
			(client) =>
				({ name, access }) =>
					client.agentAccess
						.createAgentToken({
							payload: new CreateAgentTokenRequest({ name, scopes: [...SCOPES_OF[access]] }),
						})
						.pipe(
							Effect.map((response) =>
								M.SucceededCreateToken({
									token: { name: response.grant.name, token: response.token },
									grant: toGrant(response.grant),
								}),
							),
							// BOUNDARY: every failure reads as its common reason.
							Effect.catch((error) =>
								Effect.succeed(M.FailedCreateToken({ reason: reasonOf(error) })),
							),
						),
		),
	)
}

export class CopyAgentText extends Command.Service<CopyAgentText>()("hazel/my-settings/CopyAgentText", {
	args: { target: CopyTarget, text: Schema.String },
	success: AgentsMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(Clipboard),
			(clipboard) =>
				({ target, text }) =>
					clipboard.write(text).pipe(
						Effect.as(M.SucceededCopy({ target })),
						Effect.catchTag("ClipboardError", () => Effect.succeed(M.FailedCopy())),
					),
		),
	)
}

const ACCESS_OPTIONS: ReadonlyArray<{
	readonly value: TokenAccess
	readonly label: string
	readonly description: string
}> = [
	{
		value: "write",
		label: "Read & write",
		description: "Read, send, share files, react, edit, set status",
	},
	{ value: "read", label: "Read only", description: "Read channels and messages" },
	{
		value: "read_customers",
		label: "Read + customers",
		description: "Read only, plus your organizations' customers",
	},
]

const isTokenAccess = Schema.is(TokenAccess)

export const AgentsModel = Schema.Struct({
	grants: Grants,
	tokenName: TextField.State,
	tokenAccess: TokenAccess,
	isCreating: Schema.Boolean,
	createdToken: Schema.NullOr(CreatedToken),
	/** The grant whose Revoke was pressed once and waits for confirmation. */
	confirmingRevoke: Schema.NullOr(AgentGrantId),
	revoking: Schema.NullOr(AgentGrantId),
})
export type AgentsModel = typeof AgentsModel.Type

/**
 * A token may be created with a name, and once the one on show is dismissed: its secret is
 * shown only once, so a second creation must not replace it.
 */
export const canCreateToken = (model: AgentsModel) =>
	!model.isCreating && model.createdToken === null && model.tokenName.text.trim().length > 0

/** What history saves: no request left running, and never the created token. */
export const restoreAgents = (model: AgentsModel): AgentsModel => ({
	...model,
	isCreating: false,
	revoking: null,
	createdToken: null,
})

export const AgentsProps = Schema.Struct({ nowMs: Schema.Finite })
export type AgentsProps = typeof AgentsProps.Type

const AgentsDef = Hazel.component({
	name: "AgentsPage",
	props: AgentsProps,
	model: AgentsModel,
	message: AgentsMessage,
	// After Back, nothing is in flight; the list loads again.
	// After Back the create and revoke requests are not running; the token is shown once, never saved.
	restore: (model) => restoreAgents(model),
})

type H = Parameters<Parameters<typeof AgentsDef.make>[0]["view"]>[0]

const ago = (ms: number, nowMs: number) => formatDistanceStrict(ms, Math.max(ms, nowMs))

const accessOf = (grant: Grant) =>
	[
		grant.scopes.includes("messages:write")
			? "Read & write"
			: grant.scopes.includes("messages:read")
				? "Read only"
				: null,
		grant.scopes.includes("customers:read") ? "Customers (read)" : null,
	]
		.filter((label) => label !== null)
		.join(" · ")

const connectRow = (h: H, mcpUrl: string) =>
	SettingsRow(
		h,
		{
			title: "Connect an agent",
			description: "Let an AI agent read your messages and answer people for you.",
		},
		h.stack.density("cozy").children(
			h.textField
				.readOnly()
				.monospace()
				.copyable()
				.value({ text: mcpUrl, rev: 0, edit: 0 })
				.on("copy", () => M.PressedCopy({ target: "McpUrl", text: mcpUrl })),
			// HAZEL-GAP(p4-text-inline-code): today's `Authorization: Bearer <token>` is set in code type.
			h.text
				.role("caption")
				.tone("muted")
				.children(
					"Add Hazel as a remote MCP server in Claude, ChatGPT, Cursor or another agent using this URL, and sign in when asked. For clients that take a header instead, create a personal token below and send Authorization: Bearer <token>.",
				),
			h.text
				.role("caption")
				.tone("muted")
				.children(
					`Messages an agent sends show "via <agent>" next to your name for people in your organization.`,
				),
		),
	)

const createdTokenBanner = (h: H, created: CreatedToken) =>
	h.banner
		.key("created-token")
		.tone("success")
		.title(`Token "${created.name}" created`)
		.description("Copy it now. You won't be able to see it again.")
		.children(
			h.textField
				.readOnly()
				.monospace()
				.copyable()
				.value({ text: created.token, rev: 0, edit: 0 })
				.on("copy", () => M.PressedCopy({ target: "Token", text: created.token })),
		)
		.actions(h.button.label("Done").variant("ghost").size("small").on("press", M.PressedDismissToken()))

const createRow = (h: H, model: AgentsModel) =>
	SettingsRow(
		h,
		{ title: "Personal tokens", description: "For agents that take a token instead of signing in." },
		h.stack.density("cozy").children(
			model.createdToken === null ? null : createdTokenBanner(h, model.createdToken),
			h.textField
				.label("Name")
				.placeholder("e.g. Claude Code on my laptop")
				.value(model.tokenName)
				.disabled(model.isCreating || model.createdToken !== null)
				.on("change", (payload) => M.ChangedTokenName({ payload }))
				.on("submit", () => M.PressedCreateToken()),
			h.choiceGroup
				.label("Access")
				.labelHidden()
				.style("cards")
				.columns("3")
				.options(ACCESS_OPTIONS.map((option) => ({ ...option })))
				.selected([model.tokenAccess])
				.on("change", ({ selected }) => M.SelectedTokenAccess({ selected })),
			h.stack.axis("horizontal").children(
				h.button
					.label(model.isCreating ? "Creating..." : "Create token")
					.size("small")
					.disabled(!canCreateToken(model))
					.on("press", M.PressedCreateToken()),
			),
		),
	)

const grantItem = (h: H, model: AgentsModel, grant: Grant, nowMs: number) => {
	const isConfirming = model.confirmingRevoke === grant.id
	const isRevoking = model.revoking === grant.id
	const used = grant.lastUsedAtMs === null ? "never used" : `last used ${ago(grant.lastUsedAtMs, nowMs)}`
	return h.item
		.key(grant.id)
		.title(grant.name)
		.subtitle(`${accessOf(grant)} · added ${ago(grant.createdAtMs, nowMs)} · ${used}`)
		.trailing(
			h.stack
				.axis("horizontal")
				.align("center")
				.density("compact")
				.children(
					h.badge.label(grant.kind === "oauth" ? "OAuth app" : "Personal token").style("quiet"),
					...(isConfirming
						? [
								h.button
									.label("Cancel")
									.variant("ghost")
									.size("small")
									.on("press", M.PressedCancelRevoke()),
								h.button
									.label("Disconnect")
									.variant("danger")
									.size("small")
									.on("press", M.PressedConfirmRevoke({ grantId: grant.id })),
							]
						: [
								h.button
									.label(isRevoking ? "Disconnecting..." : "Revoke")
									.variant("outline")
									.size("small")
									.disabled(model.revoking !== null)
									.on("press", M.PressedRevoke({ grantId: grant.id })),
							]),
				),
		)
}

const grantsRow = (h: H, model: AgentsModel, grants: ReadonlyArray<Grant>, nowMs: number) =>
	SettingsRow(
		h,
		{ title: "Connected agents", description: "Revoking one stops it at once." },
		grants.length === 0
			? h.text.role("label").tone("muted").children("No agents yet.")
			: h.frame.surface("flush").children(...grants.map((grant) => grantItem(h, model, grant, nowMs))),
	)

type Dollar = Component.Update<AgentsModel, AgentsMessage, never, AgentsProps>

const toast = ($: Dollar, model: AgentsModel, toast: Parameters<typeof ShowToast.make>[0]["toast"]) =>
	$.set(model).run(ShowToast.make({ toast }))

export const AgentsPageNoDeps = AgentsDef.make({
	init: ($) =>
		$.set({
			grants: Grants.Loading(),
			tokenName: TextField.empty,
			tokenAccess: "write",
			isCreating: false,
			createdToken: null,
			confirmingRevoke: null,
			revoking: null,
		}).run(FetchAgentGrants.make({})),
	update: {
		SucceededFetchGrants: ($, { grants, mcpUrl }) =>
			$.evolve({ grants: Grants.Loaded({ grants, mcpUrl }) }),
		FailedFetchGrants: ($, { reason }) => $.evolve({ grants: Grants.Failed({ reason }) }),
		PressedRetry: ($) => $.evolve({ grants: Grants.Loading() }).run(FetchAgentGrants.make({})),
		PressedRevoke: ($, { grantId }) =>
			$.model.revoking !== null ? $.model : $.evolve({ confirmingRevoke: grantId }),
		PressedCancelRevoke: ($) => $.evolve({ confirmingRevoke: null }),
		PressedConfirmRevoke: ($, { grantId }) =>
			$.model.revoking !== null
				? $.model
				: $.evolve({ confirmingRevoke: null, revoking: grantId }).run(
						RevokeAgentGrant.make({ grantId }),
					),
		SucceededRevoke: ($, { grantId }) => {
			const grants = $.model.grants
			return toast(
				$,
				{
					...$.model,
					revoking: null,
					grants:
						grants._tag === "Loaded"
							? Grants.Loaded({
									mcpUrl: grants.mcpUrl,
									grants: grants.grants.filter((grant) => grant.id !== grantId),
								})
							: grants,
				},
				successToast("Agent disconnected"),
			)
		},
		FailedRevoke: ($, { reason }) =>
			toast(
				$,
				{ ...$.model, revoking: null },
				errorToast({ title: "Couldn't disconnect the agent", description: commonCopy(reason).title }),
			),
		ChangedTokenName: ($, { payload }) =>
			$.evolve({
				tokenName: (name) => {
					const next = TextField.changed(name, payload)
					return next.text.length > TOKEN_NAME_MAX
						? TextField.set(next, next.text.slice(0, TOKEN_NAME_MAX))
						: next
				},
			}),
		SelectedTokenAccess: ($, { selected }) => {
			const access = selected[0]
			return access === undefined || !isTokenAccess(access)
				? $.model
				: $.evolve({ tokenAccess: access })
		},
		PressedCreateToken: ($) =>
			!canCreateToken($.model)
				? $.model
				: $.evolve({ isCreating: true }).run(
						CreateAgentToken.make({
							name: $.model.tokenName.text.trim(),
							access: $.model.tokenAccess,
						}),
					),
		SucceededCreateToken: ($, { token, grant }) =>
			$.evolve({
				isCreating: false,
				tokenName: (name) => TextField.set(name, ""),
				createdToken: token,
				grants: (grants) =>
					grants._tag === "Loaded"
						? Grants.Loaded({ mcpUrl: grants.mcpUrl, grants: [grant, ...grants.grants] })
						: grants,
			}),
		FailedCreateToken: ($, { reason }) =>
			toast(
				$,
				{ ...$.model, isCreating: false },
				errorToast({ title: "Couldn't create the token", description: commonCopy(reason).title }),
			),
		PressedDismissToken: ($) => $.evolve({ createdToken: null }),
		PressedCopy: ($, { target, text }) => $.run(CopyAgentText.make({ target, text })),
		SucceededCopy: ($, { target }) =>
			$.run(
				ShowToast.make({
					toast: successToast(target === "Token" ? "Token copied" : "MCP URL copied"),
				}),
			),
		FailedCopy: ($) =>
			$.run(ShowToast.make({ toast: errorToast({ title: "Couldn't copy to the clipboard" }) })),
	},
	view: (h, model) =>
		SettingsPage(
			h,
			{
				id: "my-settings-agents",
				title: "Agents",
				subtitle: "AI agents and apps you let act for you, like Raycast.",
			},
			...Match.valueTags(model.grants, {
				Loading: () => [h.progress.style("spinner").label("Loading agents")],
				Failed: ({ reason }) => [
					h.text.role("label").tone("danger").children(commonCopy(reason).title),
					h.stack
						.axis("horizontal")
						.children(
							h.button
								.label("Try again")
								.variant("outline")
								.size("small")
								.on("press", M.PressedRetry()),
						),
				],
				Loaded: ({ grants, mcpUrl }) => [
					connectRow(h, mcpUrl),
					h.divider,
					createRow(h, model),
					h.divider,
					grantsRow(h, model, grants, h.props.nowMs),
				],
			}),
		),
})

export const agentsLayer = Layer.mergeAll(
	FetchAgentGrants.layer,
	RevokeAgentGrant.layer,
	CreateAgentToken.layer,
	CopyAgentText.layer,
)

/** The page with its Commands; the host provides `HazelApiClient` and `Clipboard`. */
export const AgentsPage = AgentsPageNoDeps.pipe(Component.provide(agentsLayer))
