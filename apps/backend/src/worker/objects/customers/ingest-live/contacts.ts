/** Contact ops: a contact placed in its account (by ref, then email), its memberships and removal. */
import { type Database, SQLite, schema } from "@hazel/db"
import type { IngestOutcome, UpsertContact } from "@hazel/domain/customers"
import type { CustomerAccountId, CustomerContactId } from "@hazel/schema"
import { Effect, Option } from "effect"
import {
	alreadyRemoved,
	contactName,
	emailDomain,
	later,
	makePatch,
	observedBefore,
	outcome,
	providerLink,
	type Session,
	toDate,
} from "./shared"
import type { IngestStore } from "./store"

export const makeIngestContacts = (
	db: Database.DatabaseShape,
	store: Pick<
		IngestStore,
		| "resolveAccount"
		| "contactRef"
		| "insertRef"
		| "touchRef"
		| "recordEvent"
		| "ignoredBy"
		| "ignoredAccount"
		| "recordIgnored"
		| "park"
		| "removeRef"
	>,
) => {
	const {
		resolveAccount,
		contactRef,
		insertRef,
		touchRef,
		recordEvent,
		ignoredBy,
		ignoredAccount,
		recordIgnored,
		park,
		removeRef,
	} = store

	const recordRemoved = (
		session: Session,
		accountId: CustomerAccountId,
		contactId: CustomerContactId,
		name: string,
	) =>
		recordEvent(session, {
			accountId,
			contactId,
			type: "contact.removed",
			title: `${name} left`,
			occurredAt: session.now,
			externalId: `ingest:contact.removed:${contactId}:${session.now.toISOString()}`,
		})

	/**
	 * A provider's contact record is gone from the account: its ref goes stale, the contact is
	 * soft-deleted (with a `contact.removed` event) once no live ref of it is left.
	 */
	const removeContactRef = (session: Session, ref: schema.CustomerExternalRef, observedAt?: string) =>
		Effect.gen(function* () {
			yield* removeRef(session.now, ref, observedAt)
			// No membership is left: a later sighting starts the list over.
			yield* db.run(
				SQLite.update(schema.customerExternalRefsTable)
					.set({ viaAccounts: null })
					.where(($) => [$.id.eq(ref.id)]),
			)
			const contactId = ref.entityId as CustomerContactId
			const other = yield* db.first(
				SQLite.from(schema.customerExternalRefsTable)
					.select("id")
					.where(($) => [
						$.entityType.eq("contact"),
						$.entityId.eq(contactId),
						$.staleAt.isNull(),
						$.id.neq(ref.id),
					])
					.limit(1),
			)
			if (Option.isSome(other)) return false
			const [contact] = yield* db.run(
				SQLite.update(schema.customerContactsTable)
					.set({ deletedAt: session.now, updatedAt: session.now })
					.where(($) => [$.id.eq(contactId), $.deletedAt.isNull()])
					.returning("name", "email"),
			)
			if (contact === undefined) return false
			yield* recordRemoved(session, ref.accountId, contactId, contactName(contact))
			return true
		})

	/**
	 * A contact an ignore rule matches: recorded as ignored, so its activity (named by id) is ignored
	 * too rather than parked.
	 */
	const ignoredContact = (session: Session, op: UpsertContact) =>
		Effect.gen(function* () {
			const rule = ignoredBy(session, "contact", {
				email: op.email ?? null,
				name: op.name ?? null,
				externalId: op.externalId,
			})
			if (Option.isNone(rule)) return Option.none<IngestOutcome>()
			yield* recordIgnored(session, {
				entityType: "contact",
				externalId: op.externalId,
				label: op.name ?? op.email ?? op.externalId,
				email: op.email ?? null,
				domain: emailDomain(op.email),
			})
			return Option.some<IngestOutcome>({ _tag: "Ignored", ruleId: rule.value.id })
		})

	const applyContact = (session: Session, op: UpsertContact) =>
		Effect.gen(function* () {
			const { provider } = session.context
			const accountId = yield* resolveAccount(session, op.account)
			if (Option.isNone(accountId)) {
				if (op.removed === true) return outcome.unchanged(op.externalId)
				const ignoredWith = yield* ignoredAccount(session, op.account)
				if (Option.isSome(ignoredWith)) return ignoredWith.value
				const ignored = yield* ignoredContact(session, op)
				if (Option.isSome(ignored)) return ignored.value
				return yield* park(session, {
					provider,
					entityType: "contact",
					externalId: op.externalId,
					label: op.name ?? op.email ?? op.externalId,
					email: op.email ?? null,
					domain: emailDomain(op.email),
					op,
					reason: `Its account (${op.account.provider} ${op.account.externalId}) is not linked to a customer`,
				})
			}
			const known = yield* contactRef({ provider, externalId: op.externalId }, accountId.value)
			if (op.removed === true) {
				if (Option.isNone(known) || alreadyRemoved(op.observedAt, known.value))
					return outcome.unchanged(op.externalId)
				// A merged customer's member through another of its organizations stays; this one is
				// marked left, so a late update from before it cannot add it back.
				const via = known.value.viaAccounts ?? {}
				const org = op.account.externalId
				const others = Object.entries(via).filter(
					([key, membership]) => key !== org && membership.leftAt === undefined,
				)
				if (others.length > 0) {
					const current = via[org]
					if (current === undefined || current.leftAt !== undefined)
						return outcome.unchanged(known.value.entityId)
					const leftAt = op.observedAt ?? session.now.toISOString()
					yield* db.run(
						SQLite.update(schema.customerExternalRefsTable)
							.set({
								viaAccounts: { ...via, [org]: { ...current, leftAt } },
								updatedAt: session.now,
							})
							.where(($) => [$.id.eq(known.value.id)]),
					)
					return outcome.updated(known.value.entityId)
				}
				yield* removeContactRef(session, known.value, op.observedAt)
				return outcome.updated(known.value.entityId)
			}
			// Removed after the source last changed it: a late delivery.
			if (Option.isSome(known) && observedBefore(op.observedAt, known.value))
				return outcome.unchanged(known.value.entityId)
			// The same for one membership of a merged customer's person.
			const leftAt = Option.isSome(known)
				? known.value.viaAccounts?.[op.account.externalId]?.leftAt
				: undefined
			if (
				Option.isSome(known) &&
				leftAt !== undefined &&
				op.observedAt !== undefined &&
				new Date(op.observedAt) <= new Date(leftAt)
			)
				return outcome.unchanged(known.value.entityId)
			let contactId = Option.isSome(known) ? (known.value.entityId as CustomerContactId) : undefined
			let created = false
			if (contactId === undefined) {
				const email = op.email
				const byEmail =
					email == null
						? Option.none()
						: yield* db.first(
								SQLite.from(schema.customerContactsTable)
									.select("id")
									.where(($) => [
										$.accountId.eq(accountId.value),
										$.deletedAt.isNull(),
										SQLite.lower($.email).eq(SQLite.bound(email.toLowerCase())),
									])
									.limit(1),
							)
				if (Option.isSome(byEmail)) {
					contactId = byEmail.value.id
				} else {
					const ignored = yield* ignoredContact(session, op)
					if (Option.isSome(ignored)) return ignored.value
					const [row] = yield* db.run(
						SQLite.insertInto(schema.customerContactsTable)
							.values({
								accountId: accountId.value,
								email: op.email ?? null,
								name: op.name ?? null,
							})
							.returning("id"),
					)
					contactId = row.id
					created = true
				}
				yield* insertRef(session, {
					provider,
					externalId: op.externalId,
					entityType: "contact",
					entityId: contactId,
					accountId: accountId.value,
					matchMethod: created ? "created" : "existing",
					externalUrl: providerLink(session.context.provider, op.externalUrl),
					viaAccounts: { [op.account.externalId]: { seenAt: session.now.toISOString() } },
				})
			}
			const id = contactId
			const current = yield* db.first(
				SQLite.from(schema.customerContactsTable)
					.select()
					.where(($) => [$.id.eq(id)])
					.limit(1),
			)
			if (Option.isNone(current)) return outcome.unchanged(id)
			const contact = current.value
			// Seen again (a full sweep removes the contacts it does not see).
			if (Option.isSome(known)) {
				yield* touchRef(session, known.value, providerLink(session.context.provider, op.externalUrl))
				// Revived (stale, so no memberships): only this one.
				const via = known.value.staleAt === null ? (known.value.viaAccounts ?? {}) : {}
				yield* db.run(
					SQLite.update(schema.customerExternalRefsTable)
						.set({
							viaAccounts: {
								...via,
								[op.account.externalId]: { seenAt: session.now.toISOString() },
							},
						})
						.where(($) => [$.id.eq(known.value.id)]),
				)
			}
			const patch = makePatch(contact, contact.fieldSources, provider)
			patch.set("email", op.email, true)
			patch.set("name", op.name, true)
			patch.set("avatarUrl", op.avatarUrl, true)
			patch.set("title", op.title, true)
			patch.set("role", op.role, true)
			patch.set("isBillingContact", op.isBillingContact)
			patch.set("joinedAt", op.joinedAt === undefined ? undefined : toDate(op.joinedAt))
			patch.set("lastSeenAt", later(contact.lastSeenAt, op.lastSeenAt))
			patch.set("lastSignInAt", later(contact.lastSignInAt, op.lastSignInAt))
			patch.set("signInCount30d", op.signInCount30d)
			if (op.attributes !== undefined)
				patch.set("attributes", { ...contact.attributes, ...op.attributes })
			if (contact.deletedAt !== null) patch.set("deletedAt", null)
			const changes = patch.result()
			if (changes !== undefined) {
				yield* db.run(
					SQLite.update(schema.customerContactsTable)
						.set({ ...changes, updatedAt: session.now } as never)
						.where(($) => [$.id.eq(id)]),
				)
			}
			const name = contactName({ name: op.name ?? contact.name, email: op.email ?? contact.email })
			if (created) {
				yield* recordEvent(session, {
					accountId: accountId.value,
					contactId: id,
					type: "contact.joined",
					title: `${name} joined`,
					occurredAt: toDate(op.joinedAt),
					externalId: `ingest:contact.joined:${id}`,
				})
			}
			return created
				? outcome.created(id)
				: changes === undefined
					? outcome.unchanged(id)
					: outcome.updated(id)
		})

	return { removeContactRef, applyContact }
}

export type IngestContacts = ReturnType<typeof makeIngestContacts>
