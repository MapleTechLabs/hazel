import { count, flag, option, value } from "@mapletechlabs/tessera/vocabulary/spec"
import { Schema } from "effect"
import * as Content from "../content.ts"
import * as O from "../options.ts"
import { none, ids, mention, copyCode, tag, type TagSpec } from "./shared.ts"

export const chatTags = {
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
} as const satisfies Readonly<Record<string, TagSpec>>
