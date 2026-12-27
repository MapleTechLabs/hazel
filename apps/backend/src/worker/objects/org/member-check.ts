/**
 * How many of an organization's members began their membership in two periods, by the role they have
 * today: all roles in the early one, owners and admins in the later one. It changes and removes
 * nothing.
 *
 * People only: bots and other machine users do not count, nor does the member the organization began
 * with. When no membership, or more than one, began with it, nobody is left out. A deleted
 * organization has nothing to count.
 *
 * How it runs, keeps its position and reports: `./one-time-count.ts`.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { OrganizationMemberId } from "@hazel/schema"
import { Effect, Option, Schema } from "effect"
import { makeOneTimeCount } from "./one-time-count"

/** Raise it to have every object report the totals it kept once more. */
const REPORT = 1

/** Memberships a step takes, at most. */
export const MEMBERS_PER_STEP = 1_000

/** A membership from before this is `early`, one from then to before `LATER_END` is `later`. */
export const EARLY_END = Date.parse("2026-03-18T00:00:00.000Z")
export const LATER_END = Date.parse("2026-11-01T00:00:00.000Z")

/** A membership from this close to its organization's creation began with it. */
const BEGAN_WITH_MS = 5_000

const Roles = Schema.Struct({ owner: Schema.Finite, admin: Schema.Finite, member: Schema.Finite })

const Progress = Schema.fromJsonString(
	Schema.Struct({
		/** The last membership taken: they go by id. */
		after: Schema.NullOr(OrganizationMemberId),
		steps: Schema.Finite,
		/** Starts of the next step so far. */
		attempts: Schema.Finite,
		early: Roles,
		later: Roles,
	}),
)
type Progress = typeof Progress.Type

const NOBODY = { owner: 0, admin: 0, member: 0 }
const START: Progress = { after: null, steps: 0, attempts: 0, early: NOBODY, later: NOBODY }

const periodOf = (createdAt: Date) => {
	const at = createdAt.getTime()
	if (at < EARLY_END) return "early"
	return at < LATER_END ? "later" : undefined
}

/** The next memberships after `progress`, counted; `null` when there are none left. */
const countNext = Effect.fnUntraced(function* (progress: Progress) {
	const db = yield* Database.Database
	const organization = yield* db.first(
		SQLite.from(schema.organizationsTable)
			.select("createdAt")
			.where(($) => [$.deletedAt.isNull()])
			.limit(1),
	)
	if (Option.isNone(organization)) return null
	const { after } = progress
	const next = yield* db.run(
		SQLite.from(schema.organizationMembersTable, "m")
			.leftJoin(schema.usersTable, "u", (m, u) => u.id.eq(m.userId))
			.select(($) => ({
				id: $.id,
				role: $.role,
				createdAt: $.createdAt,
				userType: $.u.userType,
			}))
			.where(($) => [$.deletedAt.isNull(), after === null ? undefined : $.id.gt(after)])
			.orderBy(($) => [[$.id, "asc"]])
			.limit(MEMBERS_PER_STEP),
	)
	const last = next.at(-1)
	if (last === undefined) return null
	// Removed ones too: when the one it began with was removed, no member of today is left out.
	const beganAt = organization.value.createdAt.getTime()
	const founding = yield* db.run(
		SQLite.from(schema.organizationMembersTable)
			.select("id")
			.where(($) => [
				$.createdAt.gte(new Date(beganAt - BEGAN_WITH_MS)),
				$.createdAt.lte(new Date(beganAt + BEGAN_WITH_MS)),
			])
			.limit(2),
	)
	const foundingId = founding.length === 1 ? founding[0]?.id : undefined

	const counted = { early: progress.early, later: progress.later }
	for (const row of next) {
		// Someone without a copy here counts as a person.
		if (row.userType === "machine" || row.id === foundingId) continue
		const period = periodOf(row.createdAt)
		if (period === undefined || (period === "later" && row.role === "member")) continue
		const roles = counted[period]
		counted[period] = { ...roles, [row.role]: roles[row.role] + 1 }
	}
	return { after: last.id, steps: progress.steps + 1, attempts: 0, ...counted } satisfies Progress
})

const totalsOf = ({ steps, early, later }: Progress, failed: 0 | 1) => ({
	"members.failed": failed,
	"members.steps": steps,
	"members.early.owners": early.owner,
	"members.early.admins": early.admin,
	"members.early.members": early.member,
	"members.later.owners": later.owner,
	"members.later.admins": later.admin,
})

export const memberCheck = makeOneTimeCount({
	key: "memberCheck",
	report: REPORT,
	start: START,
	progress: Progress,
	next: countNext,
	totals: totalsOf,
})
