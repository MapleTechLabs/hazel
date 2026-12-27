/**
 * How many people read an organization's channels (`channel_access`), and how many rows they have
 * there: its members, and the guests of its shared channels. It changes and removes nothing. A
 * deleted organization has nothing to count.
 *
 * How it runs, keeps its position and reports: `./one-time-count.ts`.
 */
import { Database, SQLite, schema } from "@hazel/db"
import type { UserId } from "@hazel/schema"
import { Effect, Option, Schema } from "effect"
import { makeOneTimeCount } from "./one-time-count"

/** Raise it to have every object report the totals it kept once more. */
const REPORT = 1

/** Readers a step takes, at most. */
export const READERS_PER_STEP = 200

const Readers = Schema.Struct({ people: Schema.Finite, rows: Schema.Finite })

const Progress = Schema.fromJsonString(
	Schema.Struct({
		/** The last reader taken: they go by id, kept as it is stored. */
		after: Schema.NullOr(Schema.String),
		steps: Schema.Finite,
		/** Starts of the next step so far. */
		attempts: Schema.Finite,
		members: Readers,
		guests: Readers,
	}),
)
type Progress = typeof Progress.Type

const NOBODY = { people: 0, rows: 0 }
const START: Progress = { after: null, steps: 0, attempts: 0, members: NOBODY, guests: NOBODY }

/** The next readers after `progress`, counted; `null` when there are none left. */
const countNext = Effect.fnUntraced(function* ({ after, steps, members, guests }: Progress) {
	const db = yield* Database.Database
	const organization = yield* db.first(
		SQLite.from(schema.organizationsTable)
			.select("id")
			.where(($) => [$.deletedAt.isNull()])
			.limit(1),
	)
	if (Option.isNone(organization)) return null
	const next = yield* db.run(
		SQLite.from(schema.channelAccessTable, "ca")
			.leftJoin(schema.organizationMembersTable, "om", (ca, om) =>
				SQLite.and(om.userId.eq(ca.userId), om.deletedAt.isNull()),
			)
			.select(($) => ({ reader: $.userId, memberId: SQLite.max($.om.id), rows: SQLite.count() }))
			.where(($) => [after === null ? undefined : $.userId.gt(after as UserId)])
			// By the reader alone: the index gives them in order, so a step reads its own readers' rows only.
			.groupBy("reader")
			.orderBy(["reader", "asc"])
			.limit(READERS_PER_STEP),
	)
	const last = next.at(-1)
	if (last === undefined) return null
	const counted = { members, guests }
	for (const { memberId, rows } of next) {
		const group = memberId === null ? "guests" : "members"
		counted[group] = { people: counted[group].people + 1, rows: counted[group].rows + rows }
	}
	return { after: last.reader, steps: steps + 1, attempts: 0, ...counted } satisfies Progress
})

const totalsOf = ({ steps, members, guests }: Progress, failed: 0 | 1) => ({
	"readers.failed": failed,
	"readers.steps": steps,
	"readers.members": members.people,
	"readers.member_rows": members.rows,
	"readers.guests": guests.people,
	"readers.guest_rows": guests.rows,
})

export const readerCheck = makeOneTimeCount({
	key: "readerCheck",
	report: REPORT,
	start: START,
	progress: Progress,
	next: countNext,
	totals: totalsOf,
})
