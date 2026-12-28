/**
 * A random organization for the access tests: members, former members, bots and guests; channels of
 * every type, some deleted, some shared with two other organizations; threads, some deleted or
 * without their parent. Seeded, so a failure names the organization that caused it.
 */
import type { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import type { DatabaseSync } from "node:sqlite"
import type { TestObject } from "./testing"
import { rows, uuid } from "./thread-testing"

export const generator = (seed: number) => {
	let state = seed * 2654435761
	const next = () => {
		state = (state + 0x6d2b79f5) | 0
		let t = Math.imul(state ^ (state >>> 15), 1 | state)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
	return {
		chance: (p: number) => next() < p,
		pick: <A>(items: readonly [A, ...Array<A>]): A =>
			items[Math.floor(next() * items.length)] ?? items[0],
	}
}
type Random = ReturnType<typeof generator>

const ENDED = "2026-01-01 00:00:00.000"

const PEOPLE = {
	member: 5,
	bot: 2,
	former: 2,
	guest: 2,
	stranger: 1,
} as const
type Kind = keyof typeof PEOPLE

/** The rows of `channel_access`, each as `channel user`. */
export const accessKeys = (org: TestObject) =>
	rows<{ key: string }>(
		org,
		`SELECT channelId || ' ' || userId AS key FROM channel_access ORDER BY channelId, userId`,
	).map((row) => row.key)

const makeUsers = (db: DatabaseSync, orgId: OrganizationId) =>
	(Object.keys(PEOPLE) as Array<Kind>).flatMap((kind) =>
		Array.from({ length: PEOPLE[kind] }, () => {
			const id = uuid() as UserId
			db.prepare(
				`INSERT INTO users (id, externalId, email, firstName, lastName, userType) VALUES (?, ?, ?, 'A', 'B', ?)`,
			).run(id, `ext-${id}`, `${id}@example.com`, kind === "bot" ? "machine" : "user")
			if (kind !== "guest" && kind !== "stranger") {
				db.prepare(
					`INSERT INTO organization_members (id, organizationId, userId, role, deletedAt) VALUES (?, ?, ?, 'member', ?)`,
				).run(uuid(), orgId, id, kind === "former" ? ENDED : null)
			}
			return { id, kind }
		}),
	)
type User = ReturnType<typeof makeUsers>[number]

const join = (db: DatabaseSync, { chance }: Random, users: ReadonlyArray<User>, channelId: ChannelId) => {
	for (const user of users) {
		if (!chance(0.45)) continue
		db.prepare(`INSERT INTO channel_members (id, channelId, userId, deletedAt) VALUES (?, ?, ?, ?)`).run(
			uuid(),
			channelId,
			user.id,
			chance(0.25) ? ENDED : null,
		)
	}
}

/** Shares `channelId`: every organization, this one included, lists some of the people. */
const share = (
	db: DatabaseSync,
	{ chance }: Random,
	orgId: OrganizationId,
	users: ReadonlyArray<User>,
	channelId: ChannelId,
) => {
	const conversationId = uuid()
	db.prepare(
		`INSERT INTO connect_conversation_channels (id, conversationId, organizationId, channelId, role) VALUES (?, ?, ?, ?, 'host')`,
	).run(uuid(), conversationId, orgId, channelId)
	const lists = [
		{ home: orgId, listed: channelId, external: 0 },
		{ home: uuid(), listed: uuid(), external: 1 },
		{ home: uuid(), listed: uuid(), external: 1 },
	]
	for (const { home, listed, external } of lists) {
		for (const user of users) {
			if (!chance(external === 0 || user.kind === "guest" ? 0.4 : 0.15)) continue
			db.prepare(
				`INSERT INTO connect_participants (id, conversationId, channelId, userId, homeOrganizationId, isExternal, deletedAt) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			).run(uuid(), conversationId, listed, user.id, home, external, chance(0.25) ? ENDED : null)
		}
	}
}

/** Fills `org`, empty until now, and returns its people and channels. Its access stays empty. */
export const makeRandomOrg = (org: TestObject, orgId: OrganizationId, seed: number) => {
	const random = generator(seed)
	const { chance, pick } = random
	const db = org.storage.db
	db.prepare(`INSERT INTO organizations (id, name) VALUES (?, 'Acme')`).run(orgId)
	const users = makeUsers(db, orgId)
	/** What each channel is, for a test to tell which cases it met. */
	const kinds = new Map<string, string>()
	const addChannel = (type: string, parent: string | null, deleted: boolean) => {
		const id = uuid() as ChannelId
		db.prepare(
			`INSERT INTO channels (id, name, type, organizationId, parentChannelId, deletedAt) VALUES (?, 'c', ?, ?, ?, ?)`,
		).run(id, type, orgId, parent, deleted ? ENDED : null)
		join(db, random, users, id)
		return id
	}
	const parents = Array.from({ length: 10 }, () => {
		const type = pick(["public", "private", "private", "direct", "single"])
		const deleted = chance(0.2)
		const shared = !deleted && (type === "public" || type === "private") && chance(0.5)
		const id = addChannel(type, null, deleted)
		kinds.set(id, deleted ? "deleted parent" : shared ? `shared ${type}` : type)
		if (shared) share(db, random, orgId, users, id)
		return id
	}) as [ChannelId, ...Array<ChannelId>]
	for (let i = 0; i < 24; i++) {
		const parent = chance(0.05) ? null : chance(0.05) ? uuid() : pick(parents)
		const deleted = chance(0.1)
		const id = addChannel("thread", parent, deleted)
		kinds.set(id, deleted ? "deleted thread" : (kinds.get(parent ?? "") ?? "no parent"))
	}
	return { users, kinds, random }
}

/** Loses some of the stored access and gains some, as `random` has it. */
export const disturbAccess = (
	org: TestObject,
	orgId: OrganizationId,
	{ users, random }: Pick<ReturnType<typeof makeRandomOrg>, "users" | "random">,
	extra: { readonly thread: number; readonly other: number },
) => {
	const db = org.storage.db
	const remove = db.prepare(`DELETE FROM channel_access WHERE channelId || ' ' || userId = ?`)
	for (const key of accessKeys(org)) if (random.chance(0.12)) remove.run(key)
	const add = db.prepare(
		`INSERT OR IGNORE INTO channel_access (userId, channelId, organizationId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)`,
	)
	for (const { id, type } of rows<{ id: string; type: string }>(org, `SELECT id, type FROM channels`)) {
		for (const user of users) {
			if (random.chance(type === "thread" ? extra.thread : extra.other))
				add.run(user.id, id, orgId, ENDED, ENDED)
		}
	}
}
