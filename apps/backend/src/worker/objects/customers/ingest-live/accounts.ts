/** Account ops: matching (own ref, `sameAs`, domain), creating, updating and removing accounts. */
import { ingestPolicyOf } from "@hazel/customer-integrations"
import { Database, SQLite, schema } from "@hazel/db"
import type { IngestOutcome, UpsertAccount } from "@hazel/domain/customers"
import type { CustomerAccountId } from "@hazel/schema"
import { Effect, Option } from "effect"
import { installedSettings } from "../defaults"
import {
	accountDomains,
	alreadyRemoved,
	describeAccount,
	type Fields,
	makePatch,
	observedBefore,
	outcome,
	providerLink,
	type Session,
	toDate,
} from "./shared"
import type { IngestStore } from "./store"

export const makeIngestAccounts = (
	db: Database.DatabaseShape,
	store: Pick<
		IngestStore,
		| "accountRef"
		| "resolveAccount"
		| "touchRef"
		| "insertRef"
		| "ignoredBy"
		| "recordIgnored"
		| "park"
		| "removeRef"
	>,
) => {
	const { accountRef, resolveAccount, touchRef, insertRef, ignoredBy, recordIgnored, park, removeRef } =
		store

	type Match =
		| {
				readonly _tag: "Matched"
				readonly accountId: CustomerAccountId
				readonly method: "shared_id" | "domain"
		  }
		| {
				readonly _tag: "Ambiguous"
				readonly candidates: ReadonlyArray<CustomerAccountId>
				readonly reason: string
		  }
		| { readonly _tag: "None" }

	const matchAccount = (session: Session, op: UpsertAccount, domains: ReadonlyArray<string>) =>
		Effect.gen(function* () {
			const shared = new Set<CustomerAccountId>()
			for (const ref of op.sameAs) {
				const accountId = yield* resolveAccount(session, ref)
				if (Option.isSome(accountId)) shared.add(accountId.value)
			}
			if (shared.size === 1) {
				return {
					_tag: "Matched",
					accountId: [...shared][0],
					method: "shared_id",
				} satisfies Match as Match
			}
			if (shared.size > 1) {
				return {
					_tag: "Ambiguous",
					candidates: [...shared],
					reason: `Its shared ids name ${shared.size} different customers`,
				} satisfies Match as Match
			}
			// Only an op that opts in merges by domain (billing sources): two identity records sharing
			// one are two customers. The connection's current policy can still turn it off.
			const byDomain = op.matchByDomain === true && ingestPolicyOf(session.config).matchByDomain
			if (!byDomain || domains.length === 0) return { _tag: "None" } satisfies Match as Match
			const rows = yield* db.run(
				SQLite.from(schema.customerAccountsTable, "a")
					.crossJoin(($) => SQLite.jsonEach($.domains, { value: SQLite.text }), "d")
					.where(($) => [$.deletedAt.isNull(), $.d.value.in_(...domains)])
					.select(($) => ({ id: $.id }))
					.distinct()
					.orderBy(($) => [[$.createdAt, "asc"]]),
			)
			const candidates = rows.map((row) => row.id)
			if (candidates.length === 1) {
				return {
					_tag: "Matched",
					accountId: candidates[0],
					method: "domain",
				} satisfies Match as Match
			}
			if (candidates.length > 1) {
				return {
					_tag: "Ambiguous",
					candidates,
					reason: `${candidates.length} customers share the domain ${domains.join(", ")}`,
				} satisfies Match as Match
			}
			return { _tag: "None" } satisfies Match as Match
		})

	const applyAccountFields = (
		session: Session,
		accountId: CustomerAccountId,
		op: UpsertAccount,
		domains: ReadonlyArray<string>,
	) =>
		Effect.gen(function* () {
			const row = yield* db.first(
				SQLite.from(schema.customerAccountsTable)
					.select()
					.where(($) => [$.id.eq(accountId)])
					.limit(1),
			)
			if (Option.isNone(row)) return false
			const account = row.value
			const patch = makePatch(account, account.fieldSources, session.context.provider)
			patch.set("name", op.name, true)
			patch.set("logoUrl", op.logoUrl, true)
			patch.set("seatsUsed", op.seatsUsed, true)
			patch.set("seatsLimit", op.seatsLimit, true)
			const merged = [...new Set([...account.domains, ...domains])]
			if (merged.length !== account.domains.length) patch.set("domains", merged)
			if (op.attributes !== undefined)
				patch.set("attributes", { ...account.attributes, ...op.attributes })
			patch.set("featureFlags", op.featureFlags)
			const createdAt = toDate(op.createdAt)
			if (createdAt !== null && createdAt < account.firstSeenAt) patch.set("firstSeenAt", createdAt)
			if (account.deletedAt !== null) patch.set("deletedAt", null)
			const changes = patch.result()
			if (changes === undefined) return false
			yield* db.run(
				SQLite.update(schema.customerAccountsTable)
					.set({ ...changes, updatedAt: session.now } as never)
					.where(($) => [$.id.eq(accountId)]),
			)
			return true
		})

	const createAccount = (session: Session, op: UpsertAccount, domains: ReadonlyArray<string>) =>
		Effect.gen(function* () {
			const settings = yield* installedSettings.pipe(Effect.provideService(Database.Database, db))
			const source = session.context.provider
			const fieldSources: Fields = {}
			for (const field of ["name", "logoUrl", "seatsUsed", "seatsLimit"] as const) {
				if (op[field] !== undefined) fieldSources[field] = source
			}
			const [row] = yield* db.run(
				SQLite.insertInto(schema.customerAccountsTable)
					.values({
						organizationId: settings.organizationId,
						name: op.name ?? domains[0] ?? op.externalId,
						domains,
						logoUrl: op.logoUrl ?? null,
						seatsUsed: op.seatsUsed ?? null,
						seatsLimit: op.seatsLimit ?? null,
						attributes: op.attributes ?? {},
						featureFlags: op.featureFlags ?? {},
						fieldSources,
						firstSeenAt: toDate(op.createdAt) ?? session.now,
						currency: settings.reportingCurrency,
					})
					.returning("id"),
			)
			return row.id
		})
	/** A provider's account record is gone: its ref goes stale, the account too once no live ref is left. */
	const staleAccountRef = (now: Date, ref: schema.CustomerExternalRef, observedAt?: string) =>
		Effect.gen(function* () {
			yield* removeRef(now, ref, observedAt)
			const live = yield* db.first(
				SQLite.from(schema.customerExternalRefsTable)
					.select("id")
					.where(($) => [
						$.accountId.eq(ref.accountId),
						$.entityType.eq("account"),
						$.staleAt.isNull(),
					])
					.limit(1),
			)
			if (Option.isNone(live)) {
				yield* db.run(
					SQLite.update(schema.customerAccountsTable)
						.set({ deletedAt: now, updatedAt: now })
						.where(($) => [$.id.eq(ref.accountId), $.deletedAt.isNull()]),
				)
			}
		})

	const applyAccount = (session: Session, op: UpsertAccount) =>
		Effect.gen(function* () {
			const { provider } = session.context
			const domains = accountDomains(op)
			const ref = yield* accountRef(provider, op.externalId)

			if (op.deleted === true) {
				if (Option.isNone(ref)) return outcome.unchanged(op.externalId)
				const { accountId } = ref.value
				if (alreadyRemoved(op.observedAt, ref.value)) return outcome.unchanged(accountId)
				yield* staleAccountRef(session.now, ref.value, op.observedAt)
				// The account may be gone now: later ops of the batch look it up again, by any of its refs.
				for (const [key, cached] of session.accounts) {
					if (cached === accountId) session.accounts.delete(key)
				}
				return outcome.updated(accountId)
			}

			if (Option.isSome(ref)) {
				// Deleted after the source last changed it: a late delivery.
				if (observedBefore(op.observedAt, ref.value)) return outcome.unchanged(ref.value.accountId)
				yield* touchRef(
					session,
					ref.value,
					providerLink(session.context.provider, op.externalUrl),
					op.name,
				)
				const changed = yield* applyAccountFields(session, ref.value.accountId, op, domains)
				return changed ? outcome.updated(ref.value.accountId) : outcome.unchanged(ref.value.accountId)
			}

			const match = yield* matchAccount(session, op, domains)
			if (match._tag === "Matched") {
				yield* applyAccountFields(session, match.accountId, op, domains)
				yield* insertRef(session, {
					provider,
					externalId: op.externalId,
					entityType: "account",
					entityId: match.accountId,
					accountId: match.accountId,
					matchMethod: match.method,
					externalUrl: providerLink(session.context.provider, op.externalUrl),
					name: op.name,
				})
				return outcome.updated(match.accountId)
			}

			const ignored = ignoredBy(session, "account", {
				domains,
				name: op.name ?? null,
				externalId: op.externalId,
			})
			if (Option.isSome(ignored)) {
				// Recorded as ignored, so its members, billing and usage (named by id) are ignored too.
				yield* recordIgnored(session, {
					entityType: "account",
					externalId: op.externalId,
					...describeAccount(op),
				})
				return { _tag: "Ignored", ruleId: ignored.value.id } satisfies IngestOutcome
			}

			const create =
				match._tag === "None" &&
				op.onNoMatch === "create" &&
				ingestPolicyOf(session.config).createAccounts
			if (!create) {
				return yield* park(session, {
					provider,
					entityType: "account",
					externalId: op.externalId,
					...describeAccount(op),
					op,
					suggestedAccountId: match._tag === "Ambiguous" ? match.candidates[0] : null,
					confidence: match._tag === "Ambiguous" ? 1 / match.candidates.length : null,
					reason:
						match._tag === "Ambiguous" ? match.reason : "No customer matches its ids or domain",
				})
			}
			const accountId = yield* createAccount(session, op, domains)
			yield* insertRef(session, {
				provider,
				externalId: op.externalId,
				entityType: "account",
				entityId: accountId,
				accountId,
				matchMethod: "created",
				externalUrl: providerLink(session.context.provider, op.externalUrl),
				name: op.name,
			})
			return outcome.created(accountId)
		})

	return { staleAccountRef, applyAccount }
}

export type IngestAccounts = ReturnType<typeof makeIngestAccounts>
