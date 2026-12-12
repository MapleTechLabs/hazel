/**
 * Effects a `CustomersObject` receives (`docs/customers/tech-design.md` §1): its org's members,
 * projected by the `OrgObject` whenever a membership or role changes, and pulled once by the
 * customers object itself when it has none (`org.customerMembers`); and the org's deletion (an empty
 * snapshot with `organizationDeleted`), which shuts the customers object down; and the messages
 * of linked channels, relayed by the `OrgObject` for support issues (`../customers/issues.ts`).
 */
import { defaultConfigOf } from "@hazel/customer-integrations"
import { Database, SQLite, schema } from "@hazel/db"
import { OrganizationMember } from "@hazel/domain/models"
import { ChannelId, MessageId, OrganizationId, OrganizationMemberId, UserId } from "@hazel/schema"
import { Clock, Effect, Option, Schema } from "effect"
import type { SqlClient } from "effect/sql/SqlClient"
import { publishChannelCustomers } from "../customers/channels"
import { CUSTOMER_CHAT_KINDS, customerChatReceivers } from "../customers/chat"
import { CustomerChatEffects } from "../customer-chat-wire"
import { disconnectConnections } from "../customers/credentials"
import { receiveSupportMessageDeleted } from "../customers/issues"
import { inList } from "../customers/sql"
import { stopComputing } from "../customers/schedule"
import { readObjectMeta, writeObjectMeta } from "../meta"
import { defineEffect, type EffectReceivers, type EffectSender, isOrgSender } from "./registry"

export const CustomerMember = Schema.Struct({
	userId: UserId,
	role: OrganizationMember.OrganizationRole,
	/** Their `organization_members` id; absent in snapshots sent before it was carried. */
	memberId: Schema.optionalKey(OrganizationMemberId),
})
export type CustomerMember = typeof CustomerMember.Type

/** Every current member: a full snapshot, so a missed one is repaired by the next. */
export const SetMembersPayload = Schema.Struct({
	organizationId: OrganizationId,
	members: Schema.Array(CustomerMember),
	/** Increases with every snapshot the org sends (out-of-order deliveries drop the older one). */
	version: Schema.Finite,
	/** The org was deleted (`members` is empty): disconnect every data source, stop computing. */
	organizationDeleted: Schema.optionalKey(Schema.Boolean),
})
export type SetMembersPayload = typeof SetMembersPayload.Type

/** A channel of the org was deleted: its customer link goes with it. */
export const ChannelDeletedPayload = Schema.Struct({ organizationId: OrganizationId, channelId: ChannelId })
export type ChannelDeletedPayload = typeof ChannelDeletedPayload.Type

/** A support issue's root message was deleted in a linked channel (`../customers/issues.ts`). */
export const SupportMessageDeletedPayload = Schema.Struct({
	organizationId: OrganizationId,
	channelId: ChannelId,
	messageId: MessageId,
})
export type SupportMessageDeletedPayload = typeof SupportMessageDeletedPayload.Type

export const CustomersEffects = {
	setMembers: defineEffect("customers.setMembers", "customers", SetMembersPayload),
	channelDeleted: defineEffect("customers.channelDeleted", "customers", ChannelDeletedPayload),
	/** Who writes in the linked channels (`../customers/chat.ts`). */
	...CustomerChatEffects,
	supportMessageDeleted: defineEffect(
		"customers.supportMessageDeleted",
		"customers",
		SupportMessageDeletedPayload,
	),
}

/** The `version` of the last applied `setMembers`. */
export const CUSTOMERS_MEMBERS_VERSION_KEY = "membersVersion"

/** Replace `customer_members` with `members`, writing only what changed. */
export const applyMembers = Effect.fn("CustomersEffects.applyMembers")(function* (
	members: ReadonlyArray<CustomerMember>,
) {
	const db = yield* Database.Database
	const current = yield* db.run(SQLite.from(schema.customerMembersTable).select())
	const next = new Map(members.map((member) => [member.userId, member.role]))
	const gone = current.filter((row) => !next.has(row.userId)).map((row) => row.userId)
	if (gone.length > 0) {
		yield* db.run(SQLite.deleteFrom(schema.customerMembersTable).where(($) => [inList($.userId, gone)]))
		// A grant goes with the membership: a member invited back has to be granted again.
		yield* db.run(
			SQLite.deleteFrom(schema.customerImpersonatorsTable).where(($) => [inList($.userId, gone)]),
		)
	}
	const stored = new Map(current.map((row) => [row.userId, row]))
	for (const member of members) {
		const row = stored.get(member.userId)
		const memberId = member.memberId ?? row?.memberId ?? null
		if (row?.role === member.role && row.memberId === memberId) continue
		yield* db.run(
			SQLite.insertInto(schema.customerMembersTable)
				.values({ userId: member.userId, role: member.role, memberId })
				.onConflictDoUpdate({ target: ["userId"], set: { role: member.role, memberId } }),
		)
	}
})

/**
 * What the org's customers are, and what names them (ignore rules): purged with the org (its
 * configuration stays, inert).
 */
const CUSTOMER_DATA: ReadonlyArray<Parameters<typeof SQLite.deleteFrom>[0]> = [
	schema.customerAccountsTable,
	schema.customerContactsTable,
	schema.customerExternalRefsTable,
	schema.customerSubscriptionsTable,
	schema.customerInvoicesTable,
	schema.customerActivityDailyTable,
	schema.customerMetricDailyTable,
	schema.customerOrgDailyTable,
	schema.customerEventsTable,
	schema.customerMrrMovementsTable,
	schema.customerSignalsTable,
	schema.customerNotesTable,
	schema.customerSyncRunsTable,
	schema.customerUnmatchedRecordsTable,
	schema.customerIgnoreRulesTable,
	schema.customerChannelLinksTable,
	schema.customerChannelSuggestionsTable,
	schema.customerIssuesTable,
	schema.customerIssueMessagesTable,
	schema.customerIssueSlasTable,
	schema.customerImpersonatorsTable,
	schema.customerImpersonationsTable,
	schema.customerChatParticipantsTable,
]

/**
 * The org is gone: its data sources disconnect (credentials dropped, provider account names,
 * settings and errors cleared), nothing is scheduled, and its customer data is deleted, saved
 * views' filters too (no member can read it any more, and an org is not restored).
 */
const shutDown = Effect.gen(function* () {
	const db = yield* Database.Database
	const now = new Date(yield* Clock.currentTimeMillis)
	const connections = yield* db.run(
		SQLite.from(schema.customerConnectionsTable).select("id", "provider", "status"),
	)
	yield* disconnectConnections(
		connections
			.filter((connection) => connection.status !== "disconnected")
			.map((connection) => connection.id),
		now,
	)
	for (const connection of connections) {
		yield* db.run(
			SQLite.update(schema.customerConnectionsTable)
				.set({
					externalAccountName: null,
					config: defaultConfigOf(connection.provider),
					lastError: null,
					updatedAt: now,
				})
				.where(($) => [$.id.eq(connection.id)]),
		)
	}
	yield* db.run(
		SQLite.update(schema.customerSavedViewsTable).set({ filters: {}, updatedAt: now }).allRows(),
	)
	yield* stopComputing
	for (const table of CUSTOMER_DATA) yield* db.run(SQLite.deleteFrom(table).allRows())
})

/** The deleted channel's live link is removed (an event on its account), and chat's copy follows. */
const dropDeletedChannel = Effect.fn("CustomersEffects.dropDeletedChannel")(function* (
	payload: ChannelDeletedPayload,
) {
	const db = yield* Database.Database
	const link = yield* db.first(
		SQLite.from(schema.customerChannelLinksTable)
			.select("id", "accountId")
			.where(($) => [$.channelId.eq(payload.channelId), $.deletedAt.isNull()])
			.limit(1),
	)
	if (Option.isNone(link)) return
	const now = new Date(yield* Clock.currentTimeMillis)
	yield* db.run(
		SQLite.update(schema.customerChannelLinksTable)
			.set({ deletedAt: now, updatedAt: now })
			.where(($) => [$.id.eq(link.value.id)]),
	)
	yield* db.run(
		SQLite.insertInto(schema.customerEventsTable).values({
			accountId: link.value.accountId,
			provider: "hazel",
			type: "channel.deleted",
			title: "Linked channel deleted",
			data: { channelId: payload.channelId },
			occurredAt: now,
		}),
	)
	yield* publishChannelCustomers(payload.organizationId)
})

export const customersReceivers = {
	"customers.setMembers": (payload) =>
		Effect.gen(function* () {
			const applied = Option.map(yield* readObjectMeta(CUSTOMERS_MEMBERS_VERSION_KEY), Number)
			if (Option.isSome(applied) && payload.version < applied.value) return
			yield* writeObjectMeta(CUSTOMERS_MEMBERS_VERSION_KEY, String(payload.version))
			yield* applyMembers(payload.members)
			if (payload.organizationDeleted === true) yield* shutDown
		}),
	"customers.channelDeleted": (payload) => dropDeletedChannel(payload),
	...customerChatReceivers,
	"customers.supportMessageDeleted": (payload) => receiveSupportMessageDeleted(payload),
} satisfies EffectReceivers<typeof CustomersEffects, Database.Database | SqlClient>

/**
 * Only this org's `OrgObject` sends members, deleted channels, chat authors and deleted support messages, and only to its own
 * customers object.
 */
export const customersSenderRefusal = (kind: string, payload: unknown, sender: EffectSender) =>
	Effect.gen(function* () {
		if (
			kind !== CustomersEffects.setMembers.name &&
			kind !== CustomersEffects.channelDeleted.name &&
			kind !== CustomersEffects.supportMessageDeleted.name &&
			!CUSTOMER_CHAT_KINDS.has(kind)
		) {
			return Option.none<string>()
		}
		const { organizationId } = payload as { readonly organizationId: OrganizationId }
		// Invariant: this reads the object's own storage; the outbox guard has no error channel, so a storage failure is a defect.
		const self = yield* readObjectMeta("id").pipe(Effect.orDie)
		return isOrgSender(sender, organizationId) && Option.getOrUndefined(self) === organizationId
			? Option.none<string>()
			: Option.some(`${kind} for org ${organizationId} from ${sender.kind}`)
	})
