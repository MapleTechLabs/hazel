// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * A conversation with its wiring, for every host: reply and edit go to its own composer, copies to
 * the clipboard, threads and links through `Navigator`. A host provides `MessageListHost` (each
 * request it alone decides, by name), `LiveConnection`, and the composer's files and drafts.
 */
import { Component } from "@effect/ui"
import { ClientData, HazelRpc } from "@hazel/client-data"
import { Clipboard } from "@hazel/client-data/platform"
import type { ChannelId, MessageId, UserId } from "@hazel/schema"
import { Context, Effect, Layer, Match, Stream } from "effect"
import { Navigator, openRoute } from "../app/navigator"
import { existingDm } from "../modals/CreateDmModal"
import { AppRequest, AppRequests } from "../app/requests"
import { AppRoute } from "../app/route"
import { ChannelScreen } from "./ChannelScreen"
import { FollowThread, WriteNotificationChoice } from "./header/ChannelHeader"
import { botCommandsLayer } from "./composer/bot-commands"
import { ComposerHost, ComposerRequests } from "./composer/host"
import { messageListLayer } from "./live"
import type { HostRequest } from "./messages"
import { klipyGifsLayer } from "./pickers/klipy"
import { LiveConnection } from "./rich/live-replies"

/** What a conversation leaves to its host, each by name: a host that has not decided fails to compile. */
export class MessageListHost extends Context.Service<
	MessageListHost,
	{
		/** Delete, after the host's own confirmation (a dialog, an action sheet). */
		readonly deleteMessage: (channelId: ChannelId, messageId: MessageId) => Effect.Effect<void>
		/** A customer issue from the message (`issue`). */
		readonly createIssue: (channelId: ChannelId, messageId: MessageId) => Effect.Effect<void>
		/** An attachment opened: the host's viewer (lightbox) or the system's. */
		readonly openAttachment: (
			request: Extract<HostRequest, { readonly _tag: "OpenAttachment" }>,
		) => Effect.Effect<void>
		readonly retry: (channelId: ChannelId, messageId: MessageId) => Effect.Effect<void>
		readonly jumpToReply: (channelId: ChannelId, messageId: MessageId) => Effect.Effect<void>
		/**
		 * A thread opened from a row: beside the channel (the web's thread panel), or, without this,
		 * as a conversation of its own (the phone).
		 */
		readonly openThread?: (
			channelId: ChannelId,
			messageId: MessageId,
			threadChannelId: ChannelId | null,
		) => Effect.Effect<void>
		/** Copies say so in a toast (the web's "Copied!"); without this only a failure does. */
		readonly copyToasts?: boolean
	}
>()("hazel/chat/MessageListHost") {}

/** The list's requests over `MessageListHost`, the composer, the clipboard and `Navigator`. */
export const messageListHostLayer = (orgSlug: string, channelId: ChannelId) =>
	Layer.unwrap(
		Effect.gen(function* () {
			const data = yield* ClientData
			const rpc = yield* HazelRpc
			const navigator = yield* Navigator
			const clipboard = yield* Clipboard
			const composer = yield* ComposerRequests
			const host = yield* MessageListHost
			const live = yield* LiveConnection
			const requests = yield* AppRequests
			// A refused clipboard says so (as the web's copies do), never a silent no-op; `copied`
			// is the success toast, for copies that confirm.
			const copy = (text: string, copied: Effect.Effect<void> = Effect.void) =>
				clipboard.write(text).pipe(
					Effect.andThen(copied),
					Effect.catchTag("ClipboardError", () =>
						requests.send(
							AppRequest.ShowToast({
								toast: { intent: "error", title: "Couldn't copy", description: null },
							}),
						),
					),
				)
			const toast = (title: string, description: string | null = null) =>
				requests.send(AppRequest.ShowToast({ toast: { intent: "success", title, description } }))
			/** A copy's own toast, on a host that confirms copies (`copyToasts`). */
			const copied = (title: string, description: string) =>
				host.copyToasts === true ? toast(title, description) : Effect.void
			/** The viewer's DM with `userId`: open it, or have the app create it (its toast and link). */
			const messageUser = (userId: UserId, viewerId: UserId, name: string) => {
				const organizationId = data.collections.channelCollection.state.get(channelId)?.organizationId
				if (organizationId === undefined) return Effect.void
				const dm = existingDm(data, organizationId, viewerId, [userId])
				return dm !== null
					? openRoute(navigator, AppRoute.ChatChannel({ orgSlug, channelId: dm }))
					: requests.send(AppRequest.CreateDm({ organizationId, orgSlug, userId, name }))
			}
			const handle = (request: HostRequest): Effect.Effect<void> =>
				Match.valueTags(request, {
					Action: ({ messageId, action, content, author, image }) =>
						Match.value(action).pipe(
							Match.when("reply", () =>
								composer.send(channelId, {
									_tag: "Reply",
									messageId,
									author,
									text: content,
								}),
							),
							Match.when("edit", () =>
								composer.send(channelId, { _tag: "Edit", messageId, content }),
							),
							Match.when("copy", () =>
								copy(
									content,
									copied("Copied!", "Message content has been copied to your clipboard."),
								),
							),
							Match.when("copyId", () =>
								copy(
									messageId,
									copied("Copied!", "Message ID has been copied to your clipboard."),
								),
							),
							Match.when("copyImage", () =>
								copy(
									image ?? "",
									copied("Image copied", "The image has been copied to your clipboard."),
								),
							),
							Match.when("copyImageUrl", () =>
								copy(
									image ?? "",
									copied("URL copied", "Image URL has been copied to clipboard."),
								),
							),
							Match.when("delete", () => host.deleteMessage(channelId, messageId)),
							Match.when("issue", () => host.createIssue(channelId, messageId)),
							// The list runs the rest itself (react, pin, thread, select text).
							Match.orElse(() => Effect.void),
						),
					// Beside the channel where the host has a panel, else a channel of its own.
					OpenThread: ({ messageId, threadChannelId }) =>
						host.openThread !== undefined
							? host.openThread(channelId, messageId, threadChannelId)
							: threadChannelId === null
								? Effect.void
								: openRoute(
										navigator,
										AppRoute.ChatChannel({ orgSlug, channelId: threadChannelId }),
									),
					OpenLink: ({ url }) => navigator.open(url),
					// A call card's Join: the app's call joins it (or shows it, when the user is in it).
					JoinCall: ({ channelId: callChannelId }) => {
						const channel = data.collections.channelCollection.state.get(callChannelId)
						const name = channel?.name.trim() ?? ""
						return requests.send(
							AppRequest.JoinVoice({
								channelId: callChannelId,
								name: name === "" ? "Call" : name,
							}),
						)
					},
					EditProfile: () => openRoute(navigator, AppRoute.MySettingsProfile({ orgSlug })),
					MessageUser: ({ userId, viewerId, name }) => messageUser(userId, viewerId, name),
					ViewProfile: ({ userId }) => openRoute(navigator, AppRoute.Profile({ orgSlug, userId })),
					MentionUser: ({ userId }) => composer.send(channelId, { _tag: "InsertMention", userId }),
					CopyProfileField: ({ field, text }) =>
						copy(
							text,
							field === "email"
								? toast(
										"Email copied",
										host.copyToasts === true
											? "The email has been copied to your clipboard."
											: null,
									)
								: toast(
										"User ID copied",
										host.copyToasts === true
											? "The user ID has been copied to your clipboard."
											: null,
									),
						),
					OpenAttachment: (open) => host.openAttachment(open),
					JumpToReply: ({ messageId }) => host.jumpToReply(channelId, messageId),
					Retry: ({ messageId }) => host.retry(channelId, messageId),
				})
			return messageListLayer(data, rpc, handle, live)
		}),
	)

/** The composer's host: its channel's requests; no drag and drop; a thread is its own conversation. */
const composerHostLayer = Layer.effect(
	ComposerHost,
	Effect.map(Effect.service(ComposerRequests), (requests) =>
		ComposerHost.of({
			requests: requests.of,
			// Each notice is a desktop key's (Escape, Shift+Tab) or the list's own: a sent message
			// already scrolls the phone's list to its end (it follows the bottom).
			notify: () => Effect.void,
			dragging: Stream.make(false),
			thread: Stream.make(null),
		}),
	),
)

/** A conversation: its list and composer wired (`ComposerFiles`, `Drafts` and the data from the host). */
export const HostedChannelScreen = Component.provide(ChannelScreen, (props) =>
	Layer.mergeAll(
		messageListHostLayer(props.orgSlug, props.channelId),
		composerHostLayer,
		botCommandsLayer,
		klipyGifsLayer,
		// The channel menu's mute and notification level, and a thread's follow.
		WriteNotificationChoice.layer,
		FollowThread.layer,
	),
)
