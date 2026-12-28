/**
 * The object side of `./calls.ts`: each kind's receivers, and `ObjectCalls`, which runs one call
 * over the services captured when the object's handlers were built (its `Database`, the app
 * services). The runtime provides `CallInstance` and flushes after it.
 */
import type { MessageRepo, IntegrationConnectionRepo } from "@hazel/backend-core"
import type { Database } from "@hazel/db"
import type { Discord, GitHub } from "@hazel/integrations"
import { Cause, Context, Effect, Exit, Layer, Schema } from "effect"
import type { SqlClient } from "effect/sql/SqlClient"
import type { CurrentObject } from "../../lib/current-object"
import { type InfraError, infraAsDefect } from "../../lib/infra-errors"
import type { ChannelAccessSyncService } from "../../services/channel-access-sync"
import type { ChannelViewers } from "../../services/channel-viewers"
import type { ChatSyncAttributionReconciler } from "../../services/chat-sync/chat-sync-attribution-reconciler"
import type { Directory } from "../../services/directory"
import type { IntegrationTokenService } from "../../services/integration-token-service"
import type { IntegrationBotService } from "../../services/integrations/integration-bot-service"
import type { OrgExports } from "../../services/org-exports"
import type { WebhookBotService } from "../../services/webhook-bot-service"
import { type AnyObjectCall, type CallRequest, type CallResponse, exitCodec, payloadCodec } from "./calls"
import {
	listMessages,
	ListMessagesCall,
	messagesByIds,
	MessagesByIdsCall,
	messageThread,
	MessageThreadCall,
} from "./channel/api-messages"
import { agentChannels, AgentChannelsCall } from "./org/agent"
import { assistantTick, AssistantTickCall } from "./org/assistant"
import { agentNotifications, AgentNotificationsCall } from "./user/agent"
import { exportPage, ChannelExportPageCall } from "./channel/export-page"
import { liveAccess, LiveAccessCall } from "./channel/live-access"
import { checkDiscordServers, DiscordServerCheckCall } from "./org/discord-servers"
import { exportTick, OrgExportTickCall } from "./org/exports"
import {
	supportContext,
	SupportContextCall,
	supportMessage,
	SupportMessageCall,
} from "./channel/support-message"
import {
	bootstrap,
	CustomersBootstrapCall,
	CustomersTickCall,
	CustomersWebhookCall,
	receiveWebhook,
	tick,
} from "./customers/jobs"
import type { ObjectKind } from "./kinds"
import {
	organizationChannels,
	OrganizationChannelsCall,
	organizationUsers,
	OrganizationUsersCall,
	redeemBotInstallGrant,
	RedeemBotInstallGrantCall,
	botInstallRegion,
	BotInstallRegionCall,
} from "./org/bot-install-grants"
import { messageBots, MessageBotsCall } from "./org/message-bots"
import {
	isOrgAdmin,
	IsOrgAdminCall,
	listChannels,
	ListChannelsCall,
	organizationProfile,
	OrganizationProfileCall,
} from "./org/api-v1"
import {
	githubEvent,
	GitHubEventCall,
	githubInstallation,
	GitHubInstallationCall,
} from "./org/github-webhooks"
import {
	finishConnectFlow,
	FinishConnectFlowCall,
	holdHandBack,
	HoldHandBackCall,
	startConnectFlow,
	StartConnectFlowCall,
} from "./org/connect-flows"
import { customerChannel, CustomerChannelCall } from "./org/channel-customers"
import {
	channelEvidence,
	ChannelEvidenceCall,
	connectGuestEvidence,
	ConnectGuestEvidenceCall,
	visibleChannels,
	VisibleChannelsCall,
} from "./org/channel-evidence"
import { customerMembers, CustomerMembersCall } from "./org/customer-members"
import { executeWebhook, ExecuteWebhookCall } from "./org/incoming-webhooks"
import {
	activeIntegrations,
	ActiveIntegrationsCall,
	connectIntegration,
	ConnectIntegrationCall,
	disconnectIntegration,
	DisconnectIntegrationCall,
	integrationAccessToken,
	IntegrationAccessTokenCall,
	integrationConnection,
	IntegrationConnectionCall,
} from "./org/integrations"
import {
	markT3CodeExpired,
	MarkT3CodeExpiredCall,
	t3CodeAccess,
	T3CodeAccessCall,
	t3CodeLink,
	T3CodeLinkCall,
	updateT3CodeSharing,
	UpdateT3CodeSharingCall,
} from "./org/t3code"
import type { InstallationTurn } from "./org/installation-index"
import type { ObjectStubs } from "./protocol"

/** What a receiver may use: the object's storage and platform, and the app services. */
export type CallServices =
	| Database.Database
	| SqlClient
	| ObjectStubs
	| Directory
	| MessageRepo
	| IntegrationConnectionRepo
	| ChannelViewers
	| IntegrationTokenService
	| IntegrationBotService
	| WebhookBotService
	| ChatSyncAttributionReconciler
	| ChannelAccessSyncService
	| GitHub.GitHubAppJWTService
	| Discord.DiscordApiClient
	| OrgExports

/** What the runtime provides with each call: which object it is, and its own turns. */
export type CallInstance = CurrentObject | InstallationTurn

interface Receiver {
	readonly call: AnyObjectCall
	readonly receive: (payload: any) => Effect.Effect<unknown, unknown, CallServices | CallInstance>
}

/**
 * A receiver may fail with its call's errors, or with an infrastructure failure (storage, a row
 * that does not decode): that is a defect here, logged below as "Object call died", and the caller
 * sees it as one. So no receiver catches those itself.
 */
const receiver = <C extends AnyObjectCall>(
	call: C,
	receive: (
		payload: C["payload"]["Type"],
	) => Effect.Effect<C["success"]["Type"], C["error"]["Type"] | InfraError, CallServices | CallInstance>,
): Receiver => ({ call, receive: (payload) => infraAsDefect(receive(payload)) })

const byName = (receivers: ReadonlyArray<Receiver>) =>
	new Map(receivers.map((entry) => [entry.call.name, entry]))

export const callReceivers: Record<ObjectKind, ReadonlyMap<string, Receiver>> = {
	org: byName([
		receiver(ExecuteWebhookCall, executeWebhook),
		receiver(IntegrationConnectionCall, integrationConnection),
		receiver(IntegrationAccessTokenCall, integrationAccessToken),
		receiver(ActiveIntegrationsCall, () => activeIntegrations()),
		receiver(ConnectIntegrationCall, connectIntegration),
		receiver(DisconnectIntegrationCall, disconnectIntegration),
		receiver(StartConnectFlowCall, startConnectFlow),
		receiver(FinishConnectFlowCall, finishConnectFlow),
		receiver(HoldHandBackCall, holdHandBack),
		receiver(T3CodeLinkCall, t3CodeLink),
		receiver(UpdateT3CodeSharingCall, updateT3CodeSharing),
		receiver(T3CodeAccessCall, t3CodeAccess),
		receiver(MarkT3CodeExpiredCall, markT3CodeExpired),
		receiver(GitHubEventCall, githubEvent),
		receiver(GitHubInstallationCall, githubInstallation),
		receiver(OrganizationProfileCall, () => organizationProfile()),
		receiver(ListChannelsCall, listChannels),
		receiver(AgentChannelsCall, agentChannels),
		receiver(IsOrgAdminCall, isOrgAdmin),
		receiver(RedeemBotInstallGrantCall, redeemBotInstallGrant),
		receiver(BotInstallRegionCall, botInstallRegion),
		receiver(MessageBotsCall, messageBots),
		receiver(OrganizationUsersCall, organizationUsers),
		receiver(OrganizationChannelsCall, organizationChannels),
		receiver(CustomerMembersCall, customerMembers),
		receiver(CustomerChannelCall, customerChannel),
		receiver(ChannelEvidenceCall, channelEvidence),
		receiver(ConnectGuestEvidenceCall, connectGuestEvidence),
		receiver(VisibleChannelsCall, visibleChannels),
		// The AI panel's followers, on the alarm.
		receiver(AssistantTickCall, () => assistantTick()),
		// Organization data exports, one step per alarm.
		receiver(OrgExportTickCall, () => exportTick()),
		// One count of the links to Discord servers, on the alarm.
		receiver(DiscordServerCheckCall, checkDiscordServers),
	]),
	channel: byName([
		receiver(ListMessagesCall, listMessages),
		receiver(MessageThreadCall, messageThread),
		receiver(LiveAccessCall, liveAccess),
		receiver(SupportMessageCall, supportMessage),
		receiver(SupportContextCall, supportContext),
		receiver(MessagesByIdsCall, messagesByIds),
		receiver(ChannelExportPageCall, exportPage),
	]),
	user: byName([receiver(AgentNotificationsCall, agentNotifications)]),
	// Its own bootstrap and alarm work, and webhook deliveries (`docs/customers/tech-design.md` §5).
	customers: byName([
		receiver(CustomersBootstrapCall, bootstrap),
		receiver(CustomersTickCall, () => tick()),
		receiver(CustomersWebhookCall, receiveWebhook),
	]),
}

export interface ObjectCallsShape {
	/** Run one call; never fails, the outcome is the encoded exit. */
	readonly run: (kind: ObjectKind, request: CallRequest) => Effect.Effect<CallResponse, never, CallInstance>
}

export class ObjectCalls extends Context.Service<ObjectCalls, ObjectCallsShape>()(
	"@hazel/backend/ObjectCalls",
) {
	static readonly layer: Layer.Layer<ObjectCalls, never, CallServices> = Layer.effect(
		this,
		Effect.gen(function* () {
			const context = yield* Effect.context<CallServices>()
			const encode = (call: AnyObjectCall, exit: Exit.Exit<unknown, unknown>) =>
				Schema.encodeEffect(exitCodec(call))(exit).pipe(
					// An error outside the call's schema (a receiver bug) crosses as a defect.
					Effect.catchTag("SchemaError", (error) =>
						Schema.encodeEffect(exitCodec(call))(
							Exit.die(
								`${call.name} failed with a value its error schema rejects: ${error.message}`,
							),
						),
					),
					// Invariant: what is left is encoding a defect with the call's own exit schema, which takes any defect.
					Effect.orDie,
				)
			const run = (kind: ObjectKind, request: CallRequest) =>
				Effect.gen(function* () {
					const entry = callReceivers[kind].get(request.name)
					if (entry === undefined) {
						const unknown = {
							name: request.name,
							success: Schema.Never,
							error: Schema.Never,
						} as never
						return {
							exit: yield* encode(
								unknown,
								Exit.die(`${kind} objects do not answer ${request.name}`),
							),
						}
					}
					const payload = yield* Schema.decodeUnknownEffect(payloadCodec(entry.call))(
						request.payload,
					).pipe(Effect.exit)
					const exit = Exit.isFailure(payload)
						? Exit.die(`Undecodable ${request.name} payload`)
						: yield* entry.receive(payload.value).pipe(
								Effect.provideContext(context),
								Effect.exit,
								Effect.tap((result) =>
									Exit.isFailure(result) && Cause.hasDies(result.cause)
										? Effect.logError("Object call died", {
												call: request.name,
												cause: result.cause,
											})
										: Effect.void,
								),
							)
					return { exit: yield* encode(entry.call, exit) }
				}).pipe(
					Effect.withSpan("ObjectCall.receive", {
						kind: "server",
						attributes: { "call.name": request.name, "object.kind": kind },
					}),
				)
			return { run }
		}),
	)
}
