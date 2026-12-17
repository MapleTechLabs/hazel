/**
 * The channel page's thread panel outside a page (the call's chat beside its tiles, `VoiceStage`),
 * with the hosts of its list and composer as the page provides them to its own panel
 * (`ChannelPage.ts`), its own events hub, and the viewer the page would draw over a row's pictures.
 * A host adds its channel page Layers (`ChannelPageHost`, the hubs, the composer's files and drafts).
 */
import { Component, Subscription, UiSchema } from "@effect/ui"
import { Content, Tessera } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Match, Schema, Stream } from "effect"
import { ChannelPageEvents, PageEvent, pageComposerHostLayer, pageListHostLayer } from "./host"
import { ChannelPageOrg } from "./lists"
import { ThreadPanel, ThreadPanelEvents, ThreadPanelProps } from "./ThreadPanel"

const Viewer = Schema.Struct({ items: Schema.Array(Content.Attachment), index: Schema.Finite })

export const HostedThreadPanelMessage = UiSchema.TaggedEnum({
	ReceivedEvent: { event: PageEvent },
	ChangedViewer: { index: Schema.Finite },
	DismissedViewer: {},
	RequestedClose: {},
	RequestedGenerateName: {},
	ChangedOverlay: { open: Schema.Boolean },
})

const M = HostedThreadPanelMessage

/** The panel with its viewer, before its Layers (the tests drive it). */
export const ThreadPanelWithViewer = Tessera.component({
	name: "HostedThreadPanel",
	props: ThreadPanelProps,
	model: Schema.Struct({ viewer: Schema.NullOr(Viewer) }),
	message: HostedThreadPanelMessage,
	events: ThreadPanelEvents,
}).make({
	init: () => ({ viewer: null }),
	update: {
		// The panel's list asks for the viewer here, as a page's list asks its page; a thread opened from
		// a row has nowhere to go outside a page, and the rest is the page's.
		ReceivedEvent: ($, { event }) =>
			Match.value(event).pipe(
				Match.tag("OpenMedia", ({ items, index }) => ({ viewer: { items, index } })),
				Match.orElse(() => $.model),
			),
		ChangedViewer: ($, { index }) =>
			$.model.viewer === null ? $.model : { viewer: { ...$.model.viewer, index } },
		DismissedViewer: () => ({ viewer: null }),
		RequestedClose: ($) => $.emit(ThreadPanelEvents.RequestedClose()),
		RequestedGenerateName: ($) => $.emit(ThreadPanelEvents.RequestedGenerateName()),
		ChangedOverlay: ($, { open }) => $.emit(ThreadPanelEvents.ChangedOverlay({ open })),
	},
	subscriptions: () => [
		Subscription.make("events", [], () =>
			Stream.unwrap(
				Effect.map(Effect.service(ChannelPageEvents), (events) =>
					events.events.pipe(Stream.map((event) => M.ReceivedEvent({ event }))),
				),
			),
		),
	],
	view: (h, model) => {
		const viewer = model.viewer
		return h.stack
			.key("hosted-thread")
			.density("none")
			.children(
				ThreadPanel(h, {
					key: h.props.threadChannelId,
					props: h.props,
					onEmit: {
						RequestedClose: () => M.RequestedClose(),
						RequestedGenerateName: () => M.RequestedGenerateName(),
						ChangedOverlay: ({ open }) => M.ChangedOverlay({ open }),
					},
				}),
				h.lightbox
					.key("thread-viewer")
					.open(viewer !== null)
					.items(viewer?.items ?? [])
					.index(viewer?.index ?? 0)
					.on("change", ({ index }) => M.ChangedViewer({ index }))
					.on("dismiss", () => M.DismissedViewer()),
			)
	},
})

export const HostedThreadPanel = Component.provide(ThreadPanelWithViewer, (props) =>
	Layer.mergeAll(
		pageComposerHostLayer,
		pageListHostLayer,
		Layer.succeed(ChannelPageOrg, { orgSlug: props.orgSlug }),
	).pipe(
		// Its own hub, as a page has: its rows' pictures open here, on no page beneath.
		Layer.provideMerge(ChannelPageEvents.perPage()),
	),
)
