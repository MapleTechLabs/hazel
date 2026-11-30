/**
 * What the shell's children ask of the shell from outside its view: native pages' requests
 * (`shared-screens/src/app/requests.ts`, sent by `commands.ts`'s Layer) and Activity's "Mark all as
 * read" (`children.ts`). The shell's `appRequests` Subscription receives them.
 */
import type { AppRequest } from "@hazel/shared-screens/app/requests"
import { Effect, Queue, type Scope, Stream } from "effect"
import type { VoiceControl } from "../voice/protocol"

export type BusEvent =
	/** What a page asks the app for; the shell acts on it. */
	| { readonly _tag: "AppRequest"; readonly request: AppRequest }
	/** Activity's sidebar: every unread notification read. */
	| { readonly _tag: "MarkAllRead" }
	/** What the call asks of its running session: the mic, deafen, volumes, devices (`voice/engine.ts`). */
	| { readonly _tag: "VoiceControl"; readonly control: VoiceControl }

const listeners = new Set<(event: BusEvent) => void>()

export const publish = (event: BusEvent): void => {
	for (const listener of listeners) listener(event)
}

/** `listener` hears every event from now until the scope closes; it is listening once this returns. */
export const listen = (listener: (event: BusEvent) => void): Effect.Effect<void, never, Scope.Scope> =>
	Effect.acquireRelease(
		Effect.sync(() => {
			listeners.add(listener)
		}),
		() => Effect.sync(() => listeners.delete(listener)),
	)

/** Every event published while the stream runs. */
export const events: Stream.Stream<BusEvent> = Stream.callback<BusEvent>((queue) =>
	listen((event) => Queue.offerUnsafe(queue, event)),
)

/** The events of one kind, as their payloads. */
export const eventsOf = <Tag extends BusEvent["_tag"]>(
	tag: Tag,
): Stream.Stream<Extract<BusEvent, { _tag: Tag }>> =>
	events.pipe(Stream.filter((event): event is Extract<BusEvent, { _tag: Tag }> => event._tag === tag))
