/**
 * Durable Object SQLite and D1 refuse a statement that binds more than 100 parameters ("too many
 * SQL variables"). A list whose length grows with the data (members, channels, viewers, mentions)
 * goes through these, so each statement binds a bounded number however large the list gets.
 */
import { Array, Effect } from "effect"

export const MAX_BOUND_PARAMS = 100

/** Ids per `IN (...)`, leaving 10 parameters for the rest of the statement. */
export const ID_BATCH = 90

/**
 * Rows per multi-row insert of `columns` bound columns, leaving `reserved` parameters for the rest
 * of the statement (an upsert's `set`, say).
 */
export const rowsPerInsert = (columns: number, reserved = 0) =>
	Math.max(1, Math.floor((MAX_BOUND_PARAMS - reserved) / columns))

/** Runs `f` on each batch of at most `size` items in order, and concatenates what they return. */
export const inBatches = <A, B, E, R>(
	items: ReadonlyArray<A>,
	size: number,
	f: (batch: Array.NonEmptyReadonlyArray<A>) => Effect.Effect<ReadonlyArray<B>, E, R>,
): Effect.Effect<Array<B>, E, R> =>
	Effect.map(Effect.forEach(Array.chunksOf(items, size), f), (results) => results.flat() as Array<B>)

/** `inBatches` over `ID_BATCH`: an `IN (...)` lookup or delete over a list of any length. */
export const byIdBatch = <A, B, E, R>(
	ids: ReadonlyArray<A>,
	f: (batch: Array.NonEmptyReadonlyArray<A>) => Effect.Effect<ReadonlyArray<B>, E, R>,
): Effect.Effect<Array<B>, E, R> => inBatches(ids, ID_BATCH, f)
