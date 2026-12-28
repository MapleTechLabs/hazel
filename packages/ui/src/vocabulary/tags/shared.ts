/** What the tag files share: a tag's shape, its lanes, and the payloads more than one tag sends. */
import { TextField } from "@mapletechlabs/tessera"
import { defineElement, type TagSpec as ElementSpec } from "@mapletechlabs/tessera/vocabulary/spec"
import { Schema } from "effect"

export const none = Schema.Struct({})
export const ids = Schema.Struct({ id: Schema.String })
/** A menu's slider entry moved (`MenuEntry.range`). */
export const menuChange = Schema.Struct({ id: Schema.String, value: Schema.Finite })
/** A dragged row or section dropped before `before` (null: at the end). */
export const move = Schema.Struct({ id: Schema.String, before: Schema.NullOr(Schema.String) })
/** A mention pressed inside a leaf, with its run index so a popover can anchor at it (`popover.anchorTo`). */
export const mention = Schema.Struct({ userId: Schema.String, run: Schema.Finite })

/** A code block's copy button, by the block's index in the body (`richText`, `message`). */
export const copyCode = Schema.Struct({ block: Schema.Finite })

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

/** Renderer ownership lanes on each platform. */
export type WebLane = "A1" | "A2" | "A3" | "A4" | "A5"
export type IosLane = "S0" | "S1" | "S2" | "S3" | "S4" | "S5"

export interface TagSpec extends ElementSpec {
	readonly group: Group
	readonly web: WebLane
	readonly ios: IosLane
}

export const tag = <const S extends Partial<TagSpec> & Pick<TagSpec, "group" | "web" | "ios" | "content">>(
	spec: S,
) => defineElement(spec)

export const textFieldEvents = {
	change: TextField.ChangePayload,
	submit: TextField.ChangePayload,
	focus: none,
	blur: none,
} as const
