/** Hazel's vocabulary: every tag, its props, events, slots and commands (`tags/`). */
import { type PropSpec, tagName } from "@mapletechlabs/tessera/vocabulary/spec"
import { Schema } from "effect"
import { chatTags } from "./tags/chat.ts"
import { contentTags } from "./tags/content.ts"
import { controlsTags } from "./tags/controls.ts"
import { layoutTags } from "./tags/layout.ts"
import { overlaysTags } from "./tags/overlays.ts"
import { structureTags } from "./tags/structure.ts"
import type { TagSpec } from "./tags/shared.ts"

export { tagName, type PropSpec, type ContentKind } from "@mapletechlabs/tessera/vocabulary/spec"
/** Imperative requests a Command sends through the vocabulary's `ElementCommands` (wire op `command`). */
export { commandNames, type CommandName } from "@mapletechlabs/tessera/native/wire"
export { type Group, groups, type IosLane, type TagSpec, type WebLane } from "./tags/shared.ts"

export const tags = {
	...layoutTags,
	...contentTags,
	...chatTags,
	...controlsTags,
	...overlaysTags,
	...structureTags,
} as const satisfies Readonly<Record<string, TagSpec>>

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

/** What a renderer or command not written yet throws: what is missing and the lane that owns it. */
export class NotImplemented extends Schema.TaggedError<NotImplemented>()("NotImplemented", {
	what: Schema.String,
	lane: Schema.String,
}) {
	override get message() {
		return `${this.what} is not implemented yet: lane ${this.lane} owns it`
	}
}

/** The web renderer's lane for `ts:<key>`, as a `NotImplemented` to throw. */
export const notOnWeb = (key: TagKey) =>
	new NotImplemented({ what: `${tagName(key)} on the web`, lane: tags[key].web })
