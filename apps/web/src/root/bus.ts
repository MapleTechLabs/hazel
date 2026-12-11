/**
 * What the shell's children ask of the shell from outside its view: native pages' requests
 * (`shared-screens/src/app/requests.ts`, sent by `commands.ts`'s Layer) and Activity's "Mark all as
 * read" (`children.ts`). The shell's `appRequests` Subscription receives them.
 *
 * One `AppBus` (a `PubSub`) per page; `publish` / `listen` / `events` are its edges for the shell's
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
		/** A subscription for the scope; it hears every event published once this returns. */
		subscribe: PubSub.subscribe(pubsub),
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

/** `listener` hears every event from now until the scope closes; it is listening once this returns. */
export const listen = (listener: (event: BusEvent) => void): Effect.Effect<void, never, Scope.Scope> =>
	Effect.flatMap(bus.subscribe, (subscription) =>
		Stream.fromSubscription(subscription).pipe(
			Stream.runForEach((event) => Effect.sync(() => listener(event))),
			Effect.forkScoped,
			Effect.asVoid,
		),
	)

/** Every event published while the stream runs. */
export const events: Stream.Stream<BusEvent> = bus.events

/** The events of one kind, as their payloads. */
export const eventsOf = <Tag extends BusEvent["_tag"]>(
	tag: Tag,
): Stream.Stream<Extract<BusEvent, { _tag: Tag }>> =>
	events.pipe(Stream.filter((event): event is Extract<BusEvent, { _tag: Tag }> => event._tag === tag))
