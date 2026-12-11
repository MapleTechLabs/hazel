import { Effect, Option, Queue, Schema, Stream } from "effect"
import * as KeyValueStore from "effect/persistence/KeyValueStore"
import { streamFromEvent, streamFromEventFilterMap } from "~/lib/dom-streams"
import { localStorageLayer } from "~/lib/platform-storage/web-storage"
import { ACTIVITY_THROTTLE_MS } from "./model"

/**
 * `lastActivityAtom`'s browser wiring: local input events, and activity other tabs share through a
 * BroadcastChannel (or the page's local storage, whose `storage` event other tabs see, where that
 * is missing).
 */

const CHANNEL_NAME = "hazel:presence-activity"
const STORAGE_KEY = "hazel:presence-activity:last"
// One id per tab for the page lifetime; module evaluation runs once per tab, outside any update.
const tabId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}`

const ActivityEnvelope = Schema.Struct({
	type: Schema.Literal("activity"),
	at: Schema.Finite,
	tabId: Schema.String,
})
const StoredActivity = Schema.Struct({ ...ActivityEnvelope.fields, nonce: Schema.Finite })
const decodeEnvelope = Schema.decodeUnknownOption(ActivityEnvelope)
const decodeEnvelopeJson = Schema.decodeUnknownOption(Schema.fromJsonString(ActivityEnvelope))

const fromOtherTab = (envelope: Option.Option<typeof ActivityEnvelope.Type>) =>
	envelope.pipe(
		Option.filter((found) => found.tabId !== tabId),
		Option.map((found) => found.at),
	)

const hasBroadcastChannel = () => typeof BroadcastChannel !== "undefined"

/**
 * `broadcastActivity`: tell the other tabs this one saw input at `at`. A channel per post (at most
 * one a second) keeps no handle alive between Commands; posted messages still arrive after `close`.
 */
export const broadcastActivity = (at: number): Effect.Effect<void> =>
	(hasBroadcastChannel()
		? Effect.acquireUseRelease(
				Effect.try(() => new BroadcastChannel(CHANNEL_NAME)),
				(sender) => Effect.try(() => sender.postMessage({ type: "activity", at, tabId })),
				(sender) => Effect.sync(() => sender.close()),
			)
		: KeyValueStore.KeyValueStore.use((store) =>
				// The nonce makes every write a change, so the other tabs' `storage` event fires each time.
				KeyValueStore.toSchemaStore(store, StoredActivity).set(STORAGE_KEY, {
					type: "activity",
					at,
					tabId,
					nonce: Math.random(),
				}),
			).pipe(Effect.provide(localStorageLayer))
	).pipe(Effect.ignore)

const ACTIVITY_EVENTS = ["mousemove", "keydown", "scroll", "click", "touchstart"] as const

/** Local input (and the tab becoming visible), at most once per throttle window. */
export const localActivity: Stream.Stream<number> = Stream.suspend(() => {
	let lastEmittedMs = Number.NEGATIVE_INFINITY
	const inputs = ACTIVITY_EVENTS.map((type) =>
		streamFromEvent({
			target: window,
			type,
			mapEvent: () => undefined,
			options: { passive: true },
		}),
	)
	const visible = streamFromEventFilterMap({
		target: document,
		type: "visibilitychange",
		filterMapEvent: () =>
			document.visibilityState === "visible" ? Option.some(undefined) : Option.none(),
	})
	return Stream.mergeAll([...inputs, visible], { concurrency: "unbounded" }).pipe(
		Stream.map(() => Date.now()),
		Stream.filter((atMs) => {
			if (atMs - lastEmittedMs < ACTIVITY_THROTTLE_MS) return false
			lastEmittedMs = atMs
			return true
		}),
	)
})

/** Activity timestamps other tabs broadcast. */
export const remoteActivity: Stream.Stream<number> = Stream.suspend(() =>
	hasBroadcastChannel()
		? Stream.callback<number>((queue) =>
				Effect.acquireRelease(
					Effect.sync(() => {
						const channel = new BroadcastChannel(CHANNEL_NAME)
						channel.addEventListener("message", (event) =>
							Option.map(fromOtherTab(decodeEnvelope(event.data)), (at) =>
								Queue.offerUnsafe(queue, at),
							),
						)
						return channel
					}),
					(channel) => Effect.sync(() => channel.close()),
				).pipe(Effect.flatMap(() => Effect.never)),
			)
		: streamFromEventFilterMap({
				target: window,
				type: "storage",
				filterMapEvent: (event) =>
					event.key === STORAGE_KEY && event.newValue !== null
						? fromOtherTab(decodeEnvelopeJson(event.newValue))
						: Option.none(),
			}),
)

const isWindowFocusedNow = () => document.hasFocus() && document.visibilityState === "visible"

/**
 * Whether the window is focused and visible: now, then on every focus, blur and visibility change.
 * The listeners attach before the first reading and each event reads the state as it fires, so
 * a change right after start is not lost and a later one cannot stand in for it.
 */
export const windowFocus: Stream.Stream<boolean> = Stream.callback<boolean>((queue) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const read = () => Queue.offerUnsafe(queue, isWindowFocusedNow())
			window.addEventListener("focus", read)
			window.addEventListener("blur", read)
			document.addEventListener("visibilitychange", read)
			read()
			return read
		}),
		(read) =>
			Effect.sync(() => {
				window.removeEventListener("focus", read)
				window.removeEventListener("blur", read)
				document.removeEventListener("visibilitychange", read)
			}),
	).pipe(Effect.flatMap(() => Effect.never)),
)
