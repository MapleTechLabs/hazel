/**
 * Waiting for a write's row to stream back, when the write has already succeeded: the caller only
 * wants the row in its collection before it moves on, so the wait never fails the write.
 */
import type { AwaitTxIdError, InvalidTxIdError, TxIdTimeoutError } from "@hazel/effect-db-collection"
import { Effect } from "effect"

/**
 * Whether the write's row synced in time. A slow stream is not an error (`false`); a malformed
 * transaction id or a broken wait is a bug on one side, so it is logged, and also `false`.
 *
 * @example yield* awaitSynced(collection.utils.awaitSeqEffect(result.transactionId))
 */
export const awaitSynced = (
	wait: Effect.Effect<boolean, TxIdTimeoutError | InvalidTxIdError | AwaitTxIdError>,
): Effect.Effect<boolean> =>
	wait.pipe(
		Effect.catchTags({
			TxIdTimeoutError: () => Effect.succeed(false),
			InvalidTxIdError: (error) =>
				Effect.logWarning("sync wait refused the transaction id", error).pipe(Effect.as(false)),
			AwaitTxIdError: (error) => Effect.logWarning("sync wait failed", error).pipe(Effect.as(false)),
		}),
	)
