/**
 * How deep in a chain of Worker and object calls this object's next outgoing call would be.
 *
 * Cloudflare refuses a call more than 16 deep ("Subrequest depth limit exceeded"). An object has
 * one I/O context for all its requests, and workerd books an outgoing call on the newest request
 * open there, not on the one whose code makes it. So while two objects deliver to each other (an
 * org sends a channel its imported messages, the channel sends back their search entries), every
 * delivery is booked on the other's last one and the depth only grows, however short each chain is.
 *
 * Each delivery therefore carries its depth (`ApplyEffectRequest.depth`), and an object's drain
 * pauses at `MAX_DELIVERY_DEPTH`: its alarm, an event nobody called, goes on from depth 0.
 */
import { Context, Effect } from "effect"

/**
 * No outbox delivery is made from this depth on. Well under 16: a delivery makes calls of its own
 * (D1, a provider, an urgent delivery), and a depth is not known for every call (`call`, `invoke`).
 */
export const MAX_DELIVERY_DEPTH = 8

/** An alarm or a socket's event: nothing called the object. */
export const EVENT_DEPTH = 0
/** A call from the api Worker, or from a sender that does not say. */
export const WORKER_CALL_DEPTH = 1

/**
 * The depth a call made while delivering an outbox row arrives with (`CallRequest.depth`), set by the
 * delivery (`./effects/deliver.ts`); `undefined` elsewhere.
 */
export const DeliveryCallDepth = Context.Reference<number | undefined>("@hazel/backend/DeliveryCallDepth", {
	defaultValue: () => undefined,
})

export interface CallDepth {
	/** Run an entry point's work as a request that arrived at `depth`. */
	readonly during: (depth: number) => <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
	/** The deepest request an outgoing call made now may be booked on. */
	readonly current: () => number
}

export const makeCallDepth = (): CallDepth => {
	// The newest request can stay open after it answered, for the deliveries started then; an older
	// one becomes the newest again when a later one ends first. So count both kinds.
	let newest = EVENT_DEPTH
	const running = new Set<{ readonly depth: number }>()
	return {
		during: (depth) => (work) =>
			Effect.suspend(() => {
				const request = { depth }
				newest = depth
				running.add(request)
				return Effect.ensuring(
					work,
					Effect.sync(() => running.delete(request)),
				)
			}),
		current: () => {
			let deepest = newest
			for (const { depth } of running) deepest = Math.max(deepest, depth)
			return deepest
		},
	}
}
