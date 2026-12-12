/**
 * What the channel page (`ChannelPage.ts`) asks of its platform, and how its children reach it.
 * `ChannelPageHost` is the platform's: the channel shortcuts on the user's keys, typing and pasting
 * outside any field, the window's focus, files dragged over the page and the thread panel's stored
 * width (the web's is `web/src/root/channel-page-host.ts`). `ChannelPageEvents` carries what
 * the page's lists and composers tell it (a thread, an attachment, a send) back to it.
 */
import { ChannelId, MessageId } from "@hazel/schema"
import { Content } from "@hazel/ui/vocabulary/index"
import { Context, Effect, Layer, PubSub, Schema, Stream } from "effect"
import { KeyCombo } from "../../../lib/keybindings/key-combo"
import { ComposerHost, ComposerNotice, ComposerRequests } from "../../composer/host"
import { HeldFile } from "../../composer/model"
import { MessageListHost } from "../../hosted"
import { MessageListControl } from "../../live"
import { isInFront } from "../../../app/in-front"
import { Navigator } from "../../../app/navigator"
import { AppRequest, AppRequests } from "../../../app/requests"

/** Discord's channel shortcuts the page owns. */
export const ChannelHotkey = Schema.Literals([
	"EmojiPicker",
	"GifPicker",
	"Upload",
	"Pins",
	"ScrollUp",
	"ScrollDown",
	"MarkRead",
])
export type ChannelHotkey = typeof ChannelHotkey.Type

/** The keymap actions the page binds (`appKeymap`'s ids), each on the user's key or none. */
export const CHANNEL_ACTIONS = [
	"channel.emojiPicker",
	"channel.gifPicker",
	"channel.upload",
	"channel.pins",
	"channel.scrollUp",
	"channel.scrollDown",
	"channel.markRead",
] as const
export type ChannelActionId = (typeof CHANNEL_ACTIONS)[number]

export const ChannelKeys = Schema.Struct({
	"channel.emojiPicker": Schema.NullOr(KeyCombo),
	"channel.gifPicker": Schema.NullOr(KeyCombo),
	"channel.upload": Schema.NullOr(KeyCombo),
	"channel.pins": Schema.NullOr(KeyCombo),
	"channel.scrollUp": Schema.NullOr(KeyCombo),
	"channel.scrollDown": Schema.NullOr(KeyCombo),
	"channel.markRead": Schema.NullOr(KeyCombo),
})
export type ChannelKeys = typeof ChannelKeys.Type

/** The page's keys out of the app's (`AppKeys`). */
export const channelKeysOf = (keys: { readonly [K in ChannelActionId]: KeyCombo | null }): ChannelKeys => ({
	"channel.emojiPicker": keys["channel.emojiPicker"],
	"channel.gifPicker": keys["channel.gifPicker"],
	"channel.upload": keys["channel.upload"],
	"channel.pins": keys["channel.pins"],
	"channel.scrollUp": keys["channel.scrollUp"],
	"channel.scrollDown": keys["channel.scrollDown"],
	"channel.markRead": keys["channel.markRead"],
})

/** No key bound to any of the page's shortcuts (a host without a keyboard). */
export const NO_CHANNEL_KEYS: ChannelKeys = {
	"channel.emojiPicker": null,
	"channel.gifPicker": null,
	"channel.upload": null,
	"channel.pins": null,
	"channel.scrollUp": null,
	"channel.scrollDown": null,
	"channel.markRead": null,
}

/** Typing or a paste outside any field (`useGlobalKeyboardFocus`): it goes to the focused composer. */
export const GlobalInput = Schema.Union([
	Schema.TaggedStruct("Text", { text: Schema.String }),
	Schema.TaggedStruct("Files", { files: Schema.Array(HeldFile) }),
])
export type GlobalInput = typeof GlobalInput.Type

export class ChannelPageHost extends Context.Service<
	ChannelPageHost,
	{
		/** The page's shortcuts on `keys`; while one of its dialogs is open only the ones that work there. */
		readonly hotkeys: (keys: ChannelKeys, isDialogOpen: boolean) => Stream.Stream<ChannelHotkey>
		/** Printable keys typed and pastes made outside any field or dialog. */
		readonly typing: Stream.Stream<GlobalInput>
		/** The window's focus, then each change. */
		readonly windowFocus: Stream.Stream<boolean>
		/** Whether files are being dragged over the page (the composer's drop zone). */
		readonly dragging: Stream.Stream<boolean>
		/** The thread panel's stored width, the same for every thread; null before one is stored. */
		readonly readThreadWidth: Effect.Effect<number | null>
		readonly saveThreadWidth: (width: number) => Effect.Effect<void>
		/** Whether the media viewer plays videos; without, a video opens where a file does. */
		readonly viewsVideo: boolean
		/** Whether the page's panel (a thread, the details) covers its messages, pushed over them as on
		 * a phone or in a narrow browser window, rather than beside them: while one covers them the
		 * page is not in front. Now, then on every change. */
		readonly panelCoversPage: Stream.Stream<boolean>
	}
>()("hazel/chat/ChannelPageHost") {
	/**
	 * A touch host's (the phone): no shortcuts or typing outside a field, its window always focused
	 * while it runs, nothing dragged over it, and the panel pushed over the page (its width the
	 * default). Its
	 * viewer (`HzLightbox`) shows pictures only: a video plays in the system's player.
	 */
	static readonly touch = Layer.succeed(this, {
		hotkeys: () => Stream.empty,
		typing: Stream.empty,
		windowFocus: Stream.make(true),
		dragging: Stream.make(false),
		readThreadWidth: Effect.succeed(null),
		saveThreadWidth: () => Effect.void,
		viewsVideo: false,
		panelCoversPage: Stream.make(true),
	})
}

/**
 * Whether the page at `href` is in front: the screen the host shows (`isInFront`), and, where its
 * panel covers it (a phone pushes a thread or the details over it), no panel open.
 */
export const pageInFront = (
	href: string,
	isPanelOpen: boolean,
): Stream.Stream<boolean, never, ChannelPageHost> =>
	Stream.unwrap(
		Effect.map(Effect.service(ChannelPageHost), (host) =>
			isPanelOpen
				? host.panelCoversPage.pipe(
						Stream.changes,
						Stream.switchMap((covers) => (covers ? Stream.make(false) : isInFront(href))),
					)
				: isInFront(href),
		),
	)

/** What the page's lists and composers tell it. */
export const PageEvent = Schema.Union([
	/** A row's thread: open it beside the channel, creating it when it has none. */
	Schema.TaggedStruct("OpenThread", {
		channelId: ChannelId,
		messageId: MessageId,
		threadChannelId: Schema.NullOr(ChannelId),
	}),
	/** A row's picture or video: the viewer over the message's media. */
	Schema.TaggedStruct("OpenMedia", { items: Schema.Array(Content.Attachment), index: Schema.Finite }),
	Schema.TaggedStruct("Composer", { notice: ComposerNotice }),
	/** The pins shortcut, which the header's pins answer. */
	Schema.TaggedStruct("PinsHotkey", {}),
	/** The header's "details" (a phone's channel menu, a wide header's button): the panel shows them. */
	Schema.TaggedStruct("OpenDetails", {}),
])
export type PageEvent = typeof PageEvent.Type

/**
 * A page's hub: the page hears its children, the header hears the pins shortcut. Each channel page
 * owns one (`perPage`), as a phone keeps a page alive under another: one page's row must not open
 * its media or thread on the page beneath. `layer` is the app's, for a list or composer outside a page.
 */
export class ChannelPageEvents extends Context.Service<
	ChannelPageEvents,
	{
		readonly publish: (event: PageEvent) => Effect.Effect<void>
		readonly events: Stream.Stream<PageEvent>
	}
>()("hazel/chat/ChannelPageEvents") {
	private static readonly hub = Effect.map(PubSub.unbounded<PageEvent>(), (hub) => ({
		publish: (event: PageEvent) => Effect.asVoid(PubSub.publish(hub, event)),
		events: Stream.fromPubSub(hub),
	}))
	static readonly layer = Layer.effect(this, this.hub)
	/** A new Layer value on each call, so the instance providing it builds its own hub. */
	static readonly perPage = () => Layer.effect(this, this.hub)
}

/** The page's own requests to its lists and composers, and its events: one of each per app. */
export const channelPageHubsLayer = Layer.mergeAll(
	ChannelPageEvents.layer,
	MessageListControl.layer,
	ComposerRequests.layer,
)

/** The composers' host on the page: its requests, its notices, the page's drag state. */
export const pageComposerHostLayer = Layer.effect(
	ComposerHost,
	Effect.gen(function* () {
		const requests = yield* ComposerRequests
		const events = yield* ChannelPageEvents
		const host = yield* ChannelPageHost
		return ComposerHost.of({
			requests: requests.of,
			notify: (notice) => events.publish({ _tag: "Composer", notice }),
			dragging: host.dragging,
			// The page draws the thread's composer itself, keyed by the thread.
			thread: Stream.make(null),
		})
	}),
)

/** What the page's lists leave to it: the thread panel, the viewer, delete's dialog, a reply's jump. */
export const pageListHostLayer = Layer.effect(
	MessageListHost,
	Effect.gen(function* () {
		const events = yield* ChannelPageEvents
		const control = yield* MessageListControl
		const requests = yield* AppRequests
		const navigator = yield* Navigator
		const { viewsVideo } = yield* ChannelPageHost
		return MessageListHost.of({
			deleteMessage: (_channelId, messageId) =>
				requests.send(AppRequest.OpenModal({ modal: { _tag: "DeleteMessage", messageId } })),
			// No list row offers it on the web today (`actionsOf`); the thread panel's control does.
			createIssue: () => Effect.void,
			openAttachment: ({ media, index, url }) => {
				// A file opens in a new tab; a picture (and a video, where it plays them) in the viewer over
				// the message's media.
				const isViewed = (kind: string) => kind === "image" || (kind === "video" && viewsVideo)
				const items = (media ?? []).filter((each) => isViewed(each.kind) && (each.url ?? "") !== "")
				const at = items.findIndex((each) => each === media?.[index])
				return at >= 0
					? events.publish({ _tag: "OpenMedia", items, index: at })
					: url === ""
						? Effect.void
						: navigator.open(url)
			},
			retry: () => Effect.void,
			jumpToReply: (channelId, messageId) => control.send(channelId, { _tag: "JumpTo", messageId }),
			openThread: (channelId, messageId, threadChannelId) =>
				events.publish({ _tag: "OpenThread", channelId, messageId, threadChannelId }),
		})
	}),
)
