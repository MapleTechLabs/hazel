/**
 * `/:org/customers/settings/sources/unmatched`, Unmatched records: source records no account claims, by
 * source tab and grouped by source and kind, each linked to its suggestion or a searched account, made into
 * an account, or ignored (once, or by a pattern for every future sync); bulk link and ignore; the ignore
 * rules. Records are RPC pages, not synced: actions take a row off at once and put it back on failure.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { HazelRpc } from "@hazel/client-data"
import * as Customers from "@hazel/domain/customers"
import type { CustomersInvalidRequestError, CustomersNotFoundError } from "@hazel/domain/rpc"
import {
	CustomerAccountId,
	CustomerIgnoreRuleId,
	CustomerUnmatchedRecordId,
	OrganizationId,
} from "@hazel/schema"
import { type BadgeTone, type Content, Tessera, TextField } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Match, Result, Schema, Stream } from "effect"
import { Navigate, ShowToast } from "../../../../app/requests"
import { withData } from "../../../../app/live"
import { Session } from "../../../../app/session"
import { errorToast, successToast } from "../../../../modals/feedback"
import {
	catchCommon,
	type CommonError,
	CommonReason,
	toFailureMessage,
} from "../../../../lib/failure-message"
import { modalServices } from "../../../../modals/services"
import { formatCount, formatMoney } from "../../../data/format"
import { providerOf } from "../../../data/providers"
import { AccountRow, makeCustomerQueries } from "../../../data/queries"
import {
	type Confidence,
	confidenceOf,
	CREATE_KEY,
	groupsOf,
	highConfidenceRecords,
	IGNORE_KEY,
	IgnoreRuleRow,
	idle,
	ignorePatternsOf,
	itemsOf,
	linkCandidates,
	loading,
	nounOf,
	openRecords,
	PAGE_SIZE,
	type RecordGroup,
	type RecordList,
	RecordRow,
	Records,
	RecordStatus,
	recordById,
	rowMenuEntries,
	Rules,
	Sort,
	SORT_LABEL,
	sortEntries,
	sourceTabs,
	Tab,
	toIgnoreRuleRow,
	toRecordRow,
	type UnmatchedState,
	visibleRecords,
} from "../../../settings/unmatched/model"
import { noResultsState } from "../../../ui/empty-states"
import { searchBox, sortTrigger, viewTabs } from "../../../ui/filter-bar"
import { companyLogo, sourceMark } from "../../../ui/identity"
import { isCustomersAdmin, pageHeader, readOnlyNotice, settingsColumn } from "../settings-page"
import { plural } from "../../../../lib/format"

// MODEL

export const UnmatchedProps = Schema.Struct({ session: Session })
export type UnmatchedProps = typeof UnmatchedProps.Type

/** The row whose "Link to…" search is open, and its query. */
const LinkSearch = Schema.Struct({ recordId: CustomerUnmatchedRecordId, query: TextField.State })

export const UnmatchedModel = Schema.Struct({
	tab: Tab,
	search: TextField.State,
	sort: Sort,
	open: Records,
	ignored: Records,
	rules: Rules,
	/** Open records on the server, less the ones resolved here since. */
	openCount: Schema.Int,
	/**
	 * Bumped by every full (re)load; each records request carries the one it was asked under, so an
	 * answer from before a Retry never lands on the lists that Retry reset.
	 */
	generation: Schema.Int,
	/** The list a "Load more" is fetching, in the current generation. */
	loadingMore: Schema.NullOr(RecordStatus),
	/** Live accounts: suggestions and the link search; null until the query answers. */
	accounts: Schema.NullOr(Schema.Array(AccountRow)),
	selected: Schema.Array(CustomerUnmatchedRecordId),
	/** Records taken off the open list while their action runs; a failure puts them back. */
	inFlight: Schema.Array(RecordRow),
	/**
	 * Open records resolved since the last open page was asked for: the cursor is an offset, and each
	 * one moved the rows after it up by one, so "Load more" starts that many earlier.
	 */
	resolvedSincePage: Schema.Int,
	/** Ignore rules deleted while the delete runs. */
	deletedRules: Schema.Array(IgnoreRuleRow),
	linkSearch: Schema.NullOr(LinkSearch),
})
export type UnmatchedModel = typeof UnmatchedModel.Type

export const RecordAction = Schema.Literals(["link", "create", "ignore"])
export type RecordAction = typeof RecordAction.Type

/** A record action's failure: the record or account is gone, or the store refuses (no longer open). */
export const RecordActionFailure = Schema.Union([Schema.Literals(["NotFound", "Invalid"]), CommonReason])
export type RecordActionFailure = typeof RecordActionFailure.Type

const BulkFailure = Schema.Struct({ recordId: CustomerUnmatchedRecordId, reason: RecordActionFailure })

export const UnmatchedMessage = UiSchema.TaggedEnum({
	RequestedLoad: { organizationId: Schema.NullOr(OrganizationId), isAdmin: Schema.Boolean },
	UpdatedAccounts: { accounts: Schema.Array(AccountRow) },

	SucceededFetchRecords: {
		generation: Schema.Int,
		status: RecordStatus,
		/** A "Load more" page, appended; otherwise the first page. */
		isMore: Schema.Boolean,
		items: Schema.Array(RecordRow),
		nextCursor: Schema.NullOr(Schema.String),
		openCount: Schema.Int,
	},
	FailedFetchRecords: {
		generation: Schema.Int,
		status: RecordStatus,
		isMore: Schema.Boolean,
		reason: CommonReason,
	},
	SucceededFetchIgnoreRules: { rules: Schema.Array(IgnoreRuleRow) },
	FailedFetchIgnoreRules: { reason: CommonReason },
	PressedRetry: {},
	PressedLoadMore: { status: RecordStatus },
	PressedDataSources: {},

	PickedTab: { id: Schema.String },
	ChangedSearch: { payload: TextField.ChangePayload },
	PressedClearSearch: {},
	SelectedSort: { id: Schema.String },

	ToggledRecord: { recordId: CustomerUnmatchedRecordId, isSelected: Schema.Boolean },
	ToggledAllRecords: { isSelected: Schema.Boolean },
	ClearedSelection: {},
	PressedLinkHighConfidence: {},
	PressedLinkSelected: {},
	PressedIgnoreSelected: {},

	PressedLinkSuggested: { recordId: CustomerUnmatchedRecordId },
	PressedCreateAccount: { recordId: CustomerUnmatchedRecordId },
	SelectedRowMenu: { recordId: CustomerUnmatchedRecordId, id: Schema.String },
	PressedLinkTo: { recordId: CustomerUnmatchedRecordId },
	DismissedLinkTo: {},
	ChangedLinkQuery: { payload: TextField.ChangePayload },
	/** Enter in the link search: the first match. */
	SubmittedLinkQuery: { recordId: CustomerUnmatchedRecordId },
	PickedLinkAccount: { recordId: CustomerUnmatchedRecordId, accountId: CustomerAccountId },
	PressedDeleteRule: { ruleId: CustomerIgnoreRuleId },

	SucceededRecordAction: { recordId: CustomerUnmatchedRecordId, action: RecordAction },
	/** Ignored, and its pattern saved as an ignore rule; the server ignored `ignoredRecordIds` with it. */
	SucceededIgnoreWithRule: {
		recordId: CustomerUnmatchedRecordId,
		ignoredRecordIds: Schema.Array(CustomerUnmatchedRecordId),
	},
	FailedRecordAction: {
		recordId: CustomerUnmatchedRecordId,
		action: RecordAction,
		reason: RecordActionFailure,
	},
	/** A bulk link or ignore: every record settled, some may have failed. */
	CompletedBulkAction: {
		action: RecordAction,
		succeeded: Schema.Array(CustomerUnmatchedRecordId),
		failed: Schema.Array(BulkFailure),
	},
	SucceededDeleteRule: { ruleId: CustomerIgnoreRuleId },
	FailedDeleteRule: { ruleId: CustomerIgnoreRuleId, reason: CommonReason },
})
export type UnmatchedMessage = typeof UnmatchedMessage.Type
const M = UnmatchedMessage

// COMMANDS

/** An action's outcome for one record: its answer, or why it failed. */
const resultOf = <A, R>(
	effect: Effect.Effect<A, CommonError | CustomersNotFoundError | CustomersInvalidRequestError, R>,
): Effect.Effect<Result.Result<A, RecordActionFailure>, never, R> =>
	effect.pipe(
		Effect.map((answer): Result.Result<A, RecordActionFailure> => Result.succeed(answer)),
		Effect.catchTags({
			CustomersNotFoundError: () => Effect.succeed(Result.fail<RecordActionFailure>("NotFound")),
			CustomersInvalidRequestError: () => Effect.succeed(Result.fail<RecordActionFailure>("Invalid")),
		}),
		// The rest reads as its common reason; a defect is logged.
		catchCommon((reason) => Result.fail<RecordActionFailure>(reason)),
	)

const rpcCall = <A, E>(call: (rpc: HazelRpc["Service"]) => Effect.Effect<A, E, never>) =>
	Effect.flatMap(Effect.service(HazelRpc), call)

/** A page of open or ignored records; `cursor` null is the first page. */
export class FetchRecords extends Command.Service<FetchRecords>()("hazel/unmatched/FetchRecords", {
	args: {
		organizationId: OrganizationId,
		generation: Schema.Int,
		status: RecordStatus,
		cursor: Schema.NullOr(Schema.String),
	},
	success: UnmatchedMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(modalServices, ({ run }) => ({ organizationId, generation, status, cursor }) => {
			const request = { organizationId, status, limit: PAGE_SIZE }
			return run(
				rpcCall((rpc) =>
					rpc("customers.unmatched.list", cursor === null ? request : { ...request, cursor }),
				),
			).pipe(
				Effect.map((page) =>
					M.SucceededFetchRecords({
						generation,
						status,
						isMore: cursor !== null,
						items: page.items.map(toRecordRow),
						nextCursor: page.nextCursor,
						openCount: page.openCount,
					}),
				),
				// BOUNDARY: a failed page reads as its common reason.
				catchCommon((reason) =>
					M.FailedFetchRecords({ generation, status, isMore: cursor !== null, reason }),
				),
			)
		}),
	)
}

export class FetchIgnoreRules extends Command.Service<FetchIgnoreRules>()(
	"hazel/unmatched/FetchIgnoreRules",
	{
		args: { organizationId: OrganizationId },
		success: UnmatchedMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.map(
			modalServices,
			({ run }) =>
				({ organizationId }) =>
					run(rpcCall((rpc) => rpc("customers.ignoreRules.list", { organizationId }))).pipe(
						Effect.map(({ items }) =>
							M.SucceededFetchIgnoreRules({ rules: items.map(toIgnoreRuleRow) }),
						),
						// BOUNDARY: a failed list reads as its common reason.
						catchCommon((reason) => M.FailedFetchIgnoreRules({ reason })),
					),
		),
	)
}

const recordSettled = (recordId: CustomerUnmatchedRecordId, action: RecordAction) =>
	Result.match({
		onSuccess: () => M.SucceededRecordAction({ recordId, action }),
		onFailure: (reason: RecordActionFailure) => M.FailedRecordAction({ recordId, action, reason }),
	})

export class LinkRecord extends Command.Service<LinkRecord>()("hazel/unmatched/LinkRecord", {
	args: {
		organizationId: OrganizationId,
		recordId: CustomerUnmatchedRecordId,
		accountId: CustomerAccountId,
	},
	success: UnmatchedMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			modalServices,
			({ run }) =>
				({ organizationId, recordId, accountId }) =>
					resultOf(
						run(
							rpcCall((rpc) =>
								rpc("customers.unmatched.link", { organizationId, recordId, accountId }),
							),
						),
					).pipe(Effect.map(recordSettled(recordId, "link"))),
		),
	)
}

export class CreateAccount extends Command.Service<CreateAccount>()("hazel/unmatched/CreateAccount", {
	args: { organizationId: OrganizationId, recordId: CustomerUnmatchedRecordId },
	success: UnmatchedMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			modalServices,
			({ run }) =>
				({ organizationId, recordId }) =>
					resultOf(
						run(
							rpcCall((rpc) =>
								rpc("customers.unmatched.createAccount", { organizationId, recordId }),
							),
						),
					).pipe(Effect.map(recordSettled(recordId, "create"))),
		),
	)
}

const IgnoreRule = Schema.Struct({ field: Customers.IgnoreRuleField, pattern: Schema.String })

/** With `rule`, every future record matching it is ignored too. */
export class IgnoreRecord extends Command.Service<IgnoreRecord>()("hazel/unmatched/IgnoreRecord", {
	args: {
		organizationId: OrganizationId,
		recordId: CustomerUnmatchedRecordId,
		rule: Schema.NullOr(IgnoreRule),
	},
	success: UnmatchedMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			modalServices,
			({ run }) =>
				({ organizationId, recordId, rule }) =>
					resultOf(
						run(
							rpcCall((rpc) =>
								rpc(
									"customers.unmatched.ignore",
									rule === null
										? { organizationId, recordId }
										: { organizationId, recordId, rule },
								),
							),
						),
					).pipe(
						Effect.map(
							Result.match({
								onSuccess: ({ data }) =>
									rule === null
										? M.SucceededRecordAction({ recordId, action: "ignore" })
										: M.SucceededIgnoreWithRule({
												recordId,
												ignoredRecordIds: data.ignoredRecordIds,
											}),
								onFailure: (reason) =>
									M.FailedRecordAction({ recordId, action: "ignore", reason }),
							}),
						),
					),
		),
	)
}

/** There is no bulk RPC: one call per record, a few at a time. */
const BULK_CONCURRENCY = 4

const bulk = <A>(
	action: RecordAction,
	items: ReadonlyArray<A>,
	recordIdOf: (item: A) => CustomerUnmatchedRecordId,
	call: (
		item: A,
	) => Effect.Effect<unknown, CommonError | CustomersNotFoundError | CustomersInvalidRequestError>,
) =>
	Effect.forEach(
		items,
		(item) => Effect.map(resultOf(call(item)), (result) => ({ recordId: recordIdOf(item), result })),
		{ concurrency: BULK_CONCURRENCY },
	).pipe(
		Effect.map((results) =>
			M.CompletedBulkAction({
				action,
				succeeded: results
					.filter(({ result }) => Result.isSuccess(result))
					.map(({ recordId }) => recordId),
				failed: results.flatMap(({ recordId, result }) =>
					Result.isFailure(result) ? [{ recordId, reason: result.failure }] : [],
				),
			}),
		),
	)

export class LinkRecords extends Command.Service<LinkRecords>()("hazel/unmatched/LinkRecords", {
	args: {
		organizationId: OrganizationId,
		links: Schema.Array(
			Schema.Struct({ recordId: CustomerUnmatchedRecordId, accountId: CustomerAccountId }),
		),
	},
	success: UnmatchedMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			modalServices,
			({ run }) =>
				({ organizationId, links }) =>
					bulk(
						"link",
						links,
						(item) => item.recordId,
						({ recordId, accountId }) =>
							run(
								rpcCall((rpc) =>
									rpc("customers.unmatched.link", { organizationId, recordId, accountId }),
								),
							),
					),
		),
	)
}

export class IgnoreRecords extends Command.Service<IgnoreRecords>()("hazel/unmatched/IgnoreRecords", {
	args: { organizationId: OrganizationId, recordIds: Schema.Array(CustomerUnmatchedRecordId) },
	success: UnmatchedMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			modalServices,
			({ run }) =>
				({ organizationId, recordIds }) =>
					bulk(
						"ignore",
						recordIds,
						(recordId) => recordId,
						(recordId) =>
							run(
								rpcCall((rpc) =>
									rpc("customers.unmatched.ignore", { organizationId, recordId }),
								),
							),
					),
		),
	)
}

export class DeleteIgnoreRule extends Command.Service<DeleteIgnoreRule>()(
	"hazel/unmatched/DeleteIgnoreRule",
	{
		args: { organizationId: OrganizationId, ruleId: CustomerIgnoreRuleId },
		success: UnmatchedMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.map(
			modalServices,
			({ run }) =>
				({ organizationId, ruleId }) =>
					run(
						rpcCall((rpc) => rpc("customers.ignoreRule.delete", { organizationId, ruleId })),
					).pipe(
						Effect.as(M.SucceededDeleteRule({ ruleId })),
						// Already gone is what the delete wanted.
						Effect.catchTag("CustomersNotFoundError", () =>
							Effect.succeed(M.SucceededDeleteRule({ ruleId })),
						),
						// BOUNDARY: the rest reads as its common reason.
						catchCommon((reason) => M.FailedDeleteRule({ ruleId, reason })),
					),
		),
	)
}

// UPDATE

const UnmatchedDef = Tessera.component({
	name: "UnmatchedPage",
	props: UnmatchedProps,
	model: UnmatchedModel,
	message: UnmatchedMessage,
})

type H = Parameters<Parameters<typeof UnmatchedDef.make>[0]["view"]>[0]
type Update = Component.Update<UnmatchedModel, UnmatchedMessage, never, UnmatchedProps>
type AnyCommand =
	| ReturnType<typeof LinkRecord.make>
	| ReturnType<typeof CreateAccount.make>
	| ReturnType<typeof IgnoreRecord.make>
/** The Commands the update helpers below run. */
type HelperCommand =
	| AnyCommand
	| ReturnType<typeof FetchRecords.make>
	| ReturnType<typeof FetchIgnoreRules.make>
	| ReturnType<typeof LinkRecords.make>
	| ReturnType<typeof IgnoreRecords.make>
type Step =
	| UnmatchedModel
	| Component.Step<UnmatchedModel, UnmatchedMessage, never, Command.Requirements<HelperCommand>>

const stateOf = (model: UnmatchedModel): UnmatchedState => ({ ...model, search: model.search.text })

/** Only admins and owners may list or resolve records (`customers.unmatched.*` refuse members). */
const adminOrganizationOf = (session: Session): OrganizationId | null =>
	isCustomersAdmin(session) ? (session.organization?.id ?? null) : null

const init = (): UnmatchedModel => ({
	tab: "all",
	search: TextField.empty,
	sort: "confidence",
	open: idle,
	ignored: idle,
	rules: idle,
	openCount: 0,
	generation: 0,
	loadingMore: null,
	accounts: null,
	selected: [],
	inFlight: [],
	resolvedSincePage: 0,
	deletedRules: [],
	linkSearch: null,
})

const fetchAll = ($: Update, organizationId: OrganizationId | null): Step => {
	if (organizationId === null) return $.model
	const generation = $.model.generation + 1
	return $.evolve({
		open: () => loading,
		ignored: () => loading,
		rules: () => loading,
		generation: () => generation,
		loadingMore: () => null,
		resolvedSincePage: () => 0,
	})
		.run(FetchRecords.make({ organizationId, generation, status: "open", cursor: null }))
		.run(FetchRecords.make({ organizationId, generation, status: "ignored", cursor: null }))
		.run(FetchIgnoreRules.make({ organizationId }))
}

const listOf = (model: UnmatchedModel, status: RecordStatus): Records =>
	status === "open" ? model.open : model.ignored

const withList = (model: UnmatchedModel, status: RecordStatus, list: Records): UnmatchedModel =>
	status === "open" ? { ...model, open: list } : { ...model, ignored: list }

const mapItems = (
	records: Records,
	f: (items: ReadonlyArray<RecordRow>) => ReadonlyArray<RecordRow>,
): Records =>
	records._tag === "Loaded"
		? { ...records, data: { ...records.data, items: f(records.data.items) } }
		: records

const dataOf = (records: Records): RecordList | undefined =>
	records._tag === "Loaded" ? records.data : undefined

/** A page from the server, less what is resolved here meanwhile; "Load more" appends new rows only. */
const receivedPage = (
	model: UnmatchedModel,
	status: RecordStatus,
	page: Readonly<{ isMore: boolean; items: ReadonlyArray<RecordRow>; nextCursor: string | null }>,
): Records => {
	const loaded = page.isMore ? dataOf(listOf(model, status)) : undefined
	const skipped = new Set([
		...(status === "open" ? model.inFlight.map((record) => record.id) : []),
		...(loaded?.items ?? []).map((record) => record.id),
	])
	return {
		_tag: "Loaded",
		data: {
			items: [...(loaded?.items ?? []), ...page.items.filter((record) => !skipped.has(record.id))],
			nextCursor: page.nextCursor,
		},
	}
}

/**
 * An answer the page still waits for: asked in this generation, and, for "Load more", while that
 * list's "Load more" runs (a first page only while the list loads).
 */
const isCurrentFetch = (
	model: UnmatchedModel,
	fetch: Readonly<{ generation: number; status: RecordStatus; isMore: boolean }>,
): boolean =>
	fetch.generation === model.generation &&
	(fetch.isMore
		? model.loadingMore === fetch.status && listOf(model, fetch.status)._tag === "Loaded"
		: listOf(model, fetch.status)._tag === "Loading")

const loadMore = ($: Update, status: RecordStatus): Step => {
	const { model } = $
	const organizationId = adminOrganizationOf($.props.session)
	const cursor = dataOf(listOf(model, status))?.nextCursor ?? null
	if (organizationId === null || cursor === null || model.loadingMore !== null) return model
	// An ignored record joins the ignored list at the top: its next page repeats rows, which
	// `receivedPage` skips. A resolved open record leaves: the open page starts that many earlier,
	// counting the ones in flight (the server may have resolved them already). Starting too early
	// only repeats rows; too late would skip some.
	const shift = status === "open" ? model.resolvedSincePage + model.inFlight.length : 0
	return $.evolve({
		loadingMore: () => status,
		resolvedSincePage: (count) => (status === "open" ? 0 : count),
	}).run(
		FetchRecords.make({
			organizationId,
			generation: model.generation,
			status,
			cursor: String(Math.max(0, Number(cursor) - shift)),
		}),
	)
}

/** Takes a record off the open list at once (an ignored one moves to the ignored list). */
const takeOff = (model: UnmatchedModel, record: RecordRow, action: RecordAction): UnmatchedModel => ({
	...model,
	open: mapItems(model.open, (items) => items.filter((row) => row.id !== record.id)),
	ignored: action === "ignore" ? mapItems(model.ignored, (items) => [record, ...items]) : model.ignored,
	openCount: Math.max(0, model.openCount - 1),
	selected: model.selected.filter((id) => id !== record.id),
	inFlight: [...model.inFlight, record],
})

/** The action failed: the record is open again. */
const putBack = (
	model: UnmatchedModel,
	recordId: CustomerUnmatchedRecordId,
	action: RecordAction,
): UnmatchedModel => {
	const record = model.inFlight.find((row) => row.id === recordId)
	if (record === undefined) return model
	return {
		...model,
		open: mapItems(model.open, (items) => [...items, record]),
		ignored:
			action === "ignore"
				? mapItems(model.ignored, (items) => items.filter((row) => row.id !== recordId))
				: model.ignored,
		openCount: model.openCount + 1,
		inFlight: model.inFlight.filter((row) => row.id !== recordId),
	}
}

/** The server resolved them: no longer in flight, and no longer open there either. */
const settled = (
	model: UnmatchedModel,
	recordIds: ReadonlyArray<CustomerUnmatchedRecordId>,
): UnmatchedModel => ({
	...model,
	inFlight: model.inFlight.filter((row) => !recordIds.includes(row.id)),
	resolvedSincePage: model.resolvedSincePage + recordIds.length,
})

/** Runs an action on one open record: off the list now, the Command confirms or puts it back. */
const act = (
	$: Update,
	recordId: CustomerUnmatchedRecordId,
	action: RecordAction,
	toCommand: (organizationId: OrganizationId, record: RecordRow) => AnyCommand | undefined,
): Step => {
	const organizationId = adminOrganizationOf($.props.session)
	const record = recordById($.model, recordId)
	const command =
		organizationId === null || record === undefined ? undefined : toCommand(organizationId, record)
	if (record === undefined || command === undefined) return $.model
	const next = takeOff($.model, record, action)
	return $.set({
		...next,
		linkSearch: next.linkSearch?.recordId === recordId ? null : next.linkSearch,
	}).run(command)
}

const link = ($: Update, recordId: CustomerUnmatchedRecordId, accountId: CustomerAccountId | null): Step =>
	act($, recordId, "link", (organizationId) =>
		accountId === null ? undefined : LinkRecord.make({ organizationId, recordId, accountId }),
	)

const createAccount = ($: Update, recordId: CustomerUnmatchedRecordId): Step =>
	act($, recordId, "create", (organizationId, record) =>
		record.entityType === "account" ? CreateAccount.make({ organizationId, recordId }) : undefined,
	)

/**
 * `key`: Ignore this record, or all matching one of its patterns (`ignorePatternsOf`): the rule is
 * saved with this record and the server ignores the open records it covers, so those leave the
 * list when it answers (`SucceededIgnoreWithRule`), not one call each.
 */
const ignore = ($: Update, recordId: CustomerUnmatchedRecordId, key: string): Step =>
	act($, recordId, "ignore", (organizationId, record) => {
		if (key === IGNORE_KEY) return IgnoreRecord.make({ organizationId, recordId, rule: null })
		const pattern = ignorePatternsOf(record).find((option) => option.key === key)
		return pattern === undefined
			? undefined
			: IgnoreRecord.make({
					organizationId,
					recordId,
					rule: { field: pattern.field, pattern: pattern.pattern },
				})
	})

/** Links each record to its suggestion in one Command (no bulk RPC: one call per record). */
const linkAll = ($: Update, records: ReadonlyArray<RecordRow>): Step => {
	const organizationId = adminOrganizationOf($.props.session)
	const links = records.flatMap((record) =>
		record.suggestedAccountId === null
			? []
			: [{ recordId: record.id, accountId: record.suggestedAccountId }],
	)
	if (organizationId === null || links.length === 0) return $.model
	const suggested = records.filter((record) => record.suggestedAccountId !== null)
	return $.set(suggested.reduce((next, record) => takeOff(next, record, "link"), $.model)).run(
		LinkRecords.make({ organizationId, links }),
	)
}

const ignoreAll = ($: Update, records: ReadonlyArray<RecordRow>): Step => {
	const organizationId = adminOrganizationOf($.props.session)
	if (organizationId === null || records.length === 0) return $.model
	return $.set(records.reduce((next, record) => takeOff(next, record, "ignore"), $.model)).run(
		IgnoreRecords.make({ organizationId, recordIds: records.map((record) => record.id) }),
	)
}

const selectedRecords = (model: UnmatchedModel): ReadonlyArray<RecordRow> =>
	openRecords(model).filter((record) => model.selected.includes(record.id))

/** A new search keeps only the selected records it still shows (bulk actions act on what shows). */
const searched = (model: UnmatchedModel, search: TextField.State): UnmatchedModel => {
	const next = { ...model, search }
	const visible = new Set(visibleRecords(stateOf(next)).map((record) => record.id))
	return { ...next, selected: next.selected.filter((id) => visible.has(id)) }
}

const VERB = { link: "link", create: "create an account from", ignore: "ignore" } as const satisfies Record<
	RecordAction,
	string
>
const DONE = { link: "Linked", create: "Created accounts from", ignore: "Ignored" } as const satisfies Record<
	RecordAction,
	string
>

const recordsLabel = (count: number) => `${count} record${count === 1 ? "" : "s"}`

const isTab = Schema.is(Tab)
const isSort = Schema.is(Sort)

export const UnmatchedPageNoDeps = UnmatchedDef.make({
	init,
	update: {
		// The organization or the membership arrived (or changed): load once there is something to load.
		RequestedLoad: ($, { organizationId, isAdmin }) =>
			$.model.open._tag === "Idle" && isAdmin ? fetchAll($, organizationId) : $.model,
		UpdatedAccounts: ($, { accounts }) => $.evolve({ accounts }),

		SucceededFetchRecords: ($, { generation, status, isMore, items, nextCursor, openCount }) =>
			isCurrentFetch($.model, { generation, status, isMore })
				? $.set({
						...withList(
							$.model,
							status,
							receivedPage($.model, status, { isMore, items, nextCursor }),
						),
						openCount: Math.max(0, openCount - $.model.inFlight.length),
						loadingMore: isMore ? null : $.model.loadingMore,
					})
				: $.model,
		FailedFetchRecords: ($, { generation, status, isMore, reason }) =>
			!isCurrentFetch($.model, { generation, status, isMore })
				? $.model
				: isMore
					? $.evolve({ loadingMore: () => null }).run(
							ShowToast.make({ toast: errorToast(toFailureMessage(reason)) }),
						)
					: $.set(withList($.model, status, { _tag: "Failed", reason })),
		SucceededFetchIgnoreRules: ($, { rules }) =>
			$.evolve({ rules: () => ({ _tag: "Loaded", data: rules }) }),
		FailedFetchIgnoreRules: ($, { reason }) => $.evolve({ rules: () => ({ _tag: "Failed", reason }) }),
		PressedRetry: ($) => fetchAll($, adminOrganizationOf($.props.session)),
		PressedLoadMore: ($, { status }) => loadMore($, status),
		PressedDataSources: ($) =>
			$.props.session.orgSlug === null
				? $.model
				: $.run(
						Navigate.make({
							href: `/${$.props.session.orgSlug}/customers/settings/sources`,
							replace: false,
						}),
					),

		PickedTab: ($, { id }) => (isTab(id) ? $.evolve({ tab: () => id, selected: () => [] }) : $.model),
		ChangedSearch: ($, { payload }) =>
			$.set(searched($.model, TextField.changed($.model.search, payload))),
		PressedClearSearch: ($) => $.set(searched($.model, TextField.set($.model.search, ""))),
		SelectedSort: ($, { id }) => (isSort(id) ? $.evolve({ sort: () => id }) : $.model),

		ToggledRecord: ($, { recordId, isSelected }) =>
			$.evolve({
				selected: (ids) =>
					isSelected
						? [...ids.filter((id) => id !== recordId), recordId]
						: ids.filter((id) => id !== recordId),
			}),
		ToggledAllRecords: ($, { isSelected }) =>
			$.evolve({
				selected: () =>
					isSelected ? visibleRecords(stateOf($.model)).map((record) => record.id) : [],
			}),
		ClearedSelection: ($) => $.evolve({ selected: () => [] }),
		PressedLinkHighConfidence: ($) => linkAll($, highConfidenceRecords($.model)),
		PressedLinkSelected: ($) => linkAll($, selectedRecords($.model)),
		PressedIgnoreSelected: ($) => ignoreAll($, selectedRecords($.model)),

		PressedLinkSuggested: ($, { recordId }) =>
			link($, recordId, recordById($.model, recordId)?.suggestedAccountId ?? null),
		PressedCreateAccount: ($, { recordId }) => createAccount($, recordId),
		SelectedRowMenu: ($, { recordId, id }) =>
			id === CREATE_KEY ? createAccount($, recordId) : ignore($, recordId, id),
		PressedLinkTo: ($, { recordId }) =>
			$.evolve({
				linkSearch: (search) =>
					search?.recordId === recordId ? null : { recordId, query: TextField.empty },
			}),
		DismissedLinkTo: ($) => $.evolve({ linkSearch: () => null }),
		ChangedLinkQuery: ($, { payload }) =>
			$.evolve({
				linkSearch: (search) =>
					search === null ? null : { ...search, query: TextField.changed(search.query, payload) },
			}),
		SubmittedLinkQuery: ($, { recordId }) => {
			const record = recordById($.model, recordId)
			const first =
				record === undefined
					? undefined
					: linkCandidates(
							$.model.accounts ?? [],
							$.model.linkSearch?.query.text ?? "",
							record.suggestedAccountId,
						).matches[0]
			return first === undefined ? $.model : link($, recordId, first.id)
		},
		PickedLinkAccount: ($, { recordId, accountId }) => link($, recordId, accountId),
		PressedDeleteRule: ($, { ruleId }) => {
			const organizationId = adminOrganizationOf($.props.session)
			const rules = $.model.rules
			const rule = rules._tag === "Loaded" ? rules.data.find((row) => row.id === ruleId) : undefined
			if (organizationId === null || rule === undefined || rules._tag !== "Loaded") return $.model
			return $.evolve({
				rules: () => ({
					_tag: "Loaded" as const,
					data: rules.data.filter((row) => row.id !== ruleId),
				}),
				deletedRules: (rows) => [...rows, rule],
			}).run(DeleteIgnoreRule.make({ organizationId, ruleId }))
		},

		SucceededRecordAction: ($, { recordId }) => $.set(settled($.model, [recordId])),
		SucceededIgnoreWithRule: ($, { recordId, ignoredRecordIds }) => {
			const organizationId = adminOrganizationOf($.props.session)
			// Exactly what the server ignored: the open records it found the rule covers.
			const covered = openRecords($.model).filter(
				(record) => record.id !== recordId && ignoredRecordIds.includes(record.id),
			)
			const swept = covered.reduce((next, record) => takeOff(next, record, "ignore"), $.model)
			const next = $.set(settled(swept, [recordId, ...covered.map((record) => record.id)]))
			// The new rule shows in the rules list.
			return organizationId === null ? next : next.run(FetchIgnoreRules.make({ organizationId }))
		},
		FailedRecordAction: ($, { recordId, action, reason }) => {
			const label = $.model.inFlight.find((row) => row.id === recordId)?.label ?? "the record"
			const title = `Couldn't ${VERB[action]} ${label}`
			return $.set(putBack($.model, recordId, action)).run(
				ShowToast.make({
					toast: errorToast(
						toFailureMessage(reason, {
							NotFound: { title, description: "The record or the account no longer exists." },
							Invalid: {
								title,
								description:
									"The account was deleted, or the record was resolved in the meantime.",
							},
						}),
					),
				}),
			)
		},
		CompletedBulkAction: ($, { action, succeeded, failed }) => {
			const next = failed.reduce(
				(current, failure) => putBack(current, failure.recordId, action),
				settled($.model, succeeded),
			)
			const total = succeeded.length + failed.length
			return $.set(next).run(
				ShowToast.make({
					toast:
						failed.length === 0
							? successToast(`${DONE[action]} ${recordsLabel(total)}`)
							: errorToast({
									title: `Couldn't ${VERB[action]} ${failed.length} of ${recordsLabel(total)}`,
									description: "They're back in the list. Try them one at a time.",
								}),
				}),
			)
		},
		SucceededDeleteRule: ($, { ruleId }) =>
			$.evolve({ deletedRules: (rows) => rows.filter((row) => row.id !== ruleId) }),
		FailedDeleteRule: ($, { ruleId, reason }) => {
			const rule = $.model.deletedRules.find((row) => row.id === ruleId)
			const rules = $.model.rules
			return $.evolve({
				rules: () =>
					rule === undefined || rules._tag !== "Loaded"
						? rules
						: { _tag: "Loaded" as const, data: [...rules.data, rule] },
				deletedRules: (rows) => rows.filter((row) => row.id !== ruleId),
			}).run(ShowToast.make({ toast: errorToast(toFailureMessage(reason)) }))
		},
	},
	subscriptions: ({ props }) => {
		const organizationId = props.session.organization?.id ?? null
		const isAdmin = isCustomersAdmin(props.session)
		return [
			Subscription.make("load", [organizationId, isAdmin], ([org, admin]) =>
				Stream.make(M.RequestedLoad({ organizationId: org, isAdmin: admin })),
			),
			// Live accounts: the suggestions' names and logos, and what "Link to…" searches.
			Subscription.make("accounts", [organizationId], ([org]) =>
				org === null
					? Stream.empty
					: withData((data) =>
							makeCustomerQueries(data).accountsStream(org, (accounts) =>
								M.UpdatedAccounts({ accounts }),
							),
						),
			),
		]
	},
	view: (h, model) => view(h, model),
})

// VIEW

const FIELD_LABEL = {
	email: "Email",
	domain: "Domain",
	name: "Name",
	external_id: "Source id",
} as const satisfies Record<Customers.IgnoreRuleField, string>

const VALUE_SUFFIX = {
	account: "MRR",
	contact: "",
	subscription: "MRR",
	invoice: "due",
} as const satisfies Record<Customers.UnmatchedEntityType, string>

const CONFIDENCE_LABEL = { high: "High", medium: "Medium", low: "Low" } as const satisfies Record<
	Confidence,
	string
>
const CONFIDENCE_TONE = { high: "success", medium: "warning", low: "neutral" } as const satisfies Record<
	Confidence,
	BadgeTone
>

/** "1,200 accounts": the count as `formatCount` prints it, and its noun. */
const counted = (count: number, noun: string) => plural(count, noun, { format: formatCount })

const subtitleOf = (model: UnmatchedModel): string =>
	model.open._tag === "Loaded"
		? model.openCount === 0
			? "Every source record is linked to an account."
			: `${counted(model.openCount, "source record")} couldn't be linked to an account. Each link is saved and reused on every future sync.`
		: "Source records no account claims. Each link is saved and reused on every future sync."

const header = (h: H, model: UnmatchedModel) => {
	const high = highConfidenceRecords(model).length
	return pageHeader(h, {
		title: "Unmatched records",
		subtitle: subtitleOf(model),
		crumbs: [{ label: "Data sources", press: M.PressedDataSources() }, { label: "Unmatched records" }],
		actions:
			isCustomersAdmin(h.props.session) && high > 0
				? [
						h.button
							.label(`Link ${formatCount(high)} high-confidence`)
							.icon("check")
							.size("small")
							.on("press", M.PressedLinkHighConfidence()),
					]
				: [],
	})
}

const searchAndSort = (h: H, model: UnmatchedModel) => [
	searchBox(h, {
		value: model.search,
		placeholder: "Search records…",
		onChange: (payload) => M.ChangedSearch({ payload }),
	}),
	h.menu
		.label("Sort")
		.entries(sortEntries(model.sort))
		.trigger(sortTrigger(h, { label: SORT_LABEL[model.sort] }))
		.on("select", ({ id }) => M.SelectedSort({ id })),
]

// HAZEL-GAP(pk10-controls-phone-row): today a phone moves search and sort to a row of their own under the tabs.
const controls = (h: H, model: UnmatchedModel) =>
	viewTabs(h, {
		tabs: [
			{ key: "all", label: "All", count: model.openCount },
			...sourceTabs(model).map(({ provider, count }) => ({
				key: provider,
				label: providerOf(provider).name,
				count,
			})),
			{ key: "ignored", label: "Ignored", count: itemsOf(model.ignored).length },
		],
		selected: model.tab,
		onSelect: (tab) => M.PickedTab({ id: tab }),
		trailing: h.stack
			.axis("horizontal")
			.density("compact")
			.align("center")
			.children(...searchAndSort(h, model)),
	})

/** Shown while rows are checked: link the suggested ones, or ignore them all. */
const bulkBar = (h: H, model: UnmatchedModel) => {
	const selected = selectedRecords(model)
	const suggested = selected.filter((record) => record.suggestedAccountId !== null).length
	return h.actionBar
		.key("bulk")
		.open(selected.length > 0)
		.label(`${formatCount(selected.length)} selected`)
		.actions(
			h.button
				.label(`Link ${formatCount(suggested)} suggested`)
				.icon("check")
				.variant("outline")
				.size("xsmall")
				.disabled(suggested === 0)
				.on("press", M.PressedLinkSelected()),
			h.button.label("Ignore").variant("outline").size("xsmall").on("press", M.PressedIgnoreSelected()),
		)
		.on("dismiss", M.ClearedSelection())
}

// CELLS

const sourceCell = (h: H, record: RecordRow) => {
	const details = [...new Set([record.externalId, record.email, record.domain])].filter(
		(value): value is string => value !== null && value !== record.label,
	)
	return h.stack
		.axis("horizontal")
		.density("compact")
		.align("center")
		.children(
			sourceMark(h, record.provider),
			h.stack.density("tight").children(
				h.text.strong().truncate().children(record.label),
				details.length === 0
					? null
					: // HAZEL-GAP(pk10-mono-caption): today the ids are a 12px monospace line; `code` draws at body size.
						h.text.role("caption").tone("muted").truncate().children(details.join(" · ")),
			),
		)
}

const valueCell = (h: H, record: RecordRow) => {
	const line = (value: string, unit: string, detail: string | null) =>
		h.stack
			.density("tight")
			.align("end")
			.children(
				h.stack
					.axis("horizontal")
					.density("tight")
					.align("center")
					.children(
						h.text.numeric().children(value),
						unit === "" ? null : h.text.role("caption").tone("muted").children(unit),
					),
				detail === null ? null : h.text.role("caption").tone("muted").children(detail),
			)
	if (record.valueMinor !== null)
		return line(
			formatMoney(record.valueMinor, record.currency ?? undefined),
			VALUE_SUFFIX[record.entityType],
			null,
		)
	if (record.eventCount30d !== null) return line(formatCount(record.eventCount30d), "events", "30d")
	return h.text.tone("muted").children("—")
}

const suggestionCell = (h: H, record: RecordRow, account: AccountRow | undefined) => {
	const confidence = confidenceOf(record)
	const reason = h.text.role("caption").tone("muted").clamp().children(record.reason)
	if (confidence === null || account === undefined)
		return h.stack.density("tight").children(h.text.tone("muted").children("No suggestion"), reason)
	return h.stack
		.axis("horizontal")
		.density("compact")
		.align("start")
		.children(
			companyLogo(h, { name: account.name, logoUrl: account.logoUrl, size: "xs" }),
			h.stack.density("tight").children(
				h.stack
					.axis("horizontal")
					.density("compact")
					.align("center")
					.children(
						h.text.strong().truncate().children(account.name),
						h.badge
							.tone(CONFIDENCE_TONE[confidence])
							.size("small")
							.pill()
							.label(
								record.confidence === null
									? CONFIDENCE_LABEL[confidence]
									: `${CONFIDENCE_LABEL[confidence]} · ${Math.round(record.confidence * 100)}%`,
							),
					),
				reason,
			),
		)
}

// LINK TO…

const linkTo = (h: H, model: UnmatchedModel, record: RecordRow) => {
	const search = model.linkSearch?.recordId === record.id ? model.linkSearch : null
	const query = search?.query ?? TextField.empty
	const { matches, total } = linkCandidates(model.accounts ?? [], query.text, record.suggestedAccountId)
	return h.popover
		.key(`link-${record.id}`)
		.open(search !== null)
		.anchor(
			h.button
				.label("Link to…")
				.trailingIcon("chevron-down")
				.variant("outline")
				.size("xsmall")
				.on("press", M.PressedLinkTo({ recordId: record.id })),
		)
		.on("dismiss", M.DismissedLinkTo())
		.children(
			search === null
				? null
				: h.stack.density("tight").children(
						h.stack
							.axis("horizontal")
							.density("compact")
							.align("center")
							.children(
								h.searchField
									.placeholder("Search accounts…")
									.value(query)
									.on("change", (payload) => M.ChangedLinkQuery({ payload }))
									.on("submit", () => M.SubmittedLinkQuery({ recordId: record.id })),
								h.text
									.role("caption")
									.tone("muted")
									.numeric()
									.children(
										`${formatCount(Math.min(matches.length, total))} of ${formatCount(model.accounts?.length ?? 0)}`,
									),
							),
						...(matches.length === 0
							? [h.text.role("label").tone("muted").children("No accounts match")]
							: matches.map((account, index) =>
									h.item
										.key(account.id)
										.title(account.name)
										.subtitle(account.domain ?? undefined)
										.shortcut(index === 0 ? "Enter" : undefined)
										.leading(
											companyLogo(h, {
												name: account.name,
												logoUrl: account.logoUrl,
												size: "xs",
											}),
										)
										.on(
											"press",
											M.PickedLinkAccount({
												recordId: record.id,
												accountId: account.id,
											}),
										),
								)),
						record.entityType === "account"
							? h.item
									.key("create")
									.title(`Create account “${record.label}”`)
									.leading(h.icon.name("plus"))
									.on("press", M.PressedCreateAccount({ recordId: record.id }))
							: null,
					),
		)
}

const rowActions = (h: H, model: UnmatchedModel, record: RecordRow) =>
	h.stack
		.axis("horizontal")
		.density("tight")
		.align("center")
		.children(
			h.spacer,
			record.suggestedAccountId !== null
				? h.button
						.label("Link")
						.icon("check")
						.variant("outline")
						.size("xsmall")
						.on("press", M.PressedLinkSuggested({ recordId: record.id }))
				: record.entityType === "account"
					? h.button
							.label("Create")
							.icon("plus")
							.variant("outline")
							.size("xsmall")
							.on("press", M.PressedCreateAccount({ recordId: record.id }))
					: null,
			linkTo(h, model, record),
			h.menu
				.label("More actions")
				.entries(rowMenuEntries(record))
				.trigger(
					h.button.label("More actions").icon("dots").variant("ghost").size("xsmall").iconOnly(),
				)
				.on("select", ({ id }) => M.SelectedRowMenu({ recordId: record.id, id })),
		)

// TABLE

/** One total per currency, never summed across them: `$1,840 + €200`. */
const moneyTotal = (records: RecordGroup["records"]): string | null => {
	const totals = new Map<string | null, number>()
	for (const record of records)
		if (record.valueMinor !== null)
			totals.set(record.currency, (totals.get(record.currency) ?? 0) + record.valueMinor)
	return totals.size === 0
		? null
		: [...totals].map(([currency, minor]) => formatMoney(minor, currency ?? undefined)).join(" + ")
}

/** `<Source> customers · 5 · $1,840 MRR`, `<Source> groups · 9 · 6,951 events · 30d`. */
export const groupSummary = (group: RecordGroup): string => {
	const money = moneyTotal(group.records)
	const events = group.records.reduce((sum, record) => sum + (record.eventCount30d ?? 0), 0)
	const value =
		money !== null
			? [`${money} ${VALUE_SUFFIX[group.entityType]}`.trim()]
			: events > 0
				? [`${formatCount(events)} events · 30d`]
				: []
	return [
		`${providerOf(group.provider).name} ${nounOf(group.provider, group.entityType)}`,
		formatCount(group.records.length),
		...value,
	].join(" · ")
}

/**
 * HAZEL-GAP(pk10-container-folds): today Value folds first, then the suggestion, by the card's own
 * width; here both are `optional` and drop on the compact size class.
 */
const COLUMNS = (isAdmin: boolean): ReadonlyArray<Content.TableColumn> => [
	{ key: "record", label: "Source record", width: "fill" },
	{ key: "value", label: "Value", align: "end", width: "regular", optional: true },
	{ key: "suggestion", label: "Suggested account", width: "wide", optional: true },
	...(isAdmin ? [{ key: "actions", label: "", width: "auto" as const }] : []),
]

const recordsTable = (
	h: H,
	model: UnmatchedModel,
	groups: ReadonlyArray<RecordGroup>,
	options: Readonly<{ label: string; isAdmin: boolean }>,
) => {
	const accountsById = new Map((model.accounts ?? []).map((account) => [account.id as string, account]))
	const cell = (column: string, ...content: ReadonlyArray<Tessera.NoTextInput<UnmatchedMessage> | null>) =>
		h.tableCell.column(column).children(...content)
	const table = h.table
		.label(options.label)
		.columns(COLUMNS(options.isAdmin))
		.selectable(options.isAdmin)
		.on("selectAll", ({ selected }) => M.ToggledAllRecords({ isSelected: selected }))
	return table.children(
		...groups.flatMap((group) => [
			h.tableRow.key(`${group.provider}-${group.entityType}`).groupHeader().title(groupSummary(group)),
			...group.records.map((record) =>
				h.tableRow
					.key(record.id)
					.title(record.label)
					.selected(model.selected.includes(record.id))
					.on("select", ({ selected }) =>
						M.ToggledRecord({ recordId: record.id, isSelected: selected }),
					)
					.children(
						cell("record", sourceCell(h, record)),
						cell("value", valueCell(h, record)),
						cell(
							"suggestion",
							suggestionCell(h, record, accountsById.get(record.suggestedAccountId ?? "")),
						),
						options.isAdmin ? cell("actions", rowActions(h, model, record)) : null,
					),
			),
		]),
	)
}

// STATES

const failure = (h: H, reason: CommonReason) => {
	const copy = toFailureMessage(reason)
	return h.frame
		.key("failed")
		.children(
			h.emptyState
				.title(copy.title)
				.description(copy.description)
				.action(
					h.button
						.label("Try again")
						.icon("refresh")
						.variant("outline")
						.size("small")
						.on("press", M.PressedRetry()),
				),
		)
}

const framedEmpty = (h: H, key: string, title: string, description: string, icon?: "check" | "lock") =>
	h.frame.key(key).children(h.emptyState.icon(icon).title(title).description(description))

const loadingTable = (h: H) => h.frame.key("loading").children(h.table.label("Loading records").loading())

/** The list's states: loading, failed, or its rows. */
const listState = (h: H, records: Records, ready: (list: RecordList) => ReadonlyArray<unknown>) =>
	Match.value(records).pipe(
		Match.tag("Loaded", ({ data }) => ready(data)),
		Match.tag("Failed", ({ reason }) => [failure(h, reason)]),
		Match.orElse(() => [loadingTable(h)]),
	)

const loadMoreRow = (h: H, model: UnmatchedModel, status: RecordStatus, list: RecordList) =>
	list.nextCursor === null
		? null
		: h.stack.axis("horizontal").children(
				h.spacer,
				h.button
					.label("Load more")
					.variant("ghost")
					.size("xsmall")
					.loading(model.loadingMore === status)
					.on("press", M.PressedLoadMore({ status })),
				h.spacer,
			)

const noMatches = (h: H) =>
	noResultsState(h, {
		title: "No records match",
		description: "Search by name, email, domain or source id.",
		onClear: M.PressedClearSearch(),
		clearLabel: "Clear search",
	})

const openTab = (h: H, model: UnmatchedModel, isAdmin: boolean) =>
	listState(h, model.open, (list) => {
		const records = visibleRecords(stateOf(model))
		if (list.items.length === 0 && list.nextCursor === null)
			return [
				framedEmpty(
					h,
					"all-linked",
					"All records are linked",
					"Every record from your sources belongs to an account. New ones show up here after a sync.",
					"check",
				),
			]
		if (records.length === 0)
			return [
				model.search.text === ""
					? framedEmpty(
							h,
							"source-done",
							"Nothing left in this source",
							"Every record from this source is linked or ignored.",
							"check",
						)
					: noMatches(h),
			]
		const ignored = itemsOf(model.ignored).length
		return [
			h.frame
				.key("open")
				.surface("flush")
				.footer(
					ignored === 0
						? null
						: h.stack
								.axis("horizontal")
								.align("center")
								.density("cozy")
								.children(
									h.text
										.role("caption")
										.tone("muted")
										.children(
											`${counted(ignored, "ignored record")} ${ignored === 1 ? "is" : "are"} hidden. Ignored records never create accounts and don't count toward coverage.`,
										),
									h.spacer,
									h.button
										.label("Show ignored")
										.variant("ghost")
										.size("xsmall")
										.on("press", M.PickedTab({ id: "ignored" })),
								),
				)
				.children(
					recordsTable(h, model, groupsOf(records), { label: "Unmatched records", isAdmin }),
					loadMoreRow(h, model, "open", list),
				),
		]
	})

const ruleRow = (h: H, rule: IgnoreRuleRow, isAdmin: boolean) =>
	h.item
		.key(rule.id)
		.title(`${FIELD_LABEL[rule.field]} matches ${rule.pattern}`)
		.subtitle(
			rule.provider === null
				? `All sources · ${rule.entityType}s`
				: `${providerOf(rule.provider).name} ${nounOf(rule.provider, rule.entityType)}`,
		)
		.trailing(
			isAdmin
				? h.button
						.label(`Delete the rule ${FIELD_LABEL[rule.field]} matches ${rule.pattern}`)
						.icon("trash")
						.variant("ghost")
						.size("xsmall")
						.iconOnly()
						.on("press", M.PressedDeleteRule({ ruleId: rule.id }))
				: null,
		)

const rulesSection = (h: H, model: UnmatchedModel, isAdmin: boolean) =>
	h.frame.key("rules").children(
		h.stack
			.density("tight")
			.children(
				h.heading.level("2").children("Ignore rules"),
				h.text
					.role("caption")
					.tone("muted")
					.children(
						"Every future record matching a rule is ignored on sync. Patterns use * as a wildcard.",
					),
			),
		Match.value(model.rules).pipe(
			Match.tag("Loaded", ({ data }) =>
				data.length === 0
					? h.text
							.role("label")
							.tone("muted")
							.children("No rules yet. A record's ⋯ menu ignores every record like it.")
					: h.stack.density("tight").children(...data.map((rule) => ruleRow(h, rule, isAdmin))),
			),
			Match.tag("Failed", () =>
				h.text.role("label").tone("muted").children("Couldn't load the rules."),
			),
			Match.orElse(() => h.progress.appearance("spinner").label("Loading…")),
		),
	)

const ignoredTab = (h: H, model: UnmatchedModel, isAdmin: boolean) => [
	...listState(h, model.ignored, (list) => {
		const records = visibleRecords(stateOf(model))
		if (records.length === 0)
			return [
				list.items.length === 0
					? framedEmpty(
							h,
							"none-ignored",
							"Nothing ignored",
							"Records you ignore show up here and are skipped on every sync.",
						)
					: noMatches(h),
			]
		return [
			h.frame
				.key("ignored")
				.surface("flush")
				.children(
					recordsTable(h, model, groupsOf(records), { label: "Ignored records", isAdmin: false }),
					loadMoreRow(h, model, "ignored", list),
				),
		]
	}),
	rulesSection(h, model, isAdmin),
]

const view = (h: H, model: UnmatchedModel) => {
	const isAdmin = isCustomersAdmin(h.props.session)
	if (!isAdmin && model.open._tag === "Idle")
		return settingsColumn(h, "customers-unmatched", [
			header(h, model),
			framedEmpty(
				h,
				"admins-only",
				"Only admins and owners resolve unmatched records",
				"Ask an admin to link or ignore the records your sources couldn't match.",
				"lock",
			),
		])
	return settingsColumn(h, "customers-unmatched", [
		header(h, model),
		isAdmin ? null : readOnlyNotice(h, "unmatched records"),
		controls(h, model),
		isAdmin && model.tab !== "ignored" ? bulkBar(h, model) : null,
		...(model.tab === "ignored" ? ignoredTab(h, model, isAdmin) : openTab(h, model, isAdmin)),
	])
}

/** The page with its Commands; the host provides `ClientData`, `HazelRpc`. */
export const UnmatchedPage = UnmatchedPageNoDeps.pipe(
	Component.provide(
		Layer.mergeAll(
			FetchRecords.layer,
			FetchIgnoreRules.layer,
			LinkRecord.layer,
			CreateAccount.layer,
			IgnoreRecord.layer,
			LinkRecords.layer,
			IgnoreRecords.layer,
			DeleteIgnoreRule.layer,
		),
	),
)
