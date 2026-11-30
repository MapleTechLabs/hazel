// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Command, UiSchema } from "@effect/ui"
import { NotificationId, OrganizationId } from "@hazel/schema"
import { Clock, Effect, Schema } from "effect"
import { CommonReason } from "~/lib/error-messages"
import { catchCommon } from "../data/actions"
import { HazelRpc } from "../rpc"

/** "Mark all as read" (`markAllAsRead` in `hooks/use-notifications.ts`), owned by the shell. */

// MODEL

export const Model = Schema.Struct({
	/** The member's notifications with no `readAt` (`useUnreadNotificationCount`'s query). */
	unreadIds: Schema.Array(NotificationId),
	/** Of those, the mentions (`isMentionReason`): the bell's count, as the tab title's. */
	unreadMentionIds: Schema.Array(NotificationId),
	/** `optimisticReadIds` in `useNotifications`: marked read here, not yet synced back. */
	optimisticReadIds: Schema.Array(NotificationId),
	/** Calls in flight; the button shows `isPending` while any remain. */
	pendingIds: Schema.Array(NotificationId),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
	unreadIds: [],
	unreadMentionIds: [],
	optimisticReadIds: [],
	pendingIds: [],
})

// MESSAGE

export const Message = UiSchema.TaggedEnum({
	UpdatedUnreadNotifications: {
		ids: Schema.Array(NotificationId),
		mentionIds: Schema.Array(NotificationId),
	},
	ClickedMarkAllRead: {},
	/** Shift+Escape: every channel of the organization read (`channelMember.markAllRead`), and its notifications. */
	PressedMarkOrganizationRead: { organizationId: OrganizationId },
	CompletedMarkOrganizationRead: {},
	SucceededMarkNotificationRead: { id: NotificationId },
	FailedMarkNotificationRead: {
		id: NotificationId,
		reason: Schema.Union([Schema.Literal("NotFound"), CommonReason]),
	},
})
export type Message = typeof Message.Type

// COMMAND

/** `markAsRead`: the same RPC and payload as legacy, one call per notification. */
export class MarkNotificationRead extends Command.Service<MarkNotificationRead>()(
	"shell/MarkNotificationRead",
	{ args: { id: NotificationId }, success: Message },
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelRpc),
			(client) =>
				({ id }) =>
					Effect.gen(function* () {
						const nowMs = yield* Clock.currentTimeMillis
						yield* client("notification.update", { id, readAt: new Date(nowMs) })
						return Message.SucceededMarkNotificationRead({ id })
					}).pipe(
						Effect.catchTag("NotificationNotFoundError", () =>
							Effect.succeed(Message.FailedMarkNotificationRead({ id, reason: "NotFound" })),
						),
						catchCommon((reason) => Message.FailedMarkNotificationRead({ id, reason })),
					),
		),
	)
}

/** Every channel the user is in, in the organization, marked read; a failure leaves them unread. */
export class MarkOrganizationRead extends Command.Service<MarkOrganizationRead>()(
	"shell/MarkOrganizationRead",
	{ args: { organizationId: OrganizationId }, success: Message },
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelRpc),
			(client) =>
				({ organizationId }) =>
					client("channelMember.markAllRead", { organizationId }).pipe(
						Effect.as(Message.CompletedMarkOrganizationRead()),
						catchCommon(() => Message.CompletedMarkOrganizationRead()),
					),
		),
	)
}

export type NotificationsCommand =
	| ReturnType<typeof MarkNotificationRead.make>
	| ReturnType<typeof MarkOrganizationRead.make>

export interface Next {
	readonly model: Model
	readonly commands: ReadonlyArray<NotificationsCommand>
}

// DERIVED

/** `selectUnreadCount`: unread rows the client has not optimistically marked read. */
export const unreadIdsOf = (model: Model): ReadonlyArray<NotificationId> =>
	model.unreadIds.filter((id) => !model.optimisticReadIds.includes(id))

export const isMarkingAllRead = (model: Model): boolean => model.pendingIds.length > 0

// UPDATE

/** Every unread id is marked read optimistically, one call each, in parallel. */
const markAllRead = (model: Model): Next => {
	const ids = unreadIdsOf(model)
	return {
		model: {
			...model,
			optimisticReadIds: [...model.optimisticReadIds, ...ids],
			pendingIds: [...model.pendingIds, ...ids],
		},
		commands: ids.map((id) => MarkNotificationRead.make({ id })),
	}
}

const without = (ids: ReadonlyArray<NotificationId>, id: NotificationId) =>
	ids.filter((candidate) => candidate !== id)

export const update = (model: Model, message: Message): Next =>
	Message.match(message, {
		// An optimistic id that left the unread rows has synced as read: it is no longer needed.
		UpdatedUnreadNotifications: ({ ids, mentionIds }): Next => ({
			model: {
				...model,
				unreadIds: ids,
				unreadMentionIds: mentionIds,
				optimisticReadIds: model.optimisticReadIds.filter((id) => ids.includes(id)),
			},
			commands: [],
		}),
		PressedMarkOrganizationRead: ({ organizationId }): Next => {
			const marked = markAllRead(model)
			return {
				model: marked.model,
				commands: [MarkOrganizationRead.make({ organizationId }), ...marked.commands],
			}
		},
		CompletedMarkOrganizationRead: (): Next => ({ model, commands: [] }),
		// Every unread id is marked read at once and the calls go out in parallel, across all tabs.
		ClickedMarkAllRead: () => markAllRead(model),
		// Legacy keeps the optimistic id after success; the synced `readAt` agrees with it.
		SucceededMarkNotificationRead: ({ id }): Next => ({
			model: { ...model, pendingIds: without(model.pendingIds, id) },
			commands: [],
		}),
		// A failed call rolls its id back, so it counts as unread again (the count is the feedback, no toast).
		FailedMarkNotificationRead: ({ id }): Next => ({
			model: {
				...model,
				pendingIds: without(model.pendingIds, id),
				optimisticReadIds: without(model.optimisticReadIds, id),
			},
			commands: [],
		}),
	})
