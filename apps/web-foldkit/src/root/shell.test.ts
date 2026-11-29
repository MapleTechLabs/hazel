// @vitest-environment jsdom
// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { AppRequest } from "@hazel/shared-screens/app/requests"
import { ChannelId, ChannelMemberId, NotificationId, OrganizationId, UserId } from "@hazel/schema"
import { Schema } from "effect"
import { describe, expect, test } from "vitest"
import * as PresenceMessage from "../platform/presence/message"
import * as Updates from "../platform/updates"
import * as ChannelData from "../shell/channels-sidebar"
import * as Notifications from "../shell/notifications"
import {
	callsOf,
	hazelOrg,
	namesOf,
	navigationsOf,
	plainMember,
	shellAfter,
	shellNavigate,
	shellSignedIn,
	toastsOf,
} from "../test/root-fixtures"
import { documentTitleOf } from "./app"
import { type AppModel, badgeOfModel, dmRequestKey, update } from "./logic"
import { AppMessage } from "./message"
import * as Toasts from "./toasts"

/**
 * What the shell owns besides the session and the route, ported from the Foldkit host's stories:
 * the toasts, the badge, the layout keys and the desktop menu, DM creation, presence and updates.
 */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const notificationId = (n: number) => Schema.decodeSync(NotificationId)(uuid(n))
const channelId = Schema.decodeSync(ChannelId)(uuid(0xc1))

const after = (model: AppModel, messages: ReadonlyArray<AppMessage>) => shellAfter(model, messages)
const hotkey = (actionId: Parameters<typeof AppMessage.PressedHotkey>[0]["actionId"]) =>
	AppMessage.PressedHotkey({ actionId })
const channelData = (message: ChannelData.Message) => AppMessage.GotChannelDataMessage({ message })
const notifications = (message: Notifications.Message) => AppMessage.GotNotificationsMessage({ message })
const unreadChannel = (mutedUntilMs: number | null) =>
	channelData(ChannelData.Message.UpdatedUnreadChannels({ channels: [{ channelId, mutedUntilMs }] }))

describe("toasts", () => {
	const info = { intent: "info", title: "Saved", description: null } as const

	test("a request adds a toast, closed by its timer unless replaced since", () => {
		const shown = update(
			shellSignedIn("/hazel/chat"),
			AppMessage.ReceivedAppRequest({
				request: AppRequest.ShowToast({ toast: info }),
			}),
		)
		expect(toastsOf(shown.model)).toEqual([info])
		expect(callsOf(shown.commands)).toContainEqual({ name: "ExpireToast", args: { id: 1, version: 0 } })
		const expired = update(
			shown.model,
			AppMessage.GotToastsMessage({ message: Toasts.Message.ElapsedToast({ id: 1, version: 0 }) }),
		)
		expect(toastsOf(expired.model)).toEqual([])
	})

	test("a toast with a shown one's id replaces it in place; the older timer is stale", () => {
		const loading = { intent: "loading", title: "Saving...", description: null, id: "save" } as const
		const done = { intent: "success", title: "Saved", description: null, id: "save" } as const
		const first = Toasts.push(Toasts.init(), loading)
		// A loading toast stays until it is replaced.
		expect(first.commands).toEqual([])
		const second = Toasts.push(first.model, done)
		expect(second.model.entries).toEqual([{ id: 1, version: 1, toast: done }])
		expect(second.commands.map((command) => command.name)).toContain("ExpireToast")
		const stale = Toasts.update(second.model, Toasts.Message.ElapsedToast({ id: 1, version: 0 }))
		expect(stale.model.entries).toHaveLength(1)
	})

	test("an outcome's toast plays its haptic, an info or loading one does not", () => {
		const names = (intent: "success" | "error" | "warning" | "info" | "loading") =>
			Toasts.push(Toasts.init(), { intent, title: "T", description: null }).commands.map(
				(command) => command.name,
			)
		expect(names("success")).toContain("PlayToastFeedback")
		expect(names("error")).toContain("PlayToastFeedback")
		expect(names("info")).not.toContain("PlayToastFeedback")
		expect(names("loading")).toEqual([])
	})

	test("a sticky toast stays; its action closes it and reports the action", () => {
		const sticky = {
			intent: "info",
			title: "Update available",
			description: null,
			isSticky: true,
			action: { label: "Install & Restart", key: "InstallUpdate" },
		} as const
		const shown = Toasts.push(Toasts.init(), sticky)
		expect(shown.commands).toEqual([])
		const pressed = Toasts.update(
			shown.model,
			Toasts.Message.PressedToastAction({ id: 1, action: "InstallUpdate" }),
		)
		expect(pressed.model.entries).toEqual([])
		expect(pressed.action).toBe("InstallUpdate")
	})
})

describe("the badge", () => {
	test("counts unread mentions across organizations, less the ones marked read here", () => {
		const ids = [notificationId(1), notificationId(2)]
		const signed = after(shellSignedIn("/hazel/chat"), [AppMessage.UpdatedUnreadMentions({ ids })])
		expect(badgeOfModel(signed)).toEqual({ mentionCount: 2, hasUnread: false })
		const read = after(signed, [
			notifications(Notifications.Message.UpdatedUnreadNotifications({ ids, mentionIds: ids })),
			AppMessage.PressedMarkAllRead(),
		])
		expect(badgeOfModel(read).mentionCount).toBe(0)
	})

	test("a new badge is applied to the favicon and the desktop icon, once", () => {
		const signed = shellSignedIn("/hazel/chat")
		const applied = update(signed, AppMessage.UpdatedUnreadMentions({ ids: [notificationId(1)] }))
		expect(callsOf(applied.commands)).toEqual([
			{ name: "ApplyBadge", args: { badge: { mentionCount: 1, hasUnread: false } } },
		])
		expect(update(applied.model, AppMessage.TickedClock({ nowMs: 5 })).commands).toEqual([])
	})

	test("an unread channel shows the dot unless it is muted until later", () => {
		const signed = shellSignedIn("/hazel/chat")
		expect(badgeOfModel(after(signed, [unreadChannel(null)])).hasUnread).toBe(true)
		const muted = after(signed, [AppMessage.TickedClock({ nowMs: 1_000 }), unreadChannel(5_000)])
		expect(badgeOfModel(muted).hasUnread).toBe(false)
	})

	test("the document title carries it, on every page of the organization", () => {
		const three = [notificationId(1), notificationId(2), notificationId(3)]
		const chat = shellSignedIn("/hazel/chat")
		expect(documentTitleOf(after(chat, [AppMessage.UpdatedUnreadMentions({ ids: three })]))).toBe(
			"(3) Chat · Hazel",
		)
		expect(documentTitleOf(after(chat, [unreadChannel(null)]))).toBe("• Chat · Hazel")
		expect(documentTitleOf(chat)).toBe("Chat · Hazel")
		expect(documentTitleOf(after(shellSignedIn("/hazel/settings/team"), [unreadChannel(null)]))).toMatch(
			/^• /,
		)
	})

	test("the bell counts unread mentions only; Mark all as read reads every unread row", () => {
		const m = after(shellSignedIn("/hazel/chat"), [
			notifications(
				Notifications.Message.UpdatedUnreadNotifications({
					ids: [notificationId(1), notificationId(2), notificationId(3)],
					mentionIds: [notificationId(1)],
				}),
			),
		])
		expect(m.notifications.unreadMentionIds).toEqual([notificationId(1)])
		expect(Notifications.unreadIdsOf(m.notifications)).toHaveLength(3)
	})
})

describe("organizations (Mod+Alt+ArrowUp/Down)", () => {
	const maple = {
		id: Schema.decodeSync(OrganizationId)(uuid(7001)),
		name: "Maple",
		slug: "maple",
		logoUrl: null,
	}
	const oak = { id: Schema.decodeSync(OrganizationId)(uuid(7002)), name: "Oak", slug: "oak", logoUrl: null }
	const hazel = { id: hazelOrg.id, name: hazelOrg.name, slug: "hazel", logoUrl: null }
	const withOrganizations = (organizations: ReadonlyArray<typeof hazel>) =>
		after(shellSignedIn("/hazel/chat"), [AppMessage.UpdatedUserOrganizations({ organizations })])

	test("the next one, and from the first back round to the last", () => {
		const all = withOrganizations([hazel, maple, oak])
		expect(navigationsOf(update(all, hotkey("organization.next")).commands)).toEqual(["push /maple"])
		expect(navigationsOf(update(all, hotkey("organization.previous")).commands)).toEqual(["push /oak"])
	})

	test("with one organization there is nowhere to go", () => {
		const alone = withOrganizations([hazel])
		expect(update(alone, hotkey("organization.next")).commands).toEqual([])
	})
})

describe("channels (Alt+ArrowUp/Down)", () => {
	const [general, random] = [uuid(9001), uuid(9002)].map((raw) => Schema.decodeSync(ChannelId)(raw)) as [
		ChannelId,
		ChannelId,
	]
	const entry = (id: ChannelId, n: number) => ({
		channel: { id, name: `c${n}`, type: "public" as const, icon: null, sectionId: null },
		member: {
			id: Schema.decodeSync(ChannelMemberId)(uuid(9100 + n)),
			isMuted: false,
			mutedUntilMs: null,
			notificationLevel: null,
			isFavorite: false,
			notificationCount: 0,
		},
	})
	const at = (path: string) =>
		after(shellSignedIn(path), [
			channelData(
				ChannelData.Message.UpdatedSectionChannels({
					sectionKey: "default",
					channels: [entry(general, 1), entry(random, 2)],
				}),
			),
		])

	test("the next channel of the sidebar, and the one above", () => {
		expect(navigationsOf(update(at(`/hazel/chat/${general}`), hotkey("channel.next")).commands)).toEqual([
			`push /hazel/chat/${random}`,
		])
		expect(
			navigationsOf(update(at(`/hazel/chat/${random}`), hotkey("channel.previous")).commands),
		).toEqual([`push /hazel/chat/${general}`])
	})

	test("another organization's data starts empty", () => {
		const data = at(`/hazel/chat/${general}`).channelData
		expect(data.organizationId).toBe(hazelOrg.id)
		expect(
			ChannelData.setContext(data, { organizationId: null, currentUserId: null }).sectionChannels,
		).toEqual({})
	})
})

describe("the other layout keys", () => {
	test("Shift+Escape marks every channel and every unread notification read", () => {
		const [first, second] = [notificationId(8001), notificationId(8002)]
		const unread = after(shellSignedIn("/hazel/chat"), [
			notifications(
				Notifications.Message.UpdatedUnreadNotifications({ ids: [first, second], mentionIds: [] }),
			),
		])
		const marked = update(unread, hotkey("organization.markRead"))
		expect(callsOf(marked.commands)).toEqual([
			{ name: "shell/MarkOrganizationRead", args: { organizationId: hazelOrg.id } },
			{ name: "shell/MarkNotificationRead", args: { id: first } },
			{ name: "shell/MarkNotificationRead", args: { id: second } },
		])
		expect(Notifications.isMarkingAllRead(marked.model.notifications)).toBe(true)
	})

	test("Mod+I opens the inbox; Mod+/ the keyboard shortcuts", () => {
		const signed = shellSignedIn("/hazel/chat")
		expect(navigationsOf(update(signed, hotkey("inbox.open")).commands)).toEqual([
			"push /hazel/notifications",
		])
		expect(update(signed, hotkey("shortcuts.open")).model.modal?.request).toEqual({
			_tag: "KeyboardShortcuts",
		})
	})

	test("create channel needs the channel.create permission", () => {
		expect(
			update(shellSignedIn("/hazel/chat", plainMember), hotkey("channel.create")).model.modal,
		).toBeNull()
		expect(update(shellSignedIn("/hazel/chat"), hotkey("channel.create")).model.modal?.request).toEqual({
			_tag: "NewChannel",
		})
	})

	test("Mod+Shift+D docks the desktop sidebar to its rail, and back", () => {
		const docked = update(shellSignedIn("/hazel/chat"), hotkey("sidebar.toggle")).model
		expect(docked.isSidebarCollapsed).toBe(true)
		expect(update(docked, hotkey("sidebar.toggle")).model.isSidebarCollapsed).toBe(false)
	})

	test("go back and forward in the history", () => {
		const signed = shellSignedIn("/hazel/chat")
		expect(namesOf(update(signed, hotkey("history.back")).commands)).toEqual(["@effect/ui/Router/Back"])
		expect(namesOf(update(signed, hotkey("history.forward")).commands)).toEqual([
			"@effect/ui/Router/Forward",
		])
	})
})

describe("creating a DM", () => {
	const grace = Schema.decodeSync(UserId)(uuid(0xd2))
	const dmId = Schema.decodeSync(ChannelId)(uuid(0xd1))
	const press = (userId: UserId, name: string) =>
		AppMessage.ReceivedAppRequest({
			request: AppRequest.CreateDm({ organizationId: hazelOrg.id, orgSlug: "hazel", userId, name }),
		})
	const succeeded = AppMessage.SucceededCreateDm({
		organizationId: hazelOrg.id,
		orgSlug: "hazel",
		userId: grace,
		channelId: dmId,
		name: "Grace Hopper",
	})
	const titles = (model: AppModel) => toastsOf(model).map((toast) => toast.title)

	test("the loading toast resolves even after the user leaves the page that asked", () => {
		const pressed = update(shellSignedIn("/hazel"), press(grace, "Grace Hopper"))
		expect(namesOf(pressed.commands)).toContain("shell/CreateDm")
		expect(titles(pressed.model)).toEqual(["Starting conversation with Grace Hopper..."])
		const left = shellNavigate(pressed.model, "/hazel/notifications").model
		const done = update(left, succeeded)
		expect(titles(done.model)).toEqual(["Started conversation with Grace Hopper"])
		expect(done.model.creatingDms).toEqual([])
		expect(navigationsOf(done.commands)).toEqual([`push /hazel/chat/${dmId}`])
	})

	test("after a move to another org, success only toasts", () => {
		const pressed = update(shellSignedIn("/hazel"), press(grace, "Grace Hopper")).model
		const done = update(shellNavigate(pressed, "/acme").model, succeeded)
		expect(navigationsOf(done.commands)).toEqual([])
	})

	test("a second press while it is being created is ignored; another member's runs beside it", () => {
		const pressed = update(shellSignedIn("/hazel"), press(grace, "Grace Hopper")).model
		expect(update(pressed, press(grace, "Grace Hopper")).commands).toEqual([])
		const alan = Schema.decodeSync(UserId)(uuid(0xd3))
		const both = update(pressed, press(alan, "Alan Turing")).model
		expect(titles(both)).toHaveLength(2)
		expect(update(both, succeeded).model.creatingDms).toEqual([dmRequestKey(hazelOrg.id, alan)])
	})

	test("a failure replaces the loading toast with the error and allows another try", () => {
		const pressed = update(shellSignedIn("/hazel"), press(grace, "Grace Hopper")).model
		const failed = update(
			pressed,
			AppMessage.FailedCreateDm({
				organizationId: hazelOrg.id,
				userId: grace,
				reason: "AlreadyExists",
			}),
		).model
		expect(titles(failed)).toEqual(["You already have a conversation with them"])
		expect(namesOf(update(failed, press(grace, "Grace Hopper")).commands)).toContain("shell/CreateDm")
	})
})

describe("presence", () => {
	test("a status picked in the palette is kept ahead of the away timer", () => {
		const signed = shellSignedIn("/hazel/chat")
		const user = signed.session._tag === "SignedIn" ? signed.session : null
		expect(user).not.toBeNull()
		const mounted = after(signed, [
			AppMessage.GotPresenceMessage({
				message: PresenceMessage.Message.ChangedContext({
					userId: Schema.decodeSync(UserId)(uuid(1)),
					activeChannelId: null,
					nowMs: 1,
				}),
			}),
		])
		const picked = update(mounted, AppMessage.PickedPaletteStatus({ status: "dnd" })).model
		expect(picked.presence.manualStatus).toBe("dnd")
		expect(picked.presence.sync._tag).toBe("Debouncing")
	})
})

describe("desktop updates", () => {
	const found = AppMessage.GotUpdatesMessage({
		message: Updates.Message.FoundUpdate({ version: "1.2.0", body: "Faster sync" }),
	})

	test("an available update shows a sticky toast whose button installs it", () => {
		const available = update(shellSignedIn("/hazel/chat"), found).model
		const toast = available.toasts.entries.find(
			(entry) => entry.toast.title === "Update available: v1.2.0",
		)
		expect(toast?.toast.action).toEqual({ label: "Install & Restart", key: "InstallUpdate" })
		expect(toast?.toast.isSticky).toBe(true)
		const clicked = update(
			available,
			AppMessage.GotToastsMessage({
				message: Toasts.Message.PressedToastAction({ id: toast!.id, action: "InstallUpdate" }),
			}),
		)
		expect(clicked.model.desktopUpdate._tag).toBe("Downloading")
		// The clicked toast leaves; the download's progress shows as a loading toast.
		expect(toastsOf(clicked.model).map((shown) => shown.intent)).toEqual(["loading"])
	})

	test("the menu's Check for Updates starts a check; its Settings opens the desktop page", () => {
		const checked = update(
			shellSignedIn("/hazel/chat"),
			AppMessage.PressedDesktopMenuItem({ item: "CheckForUpdates" }),
		)
		expect(checked.model.desktopUpdate._tag).toBe("Checking")
		expect(namesOf(checked.commands)).toContain("CheckForUpdate")
		const settings = update(
			shellSignedIn("/hazel/chat"),
			AppMessage.PressedDesktopMenuItem({ item: "OpenSettings" }),
		)
		expect(navigationsOf(settings.commands)).toEqual(["push /hazel/my-settings/desktop"])
	})

	test("a page's check and install go to the same state", () => {
		const checked = update(
			shellSignedIn("/hazel/chat"),
			AppMessage.ReceivedAppRequest({ request: AppRequest.CheckForUpdate() }),
		)
		expect(checked.model.desktopUpdate._tag).toBe("Checking")
	})
})
