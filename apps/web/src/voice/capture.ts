/**
 * A camera or a screen captured for a call that may be over by the time the browser hands it over.
 *
 * The browser asks first (a permission prompt, a picker), for as long as the user leaves it open,
 * and nothing cancels that. Left to the SDK, a capture answered after the call was left starts
 * anyway and stays on until the SDK gives up publishing it, which takes seconds: a camera on after
 * hanging up. So the call captures first and publishes second, and stops what it captured the
 * moment it finds the call left: before publishing, and again after, for a call left in between.
 * What is captured and not yet published is also in `pending`, for the leaving itself to stop.
 */

/** The call was left while the capture waited: nothing failed, and nothing is to be said. */
export class CallLeft extends Error {
	override readonly name = "CallLeft"
}

interface Stoppable {
	readonly stop: () => void
}

export const publishCaptured = async <T extends Stoppable>(options: {
	/** Asks the browser; resolves once the user answered. */
	readonly acquire: () => Promise<ReadonlyArray<T>>
	readonly publish: (track: T) => Promise<void>
	readonly isLeft: () => boolean
	/** Captured and not published yet. */
	readonly pending: Set<Stoppable>
}): Promise<void> => {
	const tracks = await options.acquire()
	const stopAll = () => {
		for (const track of tracks) track.stop()
	}
	if (options.isLeft()) {
		stopAll()
		throw new CallLeft()
	}
	for (const track of tracks) options.pending.add(track)
	try {
		for (const track of tracks) await options.publish(track)
	} catch (cause) {
		stopAll()
		throw options.isLeft() ? new CallLeft() : cause
	} finally {
		for (const track of tracks) options.pending.delete(track)
	}
	if (options.isLeft()) {
		stopAll()
		throw new CallLeft()
	}
}
