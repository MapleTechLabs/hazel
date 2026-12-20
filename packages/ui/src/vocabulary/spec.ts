/** Hazel UI's full vocabulary: Tessera UI's shared controls plus Hazel's product tags. */
import { Schema } from "effect"
import * as BaseSpec from "@mapletechlabs/tessera/ui/vocabulary/spec"
import {
	controlled,
	count,
	defineElement,
	flag,
	option,
	text,
	value,
	tagName,
	type PropSpec,
	type TagSpec as ElementSpec,
} from "@mapletechlabs/tessera/vocabulary/spec"
import * as Content from "./content.ts"
import * as O from "./options.ts"
import * as TextField from "./TextField.ts"

export { tagName, type PropSpec, type ContentKind } from "@mapletechlabs/tessera/vocabulary/spec"
export { commandNames, type CommandName } from "@mapletechlabs/tessera/native/wire"
export { NotImplemented, type WebLane, type IosLane } from "@mapletechlabs/tessera/ui/vocabulary/spec"

const none = Schema.Struct({})
const ids = Schema.Struct({ id: Schema.String })
const mention = Schema.Struct({ userId: Schema.String, run: Schema.Finite })
const copyCode = Schema.Struct({ block: Schema.Finite })

export const groups = [
	"layout",
	"collections",
	"content",
	"chat",
	"controls",
	"overlays",
	"structure",
	"internal",
] as const
export type Group = (typeof groups)[number]

export interface TagSpec extends ElementSpec {
	readonly group: Group
	readonly web: BaseSpec.WebLane
	readonly ios: BaseSpec.IosLane
}

const tag = <const S extends Partial<TagSpec> & Pick<TagSpec, "group" | "web" | "ios" | "content">>(
	spec: S,
) => defineElement(spec)

const textFieldEvents = {
	change: TextField.ChangePayload,
	submit: TextField.ChangePayload,
	focus: none,
	blur: none,
} as const

/** Hazel's product-specific tags extending `@mapletechlabs/tessera-ui`'s shared vocabulary. */
export const hazelTags = {
	callStage: tag({
		group: "layout",
		web: "A1",
		ios: "S1",
		content: "none",
		props: { label: text, layout: option(O.CallStageLayout, "gallery") },
		slots: ["header", "tiles", "strip", "controls"],
	}),
	channelIcon: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		props: {
			emoji: text,
			private: flag,
			customer: value(Content.Logo),
			partners: value(Schema.Array(Content.Logo)),
			sync: option(O.ProviderMark, "none"),
			tile: flag,
			tileBorder: flag,
		},
	}),
	peopleStrip: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		props: { people: value(Schema.Array(Content.StripPerson)) },
		events: { press: ids },
	}),
	callTile: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "elements",
		props: {
			label: text,
			detail: text,
			kind: option(O.CallTileKind, "person"),
			speaking: flag,
			video: flag,
		},
		slots: ["media", "marks", "actions"],
		events: { press: none },
	}),
	message: tag({
		group: "chat",
		web: "A5",
		ios: "S5",
		content: "none",
		props: {
			row: value(Content.MessageRow),
			grouped: flag,
			pinned: flag,
			highlighted: flag,
			entering: flag,
			pending: flag,
			failed: flag,
		},
		events: {
			press: none,
			longPress: none,
			action: Schema.Struct({ action: O.MessageAction, image: Schema.optional(Schema.String) }),
			pressAuthor: none,
			pressReaction: Schema.Struct({ emoji: Schema.String }),
			addReaction: none,
			pressMention: mention,
			pressLink: Schema.Struct({ url: Schema.String }),
			pressAttachment: ids,
			pressReply: none,
			pressThread: none,
			pressCall: none,
			retry: none,
			copyCode,
		},
	}),
	reactionBar: tag({
		group: "chat",
		web: "A5",
		ios: "S5",
		content: "none",
		props: { reactions: value(Schema.Array(Content.Reaction)), addable: flag },
		events: { pressReaction: Schema.Struct({ emoji: Schema.String }), add: none },
	}),
	attachmentGrid: tag({
		group: "chat",
		web: "A5",
		ios: "S5",
		content: "none",
		props: {
			attachments: value(Schema.Array(Content.Attachment)),
			removable: flag,
			layout: option(O.AttachmentLayout, "mosaic"),
			more: count,
		},
		events: { press: ids, remove: ids, retry: ids, download: ids, pressMore: none },
	}),
	embed: tag({
		group: "chat",
		web: "A5",
		ios: "S5",
		content: "none",
		props: { embed: value(Content.Embed) },
		events: { press: none },
	}),
	typingIndicator: tag({
		group: "chat",
		web: "A5",
		ios: "S5",
		content: "none",
		props: { names: value(Schema.Array(Schema.String)) },
	}),
	composer: tag({
		group: "controls",
		web: "A2",
		ios: "S2",
		content: "none",
		props: {
			placeholder: text,
			value: controlled(TextField.State),
			disabled: flag,
			canSend: flag,
			suggestions: value(Schema.Array(Content.Suggestion)),
			activeSuggestion: text,
			context: value(Content.ComposerContext),
			emptyText: text,
			mentions: value(Schema.Array(Content.MentionName)),
		},
		slots: ["above", "actions"],
		events: {
			...textFieldEvents,
			trigger: Schema.Struct({
				kind: Schema.Literals(["@", "#", "/", ":"]),
				query: Schema.NullOr(Schema.String),
			}),
			key: Schema.Struct({ key: O.ComposerKey }),
			files: Schema.Struct({ count: Schema.Finite, transfer: Schema.optional(Schema.String) }),
			pressSuggestion: ids,
			editLast: none,
			cancelContext: none,
			hoverSuggestion: ids,
			escape: none,
			leave: none,
		},
		commands: ["focus", "blur", "select"],
	}),
	emojiPicker: tag({
		group: "overlays",
		web: "A3",
		ios: "S3",
		content: "none",
		props: {
			open: flag,
			categories: value(Schema.Array(Content.EmojiCategory)),
			loading: flag,
			error: text,
		},
		events: { select: Schema.Struct({ emoji: Schema.String }), dismiss: none, retry: none },
	}),
	commandPalette: tag({
		group: "overlays",
		web: "A3",
		ios: "S3",
		content: "elements",
		props: {
			open: flag,
			placeholder: text,
			query: controlled(TextField.State),
			groups: value(Content.PaletteGroups),
			loading: flag,
			empty: text,
			title: text,
		},
		events: {
			change: TextField.ChangePayload,
			select: ids,
			back: none,
			dismiss: none,
		},
		commands: ["focus"],
	}),
} as const satisfies Readonly<Record<string, TagSpec>>

export const tags = {
	...BaseSpec.tags,
	...hazelTags,
} as const satisfies Readonly<Record<string, TagSpec>>

export const hazelKeys = [
	"callStage",
	"callTile",
	"channelIcon",
	"peopleStrip",
	"message",
	"reactionBar",
	"attachmentGrid",
	"embed",
	"typingIndicator",
	"composer",
	"emojiPicker",
	"commandPalette",
] as const satisfies ReadonlyArray<keyof typeof tags>
export type HazelKey = (typeof hazelKeys)[number]

export type Tags = typeof tags
export type TagKey = keyof Tags
/** The runtime tag, `ts:<key>`. */
export type TagName = `ts:${TagKey}`
export const tagKeys = Object.keys(tags) as ReadonlyArray<TagKey>

export const isTagKey = (key: string): key is TagKey => Object.hasOwn(tags, key)

/** `ts:button` to `button`; undefined for any other tag. */
export const keyOf = (name: string): TagKey | undefined => {
	const key = name.startsWith("ts:") ? name.slice(3) : ""
	return isTagKey(key) ? key : undefined
}

/** Tags whose `content` is `text`: what `textParents` lists. */
export const textTags: ReadonlyArray<TagName> = tagKeys
	.filter((key) => tags[key].content === "text")
	.map((key) => tagName(key))

/** The `controlled` props of a tag: the host's revision rule applies to them. */
export const controlledProps = (key: TagKey): ReadonlyArray<string> => {
	const props: Readonly<Record<string, PropSpec>> = tags[key].props
	return Object.keys(props).filter((name) => props[name]?.kind === "controlled")
}

/** The web renderer's lane for `ts:<key>`, as a `NotImplemented` to throw. */
export const notOnWeb = (key: TagKey) =>
	new BaseSpec.NotImplemented({ what: `${tagName(key)} on the web`, lane: tags[key].web })
