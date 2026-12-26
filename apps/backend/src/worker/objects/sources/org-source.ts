/**
 * What an `OrgObject` streams, and to whom: the org's tables, each visible according to the org's
 * local `channel_access` and `organization_members`.
 *
 * A principal is a member of the org or a Connect guest (an active `connect_participants` row).
 * A guest sees only the conversation rows of the channels it participates in (conversations,
 * mounts, participants) and the users it shares those channels with; the rest needs membership.
 */
import { Database, SQLite, schema } from "@hazel/db"
import type { Change, SqlStorageLike, SyncSource } from "@hazel/sync-do"
import {
	ChannelId,
	ConnectConversationChannelId,
	ConnectParticipantId,
	OrganizationMemberId,
	type UserId,
} from "@hazel/schema"
import { Array as Arr, Effect } from "effect"
import type { SyncPrincipal } from "../principal"
import { type ColumnAccessors, type SyncTableSpec, syncTable } from "./rows"

/** The channels in `userId`'s `channel_access`. */
const accessibleChannels = (userId: UserId) =>
	SQLite.from(schema.channelAccessTable)
		.select("channelId")
		.where(($) => [$.userId.eq(userId)])

/** `col` is an organization `userId` is an active member of. */
const memberOf = (userId: UserId, col: SQLite.Expr<any>) =>
	SQLite.inSubquery(
		col,
		SQLite.from(schema.organizationMembersTable)
			.select("organizationId")
			.where(($) => [$.userId.eq(userId), $.deletedAt.isNull()]),
	)

/** `col` is a channel in `userId`'s `channel_access`. */
const channelAccess = (userId: UserId, col: SQLite.Expr<any>) =>
	SQLite.inSubquery(col, accessibleChannels(userId))

/** `userId` is an active member of this org (not a Connect guest). */
const isMember = (userId: UserId) =>
	SQLite.exists(
		SQLite.from(schema.organizationMembersTable)
			.select("id")
			.where(($) => [$.userId.eq(userId), $.deletedAt.isNull()]),
	)

/** `userId` is an active owner or admin of this org. */
const isAdmin = (userId: UserId) =>
	SQLite.exists(
		SQLite.from(schema.organizationMembersTable)
			.select("id")
			.where(($) => [
				$.userId.eq(userId),
				$.deletedAt.isNull(),
				SQLite.or($.role.eq("owner"), $.role.eq("admin")),
			]),
	)

/** `col` is a user sharing one of `userId`'s channels (a guest's view of the host's users). */
const sharesChannel = (userId: UserId, col: SQLite.Expr<any>) =>
	SQLite.inSubquery(
		col,
		SQLite.from(schema.channelAccessTable, "other")
			.select("userId")
			.where(($) => [SQLite.inSubquery($.channelId, accessibleChannels(userId))]),
	)

/** `col` is a Connect conversation mounted in one of `userId`'s channels. */
const conversationAccess = (userId: UserId, col: SQLite.Expr<any>) =>
	SQLite.inSubquery(
		col,
		SQLite.from(schema.connectConversationChannelsTable)
			.select("conversationId")
			.where(($) => [$.deletedAt.isNull(), SQLite.inSubquery($.channelId, accessibleChannels(userId))]),
	)

/** The `userId` of the membership or participant row `id`, read synchronously (`ctx.storage.sql`). */
const userIdOf = (sql: SqlStorageLike, table: "organization_members" | "connect_participants", id: string) =>
	SQLite.runSync(
		sql,
		table === "organization_members"
			? SQLite.from(schema.organizationMembersTable)
					.select("userId")
					.where(($) => [$.id.eq(OrganizationMemberId.make(id))])
			: SQLite.from(schema.connectParticipantsTable)
					.select("userId")
					.where(($) => [$.id.eq(ConnectParticipantId.make(id))]),
	)[0]?.userId

/**
 * Who a dependency change affects (principals are user ids): a `channel_access` row names its
 * user; a membership or participant row is read back for its `userId`; a conversation mount
 * affects its channel's users. A deleted row cannot be read back: everyone resnapshots.
 */
const affectedWith =
	(sql: SqlStorageLike) =>
	(changes: ReadonlyArray<Change>): ReadonlyArray<string> | "all" => {
		const users = new Set<string>()
		for (const change of changes) {
			switch (change.tbl) {
				case "channel_access":
					users.add(change.pk.split(":")[0]!)
					break
				case "organization_members":
				case "connect_participants": {
					const userId = change.op === "delete" ? undefined : userIdOf(sql, change.tbl, change.pk)
					if (userId === undefined) return "all"
					users.add(userId)
					break
				}
				case "connect_conversation_channels": {
					const mount =
						change.op === "delete"
							? undefined
							: SQLite.runSync(
									sql,
									SQLite.from(schema.connectConversationChannelsTable)
										.select("channelId")
										.where(($) => [
											$.id.eq(ConnectConversationChannelId.make(change.pk)),
										]),
								)[0]
					if (mount === undefined) return "all"
					const rows = SQLite.runSync(
						sql,
						SQLite.from(schema.channelAccessTable)
							.select("userId")
							.where(($) => [$.channelId.eq(mount.channelId)]),
					)
					for (const row of rows) users.add(row.userId)
					break
				}
				default:
					return "all"
			}
		}
		return [...users]
	}

/**
 * More channels than this gained or lost at once: the principal resnapshots (a delta of that many
 * channels costs about what the snapshot does).
 */
const MAX_DELTA_CHANNELS = 100
/** Ids per `IN (…)`: DO SQLite binds at most 100 parameters per statement. */
const ID_BATCH = 50

/**
 * `affectedKeys` for a table that depends on `channel_access`: `keysIn` names its rows for the
 * channels a user gained or lost. Any other dependency change in the batch (a membership, a Connect
 * participant or mount) can move more than those channels' rows, so it answers `"all"`.
 */
const byChangedChannels =
	(keysIn: (userId: UserId, channelIds: ReadonlyArray<ChannelId>) => ReadonlyArray<string> | "all") =>
	(changes: ReadonlyArray<Change>) => {
		if (changes.some((change) => change.tbl !== "channel_access")) return () => "all" as const
		const channelsOf = new Map<string, Array<ChannelId>>()
		for (const change of changes) {
			const [userId, channelId] = change.pk.split(":") as [string, string]
			const channels = channelsOf.get(userId)
			if (channels === undefined) channelsOf.set(userId, [ChannelId.make(channelId)])
			else channels.push(ChannelId.make(channelId))
		}
		return (pid: string) => {
			const channelIds = channelsOf.get(pid) ?? []
			return channelIds.length > MAX_DELTA_CHANNELS ? "all" : keysIn(pid as UserId, channelIds)
		}
	}

/** The keys of `table`'s rows in each channel, read once per flush: many users gain the same channel. */
const channelRowKeys =
	(sql: SqlStorageLike, table: Spec["table"], channelColumn: string, key: ReadonlyArray<string>) =>
	(changes: ReadonlyArray<Change>) => {
		const read = new Map<ChannelId, ReadonlyArray<string>>()
		const keysOf = (channelId: ChannelId) => {
			const known = read.get(channelId)
			if (known !== undefined) return known
			const rows = SQLite.runSync(
				sql,
				SQLite.from(table)
					.select(...(key as [string]))
					.where((columns: unknown) => [
						(columns as ColumnAccessors)[channelColumn]!.eq(channelId),
					]),
			) as ReadonlyArray<Record<string, unknown>>
			const keys = rows.map((row) => key.map((column) => String(row[column])).join(":"))
			read.set(channelId, keys)
			return keys
		}
		return byChangedChannels((_userId, channelIds) => channelIds.flatMap(keysOf))(changes)
	}

/** A member sees every row whatever their channels are; a guest's rows follow their channels. */
const nothingForMembers = (sql: SqlStorageLike) =>
	byChangedChannels((userId) =>
		SQLite.runSync(
			sql,
			SQLite.from(schema.organizationMembersTable)
				.select("id")
				.where(($) => [$.userId.eq(userId), $.deletedAt.isNull()])
				.limit(1),
		).length > 0
			? []
			: "all",
	)

/** No row moves unless one of the channels is, or was, a Connect mount. */
const nothingWithoutMounts = (sql: SqlStorageLike) =>
	byChangedChannels((_userId, channelIds) =>
		Arr.chunksOf(channelIds, ID_BATCH).some(
			(ids) =>
				SQLite.runSync(
					sql,
					SQLite.from(schema.connectConversationChannelsTable)
						.select("id")
						.where(($) => [$.channelId.in_(...ids)])
						.limit(1),
				).length > 0,
		)
			? "all"
			: [],
	)

const MEMBERSHIP = ["organization_members", "connect_participants"] as const
const CHANNELS = ["channel_access"] as const

type Spec = SyncTableSpec<SyncPrincipal>
type Affected = NonNullable<Spec["affectedPrincipals"]>

const byMembership =
	(table: Spec["table"], orgColumn: string, softDelete = true) =>
	(affected: Affected): Spec => ({
		table,
		visible: (p, $) => [
			softDelete ? $.deletedAt!.isNull() : undefined,
			memberOf(p.userId, $[orgColumn]!),
		],
		dependsOn: MEMBERSHIP,
		affectedPrincipals: affected,
	})

/** Rows of the member's channels; never a guest's (`isMember`). */
const byChannel =
	(table: Spec["table"], channelColumn: string, softDelete = true, key: ReadonlyArray<string> = ["id"]) =>
	(affected: Affected, sql: SqlStorageLike): Spec => ({
		table,
		key,
		visible: (p, $) => [
			softDelete ? $.deletedAt!.isNull() : undefined,
			isMember(p.userId),
			channelAccess(p.userId, $[channelColumn]!),
		],
		dependsOn: [...CHANNELS, ...MEMBERSHIP],
		affectedPrincipals: affected,
		affectedKeys: channelRowKeys(sql, table, channelColumn, key),
	})

/** Rows of a Connect conversation mounted in one of the principal's channels (members and guests). */
const byConversation =
	(table: Spec["table"], conversationColumn: string) =>
	(affected: Affected, sql: SqlStorageLike): Spec => ({
		table,
		visible: (p, $) => [$.deletedAt!.isNull(), conversationAccess(p.userId, $[conversationColumn]!)],
		dependsOn: ["channel_access", "connect_conversation_channels"],
		affectedPrincipals: affected,
		affectedKeys: nothingWithoutMounts(sql),
	})

/** Every row to members; to a guest, the users it shares a channel with. */
const toMembersAndPeers =
	(table: Spec["table"], userColumn: string, softDelete: boolean) =>
	(affected: Affected, sql: SqlStorageLike): Spec => ({
		table,
		visible: (p, $) => [
			softDelete ? $.deletedAt!.isNull() : undefined,
			SQLite.or(isMember(p.userId), sharesChannel(p.userId, $[userColumn]!)),
		],
		dependsOn: [...CHANNELS, ...MEMBERSHIP],
		affectedPrincipals: affected,
		affectedKeys: nothingForMembers(sql),
	})

/** The principal's own rows, and the rows their owner shared with the org; never a guest's. */
const byOwnerOrShared =
	(table: Spec["table"]) =>
	(affected: Affected): Spec => ({
		table,
		visible: (p, $) => [
			$.deletedAt!.isNull(),
			isMember(p.userId),
			SQLite.or($.ownerId!.eq(p.userId), $.visibility!.eq("organization")),
		],
		dependsOn: MEMBERSHIP,
		affectedPrincipals: affected,
	})

/** Every row to members (the installed bots). */
const toMembers =
	(table: Spec["table"], softDelete: boolean) =>
	(affected: Affected): Spec => ({
		table,
		visible: (p, $) => [softDelete ? $.deletedAt!.isNull() : undefined, isMember(p.userId)],
		dependsOn: MEMBERSHIP,
		affectedPrincipals: affected,
	})

/** The principal's own rows (`userId`), never anyone else's; never a guest's. */
const ownRows =
	(table: Spec["table"], key: ReadonlyArray<string>) =>
	(affected: Affected): Spec => ({
		table,
		key,
		visible: (p, $) => [$.userId!.eq(p.userId), isMember(p.userId)],
		dependsOn: MEMBERSHIP,
		affectedPrincipals: affected,
	})

const orgSyncTables: ReadonlyArray<(affected: Affected, sql: SqlStorageLike) => Spec> = [
	byMembership(schema.organizationsTable, "id"),
	byMembership(schema.organizationMembersTable, "organizationId"),
	// Projections: users and presence of members and participants, the installed bots.
	toMembersAndPeers(schema.usersTable, "id", true),
	toMembersAndPeers(schema.userPresenceStatusTable, "userId", false),
	toMembers(schema.botsTable, true),
	toMembers(schema.botCommandsTable, false),
	byChannel(schema.channelsTable, "id"),
	byChannel(schema.channelMembersTable, "channelId"),
	byChannel(schema.channelActivityTable, "channelId", false, ["channelId"]),
	// A member's read positions and organization and section notification settings: theirs alone.
	ownRows(schema.channelReadStateTable, ["channelId", "userId"]),
	ownRows(schema.notificationOverridesTable, ["userId", "scope", "scopeId"]),
	byMembership(schema.channelSectionsTable, "organizationId"),
	// Mentionable groups and who is in each: the org's members, never a Connect guest. A deleted
	// group's members are removed with it.
	toMembers(schema.userGroupsTable, true),
	(affected) => ({
		...toMembers(schema.userGroupMembersTable, false)(affected),
		key: ["groupId", "userId"],
	}),
	byMembership(schema.customEmojisTable, "organizationId"),
	byMembership(schema.botInstallationsTable, "organizationId", false),
	(affected) => ({
		// Org-level connections in the user's orgs, or the user's own.
		table: schema.integrationConnectionsTable,
		visible: (p, $) => [
			$.deletedAt!.isNull(),
			SQLite.or(
				SQLite.and($.userId!.isNull(), memberOf(p.userId, $.organizationId!)),
				$.userId!.eq(p.userId),
			),
		],
		dependsOn: MEMBERSHIP,
		affectedPrincipals: affected,
	}),
	byMembership(schema.chatSyncConnectionsTable, "organizationId"),
	byChannel(schema.chatSyncChannelLinksTable, "hazelChannelId"),
	// A linked channel's customer: the org's members who see the channel, never a Connect guest.
	byChannel(schema.channelCustomersTable, "channelId", false, ["channelId"]),
	// Who writes in linked channels (customer, team): the org's members, never a Connect guest.
	// Keyed with the org too: one client collection holds every org's rows.
	(affected) => ({
		...toMembers(schema.customerChatAuthorsTable, false)(affected),
		key: ["organizationId", "userId"],
	}),
	// The AI panel: the owner's threads and items, and those they shared with the org; members only.
	byOwnerOrShared(schema.assistantThreadsTable),
	byOwnerOrShared(schema.assistantItemsTable),
	// Who is in each channel's voice call: the org's members who see the channel.
	byChannel(schema.voiceParticipantsTable, "channelId", false),
	// Data exports and their progress: owners and admins only (`../org/exports.ts`).
	(affected) => ({
		table: schema.organizationExportsTable,
		visible: (p) => [isAdmin(p.userId)],
		dependsOn: MEMBERSHIP,
		affectedPrincipals: affected,
	}),
	byConversation(schema.connectConversationsTable, "id"),
	// Every mount of the conversation (the host's copies of the guests', a guest's of the host's).
	byConversation(schema.connectConversationChannelsTable, "conversationId"),
	byConversation(schema.connectParticipantsTable, "conversationId"),
]

/**
 * Member of the org or a Connect guest; `not_found` before the org exists here. A guest is another
 * org's participant: this org's own participants come in as members or not at all.
 */
const authorize = (principal: SyncPrincipal) =>
	Effect.gen(function* () {
		const db = yield* Database.Database
		const member = yield* db.first(
			SQLite.from(schema.organizationMembersTable)
				.select("id")
				.where(($) => [$.userId.eq(principal.userId), $.deletedAt.isNull()])
				.limit(1),
		)
		if (member._tag === "Some") return true as const
		const guest = yield* db.first(
			SQLite.from(schema.connectParticipantsTable)
				.select("id")
				.where(($) => [
					$.userId.eq(principal.userId),
					$.deletedAt.isNull(),
					SQLite.not(
						SQLite.inSubquery(
							$.homeOrganizationId,
							SQLite.from(schema.organizationsTable).select("id"),
						),
					),
				])
				.limit(1),
		)
		if (guest._tag === "Some") return true as const
		const org = yield* db.first(
			SQLite.from(schema.organizationsTable)
				.select("id")
				.where(($) => [$.deletedAt.isNull()])
				.limit(1),
		)
		return org._tag === "None" ? ("not_found" as const) : false
		// Invariant: a sync read of the object's own storage; the sync runtime has no error channel for it, so a storage failure is a defect.
	}).pipe(Effect.orDie)

/** `sql` is the object's synchronous storage: who a membership change affects is read from it. */
export const makeOrgSource = (sql: SqlStorageLike): SyncSource<SyncPrincipal, never, Database.Database> => {
	const affected = affectedWith(sql)
	return {
		tables: orgSyncTables.map((spec) => syncTable(spec(affected, sql))),
		dependencies: [{ name: "channel_access", key: ["userId", "channelId"] }],
		authorize,
		principalId: (principal) => principal.userId,
		expiresAt: (principal) => principal.expiresAt,
	}
}
