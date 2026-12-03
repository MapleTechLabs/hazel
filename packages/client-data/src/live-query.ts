import {
	type Collection,
	createLiveQueryCollection,
	type InitialQueryBuilder,
	type QueryBuilder,
} from "@tanstack/db"
import { Effect, Queue, Stream } from "effect"
import { type SyncHub, sourceKey } from "@hazel/effect-db-collection"

/** How long a query may stay unloaded before it counts as stalled. */
const STALL_AFTER_MS = 10_000

/** A failed source is often retried within a moment; only a failure that lasts this long is reported. */
const ERROR_GRACE_MS = 3_000

export interface LiveQueryOptions<Message> {
	/**
	 * Sent once when the query has not loaded after `stallAfterMs`, or its data source has failed
	 * for a few seconds. Data that arrives later is still emitted, so the screen can recover.
	 */
	readonly onStalled?: () => Message
	readonly stallAfterMs?: number
	/**
	 * An empty result is held back until this settles, then sent: for a query whose sources are a
	 * guess until they settle, where empty only means "not found" afterwards. Still unsettled after
	 * `stallAfterMs`, it counts as stalled.
	 */
	readonly holdEmptyUntil?: EmptyHold
}

/** When an empty result means "none": `subscribe` calls back whenever `isSettled` may have changed. */
export interface EmptyHold {
	readonly isSettled: () => boolean
	readonly subscribe: (onChange: () => void) => () => void
}

/**
 * Bridges a TanStack DB live query into a Stream of messages: emits the
 * full result set once the query is ready and again after every change.
 *
 * This is the `useLiveQuery` equivalent. The query builder is the same one the
 * legacy hook uses, so filtering, joins and row order match the React app exactly.
 * `toMessage` also gets the time (epoch ms) taken just before the rows were read: anything
 * written after it may be missing from them.
 */
export const liveQueryStream = <Row, Message>(
	query: (q: InitialQueryBuilder) => QueryBuilder<any>,
	toMessage: (rows: ReadonlyArray<Row>, readAt: number) => Message,
	options: LiveQueryOptions<Message> = {},
): Stream.Stream<Message> =>
	Stream.callback<Message>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const collection = createLiveQueryCollection({ query, startSync: true })
				const hold = options.holdEmptyUntil
				const isHeld = (rows: ReadonlyArray<Row>) =>
					rows.length === 0 && hold !== undefined && !hold.isSettled()
				let isEmptyHeld = false
				const emit = () => {
					const readAt = Date.now()
					const rows = collection.toArray as ReadonlyArray<Row>
					isEmptyHeld = isHeld(rows)
					if (isEmptyHeld) return
					// A throw here would end in TanStack's change callback, and the screen would wait
					// for rows forever without a word (a cached row missing a field did once). Say so,
					// and report the query stalled; a later change is tried again.
					let message: Message
					try {
						message = toMessage(rows, readAt)
					} catch (cause) {
						console.error(`Live query on "${collection.id}" could not map its rows`, cause)
						if (options.onStalled !== undefined) Queue.offerUnsafe(queue, options.onStalled())
						return
					}
					Queue.offerUnsafe(queue, message)
				}
				// A held empty result goes out once the hold settles.
				const unsubscribeHold =
					hold?.subscribe(() => {
						if (isEmptyHeld && hold.isSettled()) emit()
					}) ?? (() => {})
				// A loaded query whose empty result stays held is stalled too (`watchStall` covers
				// one still loading).
				const holdTimer =
					hold === undefined || options.onStalled === undefined
						? undefined
						: setTimeout(() => {
								if (collection.isReady() && isHeld(collection.toArray as ReadonlyArray<Row>))
									Queue.offerUnsafe(queue, options.onStalled!())
							}, options.stallAfterMs ?? STALL_AFTER_MS)
				// `includeInitialState: false` passes every later change; left unset, TanStack drops
				// deletes of rows that existed before this subscription.
				const subscription = collection.subscribeChanges(emit, { includeInitialState: false })
				collection.onFirstReady(emit)
				const watchdog = options.onStalled
					? watchStall(
							collection,
							options.onStalled,
							options.stallAfterMs ?? STALL_AFTER_MS,
							emit,
							(message) => Queue.offerUnsafe(queue, message),
						)
					: () => {}
				return {
					collection,
					subscription,
					watchdog: () => {
						watchdog()
						unsubscribeHold()
						clearTimeout(holdTimer)
					},
				}
			}),
			({ collection, subscription, watchdog }) =>
				// A failed cleanup must not take the app down; the query is gone either way.
				Effect.tryPromise(async () => {
					watchdog()
					subscription.unsubscribe()
					await collection.cleanup()
				}).pipe(Effect.ignore),
		).pipe(Effect.flatMap(() => Effect.never)),
	)

/**
 * Reports a query that is not loading, and re-emits its rows when a failed source recovers
 * (a recovery need not change any row, so `subscribeChanges` may stay quiet). Returns the cleanup.
 */
export const watchStall = <Message>(
	collection: Pick<Collection<any, any>, "status" | "on">,
	onStalled: () => Message,
	stallAfterMs: number,
	emit: () => void,
	offer: (message: Message) => void,
): (() => void) => {
	let isReported = false
	let timer: ReturnType<typeof setTimeout> | undefined
	const report = () => {
		timer = undefined
		if (isReported || collection.status === "ready") return
		isReported = true
		offer(onStalled())
	}
	const schedule = (ms: number) => {
		clearTimeout(timer)
		timer = setTimeout(report, ms)
	}
	if (collection.status !== "ready") schedule(stallAfterMs)
	const unsubscribe = collection.on("status:change", ({ status, previousStatus }) => {
		if (status === "error" || status === "crashed") schedule(ERROR_GRACE_MS)
		if (status === "ready") {
			clearTimeout(timer)
			isReported = false
			if (previousStatus === "error") emit()
		}
	})
	return () => {
		clearTimeout(timer)
		unsubscribe()
	}
}

/**
 * Holds `channel:<id>` open for each id while the stream runs, for rows no query can name by
 * channel (a join on a message id). The channel collections get the rows from the open sources.
 */
export const retainChannels = (
	syncHub: Pick<SyncHub, "retain">,
	channelIds: ReadonlyArray<string>,
): Stream.Stream<never> =>
	channelIds.length === 0
		? Stream.never
		: Stream.callback<never>(() =>
				Effect.acquireRelease(
					Effect.sync(() => syncHub.retain(channelIds.map((id) => sourceKey("channel", id)))),
					(retention) => Effect.sync(() => retention.release()),
				).pipe(Effect.flatMap(() => Effect.never)),
			)

/**
 * `retainChannels` that also says when their rows are in: one `void` once every channel has
 * settled (its snapshot, or the rows kept from an earlier load), or at once for no channels, then
 * holds them open as `retainChannels` does. A screen waits for it to draw rows that join on a
 * channel's messages in their final form, instead of redrawing each as its preview arrives.
 */
export const retainChannelsSettled = (
	syncHub: Pick<SyncHub, "retain">,
	channelIds: ReadonlyArray<string>,
): Stream.Stream<void> =>
	channelIds.length === 0
		? Stream.concat(Stream.succeed(undefined), Stream.never)
		: Stream.callback<void>((queue) =>
				Effect.acquireRelease(
					Effect.sync(() => {
						const retention = syncHub.retain(channelIds.map((id) => sourceKey("channel", id)))
						// A refused channel settles too: its row keeps its fallback text.
						void retention.settled.then(() => Queue.offerUnsafe(queue, undefined))
						return retention
					}),
					(retention) => Effect.sync(() => retention.release()),
				).pipe(Effect.flatMap(() => Effect.never)),
			)
