/**
 * @module Native notification handling
 * @platform desktop
 * @description Send system-level notifications via Tauri notification plugin
 */

import type { Channel, Message, User } from "@hazel/domain/models"
import { ChannelId } from "@hazel/schema"
import { Context, Effect, Layer, Ref, Schema, SynchronizedRef } from "effect"
import { openAppPath } from "../../platform/app-path"
import { AppRoute, chatMessageHref, hrefOf } from "../../route"
import { getTauriNotification, type TauriNotificationApi } from "../../platform/tauri"

/**
 * A message's notification offers Mark as read (`MESSAGE_ACTION_TYPE`); a click on it opens the
 * message, and the Tauri host brings the window to the front (`apps/desktop/src-tauri/src/lib.rs`).
 * Both come back through the plugin's `onAction` (`listenForActions`).
 */
export const MESSAGE_ACTION_TYPE = "hazel-message"
export const MARK_READ_ACTION = "mark-read"

export type NativeNotificationReason =
	| "ok"
	| "permission_denied"
	| "api_unavailable"
	| "focused_window"
	| "error"

export interface NativeNotificationResult {
	status: "sent" | "suppressed" | "failed"
	reason: NativeNotificationReason
	error?: unknown
}

/** What a message's notification carries for its click and its actions (in the plugin's `extra`). */
export const NotificationTarget = Schema.Struct({
	channelId: ChannelId,
	/** The app path the click opens: the channel, at the message. */
	path: Schema.optional(Schema.String),
})
export type NotificationTarget = typeof NotificationTarget.Type

/** The plugin's `actionPerformed` event, as far as it is read here. */
const PerformedAction = Schema.Struct({
	actionId: Schema.String,
	notification: Schema.NullOr(
		Schema.Struct({
			extra: Schema.optional(Schema.Struct({ hazel: Schema.optional(NotificationTarget) })),
		}),
	),
})

export type NotificationAction =
	| { readonly _tag: "Open"; readonly path: string }
	| { readonly _tag: "MarkRead"; readonly channelId: ChannelId }

/** What a performed action asks for; `null` for another app's or an unknown one. Pure. */
export const notificationActionOf = (event: unknown): NotificationAction | null => {
	const decoded = Schema.decodeUnknownOption(PerformedAction)(event)
	if (decoded._tag === "None") return null
	const target = decoded.value.notification?.extra?.hazel
	if (target === undefined) return null
	if (decoded.value.actionId === "tap")
		return target.path === undefined ? null : { _tag: "Open", path: target.path }
	if (decoded.value.actionId === MARK_READ_ACTION) return { _tag: "MarkRead", channelId: target.channelId }
	return null
}

/** The notification plugin refused a call (no permission API, a listener that would not attach). */
export class NotificationPluginError extends Schema.TaggedError<
	NotificationPluginError,
	{ readonly brand: unique symbol }
>()("NotificationPluginError", {
	cause: Schema.Defect(),
}) {}

const plugin = <A>(run: () => Promise<A>) =>
	Effect.tryPromise({ try: run, catch: (cause) => new NotificationPluginError({ cause }) })

/** `channelMember.clearNotifications`, as the channel page does on reading it; best effort. */
const markChannelRead = (channelId: ChannelId): Effect.Effect<void> =>
	Effect.tryPromise(() => import("../../rpc")).pipe(
		Effect.flatMap(({ HazelRpc, HazelRpcLive }) =>
			HazelRpc.use((rpc) => rpc("channelMember.clearNotifications", { channelId })).pipe(
				Effect.provide(HazelRpcLive),
			),
		),
		Effect.asVoid,
		Effect.tapError((error) => Effect.logWarning("[native-notifications] mark as read failed", error)),
		Effect.ignore,
	)

/**
 * Listens for clicks and actions, then registers the message action type. Each on its own: a
 * platform that refuses the action type still opens a clicked notification. True when the
 * listener is in place.
 */
export const registerActions = (
	notification: Pick<TauriNotificationApi, "onAction" | "registerActionTypes">,
): Effect.Effect<boolean> =>
	Effect.gen(function* () {
		const listening = yield* plugin(() =>
			notification.onAction((event) => {
				const action = notificationActionOf(event)
				if (action === null) return
				if (action._tag === "Open") openAppPath(action.path)
				// EDGE: the plugin's callback, outside any fiber.
				else Effect.runFork(markChannelRead(action.channelId))
			}),
		).pipe(
			Effect.as(true),
			Effect.catchTag("NotificationPluginError", ({ cause }) =>
				Effect.logError("[native-notifications] notification clicks unavailable", cause).pipe(
					Effect.as(false),
				),
			),
		)
		if (!listening) return false
		yield* plugin(() =>
			notification.registerActionTypes([
				{ id: MESSAGE_ACTION_TYPE, actions: [{ id: MARK_READ_ACTION, title: "Mark as read" }] },
			]),
		).pipe(
			Effect.catchTag("NotificationPluginError", ({ cause }) =>
				Effect.logError("[native-notifications] Mark as read action unavailable", cause),
			),
		)
		return true
	})

/**
 * Options for rich native notifications
 */
export interface NativeNotificationOptions {
	/** Notification title - author name or "Author in #channel" */
	title: string
	/** Message preview (truncated) */
	body: string
	/** Longer preview for expanded view */
	largeBody?: string
	/** Channel ID for grouping notifications */
	group?: string
	/** The author's profile picture (a web URL), shown with the notification */
	image?: string
	/** Who sent the message: the native app shows it as from them */
	sender?: { id: string; name: string }
	/** The channel's name, for a message in a channel (not a direct message) */
	conversation?: string
	/** The message: a click opens it, and it offers Mark as read */
	target?: NotificationTarget
}

/**
 * System notifications through the Tauri notification plugin: the permission (asked once, then
 * remembered), the click and Mark-as-read listener, and sending. In a browser the plugin is absent,
 * and everything is a no-op that says so.
 */
export class NativeNotifications extends Context.Service<NativeNotifications>()(
	"hazel/web/NativeNotifications",
	{
		make: Effect.suspend(() => makeNativeNotifications(getTauriNotification() ?? null)),
	},
) {
	static readonly layer = Layer.effect(this, this.make)
}

/** What the service uses of the Tauri notification plugin. */
export type NotificationPlugin = Pick<
	TauriNotificationApi,
	"isPermissionGranted" | "requestPermission" | "sendNotification" | "onAction" | "registerActionTypes"
>

/** The service over `notification` (the Tauri plugin, or `null` in a browser); a test brings its own. */
export const makeNativeNotifications = (notification: NotificationPlugin | null) =>
	Effect.gen(function* () {
		const permission = yield* SynchronizedRef.make<boolean | null>(null)
		const listening = yield* SynchronizedRef.make(false)
		/** The user is being asked now (the permission's lock is held until they answer). */
		const asking = yield* Ref.make(false)

		/**
		 * Whether notifications may show; asks the user when `requestIfMissing` and not yet asked. A
		 * plugin that fails is that failure, not a denial, and nothing is remembered from it. A check
		 * that does not ask answers `false` while the user is being asked, rather than wait for them,
		 * so a notification arriving then is dropped as before, not held and sent with the rest.
		 */
		const granted = (requestIfMissing: boolean): Effect.Effect<boolean, NotificationPluginError> =>
			notification === null
				? Effect.succeed(false)
				: Effect.flatMap(Ref.get(asking), (isAsking) =>
						isAsking && !requestIfMissing
							? Effect.succeed(false)
							: SynchronizedRef.modifyEffect(permission, (known) =>
									known === true
										? Effect.succeed([true, known] as const)
										: plugin(() => notification.isPermissionGranted()).pipe(
												Effect.flatMap((isGranted) =>
													isGranted || !requestIfMissing
														? Effect.succeed(isGranted)
														: Ref.set(asking, true).pipe(
																Effect.andThen(
																	plugin(() =>
																		notification.requestPermission(),
																	),
																),
																Effect.map((answer) => answer === "granted"),
																Effect.ensuring(Ref.set(asking, false)),
															),
												),
												Effect.map((result) => [result, result] as const),
											),
								),
					)

		/** `registerActions`, once; a listener that failed to attach is tried again on the next call. */
		const listen =
			notification === null
				? Effect.void
				: SynchronizedRef.updateEffect(listening, (isListening) =>
						isListening ? Effect.succeed(true) : registerActions(notification),
					)

		const show = (options: Parameters<NotificationPlugin["sendNotification"]>[0]) =>
			Effect.try({
				try: () => notification?.sendNotification(options),
				catch: (cause) => new NotificationPluginError({ cause }),
			})

		return {
			/** The permission (asked for), and the click listener. Desktop only: a no-op in a browser. */
			start: granted(true).pipe(
				Effect.catchTag("NotificationPluginError", ({ cause }) =>
					Effect.as(
						Effect.logError("[native-notifications] Permission check failed", cause),
						false,
					),
				),
				Effect.tap(() => listen),
			),
			/** A sample notification (whatever the focus); whether it showed. */
			test: Effect.gen(function* () {
				if (notification === null) return false
				const allowed = yield* granted(true).pipe(
					Effect.catchTag("NotificationPluginError", ({ cause }) =>
						Effect.as(
							Effect.logError("[native-notifications] Permission check failed", cause),
							false,
						),
					),
				)
				if (!allowed) return false
				return yield* show({
					title: "Jane Smith in #general",
					body: "Hey! This is what your notifications will look like.",
					largeBody:
						"Hey! This is what your notifications will look like. You can customize sounds and quiet hours in the settings above.",
				}).pipe(
					Effect.as(true),
					Effect.catchTag("NotificationPluginError", ({ cause }) =>
						Effect.logError("[native-notifications] Test notification failed", cause).pipe(
							Effect.as(false),
						),
					),
				)
			}),
			/** A message's notification, unless the window has focus or notifications are not allowed. */
			send: (options: NativeNotificationOptions): Effect.Effect<NativeNotificationResult> =>
				Effect.gen(function* () {
					if (typeof document !== "undefined" && document.hasFocus())
						return { status: "suppressed", reason: "focused_window" } as const
					if (notification === null)
						return { status: "suppressed", reason: "api_unavailable" } as const
					// A permission check that failed is a failed send (tried again later), not a denial.
					const allowed = yield* Effect.result(granted(false))
					if (allowed._tag === "Failure") {
						yield* Effect.logError(
							"[native-notifications] Permission check failed",
							allowed.failure.cause,
						)
						return {
							status: "failed",
							reason: "error",
							error: allowed.failure.cause,
						} as const
					}
					if (!allowed.success)
						return { status: "suppressed", reason: "permission_denied" } as const
					return yield* show({
						title: options.title,
						body: options.body,
						largeBody: options.largeBody,
						group: options.group,
						// Tauri's attachments and extra: the native app's host shows the sender and their picture.
						attachments: options.image ? [{ id: "avatar", url: options.image }] : undefined,
						actionTypeId: options.target === undefined ? undefined : MESSAGE_ACTION_TYPE,
						extra:
							options.sender === undefined && options.target === undefined
								? undefined
								: {
										sender: options.sender,
										conversation: options.conversation,
										hazel: options.target,
									},
					}).pipe(
						Effect.as<NativeNotificationResult>({ status: "sent", reason: "ok" }),
						Effect.catchTag("NotificationPluginError", ({ cause }) =>
							Effect.logError("[native-notifications] Failed to send notification", cause).pipe(
								Effect.as<NativeNotificationResult>({
									status: "failed",
									reason: "error",
									error: cause,
								}),
							),
						),
					)
				}),
		}
	})

/**
 * The page's one instance. EDGE: made as the module loads, for the notification sinks and the
 * boot, which live outside any runtime.
 */
export const nativeNotifications: NativeNotifications["Service"] = Effect.runSync(NativeNotifications.make)

/**
 * Truncate text with ellipsis
 */
export function truncateText(text: string, maxLength: number): string {
	if (text.length <= maxLength) return text
	return `${text.slice(0, maxLength)}...`
}

/**
 * Get a plain text preview from message content, stripping markdown
 */
export function getMessagePreview(content: string | null | undefined, maxLength = 100): string {
	if (!content) return "Sent a message"

	const plainText = content.replace(/[*_`~#]/g, "").trim()

	return truncateText(plainText, maxLength)
}

/**
 * Format author display name
 */
export function formatAuthorName(user: User.Type | undefined): string {
	if (!user) return "Someone"
	return `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || "Someone"
}

/**
 * Format notification title based on channel type
 * - DM/single: Just author name ("John Doe")
 * - Channel/thread: Author + channel ("John Doe in #general")
 */
export function formatNotificationTitle(
	author: User.Type | undefined,
	channel: Channel.Type | undefined,
): string {
	const authorName = formatAuthorName(author)

	if (!channel) return authorName

	if (channel.type === "direct" || channel.type === "single") {
		return authorName
	}

	return `${authorName} in #${channel.name}`
}

/**
 * Build complete notification content from message, author, and channel data. With the channel's
 * org slug, a click opens the message (`target.path`).
 */
export function buildNotificationContent(
	message: Message.Type | undefined,
	author: User.Type | undefined,
	channel: Channel.Type | undefined,
	orgSlug?: string | null,
): NativeNotificationOptions {
	const title = formatNotificationTitle(author, channel)
	const direct = channel?.type === "direct" || channel?.type === "single"
	const body = getMessagePreview(message?.content)
	const largeBody = message?.content ? getMessagePreview(message.content, 300) : undefined

	return {
		title,
		body,
		largeBody,
		group: channel?.id,
		image: author?.avatarUrl ?? undefined,
		sender: author ? { id: author.id, name: formatAuthorName(author) } : undefined,
		conversation: channel && !direct ? channel.name : undefined,
		target:
			channel === undefined
				? undefined
				: {
						channelId: channel.id,
						path:
							orgSlug === null || orgSlug === undefined || orgSlug === ""
								? undefined
								: message === undefined
									? hrefOf(AppRoute.ChatChannel({ orgSlug, channelId: channel.id }))
									: chatMessageHref(orgSlug, channel.id, message.id),
					},
	}
}
