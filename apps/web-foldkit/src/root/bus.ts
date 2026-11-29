/**
 * What the shell's children ask of the shell from outside its view: native pages' requests
 * (`shared-screens/src/app/requests.ts`, sent by `commands.ts`'s Layer) and Activity's "Mark all as
 * read" (`children.ts`). The shell's `appRequests` Subscription receives them.
 */
import type { AppRequest } from "@hazel/shared-screens/app/requests"
import { Effect, Queue, Stream } from "effect"

export type BusEvent =
	/** What a page asks the app for; the shell acts on it. */
	| { readonly _tag: "AppRequest"; readonly request: AppRequest }
	/** Activity's sidebar: every unread notification read. */
	| { readonly _tag: "MarkAllRead" }
	/** The voice bar's mic switch, for the connected call (`voice/engine.ts`). */
	| { readonly _tag: "VoiceControl"; readonly muted: boolean }

const listeners = new Set<(event: BusEvent) => void>()

export const publish = (event: BusEvent): void => {
	for (const listener of listeners) listener(event)
}

/** Every event published while the stream runs. */
export const events: Stream.Stream<BusEvent> = Stream.callback<BusEvent>((queue) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const listener = (event: BusEvent) => Queue.offerUnsafe(queue, event)
			listeners.add(listener)
			return listener
		}),
		(listener) => Effect.sync(() => listeners.delete(listener)),
	),
)

/** The events of one kind, as their payloads. */
export const eventsOf = <Tag extends BusEvent["_tag"]>(
	tag: Tag,
): Stream.Stream<Extract<BusEvent, { _tag: Tag }>> =>
	events.pipe(Stream.filter((event): event is Extract<BusEvent, { _tag: Tag }> => event._tag === tag))
