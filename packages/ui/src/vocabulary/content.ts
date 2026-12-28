import { Schema } from "effect"
import { Attachment, RichText } from "@mapletechlabs/tessera/ui/vocabulary/content"
import { AvatarPresence, BadgeTone, IconName, MessageAction, Provider } from "./options.ts"

export * from "@mapletechlabs/tessera/ui/vocabulary/content"

// ---------------------------------------------------------------------------
// chat
// ---------------------------------------------------------------------------

/** Who reacted, for the tooltip: up to three names and how many others. */
export const ReactionWho = Schema.Struct({ names: Schema.Array(Schema.String), others: Schema.Finite })
export type ReactionWho = typeof ReactionWho.Type

/** One reaction; a custom emoji is its image url. */
export const Reaction = Schema.Struct({
	emoji: Schema.String,
	count: Schema.Finite,
	mine: Schema.Boolean,
	who: Schema.optional(ReactionWho),
})
export type Reaction = typeof Reaction.Type

export const Embed = Schema.Struct({
	url: Schema.String,
	title: Schema.optional(Schema.String),
	description: Schema.optional(Schema.String),
	site: Schema.optional(Schema.String),
	image: Schema.optional(Schema.String),
})
export type Embed = typeof Embed.Type

/** A small label after the author (`APP`, `Customer`, `via Maple`). */
export const AuthorBadge = Schema.Struct({
	label: Schema.String,
	tone: BadgeTone,
	/** Why the author has it, as the web's tooltip. */
	hint: Schema.optional(Schema.String),
})
export type AuthorBadge = typeof AuthorBadge.Type

export const ThreadSummary = Schema.Struct({
	/** The thread's name, which leads the card (`thread-name`). */
	name: Schema.optional(Schema.String),
	count: Schema.Finite,
	/** The last reply: its author, initials, text and time label. */
	author: Schema.String,
	initials: Schema.String,
	/** The last reply's author picture (`thread-reply-avatar`); else their seeded face. */
	avatar: Schema.optional(Schema.String),
	preview: Schema.String,
	time: Schema.String,
})
export type ThreadSummary = typeof ThreadSummary.Type

/** One face on a call card. */
export const CallPerson = Schema.Struct({
	name: Schema.String,
	initials: Schema.String,
	avatar: Schema.optional(Schema.String),
})
export type CallPerson = typeof CallPerson.Type

/**
 * A voice call's card, which stands in for its message's text: whether it goes on, how long it has
 * run or ran, and who is in it (or was). The renderer counts the time from `startedAt` while it is
 * live, so the row's data changes only when someone joins or leaves, or it ends.
 */
export const CallSummary = Schema.Struct({
	live: Schema.Boolean,
	/** When it started, and once over when it ended, in milliseconds since the epoch. */
	startedAt: Schema.Finite,
	endedAt: Schema.optional(Schema.Finite),
	/** Who is in it now, in the order they joined; once over, everyone who was. */
	people: Schema.Array(CallPerson),
	/**
	 * What the card's button does, raising `pressCall`: `join` the call, `open` the call the viewer
	 * is in, or none (over, or a host that cannot call).
	 */
	button: Schema.optional(Schema.Literals(["join", "open"])),
})
export type CallSummary = typeof CallSummary.Type

/**
 * One message row, readable keys only. Grouping is the message's own `grouped` flag, not row data.
 * `TesseraUI/Chat/RowData.swift` decodes the same keys.
 */
export const MessageRow = Schema.Struct({
	/** Author name and initials; absent on a grouped row. */
	author: Schema.optional(Schema.String),
	initials: Schema.optional(Schema.String),
	/** Author avatar url. */
	avatar: Schema.optional(Schema.String),
	/** The Slack or Discord mark after a synced author's name. */
	provider: Schema.optional(Provider),
	/** Time label (`14:05`), shown in the header or, grouped, in the hover gutter. */
	time: Schema.String,
	body: RichText,
	reactions: Schema.optional(Schema.Array(Reaction)),
	/** Quick emoji in the hover toolbar before "Add reaction"; a press raises `pressReaction`. */
	quick: Schema.optional(Schema.Array(Schema.String)),
	/** Edited since sent. */
	edited: Schema.optional(Schema.Boolean),
	/** A status emoji after the name. */
	status: Schema.optional(Schema.String),
	badges: Schema.optional(Schema.Array(AuthorBadge)),
	/** The message this one replies to: its author and first line, or absent when it was deleted. */
	reply: Schema.optional(
		Schema.Struct({
			author: Schema.String,
			initials: Schema.String,
			text: Schema.String,
			/** The quoted author's picture (`thread-reply-avatar`). */
			avatar: Schema.optional(Schema.String),
		}),
	),
	files: Schema.optional(Schema.Array(Attachment)),
	embeds: Schema.optional(Schema.Array(Embed)),
	thread: Schema.optional(ThreadSummary),
	/** A voice call's card (`CallSummary`), drawn after the text. */
	call: Schema.optional(CallSummary),
	/** What the row offers on hover or long press, in order. */
	actions: Schema.optional(Schema.Array(MessageAction)),
})
export type MessageRow = typeof MessageRow.Type

// ---------------------------------------------------------------------------
// channel icons and people
// ---------------------------------------------------------------------------

/** An organization's or customer's mark: its logo, else its initials on a tint seeded by `name`. */
export const Logo = Schema.Struct({
	name: Schema.String,
	initials: Schema.String,
	src: Schema.optional(Schema.String),
})
export type Logo = typeof Logo.Type

/** One tile of a `peopleStrip`: an avatar over a label; `name` seeds the avatar's tint. */
export const StripPerson = Schema.Struct({
	id: Schema.String,
	label: Schema.String,
	name: Schema.String,
	initials: Schema.String,
	src: Schema.optional(Schema.String),
	presence: Schema.optional(AvatarPresence),
	/** Unread: the label in default ink and strong, else muted. */
	emphasized: Schema.optional(Schema.Boolean),
	/** Where the tile links on the web (middle click, copy link). */
	href: Schema.optional(Schema.String),
})
export type StripPerson = typeof StripPerson.Type

// ---------------------------------------------------------------------------
// command palette, composer, and emoji picker
// ---------------------------------------------------------------------------

/** A person or logo leading a palette item or a composer suggestion. */
export const Face = Schema.Struct({
	name: Schema.String,
	initials: Schema.String,
	src: Schema.optional(Schema.String),
	presence: Schema.optional(AvatarPresence),
})
export type Face = typeof Face.Type

/** One command palette result; `shortcut` is a key hint drawn as key caps (web only). */
export const PaletteItem = Schema.Struct({
	id: Schema.String,
	label: Schema.String,
	description: Schema.optional(Schema.String),
	icon: Schema.optional(IconName),
	face: Schema.optional(Face),
	shortcut: Schema.optional(Schema.String),
})
export type PaletteItem = typeof PaletteItem.Type

/** Results in groups, filtered by the screen; the palette only moves the highlight and reports picks. */
export const PaletteGroups = Schema.Array(
	Schema.Struct({ title: Schema.optional(Schema.String), items: Schema.Array(PaletteItem) }),
)
export type PaletteGroups = typeof PaletteGroups.Type

/** A bot command's argument after its name: `<required>` warning-tinted, `[optional]` muted. */
export const SuggestionChip = Schema.Struct({
	label: Schema.String,
	required: Schema.optional(Schema.Boolean),
})
export type SuggestionChip = typeof SuggestionChip.Type

/** One composer suggestion for an open trigger (`@`, `#`, `/`, `:`), drawn above the composer. */
export const Suggestion = Schema.Struct({
	id: Schema.String,
	label: Schema.String,
	description: Schema.optional(Schema.String),
	/** A group heading (Members, Bots, Channels); suggestions are drawn in the order given. */
	group: Schema.optional(Schema.String),
	icon: Schema.optional(IconName),
	face: Schema.optional(Face),
	/** An emoji (or a custom emoji's image url) for `:` suggestions. */
	emoji: Schema.optional(Schema.String),
	mark: Schema.optional(Provider),
	/** A `/` command's arguments, drawn after the label (`composer-command-args`). */
	chips: Schema.optional(Schema.Array(SuggestionChip)),
})
export type Suggestion = typeof Suggestion.Type

/**
 * One emoji the picker offers (`emoji-picker-data`): what a pick reports (`emoji`, a custom emoji's
 * `:name:`), its name, a custom emoji's `image` url, and the tags search also matches.
 */
export const PickerEmoji = Schema.Struct({
	emoji: Schema.String,
	name: Schema.String,
	image: Schema.optional(Schema.String),
	keywords: Schema.optional(Schema.Array(Schema.String)),
})
export type PickerEmoji = typeof PickerEmoji.Type

/** A titled run of the picker's emojis (Recently used, Custom, Smileys & emotion). */
export const EmojiCategory = Schema.Struct({
	label: Schema.String,
	emojis: Schema.Array(PickerEmoji),
	/** The recently used: left out of search results, where each emoji shows in its own category. */
	recent: Schema.optional(Schema.Boolean),
})
export type EmojiCategory = typeof EmojiCategory.Type

/** A member's name for the mentions in a draft the composer never suggested (`composer-mention-names`). */
export const MentionName = Schema.Struct({ id: Schema.String, name: Schema.String })
export type MentionName = typeof MentionName.Type

/** What the composer is doing besides a new message: replying to one, or editing one. */
export const ComposerContext = Schema.Struct({
	kind: Schema.Literals(["reply", "edit"]),
	author: Schema.optional(Schema.String),
	text: Schema.String,
})
export type ComposerContext = typeof ComposerContext.Type
