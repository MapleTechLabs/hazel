/**
 * `CustomerIngest`'s implementation (the contract and its rules: `./ingest.ts`), wired from its parts in
 * `./ingest-live/`.
 *
 * Identity, in order:
 *
 * - Account op: its own ref → a `sameAs` ref → a shared domain (only when the op opts in with
 *   `matchByDomain`, free-mail excluded; the integration's ingest policy can turn it off) → create
 *   (`onNoMatch: "create"`, unless its policy says otherwise) or park. Several candidates at a step park it
 *   as ambiguous, suggesting the first. Ignore rules run before creating or parking.
 * - Contact op: the account through its ref, then the contact's ref in that account → the same email
 *   in that account → create.
 * - Every other op names its account (and contact) by ref.
 *
 * What cannot land is parked in `customer_unmatched_records`, one row per provider record: the op
 * itself (account, contact, subscription, invoice ops: replayed once linked), or, for activity,
 * metrics and events, the unknown account or contact they name (no payload: the next pull brings
 * the data again). Creating a ref (matching, linking) replays every open record it unblocks.
 *
 * Ordering: an account or contact op carrying `observedAt` at or before the `observedAt` of the
 * provider's delete op that removed its record (the ref's `deletedObservedAt`) is late and changes
 * nothing; any other sighting revives the record. Contacts' `lastSeenAt` / `lastSignInAt` /
 * `lastActiveDay` only move forward. A successful full sweep (`completeSweep`) removes the records
 * it did not see (never a ref a person linked), and cancels the subscriptions it did not read,
 * unless that would remove too many of one type (`SWEEP_CAP_SHARE`). A removed ref goes stale; its
 * account or contact is soft-deleted once no live ref of it is left. A subscription or invoice op
 * read (`observedAt`) before the newest one applied to its row is late too and changes nothing.
 *
 * Writes compare first, so an op that changes nothing writes nothing (`Unchanged`, no `_changes`
 * row; a billing op still advances its row's `observedAt`). Ingest also records timeline events for the state changes it sees (subscription started,
 * plan changed, cancellation, invoice paid or failed, contact joined, left, first active), keyed so
 * a replay adds none.
 */
import { Database } from "@hazel/db"
import { Context, Effect, Layer } from "effect"
import type { CustomerIngestApi } from "./ingest"
import { makeIngestAccounts } from "./ingest-live/accounts"
import { makeIngestBilling } from "./ingest-live/billing"
import { makeIngestContacts } from "./ingest-live/contacts"
import { makeIngestDispatch } from "./ingest-live/dispatch"
import { makeIngestRuns } from "./ingest-live/runs"
import { makeIngestStore } from "./ingest-live/store"
import { makeIngestSweep } from "./ingest-live/sweep"
import { makeIngestUsage } from "./ingest-live/usage"

export {
	CustomerIngestRejectedError,
	ignoreRuleMatches,
	MAX_DOMAINS,
	normalizeDomain,
} from "./ingest-live/shared"

const make = Effect.gen(function* () {
	const db = yield* Database.Database
	// A new ref replays the parked ops it unblocks, through the dispatch below.
	const store = makeIngestStore(db, (session, op, index) => dispatch.applyOp(session, op, index))
	const accounts = makeIngestAccounts(db, store)
	const contacts = makeIngestContacts(db, store)
	const dispatch = makeIngestDispatch(db, {
		...accounts,
		...contacts,
		...makeIngestBilling(db, store),
		...makeIngestUsage(db, store),
	})
	const { openSession } = dispatch
	const runs = makeIngestRuns(db, { ...store, openSession })
	const { completeSweep } = makeIngestSweep(db, { ...store, ...accounts, ...contacts, openSession })

	return {
		apply: dispatch.apply,
		startRun: runs.startRun,
		progress: runs.progress,
		finishRun: runs.finishRun,
		link: runs.link,
		completeSweep,
	} satisfies CustomerIngestApi
})

export class CustomerIngest extends Context.Service<CustomerIngest, CustomerIngestApi>()(
	"@hazel/backend/CustomerIngest",
) {
	static readonly layer = Layer.effect(this, make)
}
