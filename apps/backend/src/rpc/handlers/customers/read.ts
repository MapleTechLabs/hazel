/** The customers reads (`CustomerReadRpcs`): any member. */
import { Database, SQLite, schema } from "@hazel/db"
import { InternalServerError } from "@hazel/domain"
import { CustomerReadRpcs } from "@hazel/domain/rpc"
import { Clock, Effect, Option } from "effect"
import { requireAdmin, requireMember, requireOwnOrganization } from "../../../worker/objects/customers/access"
import { openSuggestions, refreshSuggestions } from "../../../worker/objects/customers/channel-suggestions"
import { ruleDryRun } from "../../../worker/objects/customers/dry-run"
import {
	accountDetail,
	accountSeries,
	contactsPage,
	overview,
	pageOf,
	pageResult,
	sparklines,
} from "../../../worker/objects/customers/read"
import { CLOSED_SIGNAL_WINDOW_DAYS } from "../../../worker/objects/sources/customers-source"
import { remap, currentTime, notFound, requireAccount, checkChannel } from "./shared"

/**
 * Text matched as itself inside a `LIKE` pattern: effect-orm adds `ESCAPE '\'` on SQLite, so an
 * escaped `%`, `_` or `\` is literal (a raw `LIKE` must say `ESCAPE '\'` itself).
 */
const likeLiteral = (text: string) => text.replace(/[\\%_]/g, "\\$&")

export const CustomerReadRpcLive = CustomerReadRpcs.toLayer(
	Effect.gen(function* () {
		const db = yield* Database.Database

		return {
			"customers.overview": Effect.fn("Customers.overview")(function* ({ range }) {
				yield* requireMember
				return yield* overview(range, yield* currentTime)
			}, remap),

			"customers.accounts.list": Effect.fn("Customers.accountsList")(function* ({
				query,
				lifecycleStages,
				...request
			}) {
				yield* requireMember
				const page = pageOf(request)
				const text = query?.trim() ?? ""
				const pattern = `%${likeLiteral(text)}%`
				const rows = yield* db.run(
					SQLite.from(schema.customerAccountsTable)
						.select()
						.where(($) => [
							$.deletedAt.isNull(),
							text === ""
								? undefined
								: SQLite.or(
										$.name.like(pattern),
										SQLite.sql
											.cond`EXISTS (SELECT 1 FROM json_each(${$.domains}) WHERE json_each.value LIKE ${pattern} ESCAPE '\\')`,
									),
							lifecycleStages === undefined || lifecycleStages.length === 0
								? undefined
								: $.lifecycleStage.in_(...lifecycleStages),
						])
						.orderBy(($) => [
							[$.mrrMinor, "desc"],
							[$.name, "asc"],
							[$.id, "asc"],
						])
						.limit(page.limit + 1)
						.offset(page.offset),
				)
				return pageResult(rows, page)
			}, remap),

			"customers.account.detail": Effect.fn("Customers.accountDetail")(function* ({ accountId }) {
				yield* requireMember
				const account = yield* requireAccount(accountId)
				return yield* accountDetail(account, yield* currentTime)
			}, remap),

			"customers.account.series": Effect.fn("Customers.accountSeries")(function* ({
				accountId,
				metricKeys,
				range,
			}) {
				yield* requireMember
				const account = yield* requireAccount(accountId)
				return {
					series: yield* accountSeries(account, metricKeys.slice(0, 10), range, yield* currentTime),
				}
			}, remap),

			"customers.sparklines": Effect.fn("Customers.sparklines")(function* ({
				accountIds,
				metricKey,
				days,
			}) {
				yield* requireMember
				return { sparklines: yield* sparklines(accountIds, metricKey, days, yield* currentTime) }
			}, remap),

			"customers.contacts.list": Effect.fn("Customers.contactsList")(function* ({
				accountId,
				cursor,
				limit,
			}) {
				yield* requireMember
				yield* requireAccount(accountId)
				return yield* contactsPage(accountId, { cursor, limit }, yield* currentTime)
			}, remap),

			"customers.contacts.search": Effect.fn("Customers.contactsSearch")(function* ({ query, limit }) {
				yield* requireMember
				const text = query.trim()
				if (text === "") return { contacts: [] }
				const pattern = `%${likeLiteral(text)}%`
				const contacts = yield* db.run(
					SQLite.from(schema.customerContactsTable)
						.select()
						.where(($) => [
							$.deletedAt.isNull(),
							SQLite.or($.name.like(pattern), $.email.like(pattern)),
						])
						.orderBy(($) => [
							[$.lastSeenAt, "desc"],
							[$.name, "asc"],
							[$.id, "asc"],
						])
						.limit(limit ?? 20),
				)
				return { contacts }
			}, remap),

			"customers.invoices.list": Effect.fn("Customers.invoicesList")(function* ({
				accountId,
				...request
			}) {
				yield* requireMember
				const page = pageOf(request)
				const rows = yield* db.run(
					SQLite.from(schema.customerInvoicesTable)
						.select()
						.where(($) => [$.accountId.eq(accountId)])
						.orderBy(($) => [
							[$.issuedAt, "desc"],
							[$.id, "asc"],
						])
						.limit(page.limit + 1)
						.offset(page.offset),
				)
				return pageResult(rows, page)
			}, remap),

			"customers.events.list": Effect.fn("Customers.eventsList")(function* ({
				accountId,
				providers,
				types,
				...request
			}) {
				yield* requireMember
				const page = pageOf(request)
				const rows = yield* db.run(
					SQLite.from(schema.customerEventsTable)
						.select()
						.where(($) => [
							accountId === undefined ? undefined : $.accountId.eq(accountId),
							providers === undefined || providers.length === 0
								? undefined
								: $.provider.in_(...providers),
							types === undefined || types.length === 0
								? undefined
								: SQLite.or(...types.map((type) => $.type.like(`${likeLiteral(type)}%`))),
						])
						.orderBy(($) => [
							[$.occurredAt, "desc"],
							[$.createdAt, "desc"],
							[$.id, "asc"],
						])
						.limit(page.limit + 1)
						.offset(page.offset),
				)
				return pageResult(rows, page)
			}, remap),

			"customers.signals.open": Effect.fn("Customers.signalsOpen")(function* ({
				accountId,
				...request
			}) {
				yield* requireMember
				const page = pageOf(request)
				const rows = yield* db.run(
					SQLite.from(schema.customerSignalsTable)
						.select()
						.where(($) => [
							$.closedAt.isNull(),
							$.status.in_("open", "snoozed"),
							accountId === undefined ? undefined : $.accountId.eq(accountId),
						])
						.orderBy(($) => [
							[$.priorityScore, "desc"],
							[$.openedAt, "desc"],
							[$.id, "asc"],
						])
						.limit(page.limit + 1)
						.offset(page.offset),
				)
				return pageResult(rows, page)
			}, remap),

			"customers.signals.history": Effect.fn("Customers.signalsHistory")(function* ({
				accountId,
				...request
			}) {
				yield* requireMember
				const page = pageOf(request)
				const before = new Date(
					(yield* Clock.currentTimeMillis) - CLOSED_SIGNAL_WINDOW_DAYS * 86_400_000,
				)
				const rows = yield* db.run(
					SQLite.from(schema.customerSignalsTable)
						.select()
						.where(($) => [
							$.closedAt.isNotNull(),
							$.closedAt.lte(before),
							accountId === undefined ? undefined : $.accountId.eq(accountId),
						])
						.orderBy(($) => [
							[$.closedAt, "desc"],
							[$.id, "asc"],
						])
						.limit(page.limit + 1)
						.offset(page.offset),
				)
				return pageResult(rows, page)
			}, remap),

			// Admins only: a dry run reads every account (the rule editor is theirs).
			"customers.rule.dryRun": Effect.fn("Customers.ruleDryRun")(function* ({ draft, ruleId }) {
				yield* requireAdmin
				return yield* ruleDryRun(draft, ruleId, yield* currentTime)
			}, remap),

			"customers.unmatched.list": Effect.fn("Customers.unmatchedList")(function* ({
				connectionId,
				status,
				...request
			}) {
				yield* requireAdmin
				const page = pageOf(request)
				const rows = yield* db.run(
					SQLite.from(schema.customerUnmatchedRecordsTable)
						.select()
						.where(($) => [
							connectionId === undefined ? undefined : $.connectionId.eq(connectionId),
							$.status.eq(status ?? "open"),
						])
						.orderBy(($) => [
							[$.updatedAt, "desc"],
							[$.id, "asc"],
						])
						.limit(page.limit + 1)
						.offset(page.offset),
				)
				const open = yield* db.first(
					SQLite.from(schema.customerUnmatchedRecordsTable)
						.select(() => ({ count: SQLite.count() }))
						.where(($) => [$.status.eq("open")]),
				)
				return {
					...pageResult(rows, page),
					openCount: Option.match(open, { onNone: () => 0, onSome: (row) => row.count }),
				}
			}, remap),

			"customers.ignoreRules.list": Effect.fn("Customers.ignoreRulesList")(function* () {
				yield* requireAdmin
				return { items: yield* db.run(SQLite.from(schema.customerIgnoreRulesTable).select()) }
			}, remap),

			"customers.channel.suggestions": Effect.fn("Customers.channelSuggestions")(function* ({
				accountId,
				channelId,
				organizationId: payloadOrg,
			}) {
				const organizationId = yield* requireOwnOrganization(payloadOrg)
				const actor = yield* requireMember
				if (channelId !== undefined) {
					const check = yield* checkChannel(organizationId, channelId, actor.userId)
					if (check === "not_found") return yield* notFound("channel", channelId)
					// A channel shared a moment ago has no suggestion yet. A failed refresh still
					// answers what is stored.
					const refreshFailed = (error: { readonly _tag: string; readonly message: string }) =>
						Effect.logWarning("Customers suggestion refresh failed", {
							channelId,
							error: error._tag,
							reason: error.message,
						})
					yield* refreshSuggestions(organizationId, [channelId]).pipe(
						Effect.catchTags({
							ObjectCallError: refreshFailed,
							DatabaseError: refreshFailed,
							SchemaError: refreshFailed,
						}),
					)
				}
				const items = yield* openSuggestions({
					organizationId,
					userId: actor.userId,
					accountId,
					channelId,
				}).pipe(
					Effect.catchTag("ObjectCallError", (cause) =>
						Effect.fail(
							InternalServerError.withCause({
								message: "Could not check the channels",
								detail: cause.message,
								cause,
							}),
						),
					),
				)
				return { items }
			}, remap),

			"customers.plans.list": Effect.fn("Customers.plansList")(function* () {
				yield* requireMember
				const rows = yield* db.run(
					SQLite.from(schema.customerSubscriptionsTable)
						.where(($) => [$.planName.isNotNull()])
						.select(($) => ({ planName: $.planName }))
						.distinct()
						.orderBy(["planName", "asc"]),
				)
				return { plans: rows.map((row) => row.planName) }
			}, remap),
		}
	}),
)
