// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * `/:org/customers/settings/sources/:provider`, one data source (the deleted Foldkit
 * `page/customers/settings/sources`): its state and sync now, the sync history, the provider settings
 * and usage units, who may impersonate, the field mapping, the connection with its webhook and keys,
 * and the way out. Connecting opens the app's `CustomerSourceConnect` modal.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { ClientData, HazelRpc } from "@hazel/client-data"
import { Clipboard } from "@hazel/client-data/platform"
import {
	defaultConfigOf,
	IntegrationConfig,
	integrationOf,
	type SettingsField,
} from "@hazel/customer-integrations"
import * as Customers from "@hazel/domain/customers"
import { CustomerConnectionId, CustomerImpersonatorId, OrganizationId, UserId } from "@hazel/schema"
import { optimisticAction } from "@hazel/effect-db-collection"
import { type Content, Hazel, TextField } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Match, Record, Redacted, Schema, Stream } from "effect"
import { Navigate, OpenModal, ShowToast } from "../../../../app/requests"
import { withData } from "../../../../app/live"
import { Session } from "../../../../app/session"
import {
	catchCommon,
	CommonReason,
	copyOf,
	errorToast,
	reasonOf,
	successToast,
} from "../../../../modals/feedback"
import { modalServices } from "../../../../modals/services"
import { makeCustomerActions } from "../../../data/actions"
import { formatCount, formatDate, formatDateTime, formatRelative } from "../../../data/format"
import { impersonationSource, providerOf, webhookUrlOf } from "../../../data/providers"
import { ImpersonatorRow, MemberRow, makeCustomerQueries } from "../../../data/queries"
import { configFlag, configText, withConfigField } from "../../../settings/sources/config"
import {
	cellOf,
	cleaned,
	configList,
	configNumber,
	configRows,
	editRows,
	editSettingsField,
	editStringList,
	ImpersonationRow,
	impersonationsStream,
	isSettingsValid,
	settingsFieldsOf,
	settingsProblemOf,
	UnitMetricRow,
	unitMetricsStream,
	withConfigValue,
} from "../../../settings/sources/detail"
import {
	addsList,
	chips,
	connectButton,
	errorBanner,
	eyebrow,
	statusBadge,
} from "../../../settings/sources/parts"
import { ConnectionRow, connectionsStream, SyncRunRow, syncRunsStream } from "../../../settings/sources/rows"
import {
	ConnectFailure,
	connectFailureMessage,
	connectionOf,
	formatClock,
	formatDuration,
	isLive,
	statParts,
	statusOf,
	syncErrorMessage,
	TRIGGER_LABEL,
} from "../../../settings/sources/status"
import { personAvatar, sourceMark } from "../../../ui/identity"
import { isCustomersAdmin, readOnlyNotice } from "../settings-page"

// MODEL

export const SourceDetailProps = Schema.Struct({
	session: Session,
	provider: Customers.CustomerProvider,
	nowMs: Schema.Finite,
	/** The API's origin: the webhook endpoint lives there. */
	backendUrl: Schema.String,
})
export type SourceDetailProps = typeof SourceDetailProps.Type

/** "Update keys": a new API key, a new signing secret, or both; blank keeps the current one. */
export const KeysForm = Schema.Struct({
	connectionId: CustomerConnectionId,
	apiKey: TextField.State,
	webhookSecret: TextField.State,
	isPending: Schema.Boolean,
	failure: Schema.NullOr(ConnectFailure),
})
export type KeysForm = typeof KeysForm.Type

export const HistoryFilter = Schema.Literals(["all", "failed"])
export type HistoryFilter = typeof HistoryFilter.Type

export const SourceDetailModel = Schema.Struct({
	/** Live rows; null until each query answers. */
	connections: Schema.NullOr(Schema.Array(ConnectionRow)),
	syncRuns: Schema.NullOr(Schema.Array(SyncRunRow)),
	members: Schema.Array(MemberRow),
	/** "Sync now" sent and not yet answered. */
	syncing: Schema.Array(CustomerConnectionId),
	historyFilter: HistoryFilter,
	keysForm: Schema.NullOr(KeysForm),
	isDisconnectOpen: Schema.Boolean,
	isDisconnecting: Schema.Boolean,
	/** The provider settings while edited; null shows the connection's own. */
	settingsDraft: Schema.NullOr(IntegrationConfig),
	/** What is typed in each settings string list's "add" field, by the field's config key. */
	settingsListInputs: Schema.Record(Schema.String, Schema.String),
	isSavingSettings: Schema.Boolean,
	/** The sources' own metrics; null until the query answers. */
	unitMetrics: Schema.NullOr(Schema.Array(UnitMetricRow)),
	/** A metric's unit while typed, by key; saved on Enter or blur. */
	unitDrafts: Schema.Record(Schema.String, Schema.String),
	impersonators: Schema.Array(ImpersonatorRow),
	impersonations: Schema.Array(ImpersonationRow),
	/** Grants asked and not answered yet: their Remove waits (a revoke could land before the grant). */
	pendingGrants: Schema.Array(UserId),
})
export type SourceDetailModel = typeof SourceDetailModel.Type

/** `NotFound`: the connection is gone (disconnected meanwhile); `ComingSoon`: no integration yet. */
export const SyncFailure = Schema.Union([Schema.Literals(["NotFound", "ComingSoon"]), CommonReason])
export type SyncFailure = typeof SyncFailure.Type
export const DisconnectFailure = Schema.Union([Schema.Literals(["NotFound"]), CommonReason])
export type DisconnectFailure = typeof DisconnectFailure.Type
/** `NotFound`: the metric is gone (or is a built-in). */
export const UnitFailure = Schema.Union([Schema.Literals(["NotFound"]), CommonReason])
export type UnitFailure = typeof UnitFailure.Type
/** `NotMember` (a grant): the member left the organization since the picker showed them. */
export const ImpersonatorFailure = Schema.Union([Schema.Literals(["NotMember"]), CommonReason])
export type ImpersonatorFailure = typeof ImpersonatorFailure.Type

const Change = TextField.ChangePayload

export const SourceDetailMessage = UiSchema.TaggedEnum({
	UpdatedConnections: { connections: Schema.Array(ConnectionRow) },
	UpdatedSyncRuns: { runs: Schema.Array(SyncRunRow) },
	UpdatedMembers: { members: Schema.Array(MemberRow) },
	UpdatedUnitMetrics: { metrics: Schema.Array(UnitMetricRow) },
	UpdatedImpersonators: { impersonators: Schema.Array(ImpersonatorRow) },
	UpdatedImpersonations: { impersonations: Schema.Array(ImpersonationRow) },

	PressedDataSources: {},
	PressedOpenDashboard: {},
	PressedSyncNow: { connectionId: CustomerConnectionId },
	SucceededSyncNow: { connectionId: CustomerConnectionId },
	FailedSyncNow: { connectionId: CustomerConnectionId, reason: SyncFailure },
	PickedHistoryFilter: { selected: Schema.Array(Schema.String) },

	PressedConnect: {},
	PressedReconnect: { connectionId: CustomerConnectionId },
	ToggledConfigField: { key: Schema.String, checked: Schema.Boolean },
	PickedConfigOption: { key: Schema.String, selected: Schema.Array(Schema.String) },
	ChangedConfigText: { key: Schema.String, payload: Change },
	PressedCopyWebhookUrl: { url: Schema.String },
	CopiedWebhookUrl: {},
	FailedCopyWebhookUrl: {},

	PressedUpdateKeys: { connectionId: CustomerConnectionId },
	DismissedKeys: {},
	ChangedKeysApiKey: { payload: Change },
	ChangedKeysWebhookSecret: { payload: Change },
	SubmittedKeys: {},
	SucceededUpdateKeys: {},
	FailedUpdateKeys: { reason: ConnectFailure },

	PressedDisconnect: {},
	DismissedDisconnect: {},
	ConfirmedDisconnect: { connectionId: CustomerConnectionId },
	SucceededDisconnect: { provider: Customers.CustomerProvider },
	FailedDisconnect: { reason: DisconnectFailure },

	ChangedSettingsListInput: { key: Schema.String, payload: Change },
	AddedSettingsListItem: { key: Schema.String },
	RemovedSettingsListItem: { key: Schema.String, item: Schema.String },
	AddedSettingsRow: { key: Schema.String },
	RemovedSettingsRow: { key: Schema.String, index: Schema.Int },
	ChangedSettingsCell: { key: Schema.String, index: Schema.Int, column: Schema.String, payload: Change },
	PickedSettingsNumber: { key: Schema.String, selected: Schema.Array(Schema.String) },
	PressedDiscardSettings: {},
	PressedSaveSettings: {},
	SucceededSaveSettings: {},
	FailedSaveSettings: { reason: ConnectFailure },

	ChangedUnit: { metricKey: Schema.String, payload: Change },
	SubmittedUnit: { metricKey: Schema.String },
	SucceededSaveUnit: {},
	FailedSaveUnit: { reason: UnitFailure },

	SelectedImpersonator: { id: Schema.String },
	PressedRevokeImpersonator: { userId: UserId },
	SucceededImpersonatorAction: { userId: UserId },
	FailedImpersonatorAction: { userId: UserId, reason: ImpersonatorFailure },
})
export type SourceDetailMessage = typeof SourceDetailMessage.Type
const M = SourceDetailMessage

// COMMANDS

const tagOf = (error: unknown): string | undefined =>
	typeof error === "object" && error !== null && "_tag" in error ? String(error._tag) : undefined

const isRetryable = Schema.is(Schema.Struct({ retryable: Schema.Literal(true) }))

/** A refused key is the user's to fix; a provider that could not be reached is worth a retry. */
const connectFailureOf = (error: unknown): ConnectFailure =>
	Match.value(tagOf(error)).pipe(
		Match.when("CustomersNotFoundError", (): ConnectFailure => "NotFound"),
		Match.when("CustomersInvalidRequestError", (): ConnectFailure => "Invalid"),
		Match.when("CustomerProviderUnavailableError", (): ConnectFailure => "ComingSoon"),
		Match.when("CustomerConnectionCredentialsError", (): ConnectFailure =>
			isRetryable(error) ? "Unreachable" : "Refused",
		),
		// BOUNDARY: the rest reads as its common reason.
		Match.orElse(() => reasonOf(error)),
	)

const rpcCall = <A, E>(call: (rpc: HazelRpc["Service"]) => Effect.Effect<A, E, never>) =>
	Effect.flatMap(Effect.service(HazelRpc), call)

/** `customers.connection.update`'s payload: an absent optional key stays absent. */
interface UpdatePayload {
	organizationId: OrganizationId
	connectionId: CustomerConnectionId
	config?: IntegrationConfig
	apiKey?: string
	webhookSecret?: string
}

/** A key or signing secret: Redacted, so Command spans show `<redacted>`. */
const Secret = Schema.Redacted(Schema.String)

/** "Update keys": the API key and/or the signing secret (null: keep the current one). */
export class UpdateKeys extends Command.Service<UpdateKeys>()("hazel/sourceDetail/UpdateKeys", {
	args: {
		organizationId: OrganizationId,
		connectionId: CustomerConnectionId,
		apiKey: Schema.NullOr(Secret),
		webhookSecret: Schema.NullOr(Secret),
	},
	success: SourceDetailMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(modalServices, ({ run }) => ({ organizationId, connectionId, apiKey, webhookSecret }) => {
			const payload: UpdatePayload = { organizationId, connectionId }
			if (apiKey !== null) payload.apiKey = Redacted.value(apiKey)
			if (webhookSecret !== null) payload.webhookSecret = Redacted.value(webhookSecret)
			return run(rpcCall((rpc) => rpc("customers.connection.update", payload))).pipe(
				Effect.match({
					onSuccess: () => M.SucceededUpdateKeys(),
					onFailure: (error) => M.FailedUpdateKeys({ reason: connectFailureOf(error) }),
				}),
			)
		}),
	)
}

export class SaveSettings extends Command.Service<SaveSettings>()("hazel/sourceDetail/SaveSettings", {
	args: { organizationId: OrganizationId, connectionId: CustomerConnectionId, config: IntegrationConfig },
	success: SourceDetailMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			modalServices,
			({ run }) =>
				(payload) =>
					run(rpcCall((rpc) => rpc("customers.connection.update", payload))).pipe(
						Effect.match({
							onSuccess: () => M.SucceededSaveSettings(),
							onFailure: (error) => M.FailedSaveSettings({ reason: connectFailureOf(error) }),
						}),
					),
		),
	)
}

/** A `manual` run now; answers once it is scheduled. */
export class SyncNow extends Command.Service<SyncNow>()("hazel/sourceDetail/SyncNow", {
	args: { organizationId: OrganizationId, connectionId: CustomerConnectionId },
	success: SourceDetailMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			modalServices,
			({ run }) =>
				({ organizationId, connectionId }) =>
					run(
						rpcCall((rpc) =>
							rpc("customers.connection.syncNow", { organizationId, connectionId }),
						),
					).pipe(
						Effect.as(M.SucceededSyncNow({ connectionId })),
						Effect.catchTags({
							CustomersNotFoundError: () =>
								Effect.succeed(M.FailedSyncNow({ connectionId, reason: "NotFound" })),
							CustomerProviderUnavailableError: () =>
								Effect.succeed(M.FailedSyncNow({ connectionId, reason: "ComingSoon" })),
						}),
						// BOUNDARY: the rest reads as its common reason.
						catchCommon((reason) => M.FailedSyncNow({ connectionId, reason })),
					),
		),
	)
}

/** Drops the credentials and stops syncing; the data stays, marked stale. */
export class Disconnect extends Command.Service<Disconnect>()("hazel/sourceDetail/Disconnect", {
	args: {
		organizationId: OrganizationId,
		connectionId: CustomerConnectionId,
		provider: Customers.CustomerProvider,
	},
	success: SourceDetailMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			modalServices,
			({ run }) =>
				({ organizationId, connectionId, provider }) =>
					run(
						rpcCall((rpc) =>
							rpc("customers.connection.disconnect", { organizationId, connectionId }),
						),
					).pipe(
						Effect.as(M.SucceededDisconnect({ provider })),
						Effect.catchTag("CustomersNotFoundError", () =>
							Effect.succeed(M.FailedDisconnect({ reason: "NotFound" })),
						),
						// BOUNDARY: the rest reads as its common reason.
						catchCommon((reason) => M.FailedDisconnect({ reason })),
					),
		),
	)
}

export class CopyWebhookUrl extends Command.Service<CopyWebhookUrl>()("hazel/sourceDetail/CopyWebhookUrl", {
	args: { url: Schema.String },
	success: SourceDetailMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(Clipboard),
			(clipboard) =>
				({ url }) =>
					clipboard.write(url).pipe(
						Effect.match({
							onSuccess: () => M.CopiedWebhookUrl(),
							onFailure: () => M.FailedCopyWebhookUrl(),
						}),
					),
		),
	)
}

/** The metric row takes the unit at once (rolled back if the save fails). */
export class SaveMetricUnit extends Command.Service<SaveMetricUnit>()("hazel/sourceDetail/SaveMetricUnit", {
	args: {
		organizationId: OrganizationId,
		metricId: Schema.String,
		metricKey: Schema.String,
		unit: Schema.NullOr(Schema.String),
	},
	success: SourceDetailMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(modalServices, ({ data, run }) => {
			const { customerMetricDefinitionCollection } = data.collections
			const save = optimisticAction({
				collections: [customerMetricDefinitionCollection],
				onMutate: (props: {
					readonly organizationId: OrganizationId
					readonly metricId: string
					readonly metricKey: string
					readonly unit: string | null
				}) => {
					customerMetricDefinitionCollection.update(props.metricId, (row) => {
						row.customUnit = props.unit
					})
					return { metricId: props.metricId }
				},
				mutate: (props) =>
					Effect.gen(function* () {
						const client = yield* HazelRpc
						const result = yield* client("customers.metric.setUnit", {
							organizationId: props.organizationId,
							metricKey: props.metricKey,
							unit: props.unit,
						})
						return { data: result, transactionId: result.transactionId }
					}),
			})
			return (args) =>
				run(save(args)).pipe(
					Effect.as(M.SucceededSaveUnit()),
					Effect.catchTag("CustomersNotFoundError", () =>
						Effect.succeed(M.FailedSaveUnit({ reason: "NotFound" })),
					),
					// BOUNDARY: the rest reads as its common reason.
					catchCommon((reason) => M.FailedSaveUnit({ reason })),
				)
		}),
	)
}

export class GrantImpersonator extends Command.Service<GrantImpersonator>()(
	"hazel/sourceDetail/GrantImpersonator",
	{
		args: { organizationId: OrganizationId, userId: UserId, grantedBy: UserId },
		success: SourceDetailMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.map(modalServices, ({ data, run }) => {
			const { grantImpersonatorAction } = makeCustomerActions(data)
			return (args) =>
				run(grantImpersonatorAction(args)).pipe(
					Effect.as(M.SucceededImpersonatorAction({ userId: args.userId })),
					Effect.catchTag("CustomersInvalidRequestError", () =>
						Effect.succeed(
							M.FailedImpersonatorAction({ userId: args.userId, reason: "NotMember" }),
						),
					),
					// BOUNDARY: the rest reads as its common reason.
					catchCommon((reason) => M.FailedImpersonatorAction({ userId: args.userId, reason })),
				)
		}),
	)
}

export class RevokeImpersonator extends Command.Service<RevokeImpersonator>()(
	"hazel/sourceDetail/RevokeImpersonator",
	{
		args: { organizationId: OrganizationId, impersonatorId: CustomerImpersonatorId, userId: UserId },
		success: SourceDetailMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.map(modalServices, ({ data, run }) => {
			const { revokeImpersonatorAction } = makeCustomerActions(data)
			return (args) =>
				run(revokeImpersonatorAction(args)).pipe(
					Effect.as(M.SucceededImpersonatorAction({ userId: args.userId })),
					// BOUNDARY: every failure reads as its common reason.
					catchCommon((reason) => M.FailedImpersonatorAction({ userId: args.userId, reason })),
				)
		}),
	)
}

// UPDATE

/**
 * What history saves. The "Update keys" dialog goes: the keys typed in it never reach
 * `history.state`. After Back no request is running any more.
 */
export const restoreSourceDetail = (model: SourceDetailModel): SourceDetailModel => ({
	...model,
	keysForm: null,
	syncing: [],
	isDisconnecting: false,
	isSavingSettings: false,
	pendingGrants: [],
})

const SourceDetailDef = Hazel.component({
	name: "SourceDetailPage",
	props: SourceDetailProps,
	model: SourceDetailModel,
	message: SourceDetailMessage,
	restore: restoreSourceDetail,
})

type H = Parameters<Parameters<typeof SourceDetailDef.make>[0]["view"]>[0]
type Update = Component.Update<SourceDetailModel, SourceDetailMessage, never, SourceDetailProps>
/** The update helpers below run only `Navigate`. */
type Step =
	| SourceDetailModel
	| Component.Step<
			SourceDetailModel,
			SourceDetailMessage,
			never,
			Command.Requirements<ReturnType<typeof Navigate.make>>
	  >

const init = (): SourceDetailModel => ({
	connections: null,
	syncRuns: null,
	members: [],
	syncing: [],
	historyFilter: "all",
	keysForm: null,
	isDisconnectOpen: false,
	isDisconnecting: false,
	settingsDraft: null,
	settingsListInputs: {},
	isSavingSettings: false,
	unitMetrics: null,
	unitDrafts: {},
	impersonators: [],
	impersonations: [],
	pendingGrants: [],
})

const isSameConfig = Schema.toEquivalence(IntegrationConfig)
const isIntegrationConfig = Schema.is(IntegrationConfig)
const isHistoryFilter = Schema.is(HistoryFilter)

const detailConnection = (model: SourceDetailModel, provider: Customers.CustomerProvider) =>
	connectionOf(model.connections, provider)

/** The provider settings the detail shows: the draft while edited, else the connection's. */
const settingsOf = (model: SourceDetailModel, connection: ConnectionRow): IntegrationConfig =>
	model.settingsDraft ?? connection.config

const isSettingsDirty = (model: SourceDetailModel, connection: ConnectionRow): boolean =>
	model.settingsDraft !== null && !isSameConfig(model.settingsDraft, connection.config)

/** Edits the detail's settings draft. */
const editConfig = ($: Update, edit: (config: IntegrationConfig) => IntegrationConfig): Step => {
	const connection = detailConnection($.model, $.props.provider)
	return connection === undefined
		? $.model
		: $.evolve({ settingsDraft: () => edit(settingsOf($.model, connection)) })
}

/** The members "Add member" offers: those without a grant. */
const grantableMembers = (model: SourceDetailModel): ReadonlyArray<MemberRow> =>
	model.members.filter((member) => !model.impersonators.some((row) => row.userId === member.id))

const connectModal = (
	provider: Customers.CustomerProvider,
	reconnectId: CustomerConnectionId | null,
	config: IntegrationConfig,
) => OpenModal.make({ modal: { _tag: "CustomerSourceConnect", provider, reconnectId, config } })

const toast = (copy: Parameters<typeof errorToast>[0]) => ShowToast.make({ toast: errorToast(copy) })

const textOf = (payload: TextField.ChangePayload) => payload.value

const settled = (model: SourceDetailModel, userId: UserId): SourceDetailModel => ({
	...model,
	pendingGrants: model.pendingGrants.filter((id) => id !== userId),
})

const navigateOut = ($: Update, href: string): Step => $.run(Navigate.make({ href, replace: false }))

export const SourceDetailPageNoDeps = SourceDetailDef.make({
	init,
	update: {
		UpdatedConnections: ($, { connections }) => {
			const next = { ...$.model, connections }
			// A saved draft is done once the synced row has it.
			const connection = detailConnection(next, $.props.provider)
			return $.set(
				connection !== undefined && next.settingsDraft !== null && !isSettingsDirty(next, connection)
					? { ...next, settingsDraft: null }
					: next,
			)
		},
		UpdatedSyncRuns: ($, { runs }) => $.evolve({ syncRuns: () => runs }),
		UpdatedMembers: ($, { members }) => $.evolve({ members: () => members }),
		UpdatedUnitMetrics: ($, { metrics }) => $.evolve({ unitMetrics: () => metrics }),
		UpdatedImpersonators: ($, { impersonators }) => $.evolve({ impersonators: () => impersonators }),
		UpdatedImpersonations: ($, { impersonations }) => $.evolve({ impersonations: () => impersonations }),

		PressedDataSources: ($) =>
			$.props.session.orgSlug === null
				? $.model
				: navigateOut($, `/${$.props.session.orgSlug}/customers/settings/sources`),
		PressedOpenDashboard: ($) => navigateOut($, providerOf($.props.provider).dashboardHref),
		PressedSyncNow: ($, { connectionId }) => {
			const organizationId = $.props.session.organization?.id
			if (organizationId === undefined || $.model.syncing.includes(connectionId)) return $.model
			return $.evolve({ syncing: (ids) => [...ids, connectionId] }).run(
				SyncNow.make({ organizationId, connectionId }),
			)
		},
		// The card shows the run once it starts; only a failure says anything.
		SucceededSyncNow: ($, { connectionId }) =>
			$.evolve({ syncing: (ids) => ids.filter((id) => id !== connectionId) }),
		FailedSyncNow: ($, { connectionId, reason }) => {
			const name = providerOf($.props.provider).name
			return $.evolve({ syncing: (ids) => ids.filter((id) => id !== connectionId) }).run(
				toast(
					copyOf(reason, {
						NotFound: {
							title: `${name} is not connected`,
							description: "Connect it again to sync.",
						},
						ComingSoon: {
							title: `The ${name} integration is coming soon`,
							description: "Hazel can't sync from it yet.",
						},
					}),
				),
			)
		},
		PickedHistoryFilter: ($, { selected }) => {
			const [filter] = selected
			return isHistoryFilter(filter) ? $.evolve({ historyFilter: () => filter }) : $.model
		},

		PressedConnect: ($) => {
			const provider = $.props.provider
			const config = detailConnection($.model, provider)?.config ?? defaultConfigOf(provider)
			return isIntegrationConfig(config) ? $.run(connectModal(provider, null, config)) : $.model
		},
		PressedReconnect: ($, { connectionId }) => {
			const connection = $.model.connections?.find((row) => row.id === connectionId)
			return connection === undefined
				? $.model
				: $.run(connectModal(connection.provider, connection.id, connection.config))
		},
		ToggledConfigField: ($, { key, checked }) =>
			editConfig($, (config) => withConfigField(config, key, checked)),
		PickedConfigOption: ($, { key, selected }) => {
			const [value] = selected
			return value === undefined
				? $.model
				: editConfig($, (config) => withConfigField(config, key, value))
		},
		ChangedConfigText: ($, { key, payload }) =>
			editConfig($, (config) => withConfigField(config, key, textOf(payload))),
		PressedCopyWebhookUrl: ($, { url }) => $.run(CopyWebhookUrl.make({ url })),
		CopiedWebhookUrl: ($) => $.run(ShowToast.make({ toast: successToast("Webhook URL copied") })),
		FailedCopyWebhookUrl: ($) =>
			$.run(toast({ title: "Couldn't copy the URL", description: "Select it and copy it by hand." })),

		PressedUpdateKeys: ($, { connectionId }) =>
			$.evolve({
				keysForm: () => ({
					connectionId,
					apiKey: TextField.empty,
					webhookSecret: TextField.empty,
					isPending: false,
					failure: null,
				}),
			}),
		// Closing waits while the request runs: its answer would be lost.
		DismissedKeys: ($) =>
			$.model.keysForm?.isPending === true ? $.model : $.evolve({ keysForm: () => null }),
		ChangedKeysApiKey: ($, { payload }) =>
			$.evolve({
				keysForm: (form) =>
					form === null
						? null
						: { ...form, apiKey: TextField.changed(form.apiKey, payload), failure: null },
			}),
		ChangedKeysWebhookSecret: ($, { payload }) =>
			$.evolve({
				keysForm: (form) =>
					form === null
						? null
						: {
								...form,
								webhookSecret: TextField.changed(form.webhookSecret, payload),
								failure: null,
							},
			}),
		SubmittedKeys: ($) => {
			const form = $.model.keysForm
			const organizationId = $.props.session.organization?.id
			if (form === null || organizationId === undefined || form.isPending) return $.model
			const apiKey = form.apiKey.text.trim()
			const webhookSecret = form.webhookSecret.text.trim()
			if (apiKey === "" && webhookSecret === "") return $.model
			return $.evolve({ keysForm: () => ({ ...form, isPending: true, failure: null }) }).run(
				UpdateKeys.make({
					organizationId,
					connectionId: form.connectionId,
					apiKey: apiKey === "" ? null : Redacted.make(apiKey),
					webhookSecret: webhookSecret === "" ? null : Redacted.make(webhookSecret),
				}),
			)
		},
		SucceededUpdateKeys: ($) =>
			$.evolve({ keysForm: () => null }).run(ShowToast.make({ toast: successToast("Keys updated") })),
		FailedUpdateKeys: ($, { reason }) =>
			$.evolve({
				keysForm: (form) => (form === null ? null : { ...form, isPending: false, failure: reason }),
			}),

		PressedDisconnect: ($) => $.evolve({ isDisconnectOpen: () => true }),
		DismissedDisconnect: ($) =>
			$.model.isDisconnecting ? $.model : $.evolve({ isDisconnectOpen: () => false }),
		ConfirmedDisconnect: ($, { connectionId }) => {
			const connection = $.model.connections?.find((row) => row.id === connectionId)
			const organizationId = $.props.session.organization?.id
			if (connection === undefined || organizationId === undefined || $.model.isDisconnecting)
				return $.model
			return $.evolve({ isDisconnecting: () => true }).run(
				Disconnect.make({ organizationId, connectionId, provider: connection.provider }),
			)
		},
		SucceededDisconnect: ($, { provider }) =>
			$.evolve({
				isDisconnecting: () => false,
				isDisconnectOpen: () => false,
				settingsDraft: () => null,
			}).run(
				ShowToast.make({
					toast: successToast(
						`${providerOf(provider).name} disconnected`,
						"Its data stays, marked stale.",
					),
				}),
			),
		FailedDisconnect: ($, { reason }) =>
			$.evolve({ isDisconnecting: () => false }).run(
				toast(copyOf(reason, { NotFound: { title: "Already disconnected" } })),
			),

		ChangedSettingsListInput: ($, { key, payload }) =>
			$.evolve({ settingsListInputs: (inputs) => ({ ...inputs, [key]: textOf(payload) }) }),
		AddedSettingsListItem: ($, { key }) => {
			const item = ($.model.settingsListInputs[key] ?? "").trim()
			if (item === "") return $.model
			const connection = detailConnection($.model, $.props.provider)
			if (connection === undefined) return $.model
			return $.evolve({
				settingsDraft: () =>
					editStringList(settingsOf($.model, connection), key, (values) =>
						values.includes(item) ? values : [...values, item],
					),
				settingsListInputs: (inputs) => ({ ...inputs, [key]: "" }),
			})
		},
		RemovedSettingsListItem: ($, { key, item }) =>
			editConfig($, (config) =>
				editStringList(config, key, (values) => values.filter((value) => value !== item)),
			),
		AddedSettingsRow: ($, { key }) =>
			editConfig($, (config) =>
				editRows(config, key, (rows, { columns }) => [
					...rows,
					Object.fromEntries(columns.map((column) => [column.key, ""])),
				]),
			),
		RemovedSettingsRow: ($, { key, index }) =>
			editConfig($, (config) =>
				editRows(config, key, (rows) => rows.filter((_, current) => current !== index)),
			),
		ChangedSettingsCell: ($, { key, index, column, payload }) =>
			editConfig($, (config) =>
				editRows(config, key, (rows) =>
					rows.map((row, current) =>
						current === index ? { ...row, [column]: textOf(payload) } : row,
					),
				),
			),
		PickedSettingsNumber: ($, { key, selected }) => {
			const value = Number(selected[0])
			return Number.isFinite(value)
				? editConfig($, (config) =>
						editSettingsField(config, key, (current, field) =>
							"options" in field ? withConfigValue(current, key, value) : current,
						),
					)
				: $.model
		},
		PressedDiscardSettings: ($) =>
			$.evolve({ settingsDraft: () => null, settingsListInputs: () => ({}) }),
		PressedSaveSettings: ($) => {
			const connection = detailConnection($.model, $.props.provider)
			const organizationId = $.props.session.organization?.id
			if (
				connection === undefined ||
				organizationId === undefined ||
				$.model.isSavingSettings ||
				!isSettingsDirty($.model, connection) ||
				!isSettingsValid(settingsOf($.model, connection))
			)
				return $.model
			const config = cleaned(settingsOf($.model, connection))
			return $.evolve({ settingsDraft: () => config, isSavingSettings: () => true }).run(
				SaveSettings.make({ organizationId, connectionId: connection.id, config }),
			)
		},
		// The draft stays until the synced row has it (`UpdatedConnections`).
		SucceededSaveSettings: ($) =>
			$.evolve({ isSavingSettings: () => false }).run(
				ShowToast.make({ toast: successToast("Settings saved") }),
			),
		FailedSaveSettings: ($, { reason }) =>
			$.evolve({ isSavingSettings: () => false }).run(
				toast(connectFailureMessage(reason, $.props.provider)),
			),

		ChangedUnit: ($, { metricKey, payload }) =>
			$.evolve({ unitDrafts: (drafts) => ({ ...drafts, [metricKey]: textOf(payload) }) }),
		// The draft goes: the metric row takes the unit at once (rolled back if the save fails).
		SubmittedUnit: ($, { metricKey }) => {
			const draft = $.model.unitDrafts[metricKey]
			const metric = $.model.unitMetrics?.find((row) => row.key === metricKey)
			const organizationId = $.props.session.organization?.id
			if (draft === undefined || metric === undefined || organizationId === undefined) return $.model
			const next = $.evolve({ unitDrafts: (drafts) => Record.remove(drafts, metricKey) })
			const unit = draft.trim() === "" ? null : draft.trim()
			return unit === metric.customUnit
				? next
				: next.run(SaveMetricUnit.make({ organizationId, metricId: metric.id, metricKey, unit }))
		},
		SucceededSaveUnit: ($) => $.model,
		FailedSaveUnit: ($, { reason }) =>
			$.run(
				toast(
					copyOf(reason, {
						NotFound: {
							title: "This metric is gone",
							description: "Its source no longer defines it.",
						},
					}),
				),
			),

		SelectedImpersonator: ($, { id }) => {
			const member = grantableMembers($.model).find((entry) => entry.id === id)
			const organizationId = $.props.session.organization?.id
			const grantedBy = $.props.session.user?.id
			return member === undefined || organizationId === undefined || grantedBy === undefined
				? $.model
				: $.evolve({ pendingGrants: (ids) => [...ids, member.id] }).run(
						GrantImpersonator.make({ organizationId, userId: member.id, grantedBy }),
					)
		},
		// The synced rows change at once (the optimistic action), and come back if the RPC fails.
		PressedRevokeImpersonator: ($, { userId }) => {
			const row = $.model.impersonators.find((entry) => entry.userId === userId)
			const organizationId = $.props.session.organization?.id
			return row === undefined || organizationId === undefined
				? $.model
				: $.run(RevokeImpersonator.make({ organizationId, impersonatorId: row.id, userId }))
		},
		SucceededImpersonatorAction: ($, { userId }) => $.set(settled($.model, userId)),
		FailedImpersonatorAction: ($, { userId, reason }) =>
			$.set(settled($.model, userId)).run(
				toast(
					copyOf(reason, {
						NotMember: {
							title: "Couldn't let them impersonate",
							description: "They are no longer a member of this organization.",
						},
					}),
				),
			),
	},
	subscriptions: ({ props }) => {
		const organizationId = props.session.organization?.id ?? null
		const live = <A>(name: string, make: (org: OrganizationId) => Stream.Stream<A, never, ClientData>) =>
			Subscription.make(name, [organizationId], ([org]) => (org === null ? Stream.empty : make(org)))
		return [
			live("connections", (org) =>
				connectionsStream(org, (connections) => M.UpdatedConnections({ connections })),
			),
			live("syncRuns", (org) => syncRunsStream(org, (runs) => M.UpdatedSyncRuns({ runs }))),
			live("metrics", (org) => unitMetricsStream(org, (metrics) => M.UpdatedUnitMetrics({ metrics }))),
			live("members", (org) =>
				withData((data) =>
					makeCustomerQueries(data).orgMembersStream(org, (members) =>
						M.UpdatedMembers({ members }),
					),
				),
			),
			live("impersonators", (org) =>
				withData((data) =>
					makeCustomerQueries(data).impersonatorsStream(org, (impersonators) =>
						M.UpdatedImpersonators({ impersonators }),
					),
				),
			),
			live("impersonations", (org) =>
				impersonationsStream(org, (impersonations) => M.UpdatedImpersonations({ impersonations })),
			),
		]
	},
	view: (h, model) => view(h, model),
})

// VIEW

const children = (items: ReadonlyArray<unknown>) => items.filter((item) => item != null) as Array<never>

/** A card: its title, a line under it, an optional control at the end of the header. */
const card = (
	h: H,
	key: string,
	options: Readonly<{ title: string; description?: string; aside?: unknown }>,
	...body: ReadonlyArray<unknown>
) =>
	h.frame.key(key).children(
		h.stack.density("cozy").children(
			...children([
				h.stack
					.axis("horizontal")
					.align("start")
					.density("compact")
					.children(
						...children([
							h.stack
								.density("tight")
								.children(
									...children([
										h.heading.level("2").children(options.title),
										options.description === undefined
											? null
											: h.text
													.role("caption")
													.tone("muted")
													.children(options.description),
									]),
								),
							options.aside === undefined ? null : h.spacer,
							options.aside,
						]),
					),
				...body,
			]),
		),
	)

const pick = (value: string) => TextField.set(TextField.empty, value)

// HISTORY

const RUN_STATUS = {
	running: { label: "Running", tone: "accent" },
	failed: { label: "Failed", tone: "danger" },
	succeeded: { label: "Succeeded", tone: "success" },
} as const

const runStatus = (h: H, run: SyncRunRow) => {
	const look =
		run.status === "running"
			? RUN_STATUS.running
			: run.status === "failed"
				? RUN_STATUS.failed
				: RUN_STATUS.succeeded
	return h.text
		.role("label")
		.tone(look.tone === "accent" ? "default" : look.tone)
		.dot()
		.children(look.label)
}

const runRecords = (h: H, run: SyncRunRow, name: string) => {
	const written = statParts(run.stats)
	const note =
		run.error !== null
			? syncErrorMessage(run.error, name).title
			: run.status === "running" && run.progress !== null
				? `${run.progress.step} ${formatCount(run.progress.done)}${run.progress.total === null ? "" : ` of ${formatCount(run.progress.total)}`}`
				: null
	return h.stack.density("none").children(
		h.text
			.role("label")
			.tone(written.length === 0 ? "muted" : "default")
			.truncate()
			.children(written.length === 0 ? "Nothing written" : written.join(" · ")),
		note === null
			? null
			: h.text
					.role("caption")
					.tone(run.error === null ? "muted" : "danger")
					.children(note),
	)
}

const HISTORY_COLUMNS: ReadonlyArray<Content.TableColumn> = [
	{ key: "trigger", label: "Trigger", width: "narrow" },
	{ key: "status", label: "Status", width: "narrow" },
	{ key: "started", label: "Started", width: "regular", optional: true },
	{ key: "duration", label: "Duration", align: "end", width: "narrow" },
	{ key: "records", label: "Records", width: "fill" },
]

const historyCard = (h: H, model: SourceDetailModel, connection: ConnectionRow) => {
	const name = providerOf(connection.provider).name
	const all = (model.syncRuns ?? []).filter((run) => run.connectionId === connection.id)
	const failed = all.filter((run) => run.status === "failed").length
	const rows = all.filter((run) => model.historyFilter === "all" || run.status === "failed")
	const cell = (column: string, content: unknown) => h.tableCell.column(column).children(content as never)
	return card(
		h,
		"history",
		{
			title: "Sync history",
			description: "Scheduled, manual and backfill runs of the last 7 days.",
			aside: h.choiceGroup
				.label("Show runs")
				.labelHidden()
				.style("segmented")
				.options([
					{ value: "all", label: "All" },
					{ value: "failed", label: failed === 0 ? "Failed" : `Failed ${formatCount(failed)}` },
				])
				.selected([model.historyFilter])
				.on("change", ({ selected }) => M.PickedHistoryFilter({ selected })),
		},
		rows.length === 0
			? h.emptyState.title(
					model.historyFilter === "failed"
						? "No failed runs in the last 7 days."
						: "No runs in the last 7 days.",
				)
			: h.table
					.label("Sync history")
					.columns(HISTORY_COLUMNS)
					.children(
						...rows.map((run) =>
							h.tableRow
								.key(run.id)
								.title(`${TRIGGER_LABEL[run.trigger]} run`)
								.children(
									cell(
										"trigger",
										h.stack
											.axis("horizontal")
											.children(h.badge.label(TRIGGER_LABEL[run.trigger])),
									),
									cell("status", runStatus(h, run)),
									cell(
										"started",
										h.text
											.role("label")
											.children(formatDateTime(new Date(run.startedAtMs))),
									),
									cell(
										"duration",
										h.text
											.role("label")
											.numeric()
											.children(
												run.finishedAtMs === null
													? "—"
													: formatDuration(run.finishedAtMs - run.startedAtMs),
											),
									),
									cell("records", runRecords(h, run, name)),
								),
						),
					),
		h.text
			.role("caption")
			.tone("muted")
			.children(`${formatCount(all.length)} ${all.length === 1 ? "run" : "runs"} in the last 7 days`),
	)
}

// SETTINGS

const configFieldView = (
	h: H,
	field: ReturnType<typeof providerOf>["configFields"][number],
	config: IntegrationConfig,
	disabled: boolean,
) =>
	Match.value(field).pipe(
		Match.tag("Toggle", (field) =>
			h.toggle
				.key(field.key)
				.label(field.label)
				.description(field.description)
				.checked(configFlag(config, field.key))
				.disabled(disabled)
				.on("change", ({ checked }) => M.ToggledConfigField({ key: field.key, checked })),
		),
		Match.tag("Select", (field) =>
			h.choiceGroup
				.key(field.key)
				.label(field.label)
				.description(field.description)
				.style("segmented")
				.options(field.options.map((option) => ({ value: option.value, label: option.label })))
				.selected([configText(config, field.key)])
				.disabled(disabled)
				.on("change", ({ selected }) => M.PickedConfigOption({ key: field.key, selected })),
		),
		Match.tag("Text", (field) =>
			h.textField
				.key(field.key)
				.label(field.label)
				.description(field.description)
				.placeholder(field.placeholder)
				.value(pick(configText(config, field.key)))
				.monospace(field.isCode)
				.disabled(disabled)
				.on("change", (payload) => M.ChangedConfigText({ key: field.key, payload })),
		),
		Match.exhaustive,
	)

const block = (h: H, key: string, title: string, description: string, ...body: ReadonlyArray<unknown>) =>
	h.stack
		.key(key)
		.density("compact")
		.children(
			h.divider,
			h.stack
				.density("none")
				.children(
					h.heading.level("3").children(title),
					h.text.role("caption").tone("muted").children(description),
				),
			...children(body),
		)

const settingsFieldView = (
	h: H,
	model: SourceDetailModel,
	config: IntegrationConfig,
	field: SettingsField,
	disabled: boolean,
) => {
	if ("columns" in field) {
		const rows = configRows(config, field.key)
		return block(
			h,
			field.key,
			field.title,
			field.description,
			rows.length === 0
				? h.text.role("label").tone("muted").children(field.emptyText)
				: h.stack.density("compact").children(
						...rows.map((row, index) =>
							h.stack
								.key(`row-${index}`)
								.axis("horizontal")
								.density("compact")
								.align("end")
								.children(
									...field.columns.map((column) =>
										h.textField
											.key(column.key)
											.label(`${column.label} of ${field.itemNoun} ${index + 1}`)
											.placeholder(column.placeholder)
											.value(pick(cellOf(row, column.key)))
											.monospace()
											.disabled(disabled)
											.error(
												cellOf(row, column.key).trim() === ""
													? "Required"
													: undefined,
											)
											.on("change", (payload) =>
												M.ChangedSettingsCell({
													key: field.key,
													index,
													column: column.key,
													payload,
												}),
											),
									),
									disabled
										? null
										: h.button
												.label(`Remove ${field.itemNoun} ${index + 1}`)
												.icon("trash")
												.variant("ghost")
												.size("small")
												.iconOnly()
												.on("press", M.RemovedSettingsRow({ key: field.key, index })),
								),
						),
					),
			disabled
				? null
				: h.stack.axis("horizontal").children(
						h.button
							.label(`Add ${field.itemNoun}`)
							.icon("plus")
							.variant("outline")
							.size("small")
							.on("press", M.AddedSettingsRow({ key: field.key })),
					),
			h.text.role("caption").tone("muted").children(field.note),
		)
	}
	if ("options" in field) {
		const value = configNumber(config, field.key)
		const shown = field.options.some((option) => option.value === value)
			? value
			: configNumber(defaultConfigOf(config._tag), field.key)
		return block(
			h,
			field.key,
			field.title,
			field.description,
			disabled
				? h.text.role("label").children(`${value} ${field.unit}`)
				: h.choiceGroup
						.label(field.ariaLabel)
						.labelHidden()
						.style("segmented")
						.options(
							field.options.map((option) => ({
								value: String(option.value),
								label: option.label,
							})),
						)
						.selected([String(shown)])
						.on("change", ({ selected }) => M.PickedSettingsNumber({ key: field.key, selected })),
		)
	}
	const values = configList(config, field.key)
	const typed = (model.settingsListInputs[field.key] ?? "").trim()
	return block(
		h,
		field.key,
		field.title,
		field.description,
		values.length === 0
			? h.text.role("label").tone("muted").children(field.emptyText)
			: // HAZEL-GAP(p4-badge-code): today each value is a monospace chip with its remove mark.
				h.stack
					.axis("horizontal")
					.density("snug")
					.wrap()
					.children(
						...values.map((item) =>
							disabled
								? h.badge.style("quiet").label(item)
								: h.button
										.key(item)
										.variant("filter")
										.size("toolbar")
										.label(item)
										.removable()
										.on("remove", M.RemovedSettingsListItem({ key: field.key, item })),
						),
					),
		disabled
			? null
			: h.stack
					.axis("horizontal")
					.density("compact")
					.align("end")
					.children(
						h.textField
							.label(field.addLabel)
							.placeholder(field.placeholder)
							.value(pick(model.settingsListInputs[field.key] ?? ""))
							.monospace()
							.on("change", (payload) =>
								M.ChangedSettingsListInput({ key: field.key, payload }),
							)
							.on("submit", () => M.AddedSettingsListItem({ key: field.key })),
						h.button
							.label("Add")
							.variant("outline")
							.size("small")
							.disabled(typed === "")
							.on("press", M.AddedSettingsListItem({ key: field.key })),
					),
		disabled || typed === ""
			? null
			: h.text
					.role("caption")
					.tone("warning")
					.children(`Press Add to include “${typed}”: saving leaves it out.`),
	)
}

const settingsCard = (h: H, model: SourceDetailModel, connection: ConnectionRow, isAdmin: boolean) => {
	const descriptor = providerOf(connection.provider)
	const config = settingsOf(model, connection)
	const isDirty = isSettingsDirty(model, connection)
	const disabled = !isAdmin || model.isSavingSettings
	return card(
		h,
		"settings",
		{
			title: "Provider settings",
			description: `How Hazel matches and reads ${descriptor.name} records.`,
		},
		descriptor.configFields.length === 0
			? null
			: h.stack
					.density("cozy")
					.children(
						...descriptor.configFields.map((field) =>
							configFieldView(h, field, config, disabled),
						),
					),
		...settingsFieldsOf(config).map((field) => settingsFieldView(h, model, config, field, disabled)),
		isAdmin && isDirty
			? h.stack
					.axis("horizontal")
					.align("center")
					.density("compact")
					.children(
						h.text
							.role("label")
							.tone("muted")
							.children(settingsProblemOf(config) ?? "Unsaved changes"),
						h.spacer,
						h.button
							.label("Discard")
							.variant("ghost")
							.size("small")
							.disabled(model.isSavingSettings)
							.on("press", M.PressedDiscardSettings()),
						h.button
							.label("Save")
							.size("small")
							.loading(model.isSavingSettings)
							.disabled(!isSettingsValid(config))
							.on("press", M.PressedSaveSettings()),
					)
			: null,
	)
}

/** What one unit of each metered feature is: sources rarely say, and "8 traces" means nothing. */
const unitsCard = (h: H, model: SourceDetailModel, connection: ConnectionRow, isAdmin: boolean) => {
	const name = providerOf(connection.provider).name
	const metrics = (model.unitMetrics ?? []).filter((metric) => metric.provider === connection.provider)
	return card(
		h,
		"units",
		{
			title: "Usage units",
			description: `What one unit of each metered feature is, e.g. GB or requests. Charts show values in it. Blank uses ${name}'s own, when it has one.`,
		},
		metrics.length === 0
			? h.text
					.role("label")
					.tone("muted")
					.children(
						model.unitMetrics === null
							? "Loading…"
							: "No metered features yet. They show here after the next sync.",
					)
			: h.stack.density("compact").children(
					...metrics.map((metric) =>
						h.stack
							.key(metric.key)
							.axis("horizontal")
							.density("cozy")
							.align("center")
							.children(
								h.stack
									.density("none")
									.children(
										h.text.role("label").truncate().children(metric.name),
										(metric.customUnit ?? metric.unit) === null
											? h.text.role("caption").tone("warning").children("No unit yet")
											: h.text
													.role("caption")
													.tone("muted")
													.truncate()
													.children(metric.key),
									),
								h.spacer,
								h.textField
									.label(`Unit of ${metric.name}`)
									.placeholder(metric.unit ?? "GB, requests, credits")
									.value(pick(model.unitDrafts[metric.key] ?? metric.customUnit ?? ""))
									.disabled(!isAdmin)
									.on("change", (payload) =>
										M.ChangedUnit({ metricKey: metric.key, payload }),
									)
									.on("submit", () => M.SubmittedUnit({ metricKey: metric.key }))
									.on("blur", () => M.SubmittedUnit({ metricKey: metric.key })),
							),
					),
				),
	)
}

// IMPERSONATION

const EXPLANATION = [
	"Members added here can sign in as a customer's users from its Users tab; each sign-in is logged.",
	...(impersonationSource.impersonationNote === undefined ? [] : [impersonationSource.impersonationNote]),
].join(" ")

const nameOf = (model: SourceDetailModel, userId: UserId): string =>
	model.members.find((member) => member.id === userId)?.name ?? "A former member"

const impersonationCard = (h: H, model: SourceDetailModel, nowMs: number) => {
	const now = new Date(nowMs)
	const grantable = grantableMembers(model)
	return card(
		h,
		"impersonation",
		{
			title: "Impersonation",
			description: EXPLANATION,
			aside:
				grantable.length === 0
					? undefined
					: h.menu
							.label("Add member")
							.entries([
								{
									entries: grantable.map((member) => ({
										id: member.id,
										label: member.name,
									})),
								},
							])
							.trigger(
								h.button.label("Add member").icon("plus").variant("outline").size("small"),
							)
							.on("select", ({ id }) => M.SelectedImpersonator({ id })),
		},
		model.impersonators.length === 0
			? h.text.role("label").tone("muted").children("No one can impersonate yet.")
			: h.stack.density("tight").children(
					...model.impersonators.map((row) => {
						const member = model.members.find((entry) => entry.id === row.userId) ?? null
						const name = member?.name ?? "A former member"
						return h.item
							.key(row.id)
							.title(name)
							.subtitle(
								`Granted by ${nameOf(model, row.grantedBy)} · ${formatDate(new Date(row.grantedAtMs), { now })}`,
							)
							.leading(personAvatar(h, member ?? { name }, "md"))
							.trailing(
								h.button
									.label("Remove")
									.variant("ghost")
									.size("xsmall")
									.disabled(model.pendingGrants.includes(row.userId))
									.on("press", M.PressedRevokeImpersonator({ userId: row.userId })),
							)
					}),
				),
		h.divider,
		h.heading.level("3").children("Recent impersonations"),
		model.impersonations.length === 0
			? h.text.role("label").tone("muted").children("None in the last 30 days.")
			: h.stack.density("tight").children(
					...model.impersonations.map((row) =>
						h.stack
							.key(row.id)
							.axis("horizontal")
							.align("center")
							.density("compact")
							.children(
								h.text
									.role("label")
									.truncate()
									.children(
										`${nameOf(model, row.userId)} as ${row.contactLabel ?? "a user"} at ${row.accountName ?? "Deleted customer"}`,
									),
								h.spacer,
								h.text
									.role("caption")
									.tone("muted")
									.children(formatRelative(new Date(row.createdAtMs), now)),
							),
					),
				),
	)
}

// MAPPING

const mappingCard = (h: H, provider: Customers.CustomerProvider) => {
	const descriptor = providerOf(provider)
	const columns: ReadonlyArray<Content.TableColumn> = [
		{ key: "from", label: `${descriptor.name} field`, width: "fill" },
		{ key: "arrow", label: "", width: "auto" },
		{ key: "to", label: "Hazel field", width: "fill" },
	]
	const cell = (column: string, content: unknown) => h.tableCell.column(column).children(content as never)
	return card(
		h,
		"mapping",
		{ title: "Field mapping", description: `How ${descriptor.name} records become Hazel fields.` },
		h.table
			.label("Field mapping")
			.columns(columns)
			.children(
				...descriptor.mapping.flatMap((group) => [
					h.tableRow.key(group.group).group().title(group.group),
					...group.fields.map((field) =>
						h.tableRow
							.key(`${group.group}:${field.from}:${field.to}`)
							.title(`${field.from} to ${field.to}`)
							.children(
								cell("from", h.text.role("code").children(field.from)),
								cell("arrow", h.icon.name("chevron-right")),
								cell("to", h.text.role("code").children(field.to)),
							),
					),
				]),
			),
	)
}

// CONNECTION

const property = (h: H, label: string, value: string) =>
	h.stack
		.axis("horizontal")
		.align("start")
		.density("compact")
		.children(
			h.text.role("label").tone("muted").children(label),
			h.spacer,
			h.text.role("label").children(value),
		)

const connectionCard = (h: H, model: SourceDetailModel, connection: ConnectionRow, isAdmin: boolean) => {
	const descriptor = providerOf(connection.provider)
	const organizationId = h.props.session.organization?.id ?? null
	const connectedBy =
		model.members.find((member) => member.id === connection.connectedBy)?.name ?? "A former member"
	const now = new Date(h.props.nowMs)
	const url =
		descriptor.webhook === null || organizationId === null
			? null
			: webhookUrlOf(h.props.backendUrl, connection.provider, organizationId, connection.id)
	return card(
		h,
		"connection",
		{ title: "Connection" },
		property(h, "Account", connection.externalAccountName ?? "—"),
		property(
			h,
			"Connected by",
			`${connectedBy} · ${formatDate(new Date(connection.connectedAtMs), { now })}`,
		),
		property(h, "Schedule", descriptor.syncMode),
		property(
			h,
			"Next sync",
			connection.nextSyncAtMs === null
				? "Not scheduled"
				: `${formatClock(connection.nextSyncAtMs)} (${formatRelative(new Date(connection.nextSyncAtMs), now)})`,
		),
		url === null
			? null
			: h.stack.density("tight").children(
					// HAZEL-GAP(p4-code-field): today the URL is a monospace code box with a labelled Copy button.
					h.textField
						.label("Webhook URL")
						.value(pick(url))
						.readOnly()
						.monospace()
						.copyable()
						.on("copy", M.PressedCopyWebhookUrl({ url })),
					h.text
						.role("caption")
						.tone(connection.hasWebhookSecret ? "success" : "warning")
						.dot()
						.children(
							connection.hasWebhookSecret ? "Signing secret set" : "Signing secret missing",
						),
				),
		isAdmin
			? h.stack.axis("horizontal").children(
					h.button
						.label("Update keys")
						.variant("outline")
						.size("small")
						.on("press", M.PressedUpdateKeys({ connectionId: connection.id })),
				)
			: null,
	)
}

const dangerZone = (h: H, provider: Customers.CustomerProvider) => {
	const name = providerOf(provider).name
	return card(
		h,
		"danger",
		{
			title: `Disconnect ${name}`,
			description: `Stops syncs and drops the stored keys. Accounts and contacts stay but stop updating and are marked stale; signals that need ${name} go quiet.`,
		},
		h.stack
			.axis("horizontal")
			.children(
				h.button
					.label(`Disconnect ${name}…`)
					.variant("outline")
					.size("small")
					.on("press", M.PressedDisconnect()),
			),
	)
}

// NOT CONNECTED

const notConnectedCard = (h: H, connection: ConnectionRow | undefined, isAdmin: boolean) => {
	const provider = h.props.provider
	const descriptor = providerOf(provider)
	return card(
		h,
		"not-connected",
		{
			title: connection === undefined ? "Not connected" : "Disconnected",
			description:
				connection?.disconnectedAtMs == null
					? descriptor.blurb
					: `Disconnected ${formatDate(new Date(connection.disconnectedAtMs), { now: new Date(h.props.nowMs) })}. Its data is kept, marked stale, until you reconnect.`,
		},
		h.grid.columns("2").children(
			h.stack.density("compact").children(eyebrow(h, "Adds to the model"), addsList(h, provider)),
			h.stack.density("cozy").children(
				...children([
					h.stack.density("tight").children(eyebrow(h, "Provides"), chips(h, descriptor.provides)),
					h.stack
						.density("tight")
						.children(
							eyebrow(h, "Sync mode"),
							h.text.role("label").children(descriptor.syncMode),
						),
					descriptor.permissions.length === 0
						? null
						: h.stack.density("tight").children(
								eyebrow(h, "Key permissions"),
								chips(
									h,
									descriptor.permissions.map(
										(permission) => `${permission.resource}: ${permission.access}`,
									),
								),
							),
				]),
			),
		),
		h.divider,
		h.stack
			.axis("horizontal")
			.align("center")
			.density("cozy")
			.children(
				isAdmin ? connectButton(h, provider, connection, M.PressedConnect()) : null,
				// Another origin: the link opens it in a new tab, leaving Hazel's (and its settings) alone.
				h.link.label(`${descriptor.name} docs`).href(descriptor.docsHref),
			),
	)
}

// DIALOGS

const keysDialog = (h: H, model: SourceDetailModel) => {
	const form = model.keysForm
	const connection = model.connections?.find((row) => row.id === form?.connectionId)
	const descriptor = providerOf(h.props.provider)
	// Drawn only while open: its Save would otherwise stand beside the settings card's.
	if (form === null || connection === undefined) return null
	const isEmpty = form.apiKey.text.trim() === "" && form.webhookSecret.text.trim() === ""
	return h.dialog
		.key("keys")
		.open(true)
		.title(`Update ${descriptor.name} keys`)
		.description("Paste a new key, a new signing secret, or both. A blank field keeps the current one.")
		.on("dismiss", M.DismissedKeys())
		.actions(
			h.button.label("Cancel").variant("ghost").on("press", M.DismissedKeys()),
			h.button.label("Save").loading(form.isPending).disabled(isEmpty).on("press", M.SubmittedKeys()),
		)
		.children(
			...(form === null || connection === undefined
				? []
				: children([
						h.textField
							.label(descriptor.apiKey.label)
							.description(`${descriptor.name} checks a new key before it is stored.`)
							.placeholder(descriptor.apiKey.placeholder)
							.value(form.apiKey)
							.secret()
							.monospace()
							.disabled(form.isPending)
							.on("change", (payload) => M.ChangedKeysApiKey({ payload })),
						descriptor.webhook === null
							? null
							: h.textField
									.label(descriptor.webhook.secretLabel)
									.description(
										connection.hasWebhookSecret ? "One is set." : "None is set yet.",
									)
									.placeholder(descriptor.webhook.secretPlaceholder)
									.value(form.webhookSecret)
									.secret()
									.monospace()
									.disabled(form.isPending)
									.on("change", (payload) => M.ChangedKeysWebhookSecret({ payload })),
						form.failure === null
							? null
							: (() => {
									const copy = connectFailureMessage(form.failure, connection.provider)
									return h.banner
										.tone("danger")
										.title(copy.title)
										.description(copy.description)
								})(),
					])),
		)
}

const disconnectDialog = (h: H, model: SourceDetailModel) => {
	const connection = detailConnection(model, h.props.provider)
	const live = connection !== undefined && isLive(connection) ? connection : undefined
	const name = providerOf(h.props.provider).name
	return h.dialog
		.key("disconnect")
		.open(model.isDisconnectOpen && live !== undefined)
		.destructive()
		.title(`Disconnect ${name}?`)
		.description(
			"Hazel stops syncing and drops the stored keys. Accounts, contacts and history stay, marked stale. Reconnect any time to resume.",
		)
		.on("dismiss", M.DismissedDisconnect())
		.actions(
			h.button.label("Cancel").variant("ghost").on("press", M.DismissedDisconnect()),
			live === undefined
				? null
				: h.button
						.label("Disconnect")
						.variant("danger")
						.loading(model.isDisconnecting)
						.on("press", M.ConfirmedDisconnect({ connectionId: live.id })),
		)
}

// PAGE

const subtitleOf = (connection: ConnectionRow, nowMs: number): string => {
	const now = new Date(nowMs)
	return [
		...statParts(connection.stats).slice(0, 2),
		connection.lastSyncAtMs === null
			? "not synced yet"
			: `last sync ${formatRelative(new Date(connection.lastSyncAtMs), now)}`,
		...(connection.nextSyncAtMs === null || connection.status === "disconnected"
			? []
			: [`next at ${formatClock(connection.nextSyncAtMs)}`]),
	].join(" · ")
}

const view = (h: H, model: SourceDetailModel) => {
	const { provider, session, nowMs } = h.props
	const isAdmin = isCustomersAdmin(session)
	const descriptor = providerOf(provider)
	const connection = detailConnection(model, provider)
	const live = connection !== undefined && isLive(connection) ? connection : undefined
	const integration = integrationOf(provider)
	const status = connection === undefined ? null : statusOf(model.syncRuns, connection)
	// The source's mark leads the title and its status pill follows it (`pageHeader` has neither).
	const titleRow = h.stack
		.axis("horizontal")
		.align("center")
		.density("compact")
		.children(
			sourceMark(h, provider, { size: "md" }),
			h.stack.density("none").children(
				h.stack
					.axis("horizontal")
					.align("center")
					.density("compact")
					.children(
						h.heading.level("1").children(descriptor.name),
						status === null ? null : statusBadge(h, status),
					),
				h.text
					.role("label")
					.tone("muted")
					.children(live === undefined ? descriptor.blurb : subtitleOf(live, nowMs)),
			),
		)
	const header = h.stack.density("cozy").children(
		// HAZEL-GAP(pk8-breadcrumb): as `pageHeader`'s crumbs.
		h.stack
			.axis("horizontal")
			.density("snug")
			.align("center")
			.children(
				h.link.tone("muted").label("Data sources").on("press", M.PressedDataSources()),
				h.icon.name("chevron-right"),
				h.text.strong().children(descriptor.name),
			),
		h.stack
			.axis("horizontal")
			.wrap()
			.align("start")
			.children(
				titleRow,
				h.spacer,
				h.stack
					.axis("horizontal")
					.density("compact")
					.align("center")
					.children(
						h.button
							.label(`Open ${descriptor.name}`)
							.variant("outline")
							.size("small")
							.on("press", M.PressedOpenDashboard()),
						isAdmin && live !== undefined && status !== "syncing"
							? h.button
									.label("Sync now")
									.icon("refresh")
									.variant("outline")
									.size("small")
									.loading(model.syncing.includes(live.id))
									.on("press", M.PressedSyncNow({ connectionId: live.id }))
							: null,
					),
			),
	)
	const body =
		model.connections === null
			? [h.text.role("label").tone("muted").children("Loading…")]
			: live === undefined
				? [notConnectedCard(h, connection, isAdmin), mappingCard(h, provider)]
				: [
						// HAZEL-GAP(pk9b-side-column): today from xl the connection and the way out sit in a 20rem column beside the rest.
						live.status === "error"
							? errorBanner(h, live, {
									nowMs,
									onViewRun: null,
									onReconnect: isAdmin
										? M.PressedReconnect({ connectionId: live.id })
										: null,
								})
							: null,
						historyCard(h, model, live),
						settingsCard(h, model, live, isAdmin),
						integration?.capabilities.meteredLimits === true
							? unitsCard(h, model, live, isAdmin)
							: null,
						integration?.capabilities.impersonation === true && isAdmin
							? impersonationCard(h, model, nowMs)
							: null,
						mappingCard(h, provider),
						connectionCard(h, model, live, isAdmin),
						isAdmin ? dangerZone(h, provider) : null,
					]
	return h.stack
		.key("customers-source-detail")
		.density("relaxed")
		.children(
			...children([
				header,
				isAdmin ? null : readOnlyNotice(h, "data sources"),
				...body,
				keysDialog(h, model),
				disconnectDialog(h, model),
			]),
		)
}

/** The page with its Commands; the host provides `ClientData`, `HazelRpc`, `Clipboard`. */
export const SourceDetailPage = SourceDetailPageNoDeps.pipe(
	Component.provide(
		Layer.mergeAll(
			UpdateKeys.layer,
			SaveSettings.layer,
			SyncNow.layer,
			Disconnect.layer,
			CopyWebhookUrl.layer,
			SaveMetricUnit.layer,
			GrantImpersonator.layer,
			RevokeImpersonator.layer,
		),
	),
)
