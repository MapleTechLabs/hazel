/**
 * A camera or a screen captured for a call that may be over by the time the browser hands it over.
 *
 * The browser asks first (a permission prompt, a picker), for as long as the user leaves it open,
 * and nothing cancels that. Left to the SDK, a capture answered after the call was left starts
 * anyway and stays on until the SDK gives up publishing it, which takes seconds: a camera on after
 * hanging up. So the call captures first and publishes second, each as an Effect of the call's: a
 * capture interrupted while the browser asks stops what it is handed later, and one interrupted (or
 * refused) while it publishes stops everything it captured.
 */
import { Effect } from "effect"

export interface Stoppable {
	readonly stop: () => void
}

const stopAll = (tracks: ReadonlyArray<Stoppable>) => {
	for (const track of tracks) track.stop()
}

/**
 * What `acquire` hands over, once the user answered. Interrupted before that (the call was left),
 * it stops the tracks the browser hands over later instead.
 */
export const captureTracks = <T extends Stoppable, E>(
	acquire: () => Promise<ReadonlyArray<T>>,
	onFailure: (cause: unknown) => E,
): Effect.Effect<ReadonlyArray<T>, E> =>
	Effect.callback<ReadonlyArray<T>, E>((resume) => {
		let isWaiting = true
		// Through a promise, so an `acquire` that throws before it returns one is refused like one
		// that rejects.
		Promise.resolve()
			.then(acquire)
			.then(
				(tracks) => {
					if (!isWaiting) return stopAll(tracks)
					isWaiting = false
					resume(Effect.succeed(tracks))
				},
				(cause: unknown) => {
					if (!isWaiting) return
					isWaiting = false
					resume(Effect.fail(onFailure(cause)))
				},
			)
		return Effect.sync(() => {
			isWaiting = false
		})
	})

/**
 * Captures with `acquire` and publishes each track. Whatever does not end published (a publish that
 * failed, the call left meanwhile) is stopped: nothing captured outlives the attempt.
 */
export const publishCaptured = <T extends Stoppable, E>(options: {
	readonly acquire: () => Promise<ReadonlyArray<T>>
	readonly onFailure: (cause: unknown) => E
	readonly publish: (track: T) => Effect.Effect<void, E>
}): Effect.Effect<void, E> =>
	// Interruptible only while the browser asks and while it publishes. The capture's resume runs
	// on into the publish at once, but a fiber may yield between the two (its run budget), and the
	// call left then would skip the stop below: the tracks would stay on.
	Effect.uninterruptibleMask((restore) =>
		Effect.flatMap(restore(captureTracks(options.acquire, options.onFailure)), (tracks) =>
			restore(Effect.forEach(tracks, options.publish, { discard: true })).pipe(
				Effect.onError(() => Effect.sync(() => stopAll(tracks))),
			),
		),
	)
