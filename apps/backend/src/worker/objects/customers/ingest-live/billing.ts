/** Billing ops: subscriptions and invoices, with the timeline events their changes record. */
import { type Database, SQLite, schema } from "@hazel/db"
import { CHECKOUT_ABANDONED, type UpsertInvoice, type UpsertSubscription } from "@hazel/domain/customers"
import { Effect, Option } from "effect"
import {
	makePatch,
	outcome,
	planLabel,
	providerLink,
	readBefore,
	reject,
	same,
	type Session,
	toDate,
} from "./shared"
import type { IngestStore } from "./store"

export const makeIngestBilling = (
	db: Database.DatabaseShape,
	store: Pick<IngestStore, "resolveAccount" | "ignoredAccount" | "park" | "recordEvent">,
) => {
	const { resolveAccount, ignoredAccount, park, recordEvent } = store

	const applySubscription = (session: Session, op: UpsertSubscription, index: number) =>
		Effect.gen(function* () {
			if (op.mrrMinor !== undefined && op.mrrMinor < 0) {
				return yield* reject(index, op, "mrrMinor must not be negative")
			}
			const { provider } = session.context
			const accountId = yield* resolveAccount(session, op.account)
			if (Option.isNone(accountId)) {
				const ignored = yield* ignoredAccount(session, op.account)
				if (Option.isSome(ignored)) return ignored.value
				return yield* park(session, {
					provider,
					entityType: "subscription",
					externalId: op.externalId,
					label: op.planName ?? op.externalId,
					valueMinor: op.mrrMinor ?? null,
					currency: op.currency.toLowerCase(),
					op,
					reason: `Its customer (${op.account.provider} ${op.account.externalId}) is not linked`,
				})
			}
			const values = {
				accountId: accountId.value,
				planName: op.planName,
				status: op.status,
				mrrMinor: op.mrrMinor,
				currency: op.currency.toLowerCase(),
				interval: op.interval,
				quantity: op.quantity,
				startedAt: toDate(op.startedAt),
				// A canceled subscription may not report its trial any more: the stored end tells
				// whether it converted.
				trialEndsAt:
					op.status === "canceled" && op.trialEndsAt === null ? undefined : toDate(op.trialEndsAt),
				currentPeriodEnd: toDate(op.currentPeriodEnd),
				cancelAtPeriodEnd: op.cancelAtPeriodEnd,
				canceledAt: toDate(op.canceledAt),
				// `undefined` leaves a column as it is (and its default on insert).
				listMrrMinor: op.listMrrMinor,
				billsByUsage: op.billsByUsage,
				cancellationReason: op.cancellationReason,
				paymentMethod: op.paymentMethod,
			}
			const existing = yield* db.first(
				SQLite.from(schema.customerSubscriptionsTable)
					.select()
					.where(($) => [$.provider.eq(provider), $.externalId.eq(op.externalId)])
					.limit(1),
			)
			// Absent keeps the stored MRR (0 on insert).
			const mrrMinor = op.mrrMinor ?? (Option.isSome(existing) ? existing.value.mrrMinor : 0)
			const event = (
				type: string,
				title: string,
				occurredAt: Date | null,
				data: Record<string, unknown> = {},
			) =>
				recordEvent(session, {
					accountId: accountId.value,
					type,
					title,
					data: { subscriptionId: op.externalId, planName: op.planName, ...data },
					occurredAt,
					externalId: `ingest:${type}:${provider}:${op.externalId}${type === "subscription.plan_changed" ? `:${op.planName}:${mrrMinor}` : ""}`,
				})
			const observedAt = toDate(op.observedAt)
			const abandoned = op.cancellationReason === CHECKOUT_ABANDONED
			const abandonedEvent = event(
				"subscription.checkout_abandoned",
				`Abandoned checkout for ${planLabel(op.planName)}`,
				values.canceledAt,
			)
			const startEvents = Effect.gen(function* () {
				yield* event("subscription.started", `Started ${planLabel(op.planName)}`, values.startedAt, {
					mrrMinor,
					status: op.status,
				})
				if (op.status === "canceled") {
					yield* event(
						"subscription.canceled",
						`Canceled ${planLabel(op.planName)}`,
						values.canceledAt,
					)
				} else if (op.cancelAtPeriodEnd) {
					yield* event(
						"subscription.cancel_scheduled",
						`Cancellation scheduled for ${planLabel(op.planName)}`,
						null,
					)
				}
			})
			const dropEvents = (types: ReadonlyArray<string>) =>
				Effect.forEach(
					types,
					(type) =>
						db.run(
							SQLite.deleteFrom(schema.customerEventsTable).where(($) => [
								$.provider.eq(provider),
								$.externalId.eq(`ingest:${type}:${provider}:${op.externalId}`),
							]),
						),
					{ discard: true },
				)
			if (Option.isNone(existing)) {
				const [row] = yield* db.run(
					SQLite.insertInto(schema.customerSubscriptionsTable)
						.values({ provider, externalId: op.externalId, ...values, observedAt })
						.returning("id"),
				)
				yield* abandoned ? abandonedEvent : startEvents
				return outcome.created(row.id)
			}
			const sub = existing.value
			if (readBefore(op.observedAt, sub)) return outcome.unchanged(sub.id)
			const patch = makePatch(sub, {}, provider)
			for (const [field, value] of Object.entries(values)) patch.set(field, value)
			const changes = patch.result()
			if (changes === undefined) {
				if (observedAt !== null && !same(observedAt, sub.observedAt)) {
					yield* db.run(
						SQLite.update(schema.customerSubscriptionsTable)
							.set({ observedAt })
							.where(($) => [$.id.eq(sub.id)]),
					)
				}
				return outcome.unchanged(sub.id)
			}
			yield* db.run(
				SQLite.update(schema.customerSubscriptionsTable)
					.set({
						...changes,
						observedAt: observedAt ?? sub.observedAt,
						updatedAt: session.now,
					} as never)
					.where(($) => [$.id.eq(sub.id)]),
			)
			if (abandoned) {
				// Recorded as started and canceled before Hazel could tell: it never started.
				if (sub.cancellationReason !== CHECKOUT_ABANDONED) {
					yield* dropEvents(["subscription.started", "subscription.canceled"])
					yield* abandonedEvent
				}
				return outcome.updated(sub.id)
			}
			if (sub.cancellationReason === CHECKOUT_ABANDONED) {
				// Its id now names a plan that did start.
				yield* dropEvents(["subscription.checkout_abandoned"])
				yield* startEvents
				return outcome.updated(sub.id)
			}
			if (sub.planName !== op.planName || sub.mrrMinor !== mrrMinor) {
				if (op.status !== "canceled" && sub.status !== "trialing") {
					yield* event(
						"subscription.plan_changed",
						sub.planName === op.planName
							? `${planLabel(op.planName)} changed`
							: `${planLabel(sub.planName)} → ${planLabel(op.planName)}`,
						session.now,
						{
							fromPlan: sub.planName,
							toPlan: op.planName,
							fromMrrMinor: sub.mrrMinor,
							toMrrMinor: mrrMinor,
						},
					)
				}
			}
			if (sub.status !== "canceled" && op.status === "canceled") {
				yield* event(
					"subscription.canceled",
					`Canceled ${planLabel(op.planName)}`,
					values.canceledAt ?? session.now,
				)
			}
			if (!sub.cancelAtPeriodEnd && op.cancelAtPeriodEnd && op.status !== "canceled") {
				yield* event(
					"subscription.cancel_scheduled",
					`Cancellation scheduled for ${planLabel(op.planName)}`,
					session.now,
				)
			}
			return outcome.updated(sub.id)
		})

	const applyInvoice = (session: Session, op: UpsertInvoice, index: number) =>
		Effect.gen(function* () {
			if (op.amountDueMinor < 0 || op.amountPaidMinor < 0) {
				return yield* reject(index, op, "Invoice amounts must not be negative")
			}
			const { provider } = session.context
			const accountId = yield* resolveAccount(session, op.account)
			if (Option.isNone(accountId)) {
				const ignored = yield* ignoredAccount(session, op.account)
				if (Option.isSome(ignored)) return ignored.value
				return yield* park(session, {
					provider,
					entityType: "invoice",
					externalId: op.externalId,
					label: op.number ?? op.externalId,
					valueMinor: op.amountDueMinor,
					currency: op.currency.toLowerCase(),
					op,
					reason: `Its customer (${op.account.provider} ${op.account.externalId}) is not linked`,
				})
			}
			const subscriptionExternalId = op.subscriptionExternalId
			const subscriptions =
				subscriptionExternalId === null
					? []
					: yield* db.run(
							SQLite.from(schema.customerSubscriptionsTable)
								.select("id", "provider")
								.where(($) => [$.externalId.eq(subscriptionExternalId)]),
						)
			const subscription =
				subscriptions.find((row) => row.provider === provider) ?? subscriptions[0] ?? undefined
			const values = {
				accountId: accountId.value,
				subscriptionId: subscription?.id ?? null,
				number: op.number,
				status: op.status,
				amountDueMinor: op.amountDueMinor,
				amountPaidMinor: op.amountPaidMinor,
				currency: op.currency.toLowerCase(),
				issuedAt: toDate(op.issuedAt),
				dueAt: toDate(op.dueAt),
				paidAt: toDate(op.paidAt),
				attemptCount: op.attemptCount,
				// `undefined` leaves a column as it is (and its default on insert).
				nextRetryAt: op.nextRetryAt === undefined ? undefined : toDate(op.nextRetryAt),
				declineReason: op.declineReason,
				hostedUrl: providerLink(session.context.provider, op.hostedUrl),
			}
			const existing = yield* db.first(
				SQLite.from(schema.customerInvoicesTable)
					.select()
					.where(($) => [$.provider.eq(provider), $.externalId.eq(op.externalId)])
					.limit(1),
			)
			const observedAt = toDate(op.observedAt)
			const label = op.number ?? "Invoice"
			const events = Effect.gen(function* () {
				if (op.status === "paid") {
					yield* recordEvent(session, {
						accountId: accountId.value,
						type: "invoice.paid",
						title: `${label} paid`,
						data: {
							invoiceId: op.externalId,
							amountMinor: op.amountPaidMinor,
							currency: values.currency,
						},
						occurredAt: values.paidAt,
						externalId: `ingest:invoice.paid:${provider}:${op.externalId}`,
					})
				}
				if (op.status === "open" && (op.attemptCount > 1 || (op.declineReason ?? null) !== null)) {
					yield* recordEvent(session, {
						accountId: accountId.value,
						type: "invoice.payment_failed",
						title: `Payment failed for ${label}`,
						data: {
							invoiceId: op.externalId,
							amountMinor: op.amountDueMinor - op.amountPaidMinor,
							currency: values.currency,
							attemptCount: op.attemptCount,
							declineReason: op.declineReason ?? null,
						},
						occurredAt: session.now,
						externalId: `ingest:invoice.payment_failed:${provider}:${op.externalId}:${op.attemptCount}`,
					})
				}
			})
			if (Option.isNone(existing)) {
				const [row] = yield* db.run(
					SQLite.insertInto(schema.customerInvoicesTable)
						.values({ provider, externalId: op.externalId, ...values, observedAt })
						.returning("id"),
				)
				yield* events
				return outcome.created(row.id)
			}
			const invoice = existing.value
			if (readBefore(op.observedAt, invoice)) return outcome.unchanged(invoice.id)
			const patch = makePatch(invoice, {}, provider)
			for (const [field, value] of Object.entries(values)) patch.set(field, value)
			const changes = patch.result()
			if (changes === undefined) {
				if (observedAt !== null && !same(observedAt, invoice.observedAt)) {
					yield* db.run(
						SQLite.update(schema.customerInvoicesTable)
							.set({ observedAt })
							.where(($) => [$.id.eq(invoice.id)]),
					)
				}
				return outcome.unchanged(invoice.id)
			}
			yield* db.run(
				SQLite.update(schema.customerInvoicesTable)
					.set({
						...changes,
						observedAt: observedAt ?? invoice.observedAt,
						updatedAt: session.now,
					} as never)
					.where(($) => [$.id.eq(invoice.id)]),
			)
			yield* events
			return outcome.updated(invoice.id)
		})

	return { applySubscription, applyInvoice }
}

export type IngestBilling = ReturnType<typeof makeIngestBilling>
