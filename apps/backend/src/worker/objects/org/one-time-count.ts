/**
 * A count over an organization object's own rows, reported once as one span of totals
 * (`OrgObject.<key>`) in a trace of its own, naming neither the organization nor the object.
 *
 * After a wake for the object's normal work, the alarm runs it in steps of bounded size, a second
 * apart, after the object's own work. `_object_meta` (`key`), its only write, holds the progress
 * and how often the next step was started: a step that never ends stops the count at `ATTEMPTS`,
 * with a report of what it counted until then. After the last step it holds the totals alone, so a
 * report that was lost can be made again without counting again (raise `report`).
 */
import type { Database } from "@hazel/db"
import { Cause, Effect, Exit, Option, Predicate, Schema } from "effect"
import { readObjectMeta, writeObjectMeta } from "../meta"

/** How often a step is started before the count ends without it. */
export const ATTEMPTS = 3

const Totals = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Finite))

interface OneTimeCount<P, E, R> {
	/** The row of `_object_meta`, and the span's name. */
	readonly key: string
	/** Raise it to have every object report the totals it kept once more. */
	readonly report: number
	readonly start: P
	readonly progress: Schema.Codec<P, string>
	/** The progress after the next step, with no attempts; `null` when there is nothing left. */
	readonly next: (progress: P) => Effect.Effect<P | null, E, Database.Database | R>
	readonly totals: (progress: P, failed: 0 | 1) => typeof Totals.Type
}

/** Only the kind of failure: its message may quote a statement or the marker. */
const logFailure = (key: string, cause: Cause.Cause<unknown>) => {
	const error = Cause.squash(cause)
	return Effect.logError("One-time count failed a step", {
		count: key,
		error: Predicate.hasProperty(error, "_tag") ? String(error._tag) : "defect",
	})
}

export const makeOneTimeCount = <P extends { readonly attempts: number }, E, R = never>({
	key,
	report,
	start,
	progress: Progress,
	next,
	totals,
}: OneTimeCount<P, E, R>) => {
	const done = `done:${report}:`
	const isDone = (stored: Option.Option<string>) => Option.isSome(stored) && stored.value.startsWith(done)

	/** Keep the totals as the object's last word, then report them. */
	const finish = Effect.fnUntraced(function* (found: typeof Totals.Type) {
		yield* writeObjectMeta(key, `${done}${yield* Schema.encodeEffect(Totals)(found)}`)
		yield* Effect.void.pipe(Effect.withSpan(`OrgObject.${key}`, { root: true, attributes: found }))
	})

	const save = (progress: P) =>
		Schema.encodeEffect(Progress)(progress).pipe(Effect.flatMap((value) => writeObjectMeta(key, value)))

	const readProgress = (stored: Option.Option<string>) =>
		Option.isNone(stored)
			? Effect.succeed(start)
			: Schema.decodeEffect(Progress)(stored.value).pipe(
					// Unreadable: nothing to go on from, so it ends as failed.
					Effect.tapCause((cause) => logFailure(key, cause)),
					Effect.orElseSucceed((): P => ({ ...start, attempts: ATTEMPTS })),
				)

	/**
	 * The next step, started at most `ATTEMPTS` times; `persisted` ends once writes are kept.
	 * Counting that fails is logged and counts as a start without progress. A marker that cannot be
	 * written fails the step, so the timer backs off: nothing would keep the number of starts.
	 */
	const runStep = Effect.fnUntraced(function* <E2>(
		stored: Option.Option<string>,
		persisted: Effect.Effect<void, E2>,
	) {
		const kept = Option.isSome(stored) ? /^done:\d+:(.*)$/.exec(stored.value) : null
		if (kept !== null) {
			// Counted before, to be reported again; an object without totals has nothing to report.
			const found = yield* Effect.option(Schema.decodeEffect(Totals)(kept[1] ?? ""))
			return yield* Option.isSome(found) ? finish(found.value) : writeObjectMeta(key, done)
		}
		const progress = yield* readProgress(stored)
		if (progress.attempts >= ATTEMPTS) return yield* finish(totals(progress, 1))
		// Kept before the step starts: one the platform stops does not get to write anything.
		yield* save({ ...progress, attempts: progress.attempts + 1 })
		yield* persisted
		const counted = yield* Effect.exit(next(progress))
		if (Exit.isFailure(counted)) {
			return Cause.hasInterruptsOnly(counted.cause) ? undefined : yield* logFailure(key, counted.cause)
		}
		yield* counted.value === null ? finish(totals(progress, 0)) : save(counted.value)
	})

	return {
		/** For an object created now: its rows are all written by the current rules. */
		skip: writeObjectMeta(key, done),
		/** When the alarm runs the next step: at once until it is done. */
		deadlines: readObjectMeta(key).pipe(
			Effect.map((stored) => (isDone(stored) ? [] : [0])),
			// The object's other deadlines do not depend on this one.
			Effect.catchTag("DatabaseError", () => Effect.succeed<Array<number>>([])),
		),
		/** One step, unless the count is done. */
		step: <E2>(persisted: Effect.Effect<void, E2>) =>
			Effect.flatMap(readObjectMeta(key), (stored) =>
				isDone(stored) ? Effect.void : runStep(stored, persisted),
			),
	}
}
