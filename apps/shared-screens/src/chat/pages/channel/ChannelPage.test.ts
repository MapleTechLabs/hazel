/**
 * The channel page (today's `page/chat/channel` stories and scenes): clearing the channel's
 * notifications once per visit and again while it is read, the shortcuts and typing going to the
 * focused composer, the thread panel's opening and creation, the tabs and the viewer.
 */
import { Component } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { ChannelId, MessageId, OrganizationId, UserId } from "@hazel/schema"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Navigate, ShowToast } from "../../../app/requests"
import { RunFileAction } from "../../files/actions"
import {
	AskComposer,
	AskList,
	ChannelPageMessage as M,
	ChannelPageNoDeps,
	ClearChannelNotifications,
	CreateThread,
	FindThreadId,
	focusedComposerOf,
	GenerateThreadName,
	hasNewSince,
	hasOpenDialog,
	isMemberOf,
	LoadThreadWidth,
	OverlaySource,
	ownUnread,
	PressPins,
	SaveThreadWidth,
	WaitClearRetry,
} from "./ChannelPage"
import { NO_CHANNEL_KEYS } from "./host"
import { nameFailureToast } from "./ThreadPanel"

const NOW = Date.parse("2026-11-26T12:00:00.000Z")
const channelId = ChannelId.make("00000005-0000-4000-8000-000000000001")
const threadId = ChannelId.make("00000005-0000-4000-8000-0000000000aa")
const organizationId = OrganizationId.make("00000002-0000-4000-8000-000000000001")
const ada = UserId.make("00000001-0000-4000-8000-000000000001")
const grace = UserId.make("00000001-0000-4000-8000-000000000002")
const messageId = MessageId.make("00000009-0000-4000-8000-000000000001")

const props = {
	orgSlug: "hazel",
	channelId,
	tab: "messages" as const,
	organizationId,
	userId: ada,
	cdnUrl: "https://cdn.test",
	linkPreviewUrl: "https://link-preview.test",
	nowMs: NOW,
	keys: NO_CHANNEL_KEYS,
	overlayOpen: false,
	ready: true,
}

/** The page signed in, with the channel and its members (Ada with two unread notifications). */
const opened = (unread = 2) =>
	Effect.map(Story.make(ChannelPageNoDeps, props), (s) =>
		s
			.send(M.ChangedReady({ ready: true }))
			.send(M.UpdatedChannel({ channel: { type: "public", name: "general" } }))
			.send(
				M.UpdatedMembers({
					members: [
						{ userId: ada, notificationCount: unread },
						{ userId: grace, notificationCount: 0 },
					],
				}),
			),
	)

describe("the read state", () => {
	it("someone else's newer message is new; the user's own is not", () => {
		assert.isTrue(hasNewSince({ lastMessageAtMs: NOW, lastMessageAuthorId: grace }, NOW - 1, ada))
		assert.isFalse(hasNewSince({ lastMessageAtMs: NOW, lastMessageAuthorId: ada }, NOW - 1, ada))
		assert.isFalse(hasNewSince(null, NOW - 1, ada))
	})

	it.effect("the channel is cleared once the visit's read position is captured, not before", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			// No clear while the activity and read position are unknown: clearing would move the "New" line.
			s.expectNone()
			s.send(M.UpdatedActivity({ activity: { lastMessageAtMs: NOW, lastMessageAuthorId: grace } }))
			s.expectNone()
			assert.strictEqual(ownUnread(s.model, ada), 2)
			s.send(M.UpdatedReadPosition({ readUpToMs: NOW - 60_000 }))
			s.expectExact(ClearChannelNotifications.make({ channelId }))
			assert.strictEqual(ownUnread(s.model, ada), 3)
			// The clear resolves once its write synced: the badge and the read position moved first.
			s.keepPending(ClearChannelNotifications)
			s.send(M.UpdatedReadPosition({ readUpToMs: NOW }))
			s.send(M.UpdatedMembers({ members: [{ userId: ada, notificationCount: 0 }] }))
			s.resolve(ClearChannelNotifications, M.SucceededClear({ channelId })).expectNone()
			// A badge that comes back while the window is focused is cleared again.
			s.send(M.UpdatedMembers({ members: [{ userId: ada, notificationCount: 1 }] }))
			s.expectExact(ClearChannelNotifications)
			s.keepPending(ClearChannelNotifications)
			s.send(M.UpdatedMembers({ members: [{ userId: ada, notificationCount: 0 }] }))
			s.resolve(ClearChannelNotifications, M.SucceededClear({ channelId })).expectNone()
		}),
	)

	it.effect("a failed clear is retried after a backoff; one for a channel that is gone is not", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(M.UpdatedActivity({ activity: null })).send(M.UpdatedReadPosition({ readUpToMs: NOW }))
			s.resolve(ClearChannelNotifications, M.FailedClear({ channelId, reason: "Other" }))
			s.expectExact(WaitClearRetry.make({ channelId, delayMs: 1000 }))
			s.resolve(WaitClearRetry, M.ElapsedRetry({ channelId }))
			s.resolve(ClearChannelNotifications, M.FailedClear({ channelId, reason: "ChannelNotFound" }))
			s.expectNone()
		}),
	)

	it.effect("in the background a new badge waits for the window's focus", () =>
		Effect.gen(function* () {
			const s = yield* opened(0)
			s.send(M.UpdatedActivity({ activity: null })).send(M.UpdatedReadPosition({ readUpToMs: NOW }))
			s.resolve(ClearChannelNotifications, M.SucceededClear({ channelId }))
			s.send(M.ChangedFocus({ focused: false }))
			s.send(M.UpdatedMembers({ members: [{ userId: ada, notificationCount: 1 }] })).expectNone()
			s.send(M.ChangedFocus({ focused: true })).expectExact(ClearChannelNotifications)
			s.keepPending(ClearChannelNotifications)
			s.send(M.UpdatedMembers({ members: [{ userId: ada, notificationCount: 0 }] }))
			s.resolve(ClearChannelNotifications, M.SucceededClear({ channelId }))
		}),
	)

	it.effect(
		"Escape in an empty composer does the same as the hotkey, once while the clear is in flight",
		() =>
			Effect.gen(function* () {
				const s = yield* opened()
				const escaped = M.ReceivedEvent({
					event: { _tag: "Composer", notice: { _tag: "Escaped", channelId } },
				})
				s.send(escaped).expectExact(
					AskList.make({ channelId, command: { _tag: "MarkRead" } }),
					ClearChannelNotifications.make({ channelId }),
				)
				s.resolve(AskList, M.CompletedCommand()).keepPending(ClearChannelNotifications)
				// The first clear is still in flight (kept pending): no second one.
				s.send(escaped).expectExact(
					ClearChannelNotifications.make({ channelId }),
					AskList.make({ channelId, command: { _tag: "MarkRead" } }),
				)
				s.resolve(AskList, M.CompletedCommand())
				s.resolve(ClearChannelNotifications, M.SucceededClear({ channelId }))
			}),
	)

	it.effect("Escape in the thread's composer clears the thread, and leaves the channel's clear free", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(
				M.ReceivedEvent({
					event: { _tag: "Composer", notice: { _tag: "Escaped", channelId: threadId } },
				}),
			).expectExact(
				AskList.make({ channelId: threadId, command: { _tag: "MarkRead" } }),
				ClearChannelNotifications.make({ channelId: threadId }),
			)
			s.resolve(AskList, M.CompletedCommand())
			s.resolve(ClearChannelNotifications, M.SucceededClear({ channelId: threadId }))
			// The channel's own Mark-as-read still clears it.
			s.send(M.PressedHotkey({ action: "MarkRead" })).expectExact(
				AskList.make({ channelId, command: { _tag: "MarkRead" } }),
				ClearChannelNotifications.make({ channelId }),
			)
			s.resolve(AskList, M.CompletedCommand())
			s.resolve(ClearChannelNotifications, M.SucceededClear({ channelId }))
		}),
	)

	it.effect("Escape marks the channel read: the list's New line goes and the channel is cleared", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(M.PressedHotkey({ action: "MarkRead" })).expectExact(
				AskList.make({ channelId, command: { _tag: "MarkRead" } }),
				ClearChannelNotifications.make({ channelId }),
			)
			s.resolve(AskList, M.CompletedCommand())
			s.resolve(ClearChannelNotifications, M.FailedClear({ channelId, reason: "ChannelNotFound" }))
		}),
	)

	it.effect("the list's Mark as read clears the channel", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(M.MarkedRead()).expectExact(ClearChannelNotifications.make({ channelId }))
			s.resolve(ClearChannelNotifications, M.FailedClear({ channelId, reason: "ChannelNotFound" }))
		}),
	)

	it("a thread needs no join; elsewhere membership is unknown until the members answer", () => {
		const model = {
			channel: { type: "thread", name: "t" },
			members: null,
			linked: false,
			notifications: {
				phase: { _tag: "Owed" as const },
				failures: 0,
				isReady: false,
				isCaptured: false,
				isFocused: true,
				isInFront: true,
				unread: 0,
			},
			thread: null,
			details: false,
			threadWidth: null,
			viewer: null,
			overlays: [],
			namingThreadIds: [],
			findingThreadOf: null,
		}
		assert.isTrue(isMemberOf(model, ada))
		assert.isNull(isMemberOf({ ...model, channel: { type: "public", name: "g" } }, ada))
		assert.isFalse(isMemberOf({ ...model, channel: { type: "public", name: "g" }, members: [] }, ada))
	})
})

describe("the keys and typing", () => {
	it.effect("the pickers and uploads go to the open thread's composer, else the channel's", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(M.PressedHotkey({ action: "EmojiPicker" })).expectExact(
				AskComposer.make({ channelId, request: { _tag: "OpenEmojiPicker" } }),
			)
			s.resolve(AskComposer, M.CompletedCommand())
			s.send(
				M.ReceivedEvent({
					event: { _tag: "OpenThread", channelId, messageId, threadChannelId: threadId },
				}),
			)
			s.resolve(LoadThreadWidth, M.LoadedThreadWidth({ width: null }))
			assert.strictEqual(focusedComposerOf(s.model, channelId), threadId)
			s.send(M.PressedHotkey({ action: "Upload" })).expectExact(
				AskComposer.make({ channelId: threadId, request: { _tag: "Attach" } }),
			)
			s.resolve(AskComposer, M.CompletedCommand())
			s.send(M.Typed({ input: { _tag: "Text", text: "h" } })).expectExact(
				AskComposer.make({ channelId: threadId, request: { _tag: "InsertText", text: "h" } }),
			)
			s.resolve(AskComposer, M.CompletedCommand())
		}),
	)

	it.effect("the page keys scroll the channel's list; the pins key opens the header's pins", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(M.PressedHotkey({ action: "ScrollUp" })).expectExact(
				AskList.make({ channelId, command: { _tag: "Page", direction: "up" } }),
			)
			s.resolve(AskList, M.CompletedCommand())
			s.send(M.PressedHotkey({ action: "Pins" })).expectExact(PressPins)
			s.resolve(PressPins, M.CompletedCommand())
		}),
	)

	it.effect("a send in the channel scrolls its list to the end and reads it", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(
				M.ReceivedEvent({ event: { _tag: "Composer", notice: { _tag: "Sent", channelId } } }),
			).expectExact(
				AskList.make({ channelId, command: { _tag: "MarkRead" } }),
				AskList.make({ channelId, command: { _tag: "ScrollToEnd" } }),
			)
			s.resolve(AskList, M.CompletedCommand()).resolve(AskList, M.CompletedCommand())
		}),
	)

	it.effect("a send in the thread scrolls the thread's list to the end and reads it", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(
				M.ReceivedEvent({
					event: { _tag: "Composer", notice: { _tag: "Sent", channelId: threadId } },
				}),
			).expectExact(
				AskList.make({ channelId: threadId, command: { _tag: "MarkRead" } }),
				AskList.make({ channelId: threadId, command: { _tag: "ScrollToEnd" } }),
			)
			s.resolve(AskList, M.CompletedCommand()).resolve(AskList, M.CompletedCommand())
		}),
	)
})

describe("the page's overlays", () => {
	it.effect("a list's or composer's overlay holds the keyboard until it closes", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			assert.isFalse(hasOpenDialog(s.model))
			s.send(M.ChangedOverlay({ source: OverlaySource.list, open: true }))
			assert.isTrue(hasOpenDialog(s.model))
			s.send(
				M.ReceivedEvent({
					event: { _tag: "Composer", notice: { _tag: "Picker", channelId, open: true } },
				}),
			)
			s.send(M.ChangedOverlay({ source: OverlaySource.list, open: false }))
			assert.isTrue(hasOpenDialog(s.model))
			s.send(
				M.ReceivedEvent({
					event: { _tag: "Composer", notice: { _tag: "Picker", channelId, open: false } },
				}),
			)
			assert.isFalse(hasOpenDialog(s.model))
		}),
	)

	it.effect("the thread's overlays go with the thread", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(
				M.ReceivedEvent({
					event: { _tag: "OpenThread", channelId, messageId, threadChannelId: threadId },
				}),
			)
			s.resolve(LoadThreadWidth, M.LoadedThreadWidth({ width: null }))
			s.send(
				M.ReceivedEvent({
					event: {
						_tag: "Composer",
						notice: { _tag: "Picker", channelId: threadId, open: true },
					},
				}),
			)
			s.send(M.ChangedOverlay({ source: OverlaySource.threadList, open: true }))
			assert.isTrue(hasOpenDialog(s.model))
			s.send(M.ClosedThread())
			assert.isFalse(hasOpenDialog(s.model))
			assert.deepStrictEqual(s.model.overlays, [])
		}),
	)

	it("the viewer is a dialog too", () => {
		const model = {
			channel: null,
			members: null,
			linked: false,
			notifications: {
				phase: { _tag: "Owed" as const },
				failures: 0,
				isReady: false,
				isCaptured: false,
				isFocused: true,
				isInFront: true,
				unread: 0,
			},
			thread: null,
			details: false,
			threadWidth: null,
			viewer: { items: [], index: 0 },
			overlays: [],
			namingThreadIds: [],
			findingThreadOf: null,
		}
		assert.isTrue(hasOpenDialog(model))
	})
})

describe("the thread panel", () => {
	it.effect("a message without a thread creates one: the panel opens at once, and waits for it", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(
				M.ReceivedEvent({
					event: { _tag: "OpenThread", channelId, messageId, threadChannelId: null },
				}),
			)
			s.expectExact(FindThreadId.make({ messageId }))
			s.resolve(FindThreadId, M.FoundThreadId({ messageId, threadChannelId: threadId, exists: false }))
			assert.deepStrictEqual(s.model.thread, {
				threadChannelId: threadId,
				messageId,
				creation: "Creating",
			})
			s.expectExact(
				LoadThreadWidth,
				CreateThread.make({
					threadChannelId: threadId,
					messageId,
					parentChannelId: channelId,
					organizationId,
					currentUserId: ada,
				}),
			)
			s.resolve(LoadThreadWidth, M.LoadedThreadWidth({ width: 2000 }))
			// A stored width is kept within the panel's limits.
			assert.strictEqual(s.model.threadWidth, 1200)
			s.resolve(CreateThread, M.SucceededCreateThread({ threadChannelId: threadId }))
			assert.strictEqual(s.model.thread?.creation, "Created")
		}),
	)

	// The panel is keyed by thread and remounts on reopen: naming lives here so it isn't forgotten.
	it.effect("thread naming runs once per thread, across the panel closing and reopening", () =>
		Effect.gen(function* () {
			const other = ChannelId.make("00000005-0000-4000-8000-0000000000bb")
			const s = yield* opened()
			s.send(M.RequestedGenerateThreadName({ threadChannelId: threadId })).expectExact(
				GenerateThreadName.make({ channelId: threadId }),
			)
			s.keepPending(GenerateThreadName)
			s.send(M.ClosedThread())
			s.send(M.RequestedGenerateThreadName({ threadChannelId: threadId })).expectExact(
				GenerateThreadName,
			)
			assert.deepStrictEqual(s.model.namingThreadIds, [threadId])
			// Another thread names on its own.
			s.send(M.RequestedGenerateThreadName({ threadChannelId: other })).expectExact(
				GenerateThreadName,
				GenerateThreadName.make({ channelId: other }),
			)
			s.resolve(
				GenerateThreadName.make({ channelId: threadId }),
				M.CompletedGenerateThreadName({ threadChannelId: threadId, failure: "AIRateLimitError" }),
			)
			assert.deepStrictEqual(s.model.namingThreadIds, [other])
			s.expectExact(GenerateThreadName, nameFailureToast("AIRateLimitError"))
			s.resolve(ShowToast, Component.noop)
			s.resolve(
				GenerateThreadName,
				M.CompletedGenerateThreadName({ threadChannelId: other, failure: null }),
			)
			assert.deepStrictEqual(s.model.namingThreadIds, [])
		}),
	)

	it.effect("a failed creation closes the panel and says why", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(
				M.ReceivedEvent({
					event: { _tag: "OpenThread", channelId, messageId, threadChannelId: null },
				}),
			)
			s.resolve(FindThreadId, M.FoundThreadId({ messageId, threadChannelId: threadId, exists: false }))
			s.resolve(LoadThreadWidth, M.LoadedThreadWidth({ width: null }))
			s.resolve(
				CreateThread,
				M.FailedCreateThread({ threadChannelId: threadId, reason: "NestedThreadError" }),
			)
			assert.isNull(s.model.thread)
			s.expectExact(
				ShowToast.make({
					toast: {
						intent: "error",
						title: "Cannot create thread",
						description: "Threads cannot be created within threads",
					},
				}),
			)
			s.resolve(ShowToast, Component.noop)
		}),
	)

	it.effect("inside a thread no thread starts", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(M.UpdatedChannel({ channel: { type: "thread", name: "Benchmarks" } }))
			s.send(
				M.ReceivedEvent({
					event: { _tag: "OpenThread", channelId, messageId, threadChannelId: null },
				}),
			)
			s.expectExact(
				ShowToast.make({
					toast: {
						intent: "error",
						title: "Cannot create threads within threads",
						description: null,
					},
				}),
			)
			s.resolve(ShowToast, Component.noop)
		}),
	)

	it.effect("a resize keeps the width for every thread; beside the details it keeps nothing", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(M.ReceivedEvent({ event: { _tag: "OpenDetails" } }))
			s.send(M.ResizedThread({ width: 480 }))
			assert.isNull(s.model.threadWidth)
			s.send(
				M.ReceivedEvent({
					event: { _tag: "OpenThread", channelId, messageId, threadChannelId: threadId },
				}),
			)
			s.resolve(LoadThreadWidth, M.LoadedThreadWidth({ width: null }))
			s.send(M.ResizedThread({ width: 520 })).expectExact(SaveThreadWidth.make({ width: 520 }))
			assert.strictEqual(s.model.threadWidth, 520)
			s.resolve(SaveThreadWidth, M.CompletedCommand())
		}),
	)
})

describe("the details panel", () => {
	it.effect(
		"the details replace a thread, a thread replaces them, and the panel's dismissal closes either",
		() =>
			Effect.gen(function* () {
				const s = yield* opened()
				// Read afresh each time (a narrowed `s.model.thread` would stay narrowed across sends).
				const thread = () => s.model.thread
				s.send(
					M.ReceivedEvent({
						event: { _tag: "OpenThread", channelId, messageId, threadChannelId: threadId },
					}),
				)
				s.resolve(LoadThreadWidth, M.LoadedThreadWidth({ width: null }))
				s.send(M.ChangedOverlay({ source: OverlaySource.threadList, open: true }))
				s.send(M.ReceivedEvent({ event: { _tag: "OpenDetails" } }))
				assert.isNull(thread())
				assert.isTrue(s.model.details)
				assert.deepStrictEqual(s.model.overlays, [])
				s.send(
					M.ReceivedEvent({
						event: { _tag: "OpenThread", channelId, messageId, threadChannelId: threadId },
					}),
				)
				s.resolve(LoadThreadWidth, M.LoadedThreadWidth({ width: null }))
				assert.isFalse(s.model.details)
				assert.strictEqual(thread()?.threadChannelId, threadId)
				s.send(M.DismissedPanel())
				assert.isNull(thread())
				s.send(M.ReceivedEvent({ event: { _tag: "OpenDetails" } }))
				s.send(M.DismissedPanel())
				assert.isFalse(s.model.details)
			}),
	)

	it.effect("a thread lookup the details replaced opens nothing when it answers", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(
				M.ReceivedEvent({
					event: { _tag: "OpenThread", channelId, messageId, threadChannelId: null },
				}),
			)
			s.expectExact(FindThreadId.make({ messageId })).keepPending(FindThreadId)
			s.send(M.ReceivedEvent({ event: { _tag: "OpenDetails" } }))
			s.resolve(FindThreadId, M.FoundThreadId({ messageId, threadChannelId: threadId, exists: false }))
			assert.isTrue(s.model.details)
			assert.isNull(s.model.thread)
			s.expectNone()
		}),
	)
})

describe("the tabs and the viewer", () => {
	it.effect("Files navigates to the channel's files; the current tab does nothing", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			s.send(M.ChangedTab({ id: "messages" })).expectNone()
			s.send(M.ChangedTab({ id: "files" })).expectExact(
				Navigate.make({ href: `/hazel/chat/${channelId}/files`, replace: false }),
			)
			s.resolve(Navigate, Component.noop)
		}),
	)

	it.effect("from All media, Files goes back to the files list", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(ChannelPageNoDeps, { ...props, tab: "media" as const })
			s.send(M.ChangedTab({ id: "files" })).expectExact(
				Navigate.make({ href: `/hazel/chat/${channelId}/files`, replace: false }),
			)
			s.resolve(Navigate, Component.noop)
		}),
	)

	it.effect("a message's picture opens the viewer, whose entries run the file actions", () =>
		Effect.gen(function* () {
			const s = yield* opened()
			const items = [
				{ id: "a", kind: "image" as const, name: "a.png", url: "https://cdn.test/a" },
				{ id: "b", kind: "image" as const, name: "b.png", url: "https://cdn.test/b" },
			]
			s.send(M.ReceivedEvent({ event: { _tag: "OpenMedia", items, index: 1 } }))
			assert.strictEqual(s.model.viewer?.index, 1)
			s.send(M.SelectedViewerEntry({ id: "copyUrl" })).expectExact(RunFileAction)
			s.resolve(RunFileAction, "copiedUrl")
			s.expectExact(ShowToast)
			s.resolve(ShowToast, Component.noop)
			s.send(M.DismissedViewer())
			assert.isNull(s.model.viewer)
		}),
	)
})
