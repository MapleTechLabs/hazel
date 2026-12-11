import type { Collection, Transaction } from "@tanstack/db"
import { CollectionImpl, createTransaction } from "@tanstack/db"
import { type Cause, Deferred, Effect, Exit } from "effect"
import {
	type AwaitTxIdError,
	type InvalidTxIdError,
	OptimisticActionError,
	SyncError,
	type TxIdTimeoutError,
} from "./errors"

/**
 * Collection with Effect-native utilities.
 * Uses `any` for row type to allow any collection to be passed.
 * The utils must have awaitSeqEffect method for sync functionality.
 */
type EffectCollection = Collection<any, any> & {
	utils: {
		awaitSeqEffect: (
			txid: string,
			timeout?: number,
		) => Effect.Effect<boolean, TxIdTimeoutError | InvalidTxIdError | AwaitTxIdError>
	}
}

/**
 * Collection input can be single, array, or record
 */
export type CollectionInput = EffectCollection | EffectCollection[] | Record<string, EffectCollection>

/**
 * Normalized collection for internal use
 */
interface NormalizedCollection {
	name: string
	collection: EffectCollection
}

/**
 * Result returned from mutation function
 */
export interface MutationResultWithTxId<TSuccess> {
	data: TSuccess
	/** The write position the server returned: `"<kind>:<id>:<seq>"`. */
	transactionId: string
}

/**
 * Context passed to mutation function
 */
export interface MutationContext<TMutateResult> {
	mutateResult: TMutateResult
	transaction: Transaction<Record<string, unknown>>
}

/**
 * Result returned from optimistic action
 */
export interface OptimisticActionResult<TSuccess, TMutateResult> {
	data: TSuccess
	mutateResult: TMutateResult
	transactionId: string
}

/**
 * Configuration options for optimisticAction
 */
export interface OptimisticActionConfig<
	TVariables,
	TSuccess,
	TError,
	TCollections extends CollectionInput,
	TRequires,
	TMutateResult extends Record<string, unknown>,
> {
	/**
	 * Collections involved - sync happens automatically on ALL of them
	 */
	collections: TCollections

	/**
	 * Optimistic mutation - synchronous, returns IDs/metadata
	 */
	onMutate: (variables: TVariables) => TMutateResult

	/**
	 * Server mutation - Effect that returns result with transactionId
	 */
	mutate: (
		variables: TVariables,
		context: MutationContext<TMutateResult>,
	) => Effect.Effect<MutationResultWithTxId<TSuccess>, TError, TRequires>

	/**
	 * How long to wait for the sync before answering the caller with a `SyncError` (default 30000ms).
	 * The optimistic change stays past it: see {@link OptimisticPhase}.
	 */
	syncTimeout?: number

	/** Observes each run's {@link OptimisticPhase} as it moves (diagnostics, tests). */
	onPhase?: (phase: OptimisticPhase) => void
}

/**
 * Normalize collection input to array format
 */
function normalizeCollections(collections: CollectionInput): NormalizedCollection[] {
	if (collections instanceof CollectionImpl) {
		return [{ name: "primary", collection: collections }]
	}

	// Array of collections
	if (Array.isArray(collections)) {
		return collections.map((c, i) => ({ name: `collection_${i}`, collection: c }))
	}

	// Record of collections
	return Object.entries(collections).map(([name, collection]) => ({
		name,
		collection,
	}))
}

/**
 * Waits until every collection has synced `txid`, in parallel.
 */
function syncAllCollections(
	collections: NormalizedCollection[],
	txid: string,
	timeout: number,
): Effect.Effect<void, SyncError> {
	return Effect.forEach(
		collections,
		({ name, collection }) =>
			collection.utils.awaitSeqEffect(txid, timeout).pipe(
				Effect.mapError(
					(error) =>
						new SyncError({
							message: `Failed to sync collection "${name}"`,
							txid,
							collectionName: name,
							timeout,
							cause: error,
						}),
				),
			),
		{ concurrency: "unbounded", discard: true },
	)
}

/**
 * Where one run of an optimistic action is. The optimistic change is `Applied` locally, then `Sent`
 * once the server committed it (its write position in hand), then `Confirmed` once every
 * collection's source stream passed that position. Only a refusal before the server committed
 * (`RpcFailed`), or a sync failure other than a timeout (`SyncFailed`: the source refused or closed,
 * so its rows go anyway), rolls the change back. A `Sent` whose sync times out is `Lagging`: the
 * server has the write, so the optimistic row stays until the stream catches up and confirms it.
 */
export type OptimisticPhase =
	| { readonly _tag: "Applied" }
	| { readonly _tag: "Sent"; readonly txid: string }
	| { readonly _tag: "Lagging"; readonly txid: string }
	| { readonly _tag: "Confirmed"; readonly txid: string }
	| { readonly _tag: "RpcFailed" }
	| { readonly _tag: "SyncFailed"; readonly txid: string }

/** How long a `Lagging` write waits for its stream before it gives up (a host timer's maximum). */
const LAGGING_SYNC_TIMEOUT_MS = 2 ** 31 - 1

const isSyncTimeout = (error: SyncError): boolean =>
	(error.cause as { readonly _tag?: unknown } | undefined)?._tag === "TxIdTimeoutError"

/**
 * Creates an optimistic action with automatic collection sync: a function from variables to an Effect that
 * applies `onMutate` to the collections at once, runs `mutate` against the server, and waits until every
 * collection's source stream has passed the returned write position (`awaitSeqEffect`).
 *
 * The optimistic change rolls back when `mutate` fails, or when the sync fails for a reason other than a
 * timeout. When the server committed the write but the stream does not pass it within `syncTimeout` (the
 * socket is reconnecting), the Effect fails with a `SyncError` (its cause a `TxIdTimeoutError`: delivered,
 * the sync lags) while the optimistic change stays until the stream catches up; see {@link OptimisticPhase}.
 *
 * The Effect requires what `mutate` requires (e.g. an RPC client), so the caller's runtime provides it.
 * A typed failure of `mutate` or of the sync is kept as is; a defect stays a defect.
 *
 * @example
 * ```typescript
 * const sendMessageAction = optimisticAction({
 *   collections: [messageCollection],
 *   onMutate: (props) => {
 *     const messageId = MessageId.make(crypto.randomUUID())
 *     messageCollection.insert({ id: messageId, ...props })
 *     return { messageId }
 *   },
 *   mutate: (props) => Effect.gen(function* () {
 *     const rpc = yield* HazelRpc
 *     const result = yield* rpc("message.create", props)
 *     return { data: result, transactionId: result.transactionId }
 *   }),
 * })
 *
 * // In a Command:
 * sendMessageAction({ content: "Hello" }).pipe(Effect.as(SentMessage()), Effect.catchTags({ ... }))
 * ```
 */
export function optimisticAction<
	TVariables,
	TSuccess,
	TError,
	TCollections extends CollectionInput,
	TRequires = never,
	TMutateResult extends Record<string, unknown> = Record<string, unknown>,
>(
	config: OptimisticActionConfig<TVariables, TSuccess, TError, TCollections, TRequires, TMutateResult>,
): (
	variables: TVariables,
) => Effect.Effect<
	OptimisticActionResult<TSuccess, TMutateResult>,
	TError | SyncError | OptimisticActionError,
	TRequires
> {
	const { collections, onMutate, mutate, syncTimeout = 30000, onPhase } = config
	const normalizedCollections = normalizeCollections(collections)

	return (variables) =>
		Effect.gen(function* () {
			const context = yield* Effect.context<TRequires>()
			let mutateResult!: TMutateResult
			let mutationResult!: MutationResultWithTxId<TSuccess>
			/** An observer's error must never change the outcome (e.g. roll back a committed write). */
			const enter = (phase: OptimisticPhase) =>
				Effect.runSyncWith(context)(
					Effect.try(() => onPhase?.(phase)).pipe(
						Effect.catchTag("UnknownError", (error) =>
							Effect.logError("optimisticAction: onPhase threw", {
								phase: phase._tag,
								cause: error.cause,
							}),
						),
					),
				)
			/** Why `mutationFn` rejected, so the typed failure (or defect) survives TanStack's Promise. */
			let failure: Cause.Cause<TError | SyncError> | undefined
			/** Settles the caller while the transaction stays pending (`Lagging`), with the timeout. */
			const lagging = Deferred.makeUnsafe<SyncError>()
			const answerLagging = (error: SyncError) => Deferred.doneUnsafe(lagging, Effect.succeed(error))

			const transaction = createTransaction({
				autoCommit: true,
				mutationFn: async (params) => {
					// TanStack commits (and calls this) once the optimistic change is in the collections.
					enter({ _tag: "Applied" })
					const exit = await Effect.runPromiseExitWith(context)(
						Effect.gen(function* () {
							mutationResult = yield* mutate(variables, {
								mutateResult,
								transaction: params.transaction,
							}).pipe(Effect.tapCause(() => Effect.sync(() => enter({ _tag: "RpcFailed" }))))
							const txid = mutationResult.transactionId
							enter({ _tag: "Sent", txid })
							yield* syncAllCollections(normalizedCollections, txid, syncTimeout).pipe(
								Effect.catchTag("SyncError", (error) => {
									if (!isSyncTimeout(error)) return Effect.fail(error)
									// The server has the write: keep the optimistic change, answer the caller,
									// and hold the transaction until the stream passes it.
									enter({ _tag: "Lagging", txid })
									answerLagging(error)
									// Keeps waiting across a host timer's maximum: only the source refusing or
									// closing ends a lagging write.
									return syncAllCollections(
										normalizedCollections,
										txid,
										LAGGING_SYNC_TIMEOUT_MS,
									).pipe(Effect.retry({ while: isSyncTimeout }))
								}),
								Effect.tapCause(() => Effect.sync(() => enter({ _tag: "SyncFailed", txid }))),
							)
							enter({ _tag: "Confirmed", txid })
							return mutationResult.data
						}),
					)
					if (Exit.isSuccess(exit)) return exit.value
					failure = exit.cause
					throw new OptimisticActionError({ message: "Optimistic mutation failed" })
				},
			})

			// Apply the optimistic change synchronously; `autoCommit` then runs `mutationFn`.
			transaction.mutate(() => {
				mutateResult = onMutate(variables)
			})

			// TanStack completes an empty transaction without running `mutationFn`: the RPC would never
			// run and the result would be undefined. An action with nothing to show first is a plain RPC
			// plus `awaitSeqEffect`, not an optimistic action.
			if (transaction.mutations.length === 0) {
				return yield* Effect.die(
					new Error(
						"optimisticAction: onMutate changed no collection, so the mutation would never run",
					),
				)
			}

			const persisted = yield* Effect.exit(
				Effect.raceFirst(
					Effect.tryPromise({
						try: () => transaction.when("settled"),
						catch: (cause) =>
							new OptimisticActionError({ message: "Optimistic action failed", cause }),
					}).pipe(Effect.as(undefined)),
					Deferred.await(lagging),
				),
			)

			if (Exit.isSuccess(persisted) && persisted.value !== undefined) {
				// `Lagging`: delivered, not yet streamed back. The optimistic change stays.
				return yield* persisted.value
			}

			if (Exit.isFailure(persisted)) {
				// TanStack rolls back a transaction whose `mutationFn` rejected; this covers any other rejection.
				if (transaction.state !== "completed" && transaction.state !== "failed") {
					// Best effort: the failure below is what the caller needs to see.
					yield* Effect.ignore(Effect.try(() => transaction.rollback()))
				}
				return yield* failure === undefined
					? Effect.failCause(persisted.cause)
					: Effect.failCause(failure)
			}

			return {
				data: mutationResult.data,
				mutateResult,
				transactionId: mutationResult.transactionId,
			}
		})
}
