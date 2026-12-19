/**
 * UI platform services (`docs/hazel-ui.md`, "Platform services"): host behaviour a shared screen asks for
 * through a Command, not vocabulary. Declarations only; the web and Swift hosts implement them, and a
 * screen's `Command.Service` layer reaches them.
 */
import { AttachmentId } from "@hazel/schema"
import { Context, type Effect, Schema } from "effect"

/** What a pick may return: any file, or images and videos only (the logo upload). */
export const PickAccept = Schema.Literals(["any", "media"])
export type PickAccept = typeof PickAccept.Type

/** A file the host picked or received and uploaded natively: files never cross the wire as data. */
export const PickedFile = Schema.Struct({
	attachmentId: AttachmentId,
	name: Schema.String,
	kind: Schema.Literals(["image", "video", "file"]),
	/** Bytes. */
	size: Schema.Finite,
	width: Schema.optional(Schema.Finite),
	height: Schema.optional(Schema.Finite),
})
export type PickedFile = typeof PickedFile.Type

export class FilesError extends Schema.TaggedError<FilesError>()("FilesError", {
	reason: Schema.Literals(["denied", "tooLarge", "uploadFailed"]),
}) {}

/**
 * `pick` opens the platform's picker (`file-picker`); a cancelled pick succeeds with no files.
 * `dropped` claims files with the event's transfer token. A browser can hold the File objects directly.
 */
export class Files extends Context.Service<
	Files,
	{
		readonly pick: (options: {
			readonly accept: PickAccept
			readonly multiple: boolean
		}) => Effect.Effect<ReadonlyArray<PickedFile>, FilesError>
		readonly dropped: (transfer?: string) => Effect.Effect<ReadonlyArray<PickedFile>, FilesError>
	}
>()("@hazel/client-data/Files") {}

export class ClipboardError extends Schema.TaggedError<ClipboardError>()("ClipboardError", {
	reason: Schema.Literals(["denied", "unavailable"]),
}) {}

/** Writes plain text to the system clipboard (`clipboard`). */
export class Clipboard extends Context.Service<
	Clipboard,
	{
		readonly write: (text: string) => Effect.Effect<void, ClipboardError>
	}
>()("@hazel/client-data/Clipboard") {}

/**
 * Touch feedback (`p5-haptics`). Controls play their own (a toggle, a full swipe, a reorder) from
 * their renderers; a screen plays one only for an outcome it alone knows (a send that failed). A host
 * without haptics does nothing.
 */
export const HapticKind = Schema.Literals(["success", "warning", "error", "selection", "impact"])
export type HapticKind = typeof HapticKind.Type

export class Haptics extends Context.Service<
	Haptics,
	{
		readonly play: (kind: HapticKind) => Effect.Effect<void>
	}
>()("@hazel/client-data/Haptics") {}

export class ShareError extends Schema.TaggedError<ShareError>()("ShareError", {
	reason: Schema.Literals(["unavailable"]),
}) {}

/**
 * Shares a link through the platform (`p5-share`): the share sheet on iOS, `navigator.share` where the
 * browser has it. With no sheet, or one that refuses, the link is copied and the result says so
 * (`copied`), on every host; only when that fails too is it `ShareError`. A cancelled share succeeds
 * with `cancelled`.
 */
export class Share extends Context.Service<
	Share,
	{
		readonly share: (input: {
			readonly url: string
			readonly title?: string
		}) => Effect.Effect<{ readonly outcome: "shared" | "copied" | "cancelled" }, ShareError>
	}
>()("@hazel/client-data/Share") {}
