/** Sync runs (start, progress, finish) and linking an unmatched record by hand. */
import { type Database, SQLite, schema } from "@hazel/db"
import type { ProviderRef } from "@hazel/domain/customers"
import type {
	CustomerAccountId,
	CustomerConnectionId,
	CustomerSyncRunId,
	CustomerUnmatchedRecordId,
	UserId,
} from "@hazel/schema"
import { Clock, Effect, Option } from "effect"
import type { IngestContext, RunResult } from "../ingest"
import { requestCompute, requestComputeAfterIngest, requestHistoryRebuild, setBaselineFor } from "../schedule"
import type { IngestDispatch } from "./dispatch"
import { CustomerIngestRejectedError, outcome, parkedOps, type Session, storeRunner } from "./shared"
import type { IngestStore } from "./store"

export const makeIngestRuns = (
	db: Database.DatabaseShape,
	deps: Pick<IngestStore, "liveAccount" | "accountRef" | "insertRef"> & Pick<IngestDispatch, "openSession">,
) => {
	const withStore = storeRunner(db)
	const { liveAccount, accountRef, insertRef, openSession } = deps

	const startRun = Effect.fn("CustomerIngest.startRun")(function* (
		connectionId: CustomerConnectionId,
		trigger: IngestContext["trigger"],
	) {
		const connection = yield* db.first(
			SQLite.from(schema.customerConnectionsTable)
				.select()
				.where(($) => [$.id.eq(connectionId)])
				.limit(1),
		)
		if (Option.isNone(connection)) return yield* Effect.die(new Error(`No connection ${connectionId}`))
		const [row] = yield* db.run(
			SQLite.insertInto(schema.customerSyncRunsTable)
				.values({
					organizationId: connection.value.organizationId,
					connectionId,
					provider: connection.value.provider,
					trigger,
					startedAt: new Date(yield* Clock.currentTimeMillis),
				})
				.returning(),
		)
		return row
	})

	const progress = Effect.fn("CustomerIngest.progress")(function* (
		runId: CustomerSyncRunId,
		value: { step: string; done: number; total: number | null },
	) {
		yield* db.run(
			SQLite.update(schema.customerSyncRunsTable)
				.set({ progress: value })
				.where(($) => [$.id.eq(runId)]),
		)
	})

	const finishRun = Effect.fn("CustomerIngest.finishRun")(function* (
		runId: CustomerSyncRunId,
		result: RunResult,
	) {
		const now = new Date(yield* Clock.currentTimeMillis)
		const [run] = yield* db.run(
			SQLite.update(schema.customerSyncRunsTable)
				.set(
					result._tag === "Succeeded"
						? { status: "succeeded", finishedAt: now, cursor: result.cursor, error: null }
						: result._tag === "Failed"
							? { status: "failed", finishedAt: now, error: result.error }
							: { error: result.error },
				)
				// A run a disconnect (or the org's deletion) already ended stays as it ended.
				.where(($) => [$.id.eq(runId), $.status.eq("running")])
				.returning(),
		)
		if (run === undefined) return
		const connection = yield* db.first(
			SQLite.from(schema.customerConnectionsTable)
				.select()
				.where(($) => [$.id.eq(run.connectionId)])
				.limit(1),
		)
		if (Option.isNone(connection) || connection.value.status === "disconnected") return
		const current = connection.value
		yield* db.run(
			SQLite.update(schema.customerConnectionsTable)
				.set(
					result._tag === "Succeeded"
						? {
								lastSyncAt: now,
								// The next pull's watermark: records changed while a long run walked its
								// earlier phases are newer than its start, not its finish.
								lastSuccessAt: run.startedAt,
								lastError: null,
								consecutiveFailures: 0,
								// `undefined` leaves a column as it is.
								status: current.status === "error" ? ("active" as const) : undefined,
								backfilledAt: run.trigger === "backfill" ? now : undefined,
								updatedAt: now,
							}
						: {
								lastSyncAt: now,
								lastErrorAt: now,
								lastError: result.error,
								consecutiveFailures: current.consecutiveFailures + 1,
								status:
									result.error.code === "auth" && current.status === "active"
										? ("error" as const)
										: undefined,
								updatedAt: now,
							},
				)
				.where(($) => [$.id.eq(current.id)]),
		)
		if (result._tag === "Succeeded" && run.trigger === "backfill") {
			yield* withStore(setBaselineFor(current.id))
			// The first import brings old data: chart history is rebuilt once, not on later imports.
			if (current.backfilledAt === null) yield* withStore(requestHistoryRebuild)
			return yield* withStore(requestCompute)
		}
		// The source went in or out of error (its templates match nothing while it is): compute
		// like after ingest. What the run brought already asked for one (`apply`).
		const recovered = result._tag === "Succeeded" && current.status === "error"
		const failed =
			result._tag !== "Succeeded" && result.error.code === "auth" && current.status === "active"
		if (recovered || failed) yield* withStore(requestComputeAfterIngest)
	})

	const link = Effect.fn("CustomerIngest.link")(function* (
		recordId: CustomerUnmatchedRecordId,
		accountId: CustomerAccountId,
		by: UserId,
	) {
		const found = yield* db.first(
			SQLite.from(schema.customerUnmatchedRecordsTable)
				.select()
				.where(($) => [$.id.eq(recordId)])
				.limit(1),
		)
		const fail = (message: string) => new CustomerIngestRejectedError({ index: 0, op: "link", message })
		if (Option.isNone(found)) return yield* fail("No such unmatched record")
		const record = found.value
		if (record.status !== "open") return yield* fail(`The record is already ${record.status}`)
		if (Option.isNone(yield* liveAccount(accountId))) return yield* fail("The customer does not exist")
		const session: Session = {
			...(yield* openSession({
				connectionId: record.connectionId,
				provider: record.provider,
				runId: null,
				trigger: "manual",
			})),
		}
		const ops = yield* parkedOps(record)
		if (ops.length === 0 && Array.isArray(record.payload) && record.payload.length > 0)
			return yield* fail("The record's data is unreadable")
		// A contact parked in several unknown accounts: the first one is linked.
		const op = ops[0] ?? null
		// The ref that places it: its own (account records), or its account's (the rest).
		const target: ProviderRef =
			record.entityType === "account" || op === null || !("account" in op)
				? { provider: record.provider, externalId: record.externalId }
				: op.account
		if (record.entityType === "contact" && op === null) {
			// Activity of an unknown user: a contact in the chosen account carries it from now on.
			const [contact] = yield* db.run(
				SQLite.insertInto(schema.customerContactsTable)
					.values({ accountId, name: record.label, email: record.email })
					.returning("id"),
			)
			yield* insertRef(session, {
				provider: record.provider,
				externalId: record.externalId,
				entityType: "contact",
				entityId: contact.id,
				accountId,
				matchMethod: "manual",
				matchedByUserId: by,
			})
		} else {
			const existing = yield* accountRef(target.provider, target.externalId)
			if (Option.isSome(existing)) {
				return yield* fail(`${target.provider} ${target.externalId} is already linked to a customer`)
			}
			yield* insertRef(session, {
				provider: target.provider,
				externalId: target.externalId,
				entityType: "account",
				entityId: accountId,
				accountId,
				matchMethod: "manual",
				matchedByUserId: by,
				name: record.entityType === "account" ? record.label : null,
			})
		}
		yield* db.run(
			SQLite.update(schema.customerUnmatchedRecordsTable)
				.set({
					status: "linked",
					resolvedByUserId: by,
					resolvedAt: session.now,
					updatedAt: session.now,
				})
				// Still open when an op of it could not land yet (parked again).
				.where(($) => [$.id.eq(recordId), $.status.eq("linked")]),
		)
		yield* withStore(requestCompute)
		return outcome.updated(accountId)
	})

	return { startRun, progress, finishRun, link }
}
