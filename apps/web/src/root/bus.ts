/**
 * What the shell's children ask of the shell from outside its view: native pages' requests
 * (`shared-screens/src/app/requests.ts`, sent by `commands.ts`'s Layer) and Activity's "Mark all as
 * read" (`children.ts`). The shell's `appRequests` Subscription receives them.
 *
 * One `AppBus` (a `PubSub`) per page; `publish` / `events` are its edges for the shell's
 * synchronous callbacks and the call engine.
 */
import type { AppRequest } from "@hazel/shared-screens/app/requests"
import { Context, Effect, Layer, PubSub, type Scope, Stream } from "effect"

export type BusEvent =
	/** What a page asks the app for; the shell acts on it. */
	| { readonly _tag: "AppRequest"; readonly request: AppRequest }
	/** Activity's sidebar: every unread notification read. */
	| { readonly _tag: "MarkAllRead" }

/** The bus: every event to every subscriber, through a `PubSub`. */
export class AppBus extends Context.Service<AppBus>()("hazel/web/AppBus", {
	make: Effect.map(PubSub.unbounded<BusEvent>(), (pubsub) => ({
		publish: (event: BusEvent): Effect.Effect<void> => Effect.asVoid(PubSub.publish(pubsub, event)),
		/** Every event published while the stream runs. */
		events: Stream.fromPubSub(pubsub),
		/** Every event published from now on, kept until the stream takes it: for one reader. */
		subscribed: Effect.map(PubSub.subscribe(pubsub), Stream.fromSubscription),
	})),
}) {
	static readonly layer = Layer.effect(this, this.make)
}

/**
 * The page's one bus. EDGE: made as the module loads, because its publishers are callbacks the
 * shared Layers call synchronously (`appRequestsLayer`, `MarkAllNotificationsRead.layerWith`).
 */
const bus: AppBus["Service"] = Effect.runSync(AppBus.make)

/** Publishes `event` now: the bus is unbounded, so this never waits. */
export const publish = (event: BusEvent): void => Effect.runSync(bus.publish(event))

/** Every event published while the stream runs. */
export const events: Stream.Stream<BusEvent> = bus.events

/** Every event published from now on, kept until the stream takes it: for one reader. */
export const subscribed: Effect.Effect<Stream.Stream<BusEvent>, never, Scope.Scope> = bus.subscribed
