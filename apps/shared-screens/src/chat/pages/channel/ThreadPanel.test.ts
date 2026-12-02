// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The thread panel (today's `thread-panel` and the channel page's thread stories): reading the
 * thread while it shows, following it, naming it, and the support issue strip's chips.
 */
import { Component } from "@effect/ui"
import { Locator, Scene, Story } from "@effect/ui/testing"
import {
	ChannelId,
	ChannelMemberId,
	CustomerAccountId,
	CustomerIssueId,
	MessageId,
	OrganizationId,
	UserId,
} from "@hazel/schema"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Navigate, OpenModal, ShowToast } from "../../../app/requests"
import {
	ASSIGN_ME,
	ASSIGN_NONE,
	assigneeOfEntry,
	CreateThreadIssue,
	IssueControlMessage,
	IssueControlNoDeps,
	UpdateThreadIssue,
} from "./IssueControl"
import {
	CALL_CHAT_EMPTY,
	nameFailureToast,
	ReadThread,
	readStep,
	ThreadPanelEvents,
	ThreadPanelMessage as M,
	ThreadPanelNoDeps,
	threadTitle,
	ToggleFollowThread,
} from "./ThreadPanel"

const NOW = Date.parse("2026-11-26T12:00:00.000Z")
const threadChannelId = ChannelId.make("00000005-0000-4000-8000-0000000000aa")
const parentChannelId = ChannelId.make("00000005-0000-4000-8000-000000000001")
const organizationId = OrganizationId.make("00000002-0000-4000-8000-000000000001")
const ada = UserId.make("00000001-0000-4000-8000-000000000001")
const grace = UserId.make("00000001-0000-4000-8000-000000000002")
const memberId = ChannelMemberId.make("00000007-0000-4000-8000-000000000001")
const messageId = MessageId.make("00000009-0000-4000-8000-000000000001")

const props = {
	threadChannelId,
	messageId,
	parentChannelId,
	organizationId,
	userId: ada,
	orgSlug: "hazel",
	ready: true,
	linked: false,
	cdnUrl: "https://cdn.test",
	linkPreviewUrl: "https://link-preview.test",
	nowMs: NOW,
	windowFocused: true,
	isNaming: false,
}

describe("reading a thread", () => {
	const base = { name: "Benchmarks", activity: null, readUpToMs: 0, isCall: false }

	it("someone else's reply is read while the window is focused and the user follows the thread", () => {
		const activity = { lastMessageAtMs: NOW, lastMessageAuthorId: grace }
		const step = readStep({ ...base, memberId, activity }, props)
		assert.isTrue(step.read)
		assert.strictEqual(step.model.readUpToMs, NOW)
		// Seen once: the same reply is not read again.
		assert.isFalse(readStep(step.model, props).read)
	})

	it("not followed, in the background, or still being created: nothing is read", () => {
		const activity = { lastMessageAtMs: NOW, lastMessageAuthorId: grace }
		assert.isFalse(readStep({ ...base, memberId: null, activity }, props).read)
		assert.isFalse(readStep({ ...base, memberId, activity }, { ...props, windowFocused: false }).read)
		assert.isFalse(readStep({ ...base, memberId, activity }, { ...props, ready: false }).read)
	})

	it("the user's own reply moves the mark without a clear", () => {
		const step = readStep(
			{ ...base, memberId, activity: { lastMessageAtMs: NOW, lastMessageAuthorId: ada } },
			props,
		)
		assert.isFalse(step.read)
		assert.strictEqual(step.model.readUpToMs, NOW)
	})

	it.effect("a reply arriving in a followed thread is read", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(ThreadPanelNoDeps, props)
			s.send(M.UpdatedMember({ memberId })).expectNone()
			s.send(M.UpdatedActivity({ activity: { lastMessageAtMs: NOW, lastMessageAuthorId: grace } }))
			s.expectExact(ReadThread.make({ channelId: threadChannelId }))
			s.resolve(ReadThread, M.CompletedRead())
		}),
	)
})

describe("the panel's actions", () => {
	it.effect("Follow joins the thread and says so; Unfollow leaves it", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(ThreadPanelNoDeps, props)
			s.send(M.UpdatedMember({ memberId: null }))
			s.send(M.PressedFollow()).expectExact(
				ToggleFollowThread.make({ channelId: threadChannelId, memberId: null }),
			)
			s.resolve(ToggleFollowThread, M.CompletedFollow({ isFollowing: true, isSuccess: true }))
			s.expectExact(
				ShowToast.make({
					toast: { intent: "success", title: "Following thread", description: null },
				}),
			)
			s.resolve(ShowToast, Component.noop)
		}),
	)

	it.effect("Generate thread name asks the page, unless one runs for this thread", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(ThreadPanelNoDeps, props)
			s.send(M.PressedGenerateName()).emitted(ThreadPanelEvents.RequestedGenerateName())
			const naming = yield* Story.make(ThreadPanelNoDeps, { ...props, isNaming: true })
			naming.send(M.PressedGenerateName()).expectNone()
		}),
	)

	it.effect("Rename opens the dialog, full view opens the thread, close tells the page", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(ThreadPanelNoDeps, props)
			s.send(M.PressedRename()).expectExact(
				OpenModal.make({ modal: { _tag: "RenameThread", threadId: threadChannelId } }),
			)
			s.resolve(OpenModal, Component.noop)
			s.send(M.PressedFullView()).expectExact(
				Navigate.make({ href: `/hazel/chat/${threadChannelId}`, replace: false }),
			)
			s.resolve(Navigate, Component.noop)
			s.send(M.PressedClose()).emitted(ThreadPanelEvents.RequestedClose())
		}),
	)
})

describe("a call's chat", () => {
	/** The toolbar's buttons, by key. */
	const tools = (s: { readonly all: (l: Locator.Locator) => ReadonlyArray<Locator.Node> }) =>
		s
			.all(Locator.tag("hz:button"))
			.flatMap((node) =>
				"elementKey" in node && typeof node.elementKey === "string" ? [node.elementKey] : [],
			)

	it("is called Call chat, even one made while threads were all called Thread", () => {
		assert.strictEqual(threadTitle("Call chat", true), "Call chat")
		assert.strictEqual(threadTitle("Thread", true), "Call chat")
		assert.strictEqual(threadTitle(null, true), "Call chat")
		// Renamed by someone: their name stands.
		assert.strictEqual(threadTitle("Standup", true), "Standup")
		assert.strictEqual(threadTitle(null, false), "Thread")
		assert.strictEqual(threadTitle("Benchmarks", false), "Benchmarks")
	})

	it.effect("offers no AI name or rename, and asks the page for none", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(ThreadPanelNoDeps, props)
			s.send(M.UpdatedIsCall({ isCall: true }))
			s.send(M.PressedGenerateName()).expectNone()
			const drawn = Scene.start(ThreadPanelNoDeps, props)
			drawn.subscription(`call:"${messageId}"`, M.UpdatedIsCall({ isCall: true }))
			const keys = tools(drawn)
			assert.notInclude(keys, "name")
			assert.notInclude(keys, "rename")
			assert.include(keys, "close")
		}),
	)
})

describe("a call's chat beside its call", () => {
	type Drawn = { readonly all: (l: Locator.Locator) => ReadonlyArray<Locator.Node> }
	const keysOf = (s: Drawn) =>
		s
			.all(Locator.tag("hz:button"))
			.flatMap((node) =>
				"elementKey" in node && typeof node.elementKey === "string" ? [node.elementKey] : [],
			)
	const titleOf = (s: Drawn) => s.all(Locator.tag("hz:screen"))[0]?.props?.["title"]
	/** The props the panel gives its list. */
	const listProps = (s: Drawn): Record<string, unknown> | undefined =>
		s
			.all(Locator.tag("hz:stack"))
			.filter((node) => "elementKey" in node && node.elementKey === "thread-list")
			.flatMap((node) => node.children ?? [])
			.flatMap((child) => ("props" in child && child.props != null ? [child.props] : []))[0]
	const followed = (inCall: boolean) =>
		Scene.start(ThreadPanelNoDeps, { ...props, inCall }).subscription(
			`member:"${threadChannelId}","${ada}"`,
			M.UpdatedMember({ memberId }),
		)

	it("is Call chat from its first frame, and its bar only closes it", () => {
		const s = followed(true)
		assert.strictEqual(titleOf(s), "Call chat")
		assert.deepStrictEqual(keysOf(s), ["close"])
	})

	it("starts at its first message, not the call's card, and says so while nobody has written", () => {
		const list = listProps(followed(true))
		assert.isNull(list?.["starterId"])
		assert.deepStrictEqual(list?.["empty"], CALL_CHAT_EMPTY)
	})

	it("the channel's thread panel keeps its starter and its actions", () => {
		const s = followed(false)
		assert.strictEqual(titleOf(s), "Thread")
		assert.deepStrictEqual(keysOf(s), ["name", "rename", "follow", "full", "close"])
		const list = listProps(s)
		assert.strictEqual(list?.["starterId"], messageId)
		assert.isNull(list?.["empty"])
	})
})

describe("a thread being created", () => {
	/** What the panel draws in its list's place: the thread's list, or nothing. */
	const lists = (s: { readonly all: (l: Locator.Locator) => ReadonlyArray<Locator.Node> }) =>
		s
			.all(Locator.tag("hz:stack"))
			.filter((node) => "elementKey" in node && node.elementKey === "thread-list")
			.flatMap((node) => node.children ?? []).length
	const progress = (s: { readonly all: (l: Locator.Locator) => ReadonlyArray<Locator.Node> }) =>
		s.all(Locator.tag("hz:progress")).length

	it("draws its list at once, with no progress, while the thread is being created", () => {
		const s = Scene.start(ThreadPanelNoDeps, { ...props, ready: false })
		assert.strictEqual(progress(s), 0)
		assert.strictEqual(lists(s), 1)
		const ready = Scene.start(ThreadPanelNoDeps, props)
		assert.strictEqual(progress(ready), 0)
		assert.strictEqual(lists(ready), 1)
	})

	it.effect("the list's overlays reach the page", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(ThreadPanelNoDeps, props)
			s.send(M.ChangedListOverlay({ open: true })).emitted(
				ThreadPanelEvents.ChangedOverlay({ open: true }),
			)
		}),
	)
})

describe("the support issue strip", () => {
	const issueProps = {
		organizationId,
		channelId: parentChannelId,
		rootMessageId: messageId,
		userId: ada,
		inboxHref: "/hazel/customers/inbox",
		nowMs: NOW,
	}
	const issueId = CustomerIssueId.make("00000010-0000-4000-8000-000000000001")
	const members = [
		{ id: ada, name: "Ada Lovelace", email: "ada@hazel.test", avatarUrl: null },
		{ id: grace, name: "Grace Hopper", email: "grace@hazel.test", avatarUrl: null },
	]

	it("an assignee entry names me, nobody, a member, or nothing", () => {
		assert.strictEqual(assigneeOfEntry(ASSIGN_ME, members, ada), ada)
		assert.isNull(assigneeOfEntry(ASSIGN_NONE, members, ada))
		assert.strictEqual(assigneeOfEntry(`user:${grace}`, members, ada), grace)
		assert.isUndefined(assigneeOfEntry("user:someone-else", members, ada))
	})

	it.effect("with no issue, Create issue runs once and reports its result", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(IssueControlNoDeps, issueProps)
			s.send(IssueControlMessage.UpdatedIssue({ issue: null }))
			s.send(IssueControlMessage.PressedCreate()).expectExact(
				CreateThreadIssue.make({ organizationId, channelId: parentChannelId, messageId }),
			)
			assert.isTrue(s.model.isCreating)
			s.keepPending(CreateThreadIssue)
			s.send(IssueControlMessage.PressedCreate()).expectExact(CreateThreadIssue)
			s.resolve(CreateThreadIssue, IssueControlMessage.SucceededCreate())
			assert.isFalse(s.model.isCreating)
			s.expectExact(ShowToast)
			s.resolve(ShowToast, Component.noop)
		}),
	)

	it.effect("a status or assignee picked changes the issue; the current one changes nothing", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(IssueControlNoDeps, issueProps)
			s.send(IssueControlMessage.UpdatedMembers({ members }))
			s.send(
				IssueControlMessage.UpdatedIssue({
					issue: {
						id: issueId,
						accountId: CustomerAccountId.make("00000011-0000-4000-8000-000000000001"),
						sourceChannelId: parentChannelId,
						rootMessageId: messageId,
						threadChannelId,
						joinedMessageIds: [],
						openedByUserId: grace,
						createdByUserId: null,
						title: "Benchmarks",
						status: "new",
						triage: null,
						triagedByUserId: null,
						priority: "none",
						assigneeUserId: null,
						tags: [],
						openedAtMs: NOW,
						firstCustomerMessageAtMs: NOW,
						lastCustomerMessageAtMs: NOW,
						firstTeamReplyAtMs: null,
						lastTeamReplyAtMs: null,
						lastMessageAtMs: NOW,
						closedAtMs: null,
						reopenCount: 0,
						messageCount: 1,
					},
				}),
			)
			s.send(IssueControlMessage.SelectedStatus({ id: "new" })).expectNone()
			s.send(IssueControlMessage.SelectedStatus({ id: "closed" })).expectExact(
				UpdateThreadIssue.make({ organizationId, issueId, actor: ada, status: "closed" }),
			)
			s.resolve(UpdateThreadIssue, IssueControlMessage.SucceededUpdate())
			s.send(IssueControlMessage.SelectedAssignee({ id: ASSIGN_ME })).expectExact(
				UpdateThreadIssue.make({ organizationId, issueId, actor: ada, assigneeUserId: ada }),
			)
			s.resolve(UpdateThreadIssue, IssueControlMessage.FailedUpdate({ reason: "InvalidRequest" }))
			s.expectExact(ShowToast)
			s.resolve(ShowToast, Component.noop)
		}),
	)
})
