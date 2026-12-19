/**
 * A conversation's list wiring, for every host: reply and edit go to its own composer, copies to
 * the clipboard, links through `Navigator`. The channel page provides `MessageListHost` (what the page
 * does with a row: its thread panel, its viewer, delete's dialog); a host provides `LiveConnection`.
 */
import { ClientData, HazelRpc } from "@hazel/client-data"
import { Clipboard } from "@hazel/client-data/platform"
import type { ChannelId, MessageId, UserId } from "@hazel/schema"
import { Context, Effect, Layer, Match } from "effect"
import { Navigator, openRoute } from "../app/navigator"
import { existingDm } from "../modals/CreateDmModal"
import { AppRequest, AppRequests } from "../app/requests"
import { AppRoute } from "../app/route"
import { FilesHost } from "./files/actions"
import { ComposerRequests } from "./composer/host"
import { messageListLayer } from "./live"
import type { HostRequest } from "./messages"
import { LiveConnection } from "./rich/live-replies"

/** What a conversation leaves to the page that draws it, each by name. */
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
		/** A thread opened from a row: the page's panel, beside the channel or pushed over it. */
		readonly openThread: (
			channelId: ChannelId,
			messageId: MessageId,
			threadChannelId: ChannelId | null,
		) => Effect.Effect<void>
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
			const files = yield* FilesHost
			const composer = yield* ComposerRequests
			const host = yield* MessageListHost
			const live = yield* LiveConnection
			const requests = yield* AppRequests
			// A refused clipboard says so, never a silent no-op; `copied` is the success toast.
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
			const copied = toast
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
								!image
									? Effect.void
									: files.copyImage(image).pipe(
											Effect.andThen(copied("Image copied")),
											Effect.catchTag("FilesHostError", () =>
												requests.send(
													AppRequest.ShowToast({
														toast: {
															intent: "error",
															title: "Couldn't copy image",
															description: null,
														},
													}),
												),
											),
										),
							),
							Match.when("copyImageUrl", () =>
								!image ? Effect.void : copy(image, copied("URL copied")),
							),
							Match.when("delete", () => host.deleteMessage(channelId, messageId)),
							Match.when("issue", () => host.createIssue(channelId, messageId)),
							// The list runs the rest itself (react, pin, thread, select text).
							Match.orElse(() => Effect.void),
						),
					OpenThread: ({ messageId, threadChannelId }) =>
						host.openThread(channelId, messageId, threadChannelId),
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
								? toast("Email copied", "The email has been copied to your clipboard.")
								: toast("User ID copied", "The user ID has been copied to your clipboard."),
						),
					OpenAttachment: (open) => host.openAttachment(open),
					JumpToReply: ({ messageId }) => host.jumpToReply(channelId, messageId),
					Retry: ({ messageId }) => host.retry(channelId, messageId),
				})
			return messageListLayer(data, rpc, handle, live)
		}),
	)
