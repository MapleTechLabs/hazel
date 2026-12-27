import { Locator, Scene, Story } from "@effect/ui/testing"
import { ChannelId, MessageId, UserId } from "@hazel/schema"
import { BlockKind, type MessageRow, RunKind } from "@hazel/ui/vocabulary/content"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { distanceStrict, initialsOf } from "./format"
import {
	EndHighlight,
	LocateMessage,
	MoveWindow,
	PAGE_SIZE,
	RequestHost,
	ScrollList,
	ScrollToRow,
	ToggleReaction,
} from "./live"
import { ShowToast } from "../app/requests"
import { Component } from "@effect/ui"
import {
	limitAround,
	MessageList,
	MessageListEvents,
	MessageListMessage,
	overlayOpenOf,
	sinceMsOf,
} from "./MessageList"
import { EmojiPicker, EmojiPickerEvents } from "./pickers/EmojiPicker"
import { answerRowLookups } from "./row-lookups.testing"
import { noRichParts } from "./rich/embeds"
import { parseMarkdown, plainLine } from "./rich-text"
import {
	type ChatMessage,
	type Entry,
	firstNewIdOf,
	type Lookups,
	messageRow,
	newCountOf,
	rowWithCallButton,
	toEntries,
} from "./rows"

const NOW = Date.parse("2026-11-26T12:00:00.000Z")
const MINUTE = 60_000
const channelId = ChannelId.make("00000005-0000-4000-8000-000000000001")
const ada = UserId.make("00000001-0000-4000-8000-000000000001")
const grace = UserId.make("00000001-0000-4000-8000-000000000002")

const id = (n: number) => MessageId.make(`00000009-0000-4000-8000-${n.toString(16).padStart(12, "0")}`)

const message = (
	n: number,
	authorId: UserId,
	atMs: number,
	overrides: Partial<ChatMessage> = {},
): ChatMessage => ({
	id: id(n),
	channelId,
	authorId,
	content: `message ${n}`,
	createdAtMs: atMs,
	updatedAtMs: null,
	replyToMessageId: null,
	threadChannelId: null,
	isPinned: false,
	pinnedId: null,
	rich: noRichParts(`message ${n}`),
	...overrides,
})

const users = new Map([
	[
		ada,
		{ id: ada, firstName: "Ada", lastName: "Lovelace", avatarUrl: null, userType: "user", email: null },
	],
	[
		grace,
		{ id: grace, firstName: "Grace", lastName: "Hopper", avatarUrl: null, userType: "user", email: null },
	],
])

const lookups = (overrides: Partial<Lookups> = {}): Lookups => ({
	currentUserId: ada,
	users,
	botNames: new Map(),
	customerAuthors: new Map(),
	groupHandles: new Map(),
	reactions: new Map(),
	attachments: new Map(),
	threads: new Map(),
	replyTargets: new Map(),
	emojiUrls: new Map(),
	live: new Map(),
	nowMs: NOW,
	...overrides,
})

const tags = (entries: ReadonlyArray<Entry>) =>
	entries.map((entry) => (entry._tag === "Row" ? `${entry.grouped ? "+" : "R"}` : entry._tag[0]))

describe("toEntries", () => {
	it("keeps every row an unrelated change leaves alone, by reference", () => {
		const newestFirst = [message(2, grace, NOW - MINUTE), message(1, ada, NOW - 10 * MINUTE)]
		const first = toEntries(newestFirst, lookups(), [], null)
		const reacted = toEntries(
			newestFirst,
			lookups({
				reactions: new Map([[id(2), [{ messageId: id(2), userId: grace, emoji: "👍" }]]]),
				users: new Map(users),
				nowMs: NOW + MINUTE,
			}),
			first,
			null,
		)
		const rowOf = (entries: ReadonlyArray<Entry>, n: number) =>
			entries.find((entry) => entry._tag === "Row" && entry.key === id(n))
		assert.strictEqual(rowOf(reacted, 1), rowOf(first, 1))
		assert.notStrictEqual(rowOf(reacted, 2), rowOf(first, 2))
	})

	it("groups one author's messages within three minutes, oldest first, a date divider per day", () => {
		const day = Date.parse("2026-11-25T10:00:00")
		const newestFirst = [
			message(5, ada, day + 86_400_000),
			message(4, grace, day + 10 * MINUTE),
			message(3, ada, day + 6 * MINUTE),
			message(2, ada, day + 2 * MINUTE),
			message(1, ada, day),
		]
		const entries = toEntries(newestFirst, lookups(), [], null)
		assert.deepStrictEqual(tags(entries), ["D", "R", "+", "R", "R", "D", "R"])
		const first = entries[1]
		assert.isTrue(first?._tag === "Row" && first.row.author === "Ada Lovelace")
		const grouped = entries[2]
		assert.isTrue(grouped?._tag === "Row" && grouped.row.author === undefined)
	})

	it("a reply ends its group, and the New line starts one", () => {
		const newestFirst = [
			message(4, ada, NOW - MINUTE),
			message(3, ada, NOW - 2 * MINUTE),
			message(2, ada, NOW - 2.5 * MINUTE, { replyToMessageId: id(1) }),
			message(1, grace, NOW - 3 * MINUTE),
		]
		const entries = toEntries(newestFirst, lookups(), [], id(4))
		assert.deepStrictEqual(tags(entries), ["D", "R", "R", "R", "U", "R"])
	})

	it("keeps an unchanged row's entry, so hosts redraw only changed rows", () => {
		const newestFirst = [message(2, grace, NOW), message(1, ada, NOW - MINUTE)]
		const first = toEntries(newestFirst, lookups(), [], null)
		const reacted = toEntries(
			newestFirst,
			lookups({ reactions: new Map([[id(2), [{ messageId: id(2), userId: ada, emoji: "👍" }]]]) }),
			first,
			null,
		)
		assert.strictEqual(reacted[1], first[1])
		assert.notStrictEqual(reacted[2], first[2])
		const row = reacted[2]
		assert.deepStrictEqual(row?._tag === "Row" ? row.row.reactions : undefined, [
			{ emoji: "👍", count: 1, mine: true, who: { names: ["Ada Lovelace"], others: 0 } },
		])
	})

	it("marks only a few live arrivals as entering, never the first load", () => {
		const one = [message(1, ada, NOW - MINUTE)]
		const loaded = toEntries(one, lookups(), [], null)
		assert.isFalse(loaded.some((entry) => entry._tag === "Row" && entry.entering))
		const next = toEntries([message(2, grace, NOW), ...one], lookups(), loaded, null)
		assert.isTrue(next.some((entry) => entry._tag === "Row" && entry.key === id(2) && entry.entering))
	})

	it("shows the thread card's last reply and age, and the own row's edit and delete", () => {
		const threadId = ChannelId.make("00000005-0000-4000-8000-000000000099")
		const entries = toEntries(
			[message(1, ada, NOW - 3 * 86_400_000, { threadChannelId: threadId })],
			lookups({
				threads: new Map([
					[
						threadId,
						{
							name: "Benchmarks",
							messages: [
								{
									authorId: grace,
									content: "**Numbers** in an hour.",
									createdAtMs: NOW - 86_400_000,
								},
							],
						},
					],
				]),
			}),
			[],
			null,
		)
		const row = entries[1]
		assert.isTrue(row?._tag === "Row")
		if (row?._tag !== "Row") return
		assert.deepStrictEqual(row.row.thread, {
			name: "Benchmarks",
			count: 1,
			author: "Grace Hopper",
			initials: "GH",
			preview: "Numbers in an hour.",
			time: "1 day ago",
		})
		assert.deepStrictEqual(row.row.actions, [
			"react",
			"copy",
			"edit",
			"reply",
			"thread",
			"pin",
			"selectText",
			"delete",
			"copyId",
		])
	})
})

describe("call cards", () => {
	const live = message(7, ada, NOW - 5 * MINUTE, {
		content: "Started a call",
		call: {
			startedAtMs: NOW - 5 * MINUTE,
			endedAtMs: null,
			presentIds: [ada, grace],
			joinedIds: [ada, grace],
		},
	})

	it("a live call's row is its card: who is in it now, Join, no edit or copy", () => {
		const row = messageRow(live, false, lookups())
		assert.deepStrictEqual(row.call, {
			live: true,
			startedAt: NOW - 5 * MINUTE,
			people: [
				{ name: "Ada Lovelace", initials: initialsOf("Ada Lovelace") },
				{ name: "Grace Hopper", initials: initialsOf("Grace Hopper") },
			],
			button: "join",
		})
		assert.deepStrictEqual(row.body, [[BlockKind.paragraph, ["Call in progress"]]])
		assert.isFalse(row.actions?.includes("edit"))
		assert.isFalse(row.actions?.includes("copy"))
		assert.isTrue(row.actions?.includes("thread"))
	})

	it("an ended call shows everyone who was in it, its length, and no button", () => {
		const ended = message(8, ada, NOW - 30 * MINUTE, {
			call: {
				startedAtMs: NOW - 30 * MINUTE,
				endedAtMs: NOW - 7 * MINUTE,
				presentIds: [],
				joinedIds: [ada, grace],
			},
		})
		const row = messageRow(ended, false, lookups())
		assert.strictEqual(row.call?.live, false)
		assert.strictEqual(row.call?.endedAt, NOW - 7 * MINUTE)
		assert.strictEqual(row.call?.people.length, 2)
		assert.isUndefined(row.call?.button)
		assert.deepStrictEqual(row.body, [[BlockKind.paragraph, ["Call ended · 23 min"]]])
	})

	it("the viewer's own call opens instead, and a host without calls offers nothing, each one object", () => {
		const row = messageRow(live, false, lookups())
		assert.strictEqual(rowWithCallButton(row, "join"), row)
		const open = rowWithCallButton(row, "open")
		assert.strictEqual(open.call?.button, "open")
		assert.strictEqual(rowWithCallButton(row, "open"), open)
		assert.isUndefined(rowWithCallButton(row, undefined).call?.button)
	})
})

describe("unread", () => {
	const newestFirst = [
		message(3, grace, NOW),
		message(2, ada, NOW - MINUTE),
		message(1, grace, NOW - 2 * MINUTE),
	]

	it("the New line sits above the oldest message by someone else after the read position", () => {
		assert.strictEqual(firstNewIdOf(newestFirst, NOW - 90_000, ada), id(3))
		assert.strictEqual(firstNewIdOf(newestFirst, NOW - 3 * MINUTE, ada), id(1))
		assert.strictEqual(firstNewIdOf(newestFirst, null, ada), null)
	})

	it("counts new messages, at least that many when older ones are not loaded", () => {
		assert.deepStrictEqual(newCountOf(newestFirst, NOW - 3 * MINUTE, ada, true), {
			count: 2,
			isAtLeast: true,
		})
		assert.deepStrictEqual(newCountOf(newestFirst, NOW - 90_000, ada, true), {
			count: 1,
			isAtLeast: false,
		})
		assert.strictEqual(newCountOf(newestFirst, NOW, ada, false), null)
	})
})

describe("rich text", () => {
	const names = { user: (id: string) => (id === "u1" ? "Grace Hopper" : undefined), group: () => undefined }

	it("parses mentions, links, marks, lists, quotes and fenced code", () => {
		const blocks = parseMarkdown(
			"Hi @[userId:u1], see [the doc](https://x.dev) and `code`, **bold** _it_ ~~old~~\n- one\n1. two\n> quoted\n```ts\nconst a = 1\n```",
			names,
		)
		assert.deepStrictEqual(blocks, [
			[
				BlockKind.paragraph,
				[
					"Hi ",
					[RunKind.mention, "@Grace Hopper", "u1"],
					", see ",
					[RunKind.link, "the doc", "https://x.dev"],
					" and ",
					[RunKind.code, "code"],
					", ",
					[RunKind.strong, "bold"],
					" ",
					[RunKind.emphasis, "it"],
					" ",
					[RunKind.strike, "old"],
				],
			],
			[BlockKind.item, ["one"], "•"],
			[BlockKind.item, ["two"], "1."],
			[BlockKind.quote, ["quoted"]],
			[BlockKind.code, "const a = 1", "ts"],
		])
	})

	it("one-line previews name mentions and drop marks", () => {
		assert.strictEqual(plainLine("\n**Hey** @[userId:u1]!\nmore", names), "Hey @Grace Hopper!")
	})

	it("formats ages and initials as today", () => {
		assert.strictEqual(distanceStrict(NOW - 21 * 86_400_000, NOW), "21 days ago")
		assert.strictEqual(initialsOf("Ada Lovelace"), "AL")
	})
})

describe("MessageList", () => {
	const props = {
		channelId,
		userId: ada,
		linkPreviewUrl: "https://link-preview.test",
		cdnUrl: "https://cdn.test",
		nowMs: NOW,
	}
	/** `count` messages, newest first, one a minute by alternating authors. */
	const window = (count: number, from = 0) =>
		Array.from({ length: count }, (_, index) =>
			message(from + count - index, index % 2 === 0 ? grace : ada, NOW - (from + index) * MINUTE),
		)

	it.effect("loads, then pages older messages in when the top is reached with a full window", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			assert.isTrue(s.model.messages === null)
			const page = window(PAGE_SIZE)
			s.send(MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }))
			assert.strictEqual(s.model.messages?.length, PAGE_SIZE)
			s.send(MessageListMessage.ReachedStart()).expectExact(MoveWindow)
			assert.deepStrictEqual(s.pending[0]?.command.args, { channelId, limit: PAGE_SIZE * 2 })
			assert.isTrue(s.model.loadingOlder)
			s.resolve(MoveWindow, MessageListMessage.CompletedCommand())
			// A second reach while loading asks for nothing more.
			s.send(MessageListMessage.ReachedStart()).expectNone()
			const more = [...page, ...window(PAGE_SIZE, PAGE_SIZE)]
			s.send(MessageListMessage.UpdatedMessages({ order: more.map((m) => m.id), upserts: more }))
			assert.isFalse(s.model.loadingOlder)
		}),
	)

	it.effect("a short window is the whole history: reaching the top pages nothing", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			const page = window(3)
			s.send(MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }))
				.send(MessageListMessage.UpdatedHistory({ hasMore: false }))
				.send(MessageListMessage.ReachedStart())
				.expectNone()
		}),
	)

	it.effect("captures the read position once, only when someone else wrote after it", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			const page = window(4)
			s.send(MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page })).send(
				MessageListMessage.UpdatedReadPosition({ readUpToMs: NOW - 2.5 * MINUTE }),
			)
			assert.isNull(sinceMsOf(s.model))
			s.send(
				MessageListMessage.UpdatedActivity({
					activity: { lastMessageAtMs: NOW, lastMessageAuthorId: grace },
				}),
			)
			assert.strictEqual(sinceMsOf(s.model), NOW - 2.5 * MINUTE)
			assert.isTrue(s.model.entries.some((entry) => entry._tag === "Unread"))
			// Reading moves the position; the line stays for the visit.
			s.send(MessageListMessage.UpdatedReadPosition({ readUpToMs: NOW }))
			assert.strictEqual(sinceMsOf(s.model), NOW - 2.5 * MINUTE)
			s.send(MessageListMessage.PressedJumpToUnread()).expectExact(ScrollToRow)
			assert.deepStrictEqual(s.pending[0]?.command.args, { key: "unread" })
			s.resolve(ScrollToRow, MessageListMessage.CompletedCommand())
			s.send(MessageListMessage.PressedMarkRead()).emitted(MessageListEvents.MarkedRead())
			assert.isFalse(s.model.entries.some((entry) => entry._tag === "Unread"))
		}),
	)

	it.effect("own messages after the read position are not new", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			s.send(MessageListMessage.UpdatedReadPosition({ readUpToMs: NOW - MINUTE })).send(
				MessageListMessage.UpdatedActivity({
					activity: { lastMessageAtMs: NOW, lastMessageAuthorId: ada },
				}),
			)
			assert.isNull(sinceMsOf(s.model))
		}),
	)

	it.effect("Jump before the New line is loaded pages in, then scrolls to it", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			const page = window(PAGE_SIZE)
			s.send(MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }))
				.send(MessageListMessage.UpdatedReadPosition({ readUpToMs: NOW - 2 * PAGE_SIZE * MINUTE }))
				.send(
					MessageListMessage.UpdatedActivity({
						activity: { lastMessageAtMs: NOW, lastMessageAuthorId: grace },
					}),
				)
			// Every loaded message is new, so the line sits above the oldest loaded.
			assert.isTrue(s.model.entries.some((entry) => entry._tag === "Unread"))
			s.send(MessageListMessage.PressedMarkRead())
				.emitted(MessageListEvents.MarkedRead())
				.send(MessageListMessage.UpdatedReadPosition({ readUpToMs: NOW - 2 * PAGE_SIZE * MINUTE }))
				.send(MessageListMessage.PressedJumpToUnread())
				.expectExact(MoveWindow)
			assert.isTrue(s.model.jumpPending)
			s.resolve(MoveWindow, MessageListMessage.CompletedCommand())
		}),
	)

	it.effect("a reaction pill toggles the user's reaction; a thread card asks the host", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			const page = window(2)
			s.send(MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }))
				.send(MessageListMessage.PressedReaction({ id: id(2), emoji: "👍" }))
				.expectExact(ToggleReaction)
			assert.deepStrictEqual(s.pending[0]?.command.args, {
				messageId: id(2),
				channelId,
				userId: ada,
				emoji: "👍",
			})
			s.resolve(ToggleReaction, MessageListMessage.CompletedCommand())
				.send(MessageListMessage.PressedThread({ id: id(2) }))
				.expectExact(RequestHost)
			assert.deepStrictEqual(s.pending[0]?.command.args, {
				request: { _tag: "OpenThread", messageId: id(2), threadChannelId: null },
			})
			s.resolve(RequestHost, MessageListMessage.CompletedCommand())
		}),
	)

	it.effect("a thread's starter reacts in its parent channel and opens its author's card", () =>
		Effect.gen(function* () {
			const parentId = ChannelId.make("00000005-0000-4000-8000-000000000002")
			const starter = message(99, grace, NOW - 60 * MINUTE, { channelId: parentId })
			const s = yield* Story.make(MessageList, { ...props, starterId: starter.id })
			s.send(MessageListMessage.UpdatedStarter({ message: starter }))
				.send(MessageListMessage.PressedReaction({ id: starter.id, emoji: "👍" }))
				.expectExact(
					ToggleReaction.make({
						messageId: starter.id,
						channelId: parentId,
						userId: ada,
						emoji: "👍",
					}),
				)
			s.resolve(ToggleReaction, MessageListMessage.CompletedCommand()).send(
				MessageListMessage.PressedAuthor({ id: starter.id }),
			)
			assert.strictEqual(s.model.profile?.userId, grace)
		}),
	)

	it("a thread with no replies waits for its starter instead of showing an empty channel", () => {
		const starter = message(99, grace, NOW - 60 * MINUTE)
		const empty = MessageListMessage.UpdatedMessages({ order: [], upserts: [] })
		const s = answerRowLookups(
			Scene.start(MessageList, { ...props, starterId: starter.id }),
		).subscription(`messages:"${channelId}"`, empty)
		assert.isTrue(s.all(Locator.tag("ts:list")).some((list) => list.props?.["loading"] === true))
		assert.strictEqual(s.all(Locator.tag("ts:emptyState")).length, 0)
		const answered = s.subscription(
			`starter:"${starter.id}"`,
			MessageListMessage.UpdatedStarter({ message: starter }),
		)
		assert.isTrue(
			answered
				.all(Locator.tag("ts:listDivider"))
				.some((divider) => divider.props?.["label"] === "No replies yet"),
		)
	})

	it("an empty list says the words it is given, in place of the channel's own", () => {
		const empty = MessageListMessage.UpdatedMessages({ order: [], upserts: [] })
		const said = { title: "No messages yet", description: "Share a link or a note." }
		const titles = (given: Partial<typeof props> & { readonly empty?: typeof said }) =>
			answerRowLookups(Scene.start(MessageList, { ...props, ...given }))
				.subscription(`messages:"${channelId}"`, empty)
				.all(Locator.tag("ts:emptyState"))
				.map((state) => [state.props?.["title"], state.props?.["description"]])
		assert.deepStrictEqual(titles({ empty: said }), [[said.title, said.description]])
		assert.deepStrictEqual(titles({}), [["Quiet as an ocean gazing squirrel...", undefined]])
	})

	it("tags a customer's messages in a linked channel, with the reason, and nobody else's", () => {
		const page = [
			message(3, ada, NOW - MINUTE),
			message(2, grace, NOW - 2 * MINUTE),
			message(1, grace, NOW - 3 * MINUTE),
		]
		const listed = answerRowLookups(Scene.start(MessageList, props))
			.subscription(
				`messages:"${channelId}"`,
				MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }),
			)
			.subscription("users:", MessageListMessage.UpdatedUsers({ users: [...users.values()] }))
		const badges = (s: typeof listed) =>
			s.all(Locator.tag("ts:message")).map((each) => (each.props?.["row"] as MessageRow).badges)
		assert.deepStrictEqual(badges(listed), [undefined, undefined, undefined])
		const authors = [
			{ userId: grace, side: "customer", reason: "connect_guest", override: null },
			{ userId: ada, side: "team", reason: "org_member", override: null },
		] as const
		const linked = listed.subscription(
			`customerAuthors:"${channelId}"`,
			MessageListMessage.UpdatedCustomerAuthors({ authors }),
		)
		// Oldest first: the header row has the tag, the row grouped under it and our own none.
		assert.deepStrictEqual(badges(linked), [
			[
				{
					label: "Customer",
					tone: "accent",
					hint: "From the other organization in this Connect channel",
				},
			],
			undefined,
			undefined,
		])
		const unlinked = linked.subscription(
			`customerAuthors:"${channelId}"`,
			MessageListMessage.UpdatedCustomerAuthors({ authors: null }),
		)
		assert.deepStrictEqual(badges(unlinked), [undefined, undefined, undefined])
	})

	it("a thread being created shows its starter and no replies, and reads nothing of its channel", () => {
		const starter = message(99, grace, NOW - 60 * MINUTE)
		const s = Scene.start(MessageList, { ...props, starterId: starter.id, fresh: true })
		for (const own of ["messages", "history", "reactions", "attachments", "readPosition", "control"]) {
			assert.isFalse(
				s.subscriptions.some((key) => key.startsWith(`${own}:`)),
				`${own} subscribed`,
			)
		}
		const answered = s.subscription(
			`starter:"${starter.id}"`,
			MessageListMessage.UpdatedStarter({ message: starter }),
		)
		assert.isFalse(answered.all(Locator.tag("ts:list")).some((list) => list.props?.["loading"] === true))
		assert.isTrue(
			answered
				.all(Locator.tag("ts:listDivider"))
				.some((divider) => divider.props?.["label"] === "No replies yet"),
		)
	})

	it("a thread made while its list showed reads its channel then, and shows its replies", () => {
		const starter = message(99, grace, NOW - 60 * MINUTE)
		const reply = message(1, ada, NOW - MINUTE)
		const own = ["messages", "history", "reactions", "attachments", "readPosition", "control"]
		const fresh = Scene.start(MessageList, { ...props, starterId: starter.id, fresh: true }).subscription(
			`starter:"${starter.id}"`,
			MessageListMessage.UpdatedStarter({ message: starter }),
		)
		// The same list, once the thread exists.
		const ready = fresh.props((current) => ({ ...current, fresh: false }))
		for (const name of own) {
			assert.isTrue(
				ready.subscriptions.some((key) => key.startsWith(`${name}:`)),
				`${name} not subscribed`,
			)
		}
		const replied = answerRowLookups(
			ready.subscription(
				`messages:"${channelId}"`,
				MessageListMessage.UpdatedMessages({ order: [reply.id], upserts: [reply] }),
			),
		)
		const labels = replied.all(Locator.tag("ts:listDivider")).map((divider) => divider.props?.["label"])
		assert.include(labels, "1 reply")
		assert.notInclude(labels, "No replies yet")
	})

	it("a thread's starter shows its own reactions, from the parent channel", () => {
		const parentId = ChannelId.make("00000005-0000-4000-8000-000000000002")
		const starter = message(99, grace, NOW - 60 * MINUTE, { channelId: parentId })
		const s = answerRowLookups(Scene.start(MessageList, { ...props, starterId: starter.id }))
			.subscription(
				`messages:"${channelId}"`,
				MessageListMessage.UpdatedMessages({ order: [], upserts: [] }),
			)
			.subscription(`starter:"${starter.id}"`, MessageListMessage.UpdatedStarter({ message: starter }))
			.subscription(
				`starterReactions:"${starter.id}"`,
				MessageListMessage.UpdatedStarterReactions({
					reactions: [{ messageId: starter.id, userId: ada, emoji: "👍" }],
				}),
			)
		const row = s.all(Locator.tag("ts:message")).find((node) => node.props?.["key"] === starter.id)
		const reactions = (
			row?.props?.["row"] as { readonly reactions?: ReadonlyArray<{ readonly emoji: string }> }
		)?.reactions
		assert.deepStrictEqual(
			reactions?.map((reaction) => reaction.emoji),
			["👍"],
		)
	})

	it("the first window waits for the lookups that size its rows, in whichever order they answer", () => {
		const page = window(3)
		const messages = MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page })
		const loading = (s: { readonly all: (l: Locator.Locator) => ReadonlyArray<Locator.Node> }) =>
			s.all(Locator.tag("ts:list")).some((list) => list.props?.["loading"] === true)
		const rows = (s: { readonly all: (l: Locator.Locator) => ReadonlyArray<Locator.Node> }) =>
			s.all(Locator.tag("ts:message")).length
		// Messages first (a cold load): no row draws until the users and the rest answer.
		const first = Scene.start(MessageList, props).subscription(`messages:"${channelId}"`, messages)
		assert.isTrue(loading(first))
		assert.strictEqual(rows(first), 0)
		const ready = answerRowLookups(first)
		assert.isFalse(loading(ready))
		assert.strictEqual(rows(ready), 3)
		// Lookups first (a warm load): the window shows as soon as it arrives.
		const warm = answerRowLookups(Scene.start(MessageList, props)).subscription(
			`messages:"${channelId}"`,
			messages,
		)
		assert.strictEqual(rows(warm), 3)
	})

	it("the toolbar's add reaction opens the emoji picker; its pick reacts and closes it", () => {
		const page = window(1)
		const s = answerRowLookups(Scene.start(MessageList, props))
			.subscription(
				`messages:"${channelId}"`,
				MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }),
			)
			.fire(Locator.tag("ts:message"), "action", { action: "react" })
			.childEmit(EmojiPicker, EmojiPickerEvents.Picked({ emoji: "🎉" }))
			.expectExact(ToggleReaction.make({ messageId: id(1), channelId, userId: ada, emoji: "🎉" }))
		s.resolve(ToggleReaction, MessageListMessage.CompletedCommand()).childEmit(
			EmojiPicker,
			EmojiPickerEvents.RequestedClose(),
		)
	})

	it.effect("a long press opens the row's actions; one closes the sheet and runs", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			const page = window(1)
			s.send(MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page })).send(
				MessageListMessage.LongPressedMessage({ id: id(1) }),
			)
			assert.strictEqual(s.model.menu, id(1))
			s.send(MessageListMessage.PressedMenuAction({ action: "reply" })).expectExact(RequestHost)
			assert.isNull(s.model.menu)
			s.resolve(RequestHost, MessageListMessage.CompletedCommand())
				.send(MessageListMessage.LongPressedMessage({ id: id(1) }))
				.send(MessageListMessage.PressedMenuAction({ action: "react" }))
				.expectNone()
			assert.strictEqual(s.model.picker, id(1))
		}),
	)

	it.effect("a stale completion for the same key leaves the newer jump pending", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			const page = window(5)
			s.send(MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }))
			const jump = MessageListMessage.ReceivedControl({ command: { _tag: "JumpTo", messageId: id(3) } })
			s.send(jump).keepPending(ScrollToRow)
			s.send(jump)
			s.resolve(
				ScrollToRow,
				MessageListMessage.ScrollFinished({ key: id(3), attempt: 1, applied: false }),
			)
			s.expectExact(ScrollToRow.make({ key: id(3), attempt: 2, center: true }))
			assert.strictEqual(s.model.jump?._tag, "Scrolling")
			assert.isNull(s.model.highlight)
			s.resolve(
				ScrollToRow,
				MessageListMessage.ScrollFinished({ key: id(3), attempt: 2, applied: true }),
			)
			s.expectExact(EndHighlight.make({ messageId: id(3), attempt: 2 })).keepPending(EndHighlight)
			s.send(MessageListMessage.EndedHighlight({ messageId: id(3), attempt: 1 }))
			assert.strictEqual(s.model.highlight, id(3))
			s.resolve(EndHighlight, MessageListMessage.EndedHighlight({ messageId: id(3), attempt: 2 }))
			assert.isNull(s.model.highlight)
		}),
	)

	it.effect("a jump to a shown message centers and highlights it for a moment", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			const page = window(5)
			s.send(MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }))
			s.send(MessageListMessage.ReceivedControl({ command: { _tag: "JumpTo", messageId: id(3) } }))
			s.expectExact(ScrollToRow.make({ key: id(3), center: true, attempt: 1 }))
			assert.isNull(s.model.highlight)
			s.resolve(
				ScrollToRow,
				MessageListMessage.ScrollFinished({ key: id(3), applied: true, attempt: 1 }),
			)
			s.expectExact(EndHighlight.make({ messageId: id(3), attempt: 1 }))
			assert.strictEqual(s.model.highlight, id(3))
			s.resolve(EndHighlight, MessageListMessage.EndedHighlight({ messageId: id(3), attempt: 1 }))
			assert.isNull(s.model.highlight)
		}),
	)

	it.effect("a jump past the window pages the history back to it, grows the window, then lands", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			const page = window(PAGE_SIZE)
			s.send(MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }))
			const target = id(500)
			s.send(MessageListMessage.ReceivedControl({ command: { _tag: "JumpTo", messageId: target } }))
			s.expectExact(LocateMessage.make({ channelId, messageId: target }))
			s.resolve(LocateMessage, MessageListMessage.LocatedJump({ messageId: target, newerCount: 120 }))
			assert.strictEqual(s.model.limit, limitAround(PAGE_SIZE, 120))
			s.expectExact(MoveWindow)
			s.resolve(MoveWindow, MessageListMessage.CompletedCommand())
			const grown = [...page, message(500, grace, NOW - 200 * MINUTE)]
			s.send(MessageListMessage.UpdatedMessages({ order: grown.map((m) => m.id), upserts: grown }))
			s.expectExact(ScrollToRow.make({ key: target, center: true, attempt: 1 }))
			s.resolve(
				ScrollToRow,
				MessageListMessage.ScrollFinished({ key: target, applied: true, attempt: 1 }),
			)
			s.expectExact(EndHighlight)
			s.resolve(EndHighlight, MessageListMessage.CompletedCommand())
		}),
	)

	it.effect("a jump to a message that is gone says so", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			const page = window(3)
			s.send(MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }))
			s.send(MessageListMessage.ReceivedControl({ command: { _tag: "JumpTo", messageId: id(99) } }))
			s.resolve(LocateMessage, MessageListMessage.LocatedJump({ messageId: id(99), newerCount: null }))
			s.expectExact(
				ShowToast.make({
					toast: {
						intent: "error",
						title: "Message not found",
						description: "This message may have been deleted.",
					},
				}),
			)
			s.resolve(ShowToast, Component.noop)
			assert.isNull(s.model.jump)
		}),
	)

	it.effect("the page's keys page the list; Mark as read tells the page", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			s.send(MessageListMessage.ReceivedControl({ command: { _tag: "Page", direction: "down" } }))
			s.expectExact(ScrollList.make({ to: "down" }))
			s.resolve(ScrollList, MessageListMessage.CompletedCommand())
			s.send(MessageListMessage.PressedMarkRead()).emitted(MessageListEvents.MarkedRead())
		}),
	)

	it.effect("a send drops a jump still on its way, so its late answer scrolls nowhere", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			const page = window(PAGE_SIZE)
			s.send(MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }))
			const target = id(500)
			s.send(MessageListMessage.ReceivedControl({ command: { _tag: "JumpTo", messageId: target } }))
			s.expectExact(LocateMessage.make({ channelId, messageId: target })).keepPending(LocateMessage)
			s.send(MessageListMessage.ReceivedControl({ command: { _tag: "ScrollToEnd" } }))
			s.expectHas(ScrollList.make({ to: "end" }))
			assert.isNull(s.model.jump)
			s.resolve(ScrollList, MessageListMessage.CompletedCommand())
			s.resolve(LocateMessage, MessageListMessage.LocatedJump({ messageId: target, newerCount: 120 }))
			s.expectNone()
			// No window move, no scroll: the list stays at its end.
			assert.strictEqual(s.model.limit, PAGE_SIZE)
		}),
	)

	it.effect("a later jump replaces one still on its way; the first's answer moves nothing", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			const page = window(PAGE_SIZE)
			s.send(MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }))
			const first = id(500)
			s.send(MessageListMessage.ReceivedControl({ command: { _tag: "JumpTo", messageId: first } }))
			s.expectExact(LocateMessage.make({ channelId, messageId: first })).keepPending(LocateMessage)
			// The user picks a shown message meanwhile: it lands at once.
			s.send(MessageListMessage.ReceivedControl({ command: { _tag: "JumpTo", messageId: id(3) } }))
			s.expectHas(ScrollToRow.make({ key: id(3), center: true, attempt: 1 }))
			assert.strictEqual(s.model.jump?._tag, "Scrolling")
			s.resolve(
				ScrollToRow,
				MessageListMessage.ScrollFinished({ key: id(3), applied: true, attempt: 1 }),
			)
			s.expectExact(LocateMessage, EndHighlight)
			s.resolve(EndHighlight, MessageListMessage.EndedHighlight({ messageId: id(3), attempt: 1 }))
			s.resolve(LocateMessage, MessageListMessage.LocatedJump({ messageId: first, newerCount: 120 }))
			s.expectNone()
			assert.strictEqual(s.model.limit, PAGE_SIZE)
			// Its row arriving later (the window moved for another reason) scrolls nowhere either.
			const grown = [...page, message(500, grace, NOW - 200 * MINUTE)]
			s.send(MessageListMessage.UpdatedMessages({ order: grown.map((m) => m.id), upserts: grown }))
			s.expectNone()
			assert.isNull(s.model.highlight)
		}),
	)

	it.effect("a located answer that arrives twice locates once", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			const page = window(PAGE_SIZE)
			s.send(MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }))
			const target = id(500)
			s.send(MessageListMessage.ReceivedControl({ command: { _tag: "JumpTo", messageId: target } }))
			s.resolve(LocateMessage, MessageListMessage.LocatedJump({ messageId: target, newerCount: 120 }))
			assert.deepStrictEqual(s.model.jump, { _tag: "Located", messageId: target })
			s.resolve(MoveWindow, MessageListMessage.CompletedCommand())
			s.send(MessageListMessage.LocatedJump({ messageId: target, newerCount: 400 }))
			s.expectNone()
			assert.strictEqual(s.model.limit, limitAround(PAGE_SIZE, 120))
		}),
	)

	it.effect("an overlay opening or closing tells the page", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(MessageList, props)
			const page = window(1)
			s.send(MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }))
			assert.isFalse(overlayOpenOf(s.model))
			s.send(MessageListMessage.LongPressedMessage({ id: id(1) }))
			assert.isTrue(overlayOpenOf(s.model))
			s.send(MessageListMessage.DismissedMenu())
			s.send(MessageListMessage.PressedMention({ id: id(1), userId: grace, run: 0 }))
			assert.isTrue(overlayOpenOf(s.model))
			s.send(MessageListMessage.ChangedOverlay({ open: true })).emitted(
				MessageListEvents.ChangedOverlay({ open: true }),
			)
		}),
	)

	it("the sheet groups its actions, draws Delete as destructive and spreads the emojis with a picker", () => {
		const sheetOf = (page: ReadonlyArray<ChatMessage>) =>
			answerRowLookups(Scene.start(MessageList, props))
				.subscription(
					`messages:"${channelId}"`,
					MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }),
				)
				.fire(Locator.tag("ts:message"), "longPress", {})
		const groups = (s: ReturnType<typeof sheetOf>) =>
			s
				.all(Locator.tag("ts:stack"))
				.map((stack) => stack.children ?? [])
				.filter((rows) => rows.length > 0 && rows.every((row) => row.tag === "ts:item"))
				.map((rows) => rows.map((item) => item.props?.["title"]))
		const own = sheetOf([message(1, ada, NOW)])
		assert.deepStrictEqual(groups(own), [
			["Reply", "Reply in thread", "Edit message", "Pin message"],
			["Copy message", "Select text", "Copy message ID"],
			["Delete message"],
		])
		const destructive = own
			.all(Locator.tag("ts:item"))
			.filter((item) => item.props?.["destructive"] === true)
			.map((item) => item.props?.["title"])
		assert.deepStrictEqual(destructive, ["Delete message"])
		const strip = own.all(Locator.tag("ts:button")).map((button) => button.props?.["label"])
		assert.includeMembers(strip, ["👍", "❤️", "😂", "🎉", "👀", "🙏", "Add reaction"])
		// The ones the user already gave are drawn on.
		const reacted = answerRowLookups(Scene.start(MessageList, props))
			.subscription(
				`messages:"${channelId}"`,
				MessageListMessage.UpdatedMessages({ order: [id(1)], upserts: [message(1, ada, NOW)] }),
			)
			.subscription(
				`reactions:"${channelId}"`,
				MessageListMessage.UpdatedReactions({
					reactions: [{ messageId: id(1), userId: ada, emoji: "👍" }],
				}),
			)
			.fire(Locator.tag("ts:message"), "longPress", {})
		const on = reacted
			.all(Locator.tag("ts:button"))
			.filter((button) => button.props?.["selected"] === true)
			.map((button) => button.props?.["label"])
		assert.deepStrictEqual(on, ["👍"])
		// A strip emoji reacts and closes the sheet.
		reacted
			.fire(
				Locator.make("<ts:button label=❤️>", (root) =>
					Locator.all(root, Locator.tag("ts:button")).filter(
						(node) => node.props?.["label"] === "❤️",
					),
				),
				"press",
				{},
			)
			.expectExact(ToggleReaction.make({ messageId: id(1), channelId, userId: ada, emoji: "❤️" }))
		// Someone else's message: nothing to edit or delete.
		assert.deepStrictEqual(groups(sheetOf([message(1, grace, NOW)])), [
			["Reply", "Reply in thread", "Pin message"],
			["Copy message", "Select text", "Copy message ID"],
		])
	})

	it('a thread\'s list offers no "Reply in thread", on its rows nor in their sheet', () => {
		const page = window(1)
		const start = (threads: boolean) =>
			answerRowLookups(Scene.start(MessageList, { ...props, threads }))
				.subscription(
					`messages:"${channelId}"`,
					MessageListMessage.UpdatedMessages({ order: page.map((m) => m.id), upserts: page }),
				)
				.fire(Locator.tag("ts:message"), "longPress", {})
		const actions = (s: ReturnType<typeof start>) =>
			(s.get(Locator.tag("ts:message")).props?.["row"] as { actions?: ReadonlyArray<string> })
				.actions ?? []
		const sheet = (s: ReturnType<typeof start>) =>
			s.all(Locator.tag("ts:item")).map((item) => item.props?.["title"])
		assert.include(actions(start(true)), "thread")
		assert.include(sheet(start(true)), "Reply in thread")
		assert.notInclude(actions(start(false)), "thread")
		assert.notInclude(sheet(start(false)), "Reply in thread")
		assert.include(actions(start(false)), "reply")
	})
})
