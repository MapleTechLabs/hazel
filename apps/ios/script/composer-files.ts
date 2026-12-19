/**
 * The composer's files on iPhone (`ComposerFiles`), as the web's (`web/src/root/composer.ts`): Attach
 * offers Photos or Files in a system action sheet; the picked files are held in Swift
 * (`HazelUI/Runtime/NativeFiles.swift`, on `__native.files`) and show by their `file://` URL; their
 * bytes never enter JS. An upload is the shared attachment upload (`attachment-upload.ts`: presign,
 * the PUT, `attachment.complete`), its PUT URLSession's straight from disk, reporting its progress.
 */
import type { HazelRpc } from "@hazel/client-data"
import { type HeldFile as UploadFile, uploadAttachment } from "@hazel/client-data/platform/attachment-upload"
import type { ClientDataConfig, Session } from "@hazel/client-data/platform"
import { FilesError } from "@hazel/client-data/platform"
import { ComposerFiles, type UploadEvent } from "@hazel/shared-screens/chat/composer/host"
import type { HeldFile } from "@hazel/shared-screens/chat/composer/model"
import { Effect, Layer, Queue, Stream } from "effect"
import type { HttpClient } from "effect/http"

/** A file Swift holds: its handle, what it is, and where it shows. */
interface NativeFile {
	readonly handle: string
	readonly name: string
	/** MIME type, `""` when unknown. */
	readonly type: string
	readonly size: number
	readonly kind: HeldFile["kind"]
	/** Its `file://` URL. */
	readonly url: string
	readonly width?: number
	readonly height?: number
}

/** What this file asks of `__native.files` (`NativeFiles.swift`). */
interface NativeComposerFiles {
	/** `"attach"`: the action sheet, then Photos or Files; a cancel answers `[]`. */
	readonly pick: (
		accept: string,
		multiple: boolean,
		done: (files: ReadonlyArray<NativeFile> | null, error: string | null) => void,
	) => void
	readonly takeDropped: (transfer: string) => ReadonlyArray<NativeFile>
	/** PUTs the held file from disk, calling `progress` (0 to 1) as it goes; returns an id for `cancel`. */
	readonly uploadWithProgress: (
		handle: string,
		url: string,
		contentType: string,
		progress: (sent: number) => void,
		done: (status: number, error: string | null) => void,
	) => number
	readonly cancel: (id: number) => void
	readonly release: (handle: string) => void
}

declare const __native: { readonly files?: Partial<NativeComposerFiles> } | undefined

/** The host's file members, or `null` on a host without them (an older shell). */
const nativeFiles = (): NativeComposerFiles | null => {
	const files = typeof __native === "undefined" ? undefined : __native.files
	return files?.pick === undefined ||
		files.takeDropped === undefined ||
		files.uploadWithProgress === undefined ||
		files.cancel === undefined ||
		files.release === undefined
		? null
		: (files as NativeComposerFiles)
}

// The files the composer holds, by the id the draft knows them by (the Swift handle).
const held = new Map<string, NativeFile>()

const hold = (files: ReadonlyArray<NativeFile>): ReadonlyArray<HeldFile> =>
	files.map((file) => {
		held.set(file.handle, file)
		return {
			localId: file.handle,
			name: file.name,
			size: file.size,
			kind: file.kind,
			preview: file.kind === "image" && file.url !== "" ? file.url : null,
		}
	})

const release = (localId: string) =>
	Effect.sync(() => {
		held.delete(localId)
		nativeFiles()?.release(localId)
	})

/** Attach: the system's sheet, then its picker. A cancel, or a host without one, is no files. */
const pick: Effect.Effect<ReadonlyArray<HeldFile>> = Effect.suspend(() => {
	const files = nativeFiles()
	if (files === null) return Effect.as(Effect.logWarning("[composer] the host has no file picker"), [])
	return Effect.callback<ReadonlyArray<NativeFile>>((resume) => {
		let interrupted = false
		files.pick("attach", true, (picked, error) => {
			if (interrupted) {
				// The composer went away while the picker was open: nothing will release these.
				for (const file of picked ?? []) files.release(file.handle)
				return
			}
			if (error !== null) {
				return resume(Effect.as(Effect.logWarning(`[composer] the file picker failed: ${error}`), []))
			}
			resume(Effect.succeed(picked ?? []))
		})
		return Effect.sync(() => {
			interrupted = true
		})
	}).pipe(Effect.map(hold))
})

/** The PUT from disk with progress; interrupting it cancels the transfer. */
const put =
	(files: NativeComposerFiles, file: NativeFile, onProgress: (sent: number) => void) =>
	(uploadUrl: string, contentType: string) =>
		Effect.callback<void, FilesError>((resume) => {
			const id = files.uploadWithProgress(
				file.handle,
				uploadUrl,
				contentType,
				onProgress,
				(status, error) =>
					resume(
						error === null && status >= 200 && status < 300
							? Effect.void
							: Effect.fail(new FilesError({ reason: "uploadFailed" })),
					),
			)
			return Effect.sync(() => files.cancel(id))
		})

const uploadFileOf = (file: NativeFile): UploadFile =>
	file.width === undefined || file.height === undefined
		? { name: file.name, size: file.size, type: file.type }
		: { name: file.name, size: file.size, type: file.type, width: file.width, height: file.height }

/** `ComposerFiles` over the native picker and URLSession; needs the data layer's API and RPC. */
export const composerFilesLayer: Layer.Layer<
	ComposerFiles,
	never,
	HazelRpc | HttpClient.HttpClient | Session | ClientDataConfig
> = Layer.effect(
	ComposerFiles,
	Effect.map(Effect.context<HazelRpc | HttpClient.HttpClient | Session | ClientDataConfig>(), (context) =>
		ComposerFiles.of({
			pick,
			dropped: (transfer) =>
				Effect.sync(() => hold(transfer ? (nativeFiles()?.takeDropped(transfer) ?? []) : [])),
			upload: ({ localId, organizationId, channelId }) => {
				const file = held.get(localId)
				const files = nativeFiles()
				if (file === undefined || files === null)
					return Stream.succeed<UploadEvent>({ _tag: "Failed", reason: "Failed" })
				return Stream.callback<UploadEvent>((queue) =>
					uploadAttachment(
						uploadFileOf(file),
						{ organizationId, channelId },
						put(files, file, (progress) =>
							Queue.offerUnsafe(queue, { _tag: "Progressed", progress }),
						),
					).pipe(
						Effect.map(({ attachmentId }): UploadEvent => ({ _tag: "Uploaded", attachmentId })),
						// The tile says why and offers a retry.
						Effect.catchTag("FilesError", ({ reason }) =>
							Effect.succeed<UploadEvent>({
								_tag: "Failed",
								reason: reason === "tooLarge" ? "TooLarge" : "Network",
							}),
						),
						Effect.flatMap((result) => Queue.offer(queue, result)),
						Effect.andThen(Effect.never),
						Effect.provideContext(context),
					),
				)
			},
			release,
		}),
	),
)
