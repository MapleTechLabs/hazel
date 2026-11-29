import { NotificationId, OrganizationId } from "@hazel/schema"
import { Schema } from "effect"
import { describe, expect, test } from "vitest"
import { init, isMarkingAllRead, Message, type Model, unreadIdsOf, update } from "./notifications"

/** "Mark all as read": optimistic ids, parallel calls, and rollback of the ones that fail. */

const notificationId = (n: number) =>
	Schema.decodeSync(NotificationId)(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`)
const [first, second, third] = [notificationId(1), notificationId(2), notificationId(3)]

const withUnread: Model = { ...init(), unreadIds: [first, second, third] }

const after = (model: Model, messages: ReadonlyArray<Message>) =>
	messages.reduce((current, message) => update(current, message).model, model)

describe("mark all as read", () => {
	test("marks every unread id read at once and sends one call per id", () => {
		const marked = update(withUnread, Message.ClickedMarkAllRead())
		expect(unreadIdsOf(marked.model)).toEqual([])
		expect(isMarkingAllRead(marked.model)).toBe(true)
		expect(marked.commands.map((command) => [command.name, command.args])).toEqual([
			["shell/MarkNotificationRead", { id: first }],
			["shell/MarkNotificationRead", { id: second }],
			["shell/MarkNotificationRead", { id: third }],
		])
		const twoDone = after(marked.model, [
			Message.SucceededMarkNotificationRead({ id: first }),
			Message.SucceededMarkNotificationRead({ id: second }),
		])
		expect(isMarkingAllRead(twoDone)).toBe(true)
		const done = after(twoDone, [Message.SucceededMarkNotificationRead({ id: third })])
		expect(isMarkingAllRead(done)).toBe(false)
		expect(unreadIdsOf(done)).toEqual([])
	})

	test("rolls back only the ids whose call failed", () => {
		const done = after(withUnread, [
			Message.ClickedMarkAllRead(),
			Message.SucceededMarkNotificationRead({ id: first }),
			Message.FailedMarkNotificationRead({ id: second, reason: "Offline" }),
			Message.SucceededMarkNotificationRead({ id: third }),
		])
		expect(unreadIdsOf(done)).toEqual([second])
		expect(isMarkingAllRead(done)).toBe(false)
	})

	test("skips ids already marked read and sends nothing when none are left", () => {
		const marked = update(
			{ ...withUnread, optimisticReadIds: [first, second, third] },
			Message.ClickedMarkAllRead(),
		)
		expect(marked.commands).toEqual([])
		expect(isMarkingAllRead(marked.model)).toBe(false)
	})

	test("an optimistic id that synced as read is dropped", () => {
		const marked = after(withUnread, [Message.ClickedMarkAllRead()])
		const synced = after(marked, [Message.UpdatedUnreadNotifications({ ids: [second], mentionIds: [] })])
		expect(synced.optimisticReadIds).toEqual([second])
	})

	test("Shift+Escape marks the organization's channels read too", () => {
		const organizationId = Schema.decodeSync(OrganizationId)("00000000-0000-4000-8000-000000000009")
		const marked = update(withUnread, Message.PressedMarkOrganizationRead({ organizationId }))
		expect(marked.commands.map((command) => command.name)).toEqual([
			"shell/MarkOrganizationRead",
			"shell/MarkNotificationRead",
			"shell/MarkNotificationRead",
			"shell/MarkNotificationRead",
		])
	})
})
