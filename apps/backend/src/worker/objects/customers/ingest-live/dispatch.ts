/** Dispatch: an op to its kind's apply, the session a batch runs in, and `apply` (chunks, stats). */
import { Database, SQLite, schema } from "@hazel/db"
import { EMPTY_SYNC_STATS, type IngestOp, type IngestOutcome, type SyncStats } from "@hazel/domain/customers"
import { Clock, Effect, Match, Option } from "effect"
import type { IngestContext } from "../ingest"
import { requestComputeAfterIngest } from "../schedule"
import type { IngestAccounts } from "./accounts"
import type { IngestBilling } from "./billing"
import type { IngestContacts } from "./contacts"
import {
	type CustomerIngestRejectedError,
	INGEST_CHUNK,
	isIngestOp,
	reject,
	type Session,
	STAT_OF,
	storeRunner,
} from "./shared"
import type { IngestUsage } from "./usage"

export const makeIngestDispatch = (
	db: Database.DatabaseShape,
	appliers: Pick<IngestAccounts, "applyAccount"> &
		Pick<IngestContacts, "applyContact"> &
		IngestBilling &
		IngestUsage,
) => {
	const withStore = storeRunner(db)
	const {
		applyAccount,
		applyContact,
		applySubscription,
		applyInvoice,
		applyActivity,
		applyMetric,
		applyDefinition,
		applyEvent,
	} = appliers

	const applyOp = (
		session: Session,
		op: IngestOp,
		index: number,
	): Effect.Effect<IngestOutcome, CustomerIngestRejectedError | Database.DatabaseError> => {
		// Adapters build ops in code: check them against the contract (dates parse, days exist).
		if (!isIngestOp(op))
			return Effect.fail(reject(index, op, "The op does not match the ingest contract"))
		return Match.value(op).pipe(
			Match.tagsExhaustive({
				account: (op) => applyAccount(session, op),
				contact: (op) => applyContact(session, op),
				subscription: (op) => applySubscription(session, op, index),
				invoice: (op) => applyInvoice(session, op, index),
				activity: (op) => applyActivity(session, op),
				metric: (op) => applyMetric(session, op, index),
				metric_definition: (op) => applyDefinition(session, op, index),
				event: (op) => applyEvent(session, op),
			}),
		)
	}

	const openSession = (context: IngestContext) =>
		Effect.gen(function* () {
			const connection = yield* db.first(
				SQLite.from(schema.customerConnectionsTable)
					.select("config", "status")
					.where(($) => [$.id.eq(context.connectionId)])
					.limit(1),
			)
			const ignoreRules = yield* db.run(SQLite.from(schema.customerIgnoreRulesTable).select())
			return {
				context,
				now: new Date(yield* Clock.currentTimeMillis),
				config: Option.getOrNull(Option.map(connection, (row) => row.config)),
				ignoreRules,
				accounts: new Map(),
				contacts: new Map(),
				active: new Map(),
				disconnected: Option.match(connection, {
					onNone: () => false,
					onSome: (row) => row.status === "disconnected",
				}),
			} satisfies Session
		})

	const addStats = (into: SyncStats, delta: SyncStats): SyncStats => ({
		accounts: into.accounts + delta.accounts,
		contacts: into.contacts + delta.contacts,
		subscriptions: into.subscriptions + delta.subscriptions,
		invoices: into.invoices + delta.invoices,
		events: into.events + delta.events,
		activityDays: into.activityDays + delta.activityDays,
		metricDays: into.metricDays + delta.metricDays,
		unmatched: into.unmatched + delta.unmatched,
		rejected: (into.rejected ?? 0) + (delta.rejected ?? 0),
	})

	/**
	 * One op; an op the store refuses is skipped (and counted), so one bad record cannot block its
	 * connection. Refusals happen before the op writes anything. Logged by position and kind only:
	 * the op's values are customer data.
	 */
	const applyOrSkip = (session: Session, op: IngestOp, index: number) =>
		applyOp(session, op, index).pipe(
			Effect.catchTag("CustomerIngestRejectedError", (error) =>
				Effect.logWarning("Customers ingest skipped an op", {
					connectionId: session.context.connectionId,
					index: error.index,
					op: error.op,
					message: error.message,
				}).pipe(Effect.as<IngestOutcome>({ _tag: "Rejected", message: error.message })),
			),
		)

	const apply = Effect.fn("CustomerIngest.apply")(function* (
		context: IngestContext,
		ops: ReadonlyArray<IngestOp>,
	) {
		yield* Effect.annotateCurrentSpan({ "ingest.ops": ops.length, "ingest.provider": context.provider })
		const session = yield* openSession(context)
		const stats = { ...EMPTY_SYNC_STATS, rejected: 0 }
		// A disconnected connection's late deliveries (an in-flight pull page) change nothing.
		if (session.disconnected) {
			return { stats, outcomes: ops.map((): IngestOutcome => ({ _tag: "Ignored", ruleId: null })) }
		}
		const outcomes: Array<IngestOutcome> = []
		for (let start = 0; start < ops.length; start += INGEST_CHUNK) {
			const chunk = ops.slice(start, start + INGEST_CHUNK)
			const results = yield* db.transaction(
				Effect.forEach(chunk, (op, offset) => applyOrSkip(session, op, start + offset)),
			)
			outcomes.push(...results)
		}
		ops.forEach((op, index) => {
			const result = outcomes[index]
			const stat = STAT_OF[op._tag]
			if (result._tag === "Unmatched") stats.unmatched++
			else if (result._tag === "Rejected") stats.rejected++
			else if (stat !== null && (result._tag === "Created" || result._tag === "Updated")) stats[stat]++
		})
		const changed = outcomes.some((result) => result._tag === "Created" || result._tag === "Updated")
		yield* db.transaction(
			Effect.gen(function* () {
				const { runId } = context
				if (runId !== null) {
					const run = yield* db.first(
						SQLite.from(schema.customerSyncRunsTable)
							.select("stats")
							.where(($) => [$.id.eq(runId)])
							.limit(1),
					)
					if (Option.isSome(run)) {
						yield* db.run(
							SQLite.update(schema.customerSyncRunsTable)
								.set({ stats: addStats(run.value.stats, stats) })
								.where(($) => [$.id.eq(runId)]),
						)
					}
				}
				if (changed || stats.unmatched > 0) {
					const connection = yield* db.first(
						SQLite.from(schema.customerConnectionsTable)
							.select("stats")
							.where(($) => [$.id.eq(context.connectionId)])
							.limit(1),
					)
					if (Option.isSome(connection)) {
						yield* db.run(
							SQLite.update(schema.customerConnectionsTable)
								.set({
									stats: addStats(connection.value.stats, stats),
									updatedAt: session.now,
								})
								.where(($) => [$.id.eq(context.connectionId)]),
						)
					}
				}
				if (changed) yield* withStore(requestComputeAfterIngest)
			}),
		)
		yield* Effect.annotateCurrentSpan({
			"ingest.changed": changed,
			...Object.fromEntries(Object.entries(stats).map(([key, value]) => [`ingest.${key}`, value])),
		})
		return { stats, outcomes }
	})

	return { applyOp, openSession, apply }
}

export type IngestDispatch = ReturnType<typeof makeIngestDispatch>
