/**
 * Which permissions an organization's bots hold, as totals: how many bots there are by role, and how
 * many of them hold each permission. It changes and removes nothing.
 *
 * A bot counts while it is a member. Owners and admins count together. A permission nobody holds is
 * left out of the report. Machine users without a bot's row here (webhooks, chat sync) are `unlisted`:
 * what they hold is not known. A deleted organization has nothing to count.
 *
 * How it runs, keeps its position and reports: `./one-time-count.ts`.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { ApiScope } from "@hazel/domain/scopes"
import { OrganizationMemberId } from "@hazel/schema"
import { Effect, Option, Schema } from "effect"
import { makeOneTimeCount } from "./one-time-count"

/** Raise it to have every object report the totals it kept once more. */
const REPORT = 1

/** Memberships a step takes, at most. */
export const MEMBERS_PER_STEP = 1_000

const Held = Schema.Struct({
	bots: Schema.Finite,
	unlisted: Schema.Finite,
	/** By permission, how many of them hold it. */
	permissions: Schema.Record(Schema.String, Schema.Finite),
})
type Held = typeof Held.Type

const Progress = Schema.fromJsonString(
	Schema.Struct({
		/** The last membership taken: they go by id. */
		after: Schema.NullOr(OrganizationMemberId),
		steps: Schema.Finite,
		/** Starts of the next step so far. */
		attempts: Schema.Finite,
		admins: Held,
		members: Held,
	}),
)
type Progress = typeof Progress.Type

const NOBODY: Held = { bots: 0, unlisted: 0, permissions: {} }
const START: Progress = { after: null, steps: 0, attempts: 0, admins: NOBODY, members: NOBODY }

const isPermission = Schema.is(ApiScope)

/** `held` with one more bot, which holds `permissions`. */
const withBot = (held: Held, permissions: ReadonlyArray<string>): Held => {
	const counted = { ...held.permissions }
	for (const permission of new Set(permissions.filter(isPermission)))
		counted[permission] = (counted[permission] ?? 0) + 1
	return { ...held, bots: held.bots + 1, permissions: counted }
}

/** The next memberships after `progress`, counted; `null` when there are none left. */
const countNext = Effect.fnUntraced(function* ({ after, steps, admins, members }: Progress) {
	const db = yield* Database.Database
	const organization = yield* db.first(
		SQLite.from(schema.organizationsTable)
			.select("id")
			.where(($) => [$.deletedAt.isNull()])
			.limit(1),
	)
	if (Option.isNone(organization)) return null
	const next = yield* db.run(
		SQLite.from(schema.organizationMembersTable, "m")
			.leftJoin(schema.usersTable, "u", (m, u) => u.id.eq(m.userId))
			.leftJoin(schema.botsTable, "b", (m, b) => b.userId.eq(m.userId))
			.select(($) => ({
				id: $.id,
				role: $.role,
				userType: $.u.userType,
				botId: $.b.id,
				botDeletedAt: $.b.deletedAt,
				scopes: $.b.scopes,
			}))
			.where(($) => [$.deletedAt.isNull(), after === null ? undefined : $.id.gt(after)])
			.orderBy(($) => [[$.id, "asc"]])
			.limit(MEMBERS_PER_STEP),
	)
	const last = next.at(-1)
	if (last === undefined) return null
	const counted = { admins, members }
	for (const { role, userType, botId, botDeletedAt, scopes } of next) {
		const group = role === "member" ? "members" : "admins"
		const held = counted[group]
		if (botId !== null) {
			if (botDeletedAt === null) counted[group] = withBot(held, scopes ?? [])
		} else if (userType === "machine") {
			counted[group] = { ...held, unlisted: held.unlisted + 1 }
		}
	}
	return { after: last.id, steps: steps + 1, attempts: 0, ...counted } satisfies Progress
})

/** `bots.admins`, `bots.admins.unlisted`, and `bots.admins.<permission>` for each one held. */
const reportOf = (group: "admins" | "members", held: Held) => ({
	[`bots.${group}`]: held.bots,
	[`bots.${group}.unlisted`]: held.unlisted,
	...Object.fromEntries(
		Object.entries(held.permissions).map(([permission, bots]) => [`bots.${group}.${permission}`, bots]),
	),
})

const totalsOf = ({ steps, admins, members }: Progress, failed: 0 | 1) => ({
	"bots.failed": failed,
	"bots.steps": steps,
	...reportOf("admins", admins),
	...reportOf("members", members),
})

export const botPermissionCheck = makeOneTimeCount({
	key: "botPermissionCheck",
	report: REPORT,
	start: START,
	progress: Progress,
	next: countNext,
	totals: totalsOf,
})
