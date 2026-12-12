/** What the page's lists leave to it (`pageListHostLayer`): where a tapped attachment opens. */
import { assert, describe, it } from "@effect/vitest"
import { MessageId } from "@hazel/schema"
import { Effect, Layer, Option, Ref, Stream, SubscriptionRef } from "effect"
import { Navigator } from "../../../app/navigator"
import { AppRequests } from "../../../app/requests"
import { MessageListHost } from "../../hosted"
import { MessageListControl } from "../../live"
import { ScreenInFront } from "../../../app/in-front"
import { ChannelPageEvents, ChannelPageHost, type PageEvent, pageInFront, pageListHostLayer } from "./host"

const photo = { id: "p", kind: "image" as const, name: "p.png", url: "https://cdn.test/p" }
const video = { id: "v", kind: "video" as const, name: "v.mp4", url: "https://cdn.test/v" }
const messageId = MessageId.make("00000004-0000-4000-8000-000000000001")

/** Opens the message's `index`th medium on a host whose viewer does or does not play videos. */
const openOn = (viewsVideo: boolean, index: number) =>
	Effect.gen(function* () {
		const published = yield* Ref.make<ReadonlyArray<PageEvent>>([])
		const opened = yield* Ref.make<ReadonlyArray<string>>([])
		const host = yield* Effect.provide(
			Effect.service(MessageListHost),
			pageListHostLayer.pipe(
				Layer.provide(
					Layer.mergeAll(
						Layer.succeed(ChannelPageEvents, {
							publish: (event) => Ref.update(published, (all) => [...all, event]),
							events: Stream.empty,
						}),
						Layer.succeed(MessageListControl, {
							send: () => Effect.void,
							of: () => Stream.empty,
						}),
						Layer.succeed(AppRequests, { send: () => Effect.void }),
						Layer.succeed(Navigator, {
							open: (href) => Ref.update(opened, (all) => [...all, href]),
							replace: () => Effect.void,
							back: Effect.void,
						}),
						Layer.succeed(ChannelPageHost, {
							hotkeys: () => Stream.empty,
							typing: Stream.empty,
							windowFocus: Stream.make(true),
							dragging: Stream.make(false),
							readThreadWidth: Effect.succeed(null),
							saveThreadWidth: () => Effect.void,
							viewsVideo,
							panelCoversPage: Stream.make(false),
						}),
					),
				),
			),
		)
		const media = [photo, video]
		yield* host.openAttachment({
			_tag: "OpenAttachment",
			messageId,
			attachmentId: media[index]!.id,
			url: media[index]!.url,
			index,
			media,
		})
		return { published: yield* Ref.get(published), opened: yield* Ref.get(opened) }
	})

describe("pageListHostLayer", () => {
	it.effect("a video opens in the viewer where it plays them", () =>
		Effect.gen(function* () {
			const { published, opened } = yield* openOn(true, 1)
			assert.deepStrictEqual(published, [{ _tag: "OpenMedia", items: [photo, video], index: 1 }])
			assert.deepStrictEqual(opened, [])
		}),
	)

	it.effect("where the viewer shows pictures only, a video opens as a file does", () =>
		Effect.gen(function* () {
			const { published, opened } = yield* openOn(false, 1)
			assert.deepStrictEqual(published, [])
			assert.deepStrictEqual(opened, [video.url])
			// The picture beside it still opens in the viewer, without the video.
			const picture = yield* openOn(false, 0)
			assert.deepStrictEqual(picture.published, [{ _tag: "OpenMedia", items: [photo], index: 0 }])
		}),
	)
})

describe("pageInFront", () => {
	const href = "/acme/chat/c1"
	const first = (isPanelOpen: boolean, host: Layer.Layer<ChannelPageHost>) =>
		Effect.gen(function* () {
			const front = yield* ScreenInFront
			yield* front.set(href)
			return yield* Stream.runHead(pageInFront(href, isPanelOpen))
		}).pipe(Effect.provide(Layer.merge(ScreenInFront.layer, host)))
	/** A wide host's: the panel beside the messages. */
	const beside = Layer.effect(
		ChannelPageHost,
		Effect.map(Effect.service(ChannelPageHost), (host) => ({
			...host,
			panelCoversPage: Stream.make(false),
		})),
	).pipe(Layer.provide(ChannelPageHost.touch))

	it.effect("a phone's panel, pushed over the messages, covers the page", () =>
		Effect.gen(function* () {
			assert.deepStrictEqual(yield* first(true, ChannelPageHost.touch), Option.some(false))
			// Closed again (back from the thread or details): in front, and a clear owed goes out.
			assert.deepStrictEqual(yield* first(false, ChannelPageHost.touch), Option.some(true))
		}),
	)

	it.effect("a panel beside the messages leaves the page in front", () =>
		Effect.gen(function* () {
			assert.deepStrictEqual(yield* first(true, beside), Option.some(true))
		}),
	)

	it.effect("a window that narrows until the panel covers the messages takes the page out of front", () =>
		Effect.gen(function* () {
			// Wide, then narrow (the browser's `(width < 48rem)` turning true) with the thread open.
			const narrow = yield* SubscriptionRef.make(false)
			const narrowing = Layer.effect(
				ChannelPageHost,
				Effect.map(Effect.service(ChannelPageHost), (host) => ({
					...host,
					panelCoversPage: SubscriptionRef.changes(narrow),
				})),
			).pipe(Layer.provide(ChannelPageHost.touch))
			const seen = yield* Effect.gen(function* () {
				const front = yield* ScreenInFront
				yield* front.set(href)
				return yield* Stream.runCollect(
					pageInFront(href, true).pipe(
						// The window narrows once the page has said it is in front.
						Stream.tap((inFront) => (inFront ? SubscriptionRef.set(narrow, true) : Effect.void)),
						Stream.take(2),
					),
				)
			}).pipe(Effect.provide(Layer.merge(ScreenInFront.layer, narrowing)))
			assert.deepStrictEqual([...seen], [true, false])
		}),
	)
})
