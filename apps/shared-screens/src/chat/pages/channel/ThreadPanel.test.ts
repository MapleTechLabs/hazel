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
	GenerateThreadName,
	nameFailureToast,
	ReadThread,
	readStep,
	ThreadPanelEvents,
	ThreadPanelMessage as M,
	ThreadPanelNoDeps,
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
}

describe("reading a thread", () => {
	const base = { name: "Benchmarks", activity: null, isNaming: false, readUpToMs: 0 }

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

	it.effect("Generate thread name runs once at a time; its failure says why", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(ThreadPanelNoDeps, props)
			s.send(M.PressedGenerateName()).expectExact(
				GenerateThreadName.make({ channelId: threadChannelId }),
			)
			assert.isTrue(s.model.isNaming)
			s.keepPending(GenerateThreadName)
			s.send(M.PressedGenerateName()).expectExact(GenerateThreadName)
			s.resolve(GenerateThreadName, M.CompletedGenerateName({ failure: "AIRateLimitError" }))
			assert.isFalse(s.model.isNaming)
			s.expectExact(nameFailureToast("AIRateLimitError"))
			s.resolve(ShowToast, Component.noop)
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

describe("a thread being created", () => {
	/** What the panel draws in its list's place: the thread's list, or nothing yet. */
	const lists = (s: { readonly all: (l: Locator.Locator) => ReadonlyArray<Locator.Node> }) =>
		s
			.all(Locator.tag("hz:stack"))
			.filter((node) => "elementKey" in node && node.elementKey === "thread-list")
			.flatMap((node) => node.children ?? []).length
	const creating = (s: { readonly all: (l: Locator.Locator) => ReadonlyArray<Locator.Node> }) =>
		s.all(Locator.tag("hz:progress")).filter((node) => node.props?.["label"] === "Creating thread...")
			.length

	it("draws no list until the thread exists, and says it is being created", () => {
		const s = Scene.start(ThreadPanelNoDeps, { ...props, ready: false })
		assert.strictEqual(creating(s), 1)
		assert.strictEqual(lists(s), 0)
		const ready = Scene.start(ThreadPanelNoDeps, props)
		assert.strictEqual(creating(ready), 0)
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
