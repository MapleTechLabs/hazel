import { Schema } from "effect"
import * as Sets from "./sets.ts"

export * from "@mapletechlabs/tessera/ui/vocabulary/options"

/** A provider in data (`row.provider`): a mark without `none`. */
export const Provider = Schema.Literals(["slack", "discord"])
export type Provider = typeof Provider.Type

/** Keys the composer reports while a trigger's suggestions are open (`autocomplete-keys`). */
export const ComposerKey = Schema.Literals(["up", "down", "enter", "tab", "escape"])
export type ComposerKey = typeof ComposerKey.Type

export const CallStageLayout = Schema.Literals(Sets.callStageLayouts)
export type CallStageLayout = typeof CallStageLayout.Type

export const CallTileKind = Schema.Literals(Sets.callTileKinds)
export type CallTileKind = typeof CallTileKind.Type

export const AttachmentLayout = Schema.Literals(Sets.attachmentLayouts)
export type AttachmentLayout = typeof AttachmentLayout.Type

/**
 * What a message row offers on hover (web toolbar) or long press (iOS menu); `action` reports one.
 * `selectText` is handled by the host first (iOS starts native selection on the row; the web never
 * lists it, its text is selectable already), then reported (`message-select-text`).
 */
export const MessageAction = Schema.Literals([
	"react",
	"reply",
	"thread",
	"copy",
	"edit",
	"pin",
	"unpin",
	"issue",
	"selectText",
	"delete",
	// The web's right-click menu over an image, and the id.
	"copyImage",
	"copyImageUrl",
	"copyId",
])
export type MessageAction = typeof MessageAction.Type
