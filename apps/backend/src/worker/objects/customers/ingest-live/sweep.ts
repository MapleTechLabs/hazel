/** `completeSweep`: what a full listing no longer reports is removed (refs) or canceled (subscriptions). */
import { type Database, SQLite, schema } from "@hazel/db"
import type { RefEntityType, SweepEntityType } from "@hazel/domain/customers"
import type { CustomerConnectionId, CustomerSyncRunId } from "@hazel/schema"
import { Effect, Option } from "effect"
import { requestComputeAfterIngest } from "../schedule"
import type { IngestAccounts } from "./accounts"
import type { IngestContacts } from "./contacts"
import type { IngestDispatch } from "./dispatch"
import {
	lapsedBefore,
	planLabel,
	type Session,
	storeRunner,
	SWEEP_CAP_MIN,
	SWEEP_CAP_SHARE,
	viaAccountsType,
} from "./shared"
import type { IngestStore } from "./store"

export const makeIngestSweep = (
	db: Database.DatabaseShape,
	deps: Pick<IngestStore, "recordEvent"> &
		Pick<IngestAccounts, "staleAccountRef"> &
		Pick<IngestContacts, "removeContactRef"> &
		Pick<IngestDispatch, "openSession">,
) => {
	const withStore = storeRunner(db)
	const { recordEvent, staleAccountRef, removeContactRef, openSession } = deps

	/** A subscription a full listing no longer reports (its customer deleted at the provider): canceled. */
	const cancelSwept = (session: Session, sub: schema.CustomerSubscription) =>
		Effect.gen(function* () {
			yield* db.run(
				SQLite.update(schema.customerSubscriptionsTable)
					.set({ status: "canceled", canceledAt: session.now, updatedAt: session.now })
					.where(($) => [$.id.eq(sub.id)]),
			)
			yield* recordEvent(session, {
				accountId: sub.accountId,
				type: "subscription.canceled",
				title: `Canceled ${planLabel(sub.planName)}`,
				data: { subscriptionId: sub.externalId, planName: sub.planName },
				occurredAt: session.now,
				externalId: `ingest:subscription.canceled:${sub.provider}:${sub.externalId}`,
			})
		})

	const countOf = <E, R>(row: Effect.Effect<Option.Option<{ readonly count: number }>, E, R>) =>
		Effect.map(row, Option.match({ onNone: () => 0, onSome: ({ count }) => count }))

	const completeSweep = Effect.fn("CustomerIngest.completeSweep")(function* (
		connectionId: CustomerConnectionId,
		since: Date,
		entityTypes: ReadonlyArray<SweepEntityType>,
		options: { readonly runId?: CustomerSyncRunId; readonly manual?: boolean } = {},
	) {
		const manual = options.manual === true
		const sinceText = since.toISOString()
		yield* Effect.annotateCurrentSpan({
			"ingest.connection_id": connectionId,
			"ingest.entity_types": entityTypes.join(","),
		})
		const connection = yield* db.first(
			SQLite.from(schema.customerConnectionsTable)
				.select("provider")
				.where(($) => [$.id.eq(connectionId)])
				.limit(1),
		)
		if (Option.isNone(connection)) return
		const { provider } = connection.value
		const session = yield* openSession({
			connectionId,
			provider,
			runId: options.runId ?? null,
			trigger: "schedule",
		})
		// The provider's live refs not seen (touched or created) since the sweep started. By provider,
		// not connection: a ref placed through another connection (another source's usage) is still
		// this provider's record.
		const unseen = (entityType: RefEntityType) =>
			db.run(
				SQLite.from(schema.customerExternalRefsTable)
					.select()
					.where(($) => [
						$.provider.eq(provider),
						$.entityType.eq(entityType),
						$.staleAt.isNull(),
						// A ref a person linked stays until they unlink it (or the provider account changes).
						...(manual ? [] : [$.matchMethod.neq("manual")]),
						SQLite.or($.lastSyncedAt.isNull(), $.lastSyncedAt.lt(since)),
					]),
			)
		const liveRefs = (entityType: RefEntityType) =>
			countOf(
				db.first(
					SQLite.from(schema.customerExternalRefsTable)
						.select(() => ({ count: SQLite.count() }))
						.where(($) => [
							$.provider.eq(provider),
							$.entityType.eq(entityType),
							$.staleAt.isNull(),
						]),
				),
			)
		// Subscriptions not read (`observedAt`) since the sweep started.
		const unseenSubscriptions = db.run(
			SQLite.from(schema.customerSubscriptionsTable)
				.select()
				.where(($) => [
					$.provider.eq(provider),
					$.status.neq("canceled"),
					SQLite.or($.observedAt.isNull(), $.observedAt.lt(since)),
				]),
		)
		const liveSubscriptions = countOf(
			db.first(
				SQLite.from(schema.customerSubscriptionsTable)
					.select(() => ({ count: SQLite.count() }))
					.where(($) => [$.provider.eq(provider), $.status.neq("canceled")]),
			),
		)
		const skipped: Array<SweepEntityType> = []
		// Past the cap, a listing more likely ended early (a provider bug) than that many records went
		// at once: that type's removals are skipped. Not for another provider account's sweep
		// (`manual`), which removes everything by design.
		const overCap = (entityType: SweepEntityType, unseenCount: number, live: number) =>
			Effect.gen(function* () {
				if (manual || unseenCount <= SWEEP_CAP_MIN || unseenCount <= live * SWEEP_CAP_SHARE)
					return false
				yield* Effect.logWarning("Customers sweep skipped: it would remove too many records", {
					connectionId,
					provider,
					entityType,
					unseen: unseenCount,
					live,
				})
				skipped.push(entityType)
				return true
			})
		const removed = yield* db.transaction(
			Effect.gen(function* () {
				let count = 0
				for (const entityType of ["account", "contact"] as const) {
					if (!entityTypes.includes(entityType)) continue
					const refs = yield* unseen(entityType)
					if (yield* overCap(entityType, refs.length, yield* liveRefs(entityType))) continue
					for (const ref of refs) {
						if (entityType === "account") {
							yield* staleAccountRef(session.now, ref)
							count++
						} else if (yield* removeContactRef(session, ref)) count++
					}
					// A person still seen through one organization: the memberships it lists that this
					// listing did not see are left as of the run's start (an update read before it is late).
					if (entityType === "contact")
						yield* db.run(
							SQLite.update(schema.customerExternalRefsTable)
								.set(($) => ({
									viaAccounts: SQLite.scalar(
										SQLite.from(
											SQLite.jsonEach($.viaAccounts, { key: SQLite.text }),
											"v",
										).select((v) => ({
											viaAccounts: SQLite.jsonGroupObject(
												v.key,
												SQLite.iif(
													lapsedBefore(v.value, sinceText),
													SQLite.jsonSet(v.value, "$.leftAt", sinceText),
													SQLite.json_(v.value),
												),
												viaAccountsType,
											),
										})),
									),
								}))
								.where(($) => [
									$.connectionId.eq(connectionId),
									$.entityType.eq("contact"),
									$.staleAt.isNull(),
									$.viaAccounts.isNotNull(),
									SQLite.exists(
										SQLite.from(SQLite.jsonEach($.viaAccounts), "v")
											.select(() => ({ one: SQLite.lit(1) }))
											.where((v) => [lapsedBefore(v.value, sinceText)]),
									),
								]),
						)
				}
				if (entityTypes.includes("subscription")) {
					const subs = yield* unseenSubscriptions
					if (!(yield* overCap("subscription", subs.length, yield* liveSubscriptions))) {
						for (const sub of subs) yield* cancelSwept(session, sub)
						count += subs.length
					}
				}
				const { runId } = options
				if (skipped.length > 0 && runId !== undefined) {
					const run = yield* db.first(
						SQLite.from(schema.customerSyncRunsTable)
							.select("stats")
							.where(($) => [$.id.eq(runId)])
							.limit(1),
					)
					if (Option.isSome(run)) {
						yield* db.run(
							SQLite.update(schema.customerSyncRunsTable)
								.set({ stats: { ...run.value.stats, sweepSkipped: skipped } })
								.where(($) => [$.id.eq(runId)]),
						)
					}
				}
				if (count > 0) yield* withStore(requestComputeAfterIngest)
				return count
			}),
		)
		yield* Effect.annotateCurrentSpan({
			"ingest.sweep_removed": removed,
			"ingest.sweep_skipped": skipped.join(","),
		})
	})

	return { completeSweep }
}
