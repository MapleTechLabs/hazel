/**
 * The channel's message list in `hazel`. Each message is one `message` leaf whose row is data; the list
 * anchors at its end, sticks to the bottom and pages older messages in from its top. The host provides
 * the data (`messageListLayer`) and handles what a row asks of it (`RequestHost`).
 */
import { Subscription } from "@effect/ui"
import { ChannelId, HtmlRenderId, MessageId, UserId } from "@hazel/schema"
import { HtmlRender } from "@hazel/ui/extensions/HtmlRender"
import { Content, Tessera, type IconName, type MessageAction } from "@hazel/ui/vocabulary/index"
import { Effect, Match, Option, Schema, Stream } from "effect"
import { ShowToast } from "../app/requests"
import { VoicePresence } from "../app/voice"
import { ProfileCard, type ProfilePerson, ProfilePresence } from "./components/ProfileCard"
import { initialsOf, sinceLabel } from "./format"
import { EmojiPicker } from "./pickers/EmojiPicker"
import {
	activityStream,
	attachmentsStream,
	botsStream,
	customerAuthorsStream,
	clockStream,
	controlStream,
	EndHighlight,
	historyStream,
	ListRef,
	liveStream,
	LocateMessage,
	messagesStream,
	MoveWindow,
	PAGE_SIZE,
	profilePresenceStream,
	reactionsStream,
	readPositionStream,
	replyTargetsStream,
	RequestHost,
	ScrollList,
	ScrollToRow,
	SelectRowText,
	starterAttachmentsStream,
	starterReactionsStream,
	starterStream,
	threadMessagesStream,
	threadNamesStream,
	ToggleReaction,
	TogglePin,
	usersStream,
} from "./live"
import {
	ChatAttachment,
	ChatMessage,
	ChatReaction,
	ChatUser,
	Activity,
	type HostRequest,
	MessageListEvents,
	MessageListMessage,
	Named,
	ReplyTarget,
	ThreadMessage,
} from "./messages"
import {
	type Entry,
	type Lookups,
	firstNewIdOf,
	newCountOf,
	type RowEntry,
	rowWithCards,
	rowWithCallButton,
	rowWithoutThread,
	toEntries,
	displayNameOf,
	messageRow,
	providerOf,
} from "./rows"

import { HtmlRenderRef, PreviewRequest } from "./rich/embeds"
import { CustomerAuthorInfo } from "../customers/data/chat-authors"
import { GetHtmlRenderUrl } from "./rich/html-renders"
import { initialLiveState, LiveActorState, reduceLive } from "./rich/live-replies"
import { GetLinkPreview, GetTweet, unfurlArgs, unfurlCardOf } from "./rich/unfurls"

export { MessageListEvents, MessageListMessage } from "./messages"

const EntrySchema = Schema.Union([
	Schema.TaggedStruct("Date", { key: Schema.String, label: Schema.String }),
	Schema.TaggedStruct("Unread", { key: Schema.String }),
	Schema.TaggedStruct("Row", {
		key: MessageId,
		authorId: UserId,
		threadChannelId: Schema.NullOr(ChannelId),
		isPinned: Schema.Boolean,
		isOwn: Schema.Boolean,
		grouped: Schema.Boolean,
		entering: Schema.Boolean,
		row: Content.MessageRow,
		previews: Schema.Array(PreviewRequest),
		renders: Schema.Array(HtmlRenderRef),
	}),
])

export const MessageListProps = Schema.Struct({
	channelId: ChannelId,
	userId: UserId,
	/** Where attachments without their own url live (today's `currentServer().cdn`). */
	cdnUrl: Schema.String,
	/** The install's link-preview worker, which unfurls links (today's `currentServer().linkPreview`). */
	linkPreviewUrl: Schema.String,
	/** The clock at mount; `Ticked` moves it on. */
	nowMs: Schema.Finite,
	/** A thread's list: its starter message (in the parent channel), drawn first with the reply count. */
	starterId: Schema.optionalKey(Schema.NullOr(MessageId)),
	/** Rows offer "Reply in thread" (the default); false in a thread, where no thread starts. */
	threads: Schema.optionalKey(Schema.Boolean),
	/**
	 * A thread being created here: its object may not exist yet, and it has no replies. The list
	 * shows its starter and none, and reads nothing of the thread's own channel until this is false
	 * (a read the object refuses stays refused while held).
	 */
	fresh: Schema.optionalKey(Schema.Boolean),
	/** What a list with no messages says, in place of the channel's own words (a call's chat). */
	empty: Schema.optionalKey(
		Schema.NullOr(Schema.Struct({ title: Schema.String, description: Schema.String })),
	),
})
export type MessageListProps = typeof MessageListProps.Type

/** The lookups that set a row's height (its header, reactions and pictures). */
const RowLookup = Schema.Literals(["users", "bots", "reactions", "attachments"])
type RowLookup = typeof RowLookup.Type
const ROW_LOOKUPS: ReadonlyArray<RowLookup> = ["users", "bots", "reactions", "attachments"]

export const MessageListModel = Schema.Struct({
	/**
	 * Row lookups that have not answered yet. The first window waits for them, so its rows paint once,
	 * at their final heights (a cold load answers users after messages: headers would pop in).
	 */
	awaiting: Schema.Array(RowLookup),
	/** The window, newest first; null until the query first answers. */
	messages: Schema.NullOr(Schema.Array(ChatMessage)),
	/** How many of the newest messages the window holds. */
	limit: Schema.Finite,
	/** The channel's history has older messages than are loaded. */
	hasMore: Schema.Boolean,
	loadingOlder: Schema.Boolean,
	reactions: Schema.Array(ChatReaction),
	users: Schema.Array(ChatUser),
	bots: Schema.Array(Named),
	/** The authors' sides while the channel is linked to a customer; empty while it is not. */
	customerAuthors: Schema.Array(CustomerAuthorInfo),
	attachments: Schema.Array(ChatAttachment),
	threadNames: Schema.Array(Named),
	threadMessages: Schema.Array(ThreadMessage),
	replyTargets: Schema.Array(ReplyTarget),
	/** The channel's newest message, once its query answered (`undefined` before). */
	activity: Schema.optional(Schema.NullOr(Activity)),
	/** The read position, once its query answered (`undefined` before). */
	readUpToMs: Schema.optional(Schema.NullOr(Schema.Finite)),
	/**
	 * The "New" line: `Waiting` until the activity and read position answered, then `Captured` once
	 * for the visit, with the read position it sits after (null when nothing was new or it was read).
	 */
	newLine: Schema.Union([
		Schema.TaggedStruct("Waiting", {}),
		Schema.TaggedStruct("Captured", { sinceMs: Schema.NullOr(Schema.Finite) }),
	]),
	/** "Jump" asked for the "New" line before it was loaded. */
	jumpPending: Schema.Boolean,
	entries: Schema.Array(EntrySchema),
	nowMs: Schema.Finite,
	/** The message the emoji picker reacts to. */
	picker: Schema.NullOr(MessageId),
	/** The open profile card: whose, and where it anchors (a mention's run, or -1 for the row). */
	profile: Schema.NullOr(Schema.Struct({ id: MessageId, userId: Schema.String, run: Schema.Finite })),
	/** The open profile's presence, once its query answered. */
	profilePresence: Schema.NullOr(ProfilePresence),
	/** The message whose action sheet is open. */
	menu: Schema.NullOr(MessageId),
	/** Each live reply's state so far, by message id. */
	live: Schema.Record(Schema.String, LiveActorState),
	/** The HTML render shown fullscreen. */
	fullscreen: Schema.NullOr(Schema.Struct({ messageId: MessageId, renderId: HtmlRenderId })),
	/** Distinguishes repeated requests for the same key and their highlight timers. */
	scrollAttempt: Schema.Int,
	/**
	 * A jump to a message outside the window (a pin, a reply's quote): `Locating` while the history is
	 * paged back to it, then `Located` while the window grows over it; the list centers the row once
	 * it is in. Null when no jump is on its way; a later jump or a send replaces it, and an answer for
	 * a replaced one moves nothing.
	 */
	jump: Schema.NullOr(
		Schema.Union([
			Schema.TaggedStruct("Locating", { messageId: MessageId }),
			Schema.TaggedStruct("Scrolling", { messageId: MessageId }),
			Schema.TaggedStruct("Located", { messageId: MessageId }),
		]),
	),
	/** The row a jump landed on, highlighted for a moment. */
	highlight: Schema.NullOr(MessageId),
	/** A thread's starter message (`starterId`), once its query answered. */
	starter: Schema.NullOr(ChatMessage),
	/** The starter's query answered (a deleted starter answers null). */
	starterAnswered: Schema.Boolean,
	/** The starter's reactions and files, from the parent channel. */
	starterReactions: Schema.Array(ChatReaction),
	starterAttachments: Schema.Array(ChatAttachment),
	/**
	 * The call the user is in, as the host says (`VoicePresence`): `Unknown` where the host runs no
	 * calls (a call card offers nothing there), else the call's channel or null.
	 */
	ownCall: Schema.Union([
		Schema.TaggedStruct("Unknown", {}),
		Schema.TaggedStruct("Known", { channelId: Schema.NullOr(ChannelId) }),
	]),
})
export type MessageListModel = typeof MessageListModel.Type

const byKey = <A, K extends string>(items: ReadonlyArray<A>, key: (item: A) => K | null) => {
	const map = new Map<string, Array<A>>()
	for (const item of items) {
		const k = key(item)
		if (k === null) continue
		let list = map.get(k)
		if (list === undefined) map.set(k, (list = []))
		list.push(item)
	}
	return map
}

/** `build` once per source: a change elsewhere in the model keeps this index, and its entries, `===`. */
const indexOnce = <K extends object, A>(build: (source: K) => A) => {
	const built = new WeakMap<K, A>()
	return (source: K): A => {
		let index = built.get(source)
		if (index === undefined) built.set(source, (index = build(source)))
		return index
	}
}

const usersIndex = indexOnce(
	(users: MessageListModel["users"]) => new Map(users.map((user) => [user.id, user])),
)
const botsIndex = indexOnce(
	(bots: MessageListModel["bots"]) => new Map(bots.map((bot) => [bot.id, bot.name])),
)
const customerAuthorsIndex = indexOnce(
	(authors: MessageListModel["customerAuthors"]) =>
		new Map(authors.flatMap((each) => (each.side === "customer" ? [[each.userId, each.reason]] : []))),
)
const reactionsIndex = indexOnce((reactions: MessageListModel["reactions"]) =>
	byKey(reactions, (reaction) => reaction.messageId),
)
const attachmentsIndex = indexOnce((attachments: MessageListModel["attachments"]) =>
	byKey(attachments, (attachment) => attachment.messageId),
)
const starterReactionsIndex = indexOnce((reactions: MessageListModel["reactions"]) =>
	byKey(reactions, (reaction) => reaction.messageId),
)
const starterAttachmentsIndex = indexOnce((attachments: MessageListModel["attachments"]) =>
	byKey(attachments, (attachment) => attachment.messageId),
)
const threadsIndex = indexOnce((names: MessageListModel["threadNames"]) =>
	indexOnce((messages: MessageListModel["threadMessages"]) => {
		const threadNames = new Map(names.map((thread) => [thread.id, thread.name]))
		const threadMessages = byKey(messages, (message) => message.channelId)
		return new Map(
			[...threadNames.keys(), ...threadMessages.keys()].map((id) => [
				id,
				{ name: threadNames.get(id) ?? "", messages: threadMessages.get(id) ?? [] },
			]),
		)
	}),
)
const replyTargetsIndex = indexOnce(
	(targets: MessageListModel["replyTargets"]) => new Map(targets.map((target) => [target.id, target])),
)
const liveIndex = indexOnce((live: MessageListModel["live"]) => new Map(Object.entries(live)))
const NONE: ReadonlyMap<string, string> = new Map()

/** The lookups a derivation reads, each indexed once per source. */
export const lookupsOf = (model: MessageListModel, userId: UserId): Lookups => ({
	currentUserId: userId,
	users: usersIndex(model.users),
	botNames: botsIndex(model.bots),
	groupHandles: NONE,
	reactions: reactionsIndex(model.reactions),
	attachments: attachmentsIndex(model.attachments),
	threads: threadsIndex(model.threadNames)(model.threadMessages),
	replyTargets: replyTargetsIndex(model.replyTargets),
	customerAuthors: customerAuthorsIndex(model.customerAuthors),
	emojiUrls: NONE,
	live: liveIndex(model.live),
	nowMs: model.nowMs,
})

/** The window's entries again, after any of their inputs changed. */
export const derive = (model: MessageListModel, userId: UserId): MessageListModel => {
	if (model.messages === null) return model
	const firstNewId = firstNewIdOf(model.messages, sinceMsOf(model), userId)
	const entries = toEntries(model.messages, lookupsOf(model, userId), model.entries, firstNewId)
	const loadingOlder = model.loadingOlder && model.messages.length < model.limit && model.hasMore
	return { ...model, entries, loadingOlder }
}

/** The read position the "New" line sits after, or null when there is none (yet). */
export const sinceMsOf = (model: Pick<MessageListModel, "newLine">): number | null =>
	model.newLine._tag === "Captured" ? model.newLine.sinceMs : null

/** The "New" line read: it stays captured (a later activity doesn't bring it back), with no line. */
const read = (model: MessageListModel): MessageListModel => ({
	...model,
	newLine: { _tag: "Captured", sinceMs: null },
})

/**
 * The read position the visit started from, once both its queries answered (today's
 * `new-messages.ts` `capture`): kept only when someone else wrote after it.
 */
export const capture = (model: MessageListModel, userId: UserId): MessageListModel => {
	if (model.newLine._tag === "Captured" || model.activity === undefined || model.readUpToMs === undefined)
		return model
	const since = model.readUpToMs
	const activity = model.activity
	const isNew =
		since !== null &&
		activity !== null &&
		activity.lastMessageAuthorId !== userId &&
		activity.lastMessageAtMs > since
	return { ...model, newLine: { _tag: "Captured", sinceMs: isNew ? since : null } }
}

/** A change set over the window: rows in `order`, upserts replacing, the rest kept. */
export const applyChanges = (
	previous: ReadonlyArray<typeof ChatMessage.Type> | null,
	order: ReadonlyArray<MessageId>,
	upserts: ReadonlyArray<typeof ChatMessage.Type>,
): ReadonlyArray<typeof ChatMessage.Type> => {
	const byId = new Map((previous ?? []).map((message) => [message.id, message]))
	for (const message of upserts) byId.set(message.id, message)
	return order.flatMap((id) => {
		const message = byId.get(id)
		return message === undefined ? [] : [message]
	})
}

/** `lookup` answered: the first window no longer waits for it. */
const answered = (model: MessageListModel, lookup: RowLookup): MessageListModel =>
	model.awaiting.includes(lookup)
		? { ...model, awaiting: model.awaiting.filter((each) => each !== lookup) }
		: model

/** The window can show: its query answered, and every lookup that sizes a row did too. */
export const windowReady = (model: MessageListModel) => model.messages !== null && model.awaiting.length === 0

/** Older messages may exist: the window is full, or the history says so. */
export const hasOlder = (model: MessageListModel) =>
	model.messages !== null && (model.messages.length >= model.limit || model.hasMore)

/** Reaching the top pages in when the window is full (a short window is still filling). */
export const nextLimit = (model: MessageListModel): number | null =>
	model.messages === null || model.loadingOlder || model.messages.length < model.limit
		? null
		: model.limit + PAGE_SIZE

const rowOf = (model: MessageListModel, id: MessageId): RowEntry | undefined =>
	model.entries.find((entry): entry is RowEntry => entry._tag === "Row" && entry.key === id)

const messageOf = (model: MessageListModel, id: MessageId) =>
	model.messages?.find((message) => message.id === id)

/** The starter's lookups: its own reactions and files, from the parent channel. */
const starterLookupsOf = (model: MessageListModel, userId: UserId): Lookups => ({
	...lookupsOf(model, userId),
	reactions: starterReactionsIndex(model.starterReactions),
	attachments: starterAttachmentsIndex(model.starterAttachments),
})

/** A thread's starter, when `id` is it (it is not a row of the window: it lives in the parent channel). */
const starterOf = (model: MessageListModel, id: MessageId) =>
	model.starter?.id === id ? model.starter : null

/** The author and files of a row of the window or of the thread's starter. */
const shownOf = (model: MessageListModel, userId: UserId, id: MessageId) => {
	const row = rowOf(model, id)
	if (row !== undefined) return { authorId: row.authorId, files: row.row.files ?? [] }
	const starter = starterOf(model, id)
	return starter === null
		? undefined
		: {
				authorId: starter.authorId,
				files: messageRow(starter, false, starterLookupsOf(model, userId)).files ?? [],
			}
}

const hasUnreadLine = (model: MessageListModel) => model.entries.some((entry) => entry._tag === "Unread")

/** `$.evolve` that sets every field of `next`: a derived Model with Commands to run. */
const all = <M extends object>(next: M) =>
	// SAFETY: one thunk per own key of `next`, which is what `evolve` takes.
	Object.fromEntries(Object.entries(next).map(([key, value]) => [key, () => value])) as {
		readonly [K in keyof M]: () => M[K]
	}

const joined = (ids: ReadonlyArray<string>) => [...new Set(ids)].sort().join(",")

/** Each action's label and icon in the long-press sheet (the web toolbar's `actionLook`). */
const ACTION_LOOK = {
	react: { label: "Add reaction", icon: "emoji-add" },
	reply: { label: "Reply", icon: "reply" },
	thread: { label: "Reply in thread", icon: "thread" },
	copy: { label: "Copy message", icon: "copy" },
	edit: { label: "Edit message", icon: "edit" },
	pin: { label: "Pin message", icon: "pin" },
	unpin: { label: "Unpin message", icon: "pin" },
	issue: { label: "Create issue", icon: "lightbulb" },
	selectText: { label: "Select text", icon: "text-select" },
	delete: { label: "Delete message", icon: "trash" },
	copyImage: { label: "Copy image", icon: "image" },
	copyImageUrl: { label: "Copy image address", icon: "link" },
	copyId: { label: "Copy message ID", icon: "hashtag" },
} as const satisfies Record<MessageAction, { readonly label: string; readonly icon: IconName }>

/**
 * The long-press sheet's groups, in order: what you do with the message, then what you take from it
 * (the ID last, as it is for debugging), then what cannot be undone. No group is a lone row but
 * Delete, which the hairline sets apart. `react` is the emoji strip's last button, and the sheet has
 * no image under a pointer (`copyImage`, `copyImageUrl`).
 */
const SHEET_GROUPS: ReadonlyArray<ReadonlyArray<MessageAction>> = [
	["reply", "thread", "edit", "pin", "unpin", "issue"],
	["copy", "selectText", "copyId"],
	["delete"],
]

/** The sheet's emoji strip: more than the hover toolbar's three, as a thumb has the room. */
const SHEET_EMOJIS = ["👍", "❤️", "😂", "🎉", "👀", "🙏"] as const

/** What a row action does: open the picker, run a Command, or nothing (`selectText` is the host's). */
const actionStep = (
	props: MessageListProps,
	model: MessageListModel,
	message: typeof ChatMessage.Type,
	action: MessageAction,
	image?: string,
) =>
	Match.value(action).pipe(
		Match.when("react", () => "picker" as const),
		// The host acts first for `selectText` (native selection on iOS); nothing more here.
		Match.when("selectText", () => null),
		Match.whenOr("pin", "unpin", () =>
			TogglePin.make({
				messageId: message.id,
				channelId: props.channelId,
				userId: props.userId,
				pinnedId: message.pinnedId,
			}),
		),
		Match.when("thread", () =>
			RequestHost.make({
				request: {
					_tag: "OpenThread",
					messageId: message.id,
					threadChannelId: message.threadChannelId,
				},
			}),
		),
		Match.orElse(() => {
			const request = {
				_tag: "Action",
				messageId: message.id,
				action,
				content: message.content,
				author: displayNameOf(lookupsOf(model, props.userId), message.authorId) ?? "",
			} as const
			// The image under the pointer, for the web menu's `copyImage` and `copyImageUrl`.
			return RequestHost.make({ request: image === undefined ? request : { ...request, image } })
		}),
	)

/** The anchor run of a profile opened from the author: no run has it, so the row itself anchors. */
const AUTHOR_RUN = -1

/** Who a profile card shows, from the list's users and bots. */
export const personOf = (
	model: MessageListModel,
	viewerId: UserId,
	userId: string,
): ProfilePerson | undefined => {
	const lookups = lookupsOf(model, viewerId)
	const user = lookups.users.get(userId)
	const name = displayNameOf(lookups, userId)
	if (user === undefined || name === undefined) return undefined
	const provider = providerOf(user)
	return {
		name,
		initials: initialsOf(name),
		avatar: user.avatarUrl ?? undefined,
		email: user.email,
		timezone: user.timezone ?? null,
		isBot: user.userType === "machine" && provider === undefined,
		provider,
		isOwn: user.id === viewerId,
	}
}

/** Every link the rows unfurl. */
const previewsOf = (model: MessageListModel) =>
	model.entries.flatMap((entry) => (entry._tag === "Row" ? entry.previews : []))

/** Every HTML render the rows draw, as its URL query's args. */
const renderArgsOf = (model: MessageListModel, channelId: ChannelId) =>
	model.entries.flatMap((entry) =>
		entry._tag === "Row"
			? entry.renders.map((render) => ({ channelId, messageId: entry.key, renderId: render.renderId }))
			: [],
	)

/** Replies that stream over a socket: live, and not answered from their cached snapshot. */
const liveRepliesOf = (model: MessageListModel) =>
	(model.messages ?? []).flatMap((message) =>
		message.rich.live !== null && message.rich.live.cached === null
			? [{ messageId: message.id, channelId: message.channelId }]
			: [],
	)

/** How many messages a jump's window holds past its target, so the target sits mid-window. */
const JUMP_MARGIN = PAGE_SIZE / 2

const notFoundToast = ShowToast.make({
	toast: {
		intent: "error",
		title: "Message not found",
		description: "This message may have been deleted.",
	},
})

/** The window that reaches the message with `newerCount` newer ones, with half a page older than it. */
export const limitAround = (limit: number, newerCount: number): number =>
	Math.max(limit, Math.ceil((newerCount + 1 + JUMP_MARGIN) / PAGE_SIZE) * PAGE_SIZE)

/** One of the list's overlays is open: the reaction picker, a profile card, the action sheet, a render fullscreen. */
export const overlayOpenOf = (model: MessageListModel): boolean =>
	model.picker !== null || model.profile !== null || model.menu !== null || model.fullscreen !== null

/** Whether the list shows `id` (a row of the window, or the thread's starter). */
const shows = (model: MessageListModel, id: MessageId) =>
	rowOf(model, id) !== undefined || model.starter?.id === id

/** A jump lands on `id`: the list centers its row, which shows highlighted for a moment. */
const landing = (model: MessageListModel, id: MessageId) => ({
	model: {
		...model,
		scrollAttempt: model.scrollAttempt + 1,
		jump: { _tag: "Scrolling" as const, messageId: id },
		highlight: null,
	},
	commands: [ScrollToRow.make({ key: id, center: true, attempt: model.scrollAttempt + 1 })] as const,
})

/** A jump to `id`: at once when its row is shown, else after the history is paged back to it. */
const jumping = (model: MessageListModel, channelId: ChannelId, id: MessageId) =>
	shows(model, id)
		? landing(model, id)
		: {
				model: { ...model, jump: { _tag: "Locating" as const, messageId: id } },
				commands: [LocateMessage.make({ channelId, messageId: id })] as const,
			}

export const MessageList = Tessera.component({
	name: "MessageList",
	props: MessageListProps,
	model: MessageListModel,
	message: MessageListMessage,
	events: MessageListEvents,
	queries: {
		previews: {
			queryMany: GetLinkPreview,
			args: ({ props, model }) => unfurlArgs(props.linkPreviewUrl, previewsOf(model)).links,
		},
		tweets: {
			queryMany: GetTweet,
			args: ({ props, model }) => unfurlArgs(props.linkPreviewUrl, previewsOf(model)).tweets,
		},
		renders: {
			queryMany: GetHtmlRenderUrl,
			args: ({ props, model }) => renderArgsOf(model, props.channelId),
		},
	},
}).make({
	init: ({ props }) => ({
		awaiting: ROW_LOOKUPS,
		messages: props.fresh === true ? [] : null,
		limit: PAGE_SIZE,
		hasMore: props.fresh !== true,
		loadingOlder: false,
		reactions: [],
		users: [],
		bots: [],
		customerAuthors: [],
		attachments: [],
		threadNames: [],
		threadMessages: [],
		replyTargets: [],
		newLine: { _tag: "Waiting" },
		jumpPending: false,
		entries: [],
		nowMs: props.nowMs,
		picker: null,
		profile: null,
		profilePresence: null,
		menu: null,
		live: {},
		fullscreen: null,
		jump: null,
		scrollAttempt: 0,
		highlight: null,
		starter: null,
		starterAnswered: false,
		starterReactions: [],
		starterAttachments: [],
		ownCall: { _tag: "Unknown" },
	}),
	update: {
		UpdatedMessages: ($, { order, upserts }) => {
			const next = derive(
				{ ...$.model, messages: applyChanges($.model.messages, order, upserts) },
				$.props.userId,
			)
			// A located jump lands once its row is in.
			if (next.jump?._tag === "Located" && shows(next, next.jump.messageId)) {
				const landed = landing(next, next.jump.messageId)
				return $.evolve(all(landed.model)).run(...landed.commands)
			}
			if (!next.jumpPending || !hasUnreadLine(next)) return next
			return $.evolve(all({ ...next, jumpPending: false })).run(ScrollToRow.make({ key: "unread" }))
		},
		UpdatedHistory: ($, { hasMore }) => derive({ ...$.model, hasMore }, $.props.userId),
		UpdatedReactions: ($, { reactions }) =>
			derive({ ...answered($.model, "reactions"), reactions }, $.props.userId),
		UpdatedUsers: ($, { users }) => derive({ ...answered($.model, "users"), users }, $.props.userId),
		UpdatedBots: ($, { bots }) => derive({ ...answered($.model, "bots"), bots }, $.props.userId),
		UpdatedCustomerAuthors: ($, { authors }) =>
			derive({ ...$.model, customerAuthors: authors ?? [] }, $.props.userId),
		UpdatedAttachments: ($, { attachments }) =>
			derive({ ...answered($.model, "attachments"), attachments }, $.props.userId),
		UpdatedThreadNames: ($, { threads }) => derive({ ...$.model, threadNames: threads }, $.props.userId),
		UpdatedThreadMessages: ($, { messages }) =>
			derive({ ...$.model, threadMessages: messages }, $.props.userId),
		UpdatedReplyTargets: ($, { targets }) =>
			derive({ ...$.model, replyTargets: targets }, $.props.userId),
		UpdatedReadPosition: ($, { readUpToMs }) =>
			derive(capture({ ...$.model, readUpToMs }, $.props.userId), $.props.userId),
		UpdatedActivity: ($, { activity }) =>
			derive(capture({ ...$.model, activity }, $.props.userId), $.props.userId),
		Ticked: ($, { nowMs }) => derive({ ...$.model, nowMs }, $.props.userId),
		ReachedStart: ($) => {
			const limit = nextLimit($.model)
			return limit === null
				? $.model
				: $.evolve({ limit: () => limit, loadingOlder: () => true }).run(
						MoveWindow.make({ channelId: $.props.channelId, limit }),
					)
		},
		ReachedEnd: ($) => $.model,
		PressedAction: ($, { id, action, image }) => {
			const message = messageOf($.model, id)
			const step = message === undefined ? null : actionStep($.props, $.model, message, action, image)
			return step === null ? $.model : step === "picker" ? $.evolve({ picker: () => id }) : $.run(step)
		},
		PressedReaction: ($, { id, emoji }) =>
			$.run(
				ToggleReaction.make({
					messageId: id,
					// The starter's reactions live in the parent channel.
					channelId: starterOf($.model, id)?.channelId ?? $.props.channelId,
					userId: $.props.userId,
					emoji,
				}),
			),
		PressedAddReaction: ($, { id }) => $.evolve({ picker: () => id }),
		LongPressedMessage: ($, { id }) => $.evolve({ menu: () => id }),
		DismissedMenu: ($) => $.evolve({ menu: () => null }),
		PressedMenuAction: ($, { action }) => {
			const id = $.model.menu
			if (id === null) return $.model
			// "Select Text": the sheet closes and the row's text is selected natively, as in Messages.
			if (action === "selectText")
				return $.evolve({ menu: () => null }).run(SelectRowText.make({ key: id }))
			const message = messageOf($.model, id)
			const step = message === undefined ? null : actionStep($.props, $.model, message, action)
			return step === null
				? $.evolve({ menu: () => null })
				: step === "picker"
					? $.evolve({ menu: () => null, picker: () => id })
					: $.evolve({ menu: () => null }).run(step)
		},
		PressedMenuReaction: ($, { emoji }) =>
			$.model.menu === null
				? $.model
				: $.evolve({ menu: () => null }).run(
						ToggleReaction.make({
							messageId: $.model.menu,
							channelId: $.props.channelId,
							userId: $.props.userId,
							emoji,
						}),
					),
		PickedReactionEmoji: ($, { emoji }) =>
			$.model.picker === null
				? $.model
				: $.evolve({ picker: () => null }).run(
						ToggleReaction.make({
							messageId: $.model.picker,
							channelId: $.props.channelId,
							userId: $.props.userId,
							emoji,
						}),
					),
		RequestedCloseEmojiPicker: ($) => $.evolve({ picker: () => null }),
		PressedAuthor: ($, { id }) => {
			const shown = shownOf($.model, $.props.userId, id)
			// Today's avatar popover; the row anchors it (`AUTHOR_RUN` matches no run).
			return shown === undefined
				? $.model
				: $.evolve({
						profile: () => ({ id, userId: shown.authorId, run: AUTHOR_RUN }),
						profilePresence: () => null,
					})
		},
		PressedMention: ($, { id, userId, run }) =>
			$.evolve({ profile: () => ({ id, userId, run }), profilePresence: () => null }),
		DismissedProfile: ($) => $.evolve({ profile: () => null }),
		UpdatedProfilePresence: ($, { presence }) =>
			$.model.profile === null ? $.model : $.evolve({ profilePresence: () => presence }),
		PressedEditProfile: ($) =>
			$.evolve({ profile: () => null }).run(RequestHost.make({ request: { _tag: "EditProfile" } })),
		PressedProfileAction: ($, { action }) => {
			const profile = $.model.profile
			const person = profile === null ? undefined : personOf($.model, $.props.userId, profile.userId)
			if (profile === null || person === undefined) return $.model
			const userId = UserId.make(profile.userId)
			const request: HostRequest = Match.value(action).pipe(
				Match.when("message", () => ({
					_tag: "MessageUser" as const,
					userId,
					viewerId: $.props.userId,
					name: person.name,
				})),
				Match.when("mention", () => ({ _tag: "MentionUser" as const, userId })),
				Match.when("viewProfile", () => ({ _tag: "ViewProfile" as const, userId })),
				Match.when("copyEmail", () => ({
					_tag: "CopyProfileField" as const,
					field: "email" as const,
					text: person.email ?? "",
				})),
				Match.when("copyId", () => ({
					_tag: "CopyProfileField" as const,
					field: "userId" as const,
					text: userId,
				})),
				Match.exhaustive,
			)
			return $.evolve({ profile: () => null }).run(RequestHost.make({ request }))
		},
		// A bot card without a link has an empty url: nothing to open.
		PressedLink: ($, { url }) =>
			url === "" ? $.model : $.run(RequestHost.make({ request: { _tag: "OpenLink", url } })),
		PressedAttachment: ($, { id, attachmentId }) => {
			const files = shownOf($.model, $.props.userId, id)?.files ?? []
			const file = files.find((each) => each.id === attachmentId)
			if (file === undefined) return $.model
			const media = files.filter((each) => each.kind !== "file")
			return $.run(
				RequestHost.make({
					request: {
						_tag: "OpenAttachment",
						messageId: id,
						attachmentId,
						url: file.url ?? "",
						index: file.kind === "file" ? -1 : media.indexOf(file),
						media,
					},
				}),
			)
		},
		PressedReply: ($, { id }) => {
			const target = messageOf($.model, id)?.replyToMessageId ?? null
			if (target === null) return $.model
			return rowOf($.model, target) === undefined
				? $.run(
						RequestHost.make({
							request: { _tag: "JumpToReply", fromMessageId: id, messageId: target },
						}),
					)
				: $.run(ScrollToRow.make({ key: target }))
		},
		PressedThread: ($, { id }) =>
			$.run(
				RequestHost.make({
					request: {
						_tag: "OpenThread",
						messageId: id,
						threadChannelId: messageOf($.model, id)?.threadChannelId ?? null,
					},
				}),
			),
		PressedCall: ($, { id }) => {
			const message =
				messageOf($.model, id) ?? ($.model.starter?.id === id ? $.model.starter : undefined)
			return message === undefined
				? $.model
				: $.run(RequestHost.make({ request: { _tag: "JoinCall", channelId: message.channelId } }))
		},
		UpdatedOwnCall: ($, { channelId }) => $.evolve({ ownCall: () => ({ _tag: "Known", channelId }) }),
		PressedRetry: ($, { id }) => $.run(RequestHost.make({ request: { _tag: "Retry", messageId: id } })),
		PressedJumpToUnread: ($) => {
			if (hasUnreadLine($.model)) return $.run(ScrollToRow.make({ key: "unread" }))
			const limit = nextLimit($.model)
			return limit === null
				? $.evolve({ jumpPending: () => true })
				: $.evolve({ limit: () => limit, loadingOlder: () => true, jumpPending: () => true }).run(
						MoveWindow.make({ channelId: $.props.channelId, limit }),
					)
		},
		PressedMarkRead: ($) =>
			$.evolve(all(derive(read($.model), $.props.userId))).emit(MessageListEvents.MarkedRead()),
		ReceivedControl: ($, { command }) =>
			Match.valueTags(command, {
				JumpTo: ({ messageId }) => {
					const jump = jumping($.model, $.props.channelId, messageId)
					return $.evolve(all(jump.model)).run(...jump.commands)
				},
				Page: ({ direction }) => $.run(ScrollList.make({ to: direction })),
				MarkRead: () => derive(read($.model), $.props.userId),
				// A send: the end is where the user is now, so a jump still on its way is dropped.
				ScrollToEnd: () =>
					$.evolve({ jump: () => null, jumpPending: () => false }).run(
						ScrollList.make({ to: "end" }),
					),
			}),
		LocatedJump: ($, { messageId, newerCount }) => {
			if ($.model.jump?._tag !== "Locating" || $.model.jump.messageId !== messageId) return $.model
			if (newerCount === null) return $.evolve({ jump: () => null }).run(notFoundToast)
			if (shows($.model, messageId)) {
				const landed = landing($.model, messageId)
				return $.evolve(all(landed.model)).run(...landed.commands)
			}
			const limit = limitAround($.model.limit, newerCount)
			const located = $.evolve({
				jump: () => ({ _tag: "Located" as const, messageId }),
				limit: () => limit,
			})
			return limit === $.model.limit
				? located
				: located.run(MoveWindow.make({ channelId: $.props.channelId, limit }))
		},
		ScrollFinished: ($, { key, applied, attempt }) => {
			const jump = $.model.jump
			if (jump?._tag !== "Scrolling" || jump.messageId !== key || $.model.scrollAttempt !== attempt)
				return $.model
			const messageId = jump.messageId
			if (!applied || !shows($.model, messageId))
				return $.evolve({ jump: () => null }).run(notFoundToast)
			return $.evolve({ jump: () => null, highlight: () => messageId }).run(
				EndHighlight.make({ messageId, attempt }),
			)
		},
		EndedHighlight: ($, { messageId, attempt }) =>
			$.model.scrollAttempt === attempt && $.model.highlight === messageId
				? $.evolve({ highlight: () => null })
				: $.model,
		UpdatedStarter: ($, { message }) => $.evolve({ starter: () => message, starterAnswered: () => true }),
		UpdatedStarterReactions: ($, { reactions }) => $.evolve({ starterReactions: () => reactions }),
		UpdatedStarterAttachments: ($, { attachments }) =>
			$.evolve({ starterAttachments: () => attachments }),
		ReceivedLiveEvent: ($, { messageId, event }) =>
			derive(
				{
					...$.model,
					live: {
						...$.model.live,
						[messageId]: reduceLive($.model.live[messageId] ?? initialLiveState, event),
					},
				},
				$.props.userId,
			),
		PressedRenderFullscreen: ($, { messageId, renderId }) =>
			$.evolve({ fullscreen: () => ({ messageId, renderId }) }),
		DismissedRenderFullscreen: ($) => $.evolve({ fullscreen: () => null }),
		ChangedOverlay: ($, { open }) => $.emit(MessageListEvents.ChangedOverlay({ open })),
		CompletedCommand: ($) => $.model,
	},
	subscriptions: ({ props, model }) => {
		const messages = model.messages ?? []
		const threadIds = joined(messages.flatMap((message) => message.threadChannelId ?? []))
		const replyIds = joined(messages.flatMap((message) => message.replyToMessageId ?? []))
		/** The reads of this list's own channel: none while its thread is still being created. */
		const own = <A>(subscriptions: ReadonlyArray<A>): ReadonlyArray<A> =>
			props.fresh === true ? [] : subscriptions
		return [
			...own([
				Subscription.make("messages", [props.channelId], ([channelId]) =>
					messagesStream(ChannelId.make(channelId)),
				),
				// A page past the window is kept loading ahead, as today.
				Subscription.make(
					"history",
					[props.channelId, model.limit + PAGE_SIZE],
					([channelId, count]) => historyStream(ChannelId.make(channelId), count),
				),
				Subscription.make("reactions", [props.channelId], ([channelId]) =>
					reactionsStream(ChannelId.make(channelId)),
				),
				Subscription.make("attachments", [props.channelId, props.cdnUrl], ([channelId, cdnUrl]) =>
					attachmentsStream(ChannelId.make(channelId), cdnUrl),
				),
				Subscription.make("replyTargets", [props.channelId, replyIds], ([channelId, ids]) =>
					replyTargetsStream(
						ChannelId.make(channelId),
						ids === "" ? [] : ids.split(",").map((id) => MessageId.make(id)),
					),
				),
				Subscription.make("readPosition", [props.channelId, props.userId], ([channelId, userId]) =>
					readPositionStream(ChannelId.make(channelId), UserId.make(userId)),
				),
				Subscription.make("activity", [props.channelId], ([channelId]) =>
					activityStream(ChannelId.make(channelId)),
				),
				Subscription.make("control", [props.channelId], ([channelId]) =>
					controlStream(ChannelId.make(channelId)),
				),
			]),
			Subscription.make("users", [], () => usersStream),
			Subscription.make("bots", [], () => botsStream),
			Subscription.make("customerAuthors", [props.channelId], ([channelId]) =>
				customerAuthorsStream(ChannelId.make(channelId)),
			),
			Subscription.make("threadNames", [threadIds], ([ids]) =>
				threadNamesStream(ids === "" ? [] : ids.split(",").map((id) => ChannelId.make(id))),
			),
			Subscription.make("threadMessages", [threadIds], ([ids]) =>
				threadMessagesStream(ids === "" ? [] : ids.split(",").map((id) => ChannelId.make(id))),
			),
			Subscription.make("clock", [], () => clockStream),
			// A host without calls provides no `VoicePresence`: its call cards offer nothing.
			Subscription.make("ownCall", [], () =>
				Stream.unwrap(
					Effect.map(
						Effect.serviceOption(VoicePresence),
						Option.match({
							onNone: () => Stream.empty,
							onSome: (presence) =>
								presence.call.pipe(
									Stream.map((call) =>
										MessageListMessage.UpdatedOwnCall({
											channelId: call?.channelId ?? null,
										}),
									),
								),
						}),
					),
				),
			),
			Subscription.make("overlay", [overlayOpenOf(model)], ([open]) =>
				Stream.make(MessageListMessage.ChangedOverlay({ open })),
			),
			...(props.starterId == null
				? []
				: [
						Subscription.make("starter", [props.starterId], ([id]) =>
							starterStream(MessageId.make(id)),
						),
						Subscription.make("starterReactions", [props.starterId], ([id]) =>
							starterReactionsStream(MessageId.make(id)),
						),
						Subscription.make(
							"starterAttachments",
							[props.starterId, props.cdnUrl],
							([id, cdnUrl]) => starterAttachmentsStream(MessageId.make(id), cdnUrl),
						),
					]),
			// Only while a profile card is open, for whoever it shows.
			...(model.profile === null
				? []
				: [
						Subscription.make("profilePresence", [model.profile.userId], ([userId]) =>
							profilePresenceStream(UserId.make(userId)),
						),
					]),
			// One per streaming reply, so a reply joining or leaving the window leaves the others' sockets alone.
			...liveRepliesOf(model).map((reply) =>
				Subscription.make(
					`live-${reply.messageId}`,
					[reply.messageId, reply.channelId],
					([messageId, channelId]) =>
						liveStream({
							messageId: MessageId.make(messageId),
							channelId: ChannelId.make(channelId),
						}),
				),
			),
		]
	},
	view: (h, model) => {
		/** A call card's button as this user has it: open their own call, join another, or none. */
		const callButton = (channelId: ChannelId): Content.CallSummary["button"] =>
			model.ownCall._tag === "Unknown"
				? undefined
				: model.ownCall.channelId === channelId
					? "open"
					: "join"
		const offered = (row: Content.MessageRow, channelId: ChannelId = h.props.channelId) =>
			rowWithCallButton(h.props.threads === false ? rowWithoutThread(row) : row, callButton(channelId))
		/** The row with its unfurled links' cards before its own, as today's URL embeds come first. */
		const rowData = (entry: RowEntry): Content.MessageRow => {
			if (entry.previews.length === 0) return offered(entry.row)
			const origin = h.props.linkPreviewUrl
			const cards = entry.previews.flatMap((request) => {
				const result =
					request._tag === "Link"
						? Option.getOrUndefined(h.queries.previews.get({ origin, url: request.url }))?.result
						: Option.getOrUndefined(
								h.queries.tweets.get({ origin, url: request.url, tweetId: request.tweetId }),
							)?.result
				const card = unfurlCardOf(request, result)
				return card === undefined ? [] : [card]
			})
			return offered(rowWithCards(entry, cards))
		}

		/** One HTML render's frame: its signed URL as the query has it. */
		const frame = (messageId: MessageId, render: HtmlRenderRef, mode: "inline" | "fullscreen") => {
			const result = Option.getOrUndefined(
				h.queries.renders.get({ channelId: h.props.channelId, messageId, renderId: render.renderId }),
			)?.result
			return h
				.extension(HtmlRender, {
					src: result?._tag === "Success" ? result.value : null,
					title: render.title,
					height: render.height,
					failed: result?._tag === "Failure" && !result.waiting,
					mode,
				})
				.on("openLink", ({ url }) => MessageListMessage.PressedLink({ url }))
				.on("fullscreen", () =>
					MessageListMessage.PressedRenderFullscreen({ messageId, renderId: render.renderId }),
				)
				.on("leaveFullscreen", () => MessageListMessage.DismissedRenderFullscreen())
		}

		// HAZEL-GAP(p4-message-extension-slot): a `message` row has no slot for an extension, so a render is its own list child under the row; the web extension insets itself to the row's content column.
		const renders = (entry: RowEntry) =>
			entry.renders.map((render) =>
				h.stack
					.key(`${entry.key}:render:${render.renderId}`)
					.children(frame(entry.key, render, "inline")),
			)

		const row = (entry: RowEntry) =>
			h.message
				.key(entry.key)
				.row(rowData(entry))
				.grouped(entry.grouped)
				.pinned(entry.isPinned)
				.highlighted(model.highlight === entry.key)
				.entering(entry.entering)
				.on("action", (payload) => MessageListMessage.PressedAction({ id: entry.key, ...payload }))
				.on("pressReaction", ({ emoji }) =>
					MessageListMessage.PressedReaction({ id: entry.key, emoji }),
				)
				// No `addReaction`: today's row has no add pill; the toolbar's react raises `action`.
				.on("pressAuthor", () => MessageListMessage.PressedAuthor({ id: entry.key }))
				.on("longPress", () => MessageListMessage.LongPressedMessage({ id: entry.key }))
				// The profile popover anchors at the pressed mention's run inside this row.
				.on("pressMention", ({ userId, run }) =>
					MessageListMessage.PressedMention({ id: entry.key, userId, run }),
				)
				.on("pressLink", ({ url }) => MessageListMessage.PressedLink({ url }))
				.on("pressAttachment", ({ id }) =>
					MessageListMessage.PressedAttachment({ id: entry.key, attachmentId: id }),
				)
				.on("pressReply", () => MessageListMessage.PressedReply({ id: entry.key }))
				.on("pressThread", () => MessageListMessage.PressedThread({ id: entry.key }))
				.on("pressCall", () => MessageListMessage.PressedCall({ id: entry.key }))
				.on("retry", () => MessageListMessage.PressedRetry({ id: entry.key }))

		const entry = (item: Entry) =>
			Match.valueTags(item, {
				Date: ({ key, label }) => h.listDivider.key(key).label(label),
				Unread: ({ key }) => h.listDivider.key(key).kind("unread").label("New"),
				Row: (rowEntry) => row(rowEntry),
			})
		type Child = ReturnType<typeof entry> | ReturnType<typeof renders>[number]
		const children = (item: Entry): ReadonlyArray<Child> =>
			item._tag === "Row" ? [entry(item), ...renders(item)] : [entry(item)]

		const sinceMs = sinceMsOf(model)
		const fresh =
			model.messages === null
				? null
				: newCountOf(model.messages, sinceMs, h.props.userId, hasOlder(model))
		// HAZEL-GAP(list-new-messages-bar): today's bar is a primary band with two halves; nearest is a muted frame.
		const bar =
			fresh === null || sinceMs === null
				? null
				: h.frame.surface("muted").children(
						h.stack
							.axis("horizontal")
							.align("center")
							.children(
								h.text
									.role("label")
									.children(
										`${fresh.count}${fresh.isAtLeast ? "+" : ""} ${fresh.count === 1 && !fresh.isAtLeast ? "new message" : "new messages"} since ${sinceLabel(sinceMs, model.nowMs)}`,
									),
								h.spacer,
								h.button
									.label("Jump")
									.variant("ghost")
									.size("xsmall")
									.on("press", MessageListMessage.PressedJumpToUnread()),
								h.button
									.label("Mark as read")
									.variant("ghost")
									.size("xsmall")
									.on("press", MessageListMessage.PressedMarkRead()),
							),
					)

		// A thread's starter opens its list, with the reply count under it (today's thread panel).
		const starter = model.starter
		const replies = model.messages?.length ?? 0
		const lead =
			starter === null
				? []
				: [
						h.message
							.key(starter.id)
							.row(
								offered(
									messageRow(starter, false, starterLookupsOf(model, h.props.userId)),
									starter.channelId,
								),
							)
							.highlighted(model.highlight === starter.id)
							.on("pressCall", () => MessageListMessage.PressedCall({ id: starter.id }))
							// As a row's, but no thread, reply or retry: the starter is sent and opened.
							.on("pressReaction", ({ emoji }) =>
								MessageListMessage.PressedReaction({ id: starter.id, emoji }),
							)
							.on("pressAuthor", () => MessageListMessage.PressedAuthor({ id: starter.id }))
							.on("pressAttachment", ({ id }) =>
								MessageListMessage.PressedAttachment({ id: starter.id, attachmentId: id }),
							)
							.on("pressLink", ({ url }) => MessageListMessage.PressedLink({ url }))
							.on("pressMention", ({ userId, run }) =>
								MessageListMessage.PressedMention({ id: starter.id, userId, run }),
							),
						h.listDivider
							.key("replies")
							.label(
								replies === 0
									? "No replies yet"
									: `${replies}${hasOlder(model) ? "+" : ""} ${replies === 1 ? "reply" : "replies"}`,
							),
					]

		const list =
			// A thread waits for its starter too: it is the list's first row, not an empty channel.
			model.messages === null ||
			(model.messages.length > 0 && !windowReady(model)) ||
			(h.props.starterId != null && !model.starterAnswered)
				? h.list.loading()
				: model.messages.length === 0 && lead.length === 0
					? h.props.empty == null
						? h.emptyState.illustration("squirrel").title("Quiet as an ocean gazing squirrel...")
						: h.emptyState
								.icon("messages")
								.title(h.props.empty.title)
								.description(h.props.empty.description)
					: h.list
							.ref(ListRef)
							.anchor("end")
							.stickToBottom()
							.loadingStart(model.loadingOlder)
							.on("reachStart", MessageListMessage.ReachedStart())
							.on("reachEnd", MessageListMessage.ReachedEnd())
							.overlay(bar)
							.children(...lead, ...model.entries.flatMap(children))

		const menuRow = model.menu === null ? undefined : rowOf(model, model.menu)
		const menuActions = menuRow === undefined ? [] : (offered(menuRow.row).actions ?? [])
		const menuMine = new Set(
			(menuRow?.row.reactions ?? []).flatMap((reaction) => (reaction.mine ? [reaction.emoji] : [])),
		)
		const menuAuthor =
			menuRow === undefined
				? undefined
				: displayNameOf(lookupsOf(model, h.props.userId), menuRow.authorId)
		/** The strip: emojis spread across the sheet (the ones already given drawn on), then the picker. */
		const menuStrip = () =>
			h.stack
				.axis("horizontal")
				.density("none")
				.align("center")
				.children(
					...SHEET_EMOJIS.flatMap((emoji, index) => [
						...(index === 0 ? [] : [h.spacer.key(`gap:${emoji}`)]),
						h.button
							.key(`react:${emoji}`)
							.label(emoji)
							.variant("ghost")
							.size("large")
							.circle()
							.toggle()
							.selected(menuMine.has(emoji))
							.on("press", MessageListMessage.PressedMenuReaction({ emoji })),
					]),
					...(menuActions.includes("react")
						? [
								h.spacer.key("gap:more"),
								h.button
									.key("react:more")
									.label(ACTION_LOOK.react.label)
									.icon(ACTION_LOOK.react.icon)
									.variant("ghost")
									.size("large")
									.iconOnly()
									.circle()
									.on("press", MessageListMessage.PressedMenuAction({ action: "react" })),
							]
						: []),
				)
		/** A group: a hairline over its rows, no box (boxes stacked in a sheet read as clutter). */
		const menuGroup = (actions: ReadonlyArray<MessageAction>) => {
			const shown = actions.filter((action) => menuActions.includes(action))
			return shown.length === 0
				? []
				: [
						h.divider.key(`rule:${shown[0]}`),
						h.stack
							.key(`group:${shown[0]}`)
							.density("none")
							.children(
								...shown.map((action) =>
									h.item
										.key(action)
										.title(ACTION_LOOK[action].label)
										.leading(h.icon.name(ACTION_LOOK[action].icon))
										.destructive(action === "delete")
										.on("press", MessageListMessage.PressedMenuAction({ action })),
								),
							),
					]
		}
		const menuSheet = () =>
			h.sheet
				.annotate(Tessera.Presentation, "adaptive")
				.open(menuRow !== undefined)
				.title(menuAuthor ?? "Message")
				.on("dismiss", MessageListMessage.DismissedMenu())
				// One compact column: a hairline keeps 8pt each side (its rows pad themselves), not the
				// sheet's 16pt between sections.
				.children(
					h.stack.density("compact").children(menuStrip(), ...SHEET_GROUPS.flatMap(menuGroup)),
				)

		const shown = model.fullscreen
		const shownRender =
			shown === null
				? undefined
				: rowOf(model, shown.messageId)?.renders.find((render) => render.renderId === shown.renderId)
		const fullscreenDialog = () =>
			h.dialog
				.open(shown !== null && shownRender !== undefined)
				.size("fullscreen")
				.title(shownRender?.title ?? "")
				.on("dismiss", MessageListMessage.DismissedRenderFullscreen())
				.children(
					...(shown === null || shownRender === undefined
						? []
						: [frame(shown.messageId, shownRender, "fullscreen")]),
				)

		const profile = model.profile
		const person = profile === null ? undefined : personOf(model, h.props.userId, profile.userId)
		return h.stack.children(
			list,
			h.popover
				.open(profile !== null)
				.anchorTo(profile === null ? undefined : { key: profile.id, run: profile.run })
				.on("dismiss", MessageListMessage.DismissedProfile())
				.children(
					person === undefined
						? null
						: ProfileCard(h, {
								person,
								presence: model.profilePresence,
								onEditProfile: MessageListMessage.PressedEditProfile(),
								onAction: (action) => MessageListMessage.PressedProfileAction({ action }),
							}),
				),
			menuSheet(),
			fullscreenDialog(),
			EmojiPicker(h, {
				props: { open: model.picker !== null },
				onEmit: {
					Picked: ({ emoji }) => MessageListMessage.PickedReactionEmoji({ emoji }),
					RequestedClose: () => MessageListMessage.RequestedCloseEmojiPicker(),
				},
			}),
		)
	},
})
