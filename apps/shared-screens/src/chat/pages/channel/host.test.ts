/** What the page's lists leave to it (`pageListHostLayer`): where a tapped attachment opens. */
import { assert, describe, it } from "@effect/vitest"
import { MessageId } from "@hazel/schema"
import { Effect, Layer, Ref, Stream } from "effect"
import { Navigator } from "../../../app/navigator"
import { AppRequests } from "../../../app/requests"
import { MessageListHost } from "../../hosted"
import { MessageListControl } from "../../live"
import { ChannelPageEvents, ChannelPageHost, type PageEvent, pageListHostLayer } from "./host"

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
