/**
 * A consistency check of the stored access rows: `channel_access` compared with what the
 * memberships give. It changes no access row. The result is one span of totals
 * (`OrgObject.accessCheck`) in a trace of its own, naming neither the organization nor the object.
 *
 * It counts by two rules, which differ only for a shared channel's participants from this
 * organization: by today's rule they read it by their own membership (`access.*`); by the former one
 * being a participant was enough (`access.by_participant.*`).
 *
 * Once per organization object, after a wake for its normal work: the alarm runs it in steps of
 * bounded size, a second apart, after the object's own work. `_object_meta` (`accessCheck`), its
 * only write, holds the totals so far, the last channel taken and how often the next step was
 * started: a step that never ends stops the check at `ATTEMPTS`, with a report of what it counted
 * until then (`access.failed`). After the last step it holds the totals alone, so a report that was
 * lost can be made again without counting again (`REPORT`).
 *
 * Statements are exported as text: compare a plain column with a value, which is bound. A value
 * compared with an expression (`coalesce`, `lower`) is written into the text.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { ChannelId, type UserId } from "@hazel/schema"
import { Cause, Effect, Exit, Option, Predicate, Schema } from "effect"
import { inList } from "../customers/sql"
import { readObjectMeta, writeObjectMeta } from "../meta"

const KEY = "accessCheck"
/** Raise it to have every object report the totals it kept once more. */
const REPORT = 1
const DONE = `done:${REPORT}:`

/**
 * Access rows of members a step looks at, at most: it takes this many divided by the members, in
 * channels. A shared channel's readers from other organizations come on top.
 */
export const ROWS_PER_STEP = 50_000
/** Channels and threads a step takes, at most. */
export const CHANNELS_PER_STEP = 200
/** How often a step is started before the check ends without it. */
export const ATTEMPTS = 3

const Tally = Schema.Struct({
	channels: Schema.Finite,
	rows: Schema.Finite,
	/** Stored, and the rule does not give it. */
	denied: Schema.Finite,
	/** The rule gives it, and it is not stored. */
	missing: Schema.Finite,
	channelsAffected: Schema.Finite,
})
type Tally = typeof Tally.Type

const Tallies = Schema.Struct({ channels: Tally, threads: Tally })
type Tallies = typeof Tallies.Type

const Progress = Schema.fromJsonString(
	Schema.Struct({
		/** The last channel or thread taken: they go by id. */
		after: Schema.NullOr(ChannelId),
		steps: Schema.Finite,
		/** Starts of the next step so far. */
		attempts: Schema.Finite,
		byParticipant: Tallies,
		today: Tallies,
	}),
)
type Progress = typeof Progress.Type

const EMPTY: Tally = { channels: 0, rows: 0, denied: 0, missing: 0, channelsAffected: 0 }
const NONE: Tallies = { channels: EMPTY, threads: EMPTY }
const START: Progress = { after: null, steps: 0, attempts: 0, byParticipant: NONE, today: NONE }

const add = (a: Tally, b: Tally): Tally => ({
	channels: a.channels + b.channels,
	rows: a.rows + b.rows,
	denied: a.denied + b.denied,
	missing: a.missing + b.missing,
	channelsAffected: a.channelsAffected + b.channelsAffected,
})

interface Readers {
	readonly byParticipant: ReadonlySet<UserId>
	readonly today: ReadonlySet<UserId>
}
const NOBODY: ReadonlySet<UserId> = new Set()
const NO_READERS: Readers = { byParticipant: NOBODY, today: NOBODY }

/** Who may read a channel (not a thread), by each rule. */
const readersOf = Effect.fnUntraced(function* (
	channelId: ChannelId,
	active: ReadonlySet<UserId>,
): Effect.fn.Return<Readers, Database.DatabaseError, Database.Database> {
	const db = yield* Database.Database
	const channel = yield* db.first(
		SQLite.from(schema.channelsTable)
			.select("type", "organizationId")
			.where(($) => [$.id.eq(channelId), $.deletedAt.isNull()]),
	)
	if (Option.isNone(channel)) return NO_READERS
	const { type, organizationId } = channel.value
	// A thread without a parent is listed under itself, and has no readers.
	if (type === "thread") return NO_READERS
	const today = new Set<UserId>(type === "public" ? active : [])
	if (type !== "public") {
		const members = yield* db.run(
			SQLite.from(schema.channelMembersTable)
				.select("userId")
				.where(($) => [$.channelId.eq(channelId), $.deletedAt.isNull()]),
		)
		for (const { userId } of members) if (active.has(userId)) today.add(userId)
	}
	const participants = yield* db.run(
		SQLite.from(schema.connectParticipantsTable, "cp")
			.innerJoin(schema.connectConversationChannelsTable, "cc", (cp, cc) =>
				SQLite.and(
					cc.conversationId.eq(cp.conversationId),
					cc.channelId.eq(channelId),
					cc.deletedAt.isNull(),
				),
			)
			.select(($) => ({ userId: $.userId, home: $.homeOrganizationId }))
			.where(($) => [$.deletedAt.isNull()]),
	)
	for (const { userId, home } of participants) if (home !== organizationId) today.add(userId)
	const others = participants.filter(({ userId }) => !today.has(userId))
	// One set where the rules agree, so that `compareBoth` counts once.
	const byParticipant =
		others.length === 0 ? today : new Set([...today, ...others.map((row) => row.userId)])
	return { byParticipant, today }
})

/** The stored rows of `ids`, which all have the same `readers`, against one row for each reader. */
const compare = Effect.fnUntraced(function* (ids: ReadonlyArray<ChannelId>, readers: ReadonlySet<UserId>) {
	if (ids.length === 0) return EMPTY
	const db = yield* Database.Database
	const expected = [...readers]
	const stored = yield* db.run(
		SQLite.from(schema.channelAccessTable)
			.select(($) => ({
				channelId: $.channelId,
				rows: SQLite.count(),
				allowed: SQLite.countIf(inList($.userId, expected)),
			}))
			.where(($) => [inList($.channelId, ids)])
			.groupBy("channelId"),
	)
	const byChannel = new Map(stored.map((row) => [row.channelId, row]))
	let [rows, denied, missing, channelsAffected] = [0, 0, 0, 0]
	for (const id of ids) {
		const found = byChannel.get(id) ?? { rows: 0, allowed: 0 }
		rows += found.rows
		denied += found.rows - found.allowed
		missing += expected.length - found.allowed
		if (found.rows !== found.allowed || found.allowed !== expected.length) channelsAffected++
	}
	return { channels: ids.length, rows, denied, missing, channelsAffected } satisfies Tally
})

/** `compare` by each rule, once where they agree. */
const compareBoth = Effect.fnUntraced(function* (ids: ReadonlyArray<ChannelId>, readers: Readers) {
	const byParticipant = yield* compare(ids, readers.byParticipant)
	const same = readers.byParticipant === readers.today
	return { byParticipant, today: same ? byParticipant : yield* compare(ids, readers.today) }
})

/** The next channels and threads after `progress`, counted; `null` when there are none left. */
const countNext = Effect.fnUntraced(function* (progress: Progress) {
	const db = yield* Database.Database
	const members = yield* db.run(
		SQLite.from(schema.organizationMembersTable)
			.select("userId")
			.where(($) => [$.deletedAt.isNull()]),
	)
	const active = new Set(members.map((member) => member.userId))
	const limit = Math.min(
		CHANNELS_PER_STEP,
		Math.max(1, Math.floor(ROWS_PER_STEP / Math.max(1, active.size))),
	)
	const { after } = progress
	const next = yield* db.run(
		SQLite.from(schema.channelsTable)
			.select(($) => ({
				id: $.id,
				type: $.type,
				deletedAt: $.deletedAt,
				parentChannelId: $.parentChannelId,
			}))
			.where(($) => (after === null ? [] : [$.id.gt(after)]))
			.orderBy(["id", "asc"])
			.limit(limit),
	)
	const last = next.at(-1)
	if (last === undefined) return null

	let { byParticipant, today } = progress
	// Only a thread goes by its parent's readers: a channel under another one has its own.
	const readFrom = (row: (typeof next)[number]) =>
		row.type === "thread" ? (row.parentChannelId ?? row.id) : row.id
	for (const parent of new Set(next.map(readFrom))) {
		const rows = next.filter((row) => readFrom(row) === parent)
		const readers = yield* readersOf(parent, active)
		// A thread is read by its parent's readers who are in the organization.
		const members = (userIds: ReadonlySet<UserId>) =>
			new Set([...userIds].filter((userId) => active.has(userId)))
		const byMember = members(readers.today)
		const threadReaders: Readers = {
			byParticipant:
				readers.byParticipant === readers.today ? byMember : members(readers.byParticipant),
			today: byMember,
		}
		const idsOf = (thread: boolean, deleted: boolean) =>
			rows
				.filter((row) => (row.type === "thread") === thread && (row.deletedAt !== null) === deleted)
				.map((row) => row.id)
		const parts = [
			["channels", idsOf(false, false), readers],
			["channels", idsOf(false, true), NO_READERS],
			["threads", idsOf(true, false), threadReaders],
			["threads", idsOf(true, true), NO_READERS],
		] as const
		for (const [kind, ids, allowed] of parts) {
			const found = yield* compareBoth(ids, allowed)
			byParticipant = { ...byParticipant, [kind]: add(byParticipant[kind], found.byParticipant) }
			today = { ...today, [kind]: add(today[kind], found.today) }
		}
	}
	return {
		after: last.id,
		steps: progress.steps + 1,
		attempts: 0,
		byParticipant,
		today,
	} satisfies Progress
})

const totalsOf = ({ byParticipant, today, steps }: Progress, failed: 0 | 1) => ({
	"access.failed": failed,
	"access.steps": steps,
	"access.channels": today.channels.channels,
	"access.channel_rows": today.channels.rows,
	"access.channel_rows_denied": today.channels.denied,
	"access.channel_rows_missing": today.channels.missing,
	"access.channels_affected": today.channels.channelsAffected,
	"access.threads": today.threads.channels,
	"access.thread_rows": today.threads.rows,
	"access.thread_rows_denied": today.threads.denied,
	"access.thread_rows_missing": today.threads.missing,
	"access.threads_affected": today.threads.channelsAffected,
	"access.by_participant.channel_rows_denied": byParticipant.channels.denied,
	"access.by_participant.channel_rows_missing": byParticipant.channels.missing,
	"access.by_participant.channels_affected": byParticipant.channels.channelsAffected,
	"access.by_participant.thread_rows_denied": byParticipant.threads.denied,
	"access.by_participant.thread_rows_missing": byParticipant.threads.missing,
	"access.by_participant.threads_affected": byParticipant.threads.channelsAffected,
})

const Totals = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Finite))

/** Keep the totals as the object's last word, then report them. */
const finish = Effect.fnUntraced(function* (totals: typeof Totals.Type) {
	yield* writeObjectMeta(KEY, `${DONE}${yield* Schema.encodeEffect(Totals)(totals)}`)
	yield* Effect.void.pipe(Effect.withSpan("OrgObject.accessCheck", { root: true, attributes: totals }))
})

const isDone = (stored: Option.Option<string>) => Option.isSome(stored) && stored.value.startsWith(DONE)

/** Only the kind of failure: its message may quote a statement or the marker. */
const logFailure = (cause: Cause.Cause<unknown>) => {
	const error = Cause.squash(cause)
	return Effect.logError("Access check step failed", {
		error: Predicate.hasProperty(error, "_tag") ? String(error._tag) : "defect",
	})
}

const save = (progress: Progress) =>
	Schema.encodeEffect(Progress)(progress).pipe(Effect.flatMap((value) => writeObjectMeta(KEY, value)))

const readProgress = (stored: Option.Option<string>) =>
	Option.isNone(stored)
		? Effect.succeed(START)
		: Schema.decodeEffect(Progress)(stored.value).pipe(
				// Unreadable: nothing to go on from, so it ends as failed.
				Effect.tapCause(logFailure),
				Effect.orElseSucceed((): Progress => ({ ...START, attempts: ATTEMPTS })),
			)

/**
 * The next step, started at most `ATTEMPTS` times; `persisted` ends once writes are kept. Counting
 * that fails is logged and counts as a start without progress. A marker that cannot be written
 * fails the step, so the timer backs off: nothing would keep the number of starts.
 */
const runStep = Effect.fnUntraced(function* <E>(
	stored: Option.Option<string>,
	persisted: Effect.Effect<void, E>,
) {
	const kept = Option.isSome(stored) ? /^done:\d+:(.*)$/.exec(stored.value) : null
	if (kept !== null) {
		// Counted before, to be reported again; an object without totals has nothing to report.
		const totals = yield* Effect.option(Schema.decodeEffect(Totals)(kept[1] ?? ""))
		return yield* Option.isSome(totals) ? finish(totals.value) : writeObjectMeta(KEY, DONE)
	}
	const progress = yield* readProgress(stored)
	if (progress.attempts >= ATTEMPTS) return yield* finish(totalsOf(progress, 1))
	// Kept before the step starts: one the platform stops does not get to write anything.
	yield* save({ ...progress, attempts: progress.attempts + 1 })
	yield* persisted
	const counted = yield* Effect.exit(countNext(progress))
	if (Exit.isFailure(counted)) {
		return Cause.hasInterruptsOnly(counted.cause) ? undefined : yield* logFailure(counted.cause)
	}
	yield* counted.value === null ? finish(totalsOf(progress, 0)) : save(counted.value)
})

export const accessCheck = {
	/** For an object created now: its rows are all written by the current rules. */
	skip: writeObjectMeta(KEY, DONE),
	/** When the alarm runs the next step: at once until it is done. */
	deadlines: readObjectMeta(KEY).pipe(
		Effect.map((stored) => (isDone(stored) ? [] : [0])),
		// The object's other deadlines do not depend on this one.
		Effect.catchTag("DatabaseError", () => Effect.succeed<Array<number>>([])),
	),
	/** One step, unless the check is done. */
	step: <E>(persisted: Effect.Effect<void, E>) =>
		Effect.flatMap(readObjectMeta(KEY), (stored) =>
			isDone(stored) ? Effect.void : runStep(stored, persisted),
		),
}
