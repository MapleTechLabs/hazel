/**
 * The screen in front, on a host that keeps screens alive out of sight (the phone: a page under one
 * pushed over it, another tab's stack). A kept page keeps its Subscriptions but not new props, so
 * it asks here whether it is the one the user sees. A host without it (the web, one page at a time)
 * has every page in front.
 */
import { Context, Effect, Layer, Option, Stream, SubscriptionRef } from "effect"

export class ScreenInFront extends Context.Service<
	ScreenInFront,
	{
		/** The visible screen's href; null until the shell says. */
		readonly href: Stream.Stream<string | null>
		readonly set: (href: string | null) => Effect.Effect<void>
	}
>()("hazel/app/ScreenInFront") {
	static readonly layer = Layer.effect(
		this,
		Effect.map(SubscriptionRef.make<string | null>(null), (ref) => ({
			href: SubscriptionRef.changes(ref),
			set: (href: string | null) => SubscriptionRef.set(ref, href),
		})),
	)
}

/** An href's path: a screen's query (`?messageId=`) is the same screen. */
const pathOf = (href: string) => href.split(/[?#]/)[0]

/** Whether the screen at `href` is in front: always where the host keeps no screen out of sight. */
export const isInFront = (href: string): Stream.Stream<boolean> =>
	Stream.unwrap(
		Effect.map(Effect.serviceOption(ScreenInFront), (found) =>
			Option.match(found, {
				onNone: () => Stream.make(true),
				onSome: ({ href: front }) =>
					front.pipe(
						Stream.map((top) => top === null || pathOf(top) === pathOf(href)),
						Stream.changes,
					),
			}),
		),
	)
