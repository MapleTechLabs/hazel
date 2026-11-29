/**
 * The settings pages' images on iPhone: `ImageUploads` (avatars, logos, bot avatars), the
 * `AvatarCropper` beside it, and the Custom emojis page's `EmojiFiles`, as the web's
 * (`web-foldkit/src/root/image-uploads.ts`, `emoji-files.ts`). The system picker and the crop are
 * Swift's (`HazelUI/Runtime/NativeImages.swift`, on `__native.files`): a picked image is held on
 * disk by a handle and shows by its `file://` URL; its bytes never enter JS. The upload is the web's
 * presign (`HazelApiClient`) and a PUT of the held file from disk (`files.upload`).
 */
import { HazelApiClient } from "@hazel/client-data"
import type { OrganizationId } from "@hazel/schema"
import { reasonOf } from "@hazel/shared-screens/modals/feedback"
import { AvatarCropper, CropFailedError, type CropSource } from "@hazel/shared-screens/my-settings/platform"
import {
	EmojiFileError,
	EmojiFiles,
	type HeldFile,
} from "@hazel/shared-screens/settings/pages/custom-emojis/emoji-files"
import {
	ALLOWED_AVATAR_TYPES,
	ALLOWED_EMOJI_TYPES,
	ImageUploads,
	kindOf,
	type PickedImage,
	UploadFailedError,
	type UploadKind,
	type UploadProblem,
	type UploadTarget,
	validateUploadFile,
} from "@hazel/shared-screens/settings/shared/upload"
import { Duration, Effect, Layer, Match, Schema } from "effect"
import { appShell } from "./shell"

/** An image Swift holds: its handle, what it is, and where it shows. */
interface NativeImage {
	readonly handle: string
	readonly name: string
	/** MIME type, `""` when unknown. */
	readonly type: string
	readonly size: number
	/** Its `file://` URL. */
	readonly url: string
	/** Its upright size in pixels (absent when the header does not say). */
	readonly width?: number
	readonly height?: number
}

/** What this file asks of `__native.files` (`NativeFiles.swift`, `NativeImages.swift`). */
interface NativeImageFiles {
	/**
	 * One image from Photos (and Files, with `offerFiles`). A type `accept` lacks (a HEIC photo) is
	 * re-encoded as `fallback`, upright and at most `maxSide` pixels; a cancel answers `null, null`.
	 */
	readonly pickImage: (
		accept: ReadonlyArray<string>,
		fallback: string,
		maxSide: number,
		offerFiles: boolean,
		done: (image: NativeImage | null, error: string | null) => void,
	) => void
	/** The square (upright pixels) drawn at `side`px, a new held image; the original stays held. */
	readonly cropSquare: (
		handle: string,
		x: number,
		y: number,
		size: number,
		side: number,
		done: (image: NativeImage | null, error: "load" | "encode" | null) => void,
	) => void
	/** PUTs the held file's bytes from disk; returns an id for `cancel`. */
	readonly upload: (
		handle: string,
		url: string,
		contentType: string,
		done: (status: number, error: string | null) => void,
	) => number
	readonly cancel: (id: number) => void
	/** Lets go of the file (its temporary copy is deleted). */
	readonly release: (handle: string) => void
}

declare const __native: { readonly files?: Partial<NativeImageFiles> } | undefined

/** The host's image members, or `null` on a host without them (an older shell). */
const nativeFiles = (): NativeImageFiles | null => {
	const files = typeof __native === "undefined" ? undefined : __native.files
	return files?.pickImage === undefined ||
		files.cropSquare === undefined ||
		files.upload === undefined ||
		files.cancel === undefined ||
		files.release === undefined
		? null
		: (files as NativeImageFiles)
}

/** The cropped avatar's side (`useProfilePictureUpload`). */
const AVATAR_SIZE = 512
/** A re-encoded avatar photo's longest side; the crop draws from it. */
const AVATAR_MAX_SIDE = 2048
/** A re-encoded emoji photo's longest side: small enough to stay under the 256KB limit. */
const EMOJI_MAX_SIDE = 256
/** The web's storage PUT timeout (`uploadToStorage`). */
const STORAGE_TIMEOUT = Duration.seconds(60)

/** What a kind accepts, and the type a photo of another type becomes. */
const pickOptions = (kind: UploadKind) =>
	kind === "emoji"
		? { accept: ALLOWED_EMOJI_TYPES, fallback: "image/png", maxSide: EMOJI_MAX_SIDE, offerFiles: true }
		: {
				accept: ALLOWED_AVATAR_TYPES,
				fallback: "image/jpeg",
				maxSide: AVATAR_MAX_SIDE,
				offerFiles: false,
			}

/** The picked photo or file would not read (or re-encode). */
class ImageUnreadableError extends Schema.TaggedError<
	ImageUnreadableError,
	{ readonly brand: unique symbol }
>()("ImageUnreadableError", { reason: Schema.String }) {}

/**
 * A Swift call that answers once with a newly held image (or `null`). Interrupted before it answers
 * (the page went away while the picker was open, or mid-crop), its late image is let go at once:
 * nothing else would ever release it.
 */
const heldImage = <E>(
	files: NativeImageFiles,
	call: (done: (image: NativeImage | null, error: string | null) => void) => void,
	failure: (error: string) => E,
): Effect.Effect<NativeImage | null, E> =>
	Effect.callback<NativeImage | null, E>((resume) => {
		let interrupted = false
		call((image, error) => {
			if (!interrupted)
				return resume(error === null ? Effect.succeed(image) : Effect.fail(failure(error)))
			if (image !== null) files.release(image.handle)
		})
		return Effect.sync(() => {
			interrupted = true
		})
	})

/** The picker; `null` when cancelled. A file that would not read fails. */
const pickNative = (kind: UploadKind): Effect.Effect<NativeImage | null, ImageUnreadableError> =>
	Effect.suspend(() => {
		const files = nativeFiles()
		// The shell ships with this script, so it always has the picker; say so if it ever does not.
		if (files === null) return Effect.as(Effect.logWarning("[photos] the host has no image picker"), null)
		const { accept, fallback, maxSide, offerFiles } = pickOptions(kind)
		return heldImage(
			files,
			(done) => files.pickImage(accept, fallback, maxSide, offerFiles, done),
			(reason) => new ImageUnreadableError({ reason }),
		)
	})

const releaseNative = (handle: string) =>
	Effect.sync(() => {
		nativeFiles()?.release(handle)
	})

const fail = (failure: UploadFailedError["failure"]) => Effect.fail(new UploadFailedError({ failure }))

const presignPayload = (target: UploadTarget) =>
	Match.valueTags(target, {
		UserAvatar: () => ({ type: "user-avatar" as const }),
		BotAvatar: ({ botId }) => ({ type: "bot-avatar" as const, botId }),
		OrganizationAvatar: ({ organizationId }) => ({
			type: "organization-avatar" as const,
			organizationId,
		}),
		CustomEmoji: ({ organizationId }) => ({ type: "custom-emoji" as const, organizationId }),
	})

/** The PUT of a held file from disk; interrupting it cancels the transfer. */
const put = (files: NativeImageFiles, image: NativeImage, uploadUrl: string) =>
	Effect.callback<void, UploadFailedError>((resume) => {
		const id = files.upload(image.handle, uploadUrl, image.type, (status, error) =>
			resume(
				error === null && status >= 200 && status < 300
					? Effect.void
					: fail(
							// No response at all is the network's; a status is the storage's.
							(status === 0 ? "StorageOffline" : "StorageError") satisfies UploadProblem,
						),
			),
		)
		return Effect.sync(() => files.cancel(id))
	}).pipe(Effect.timeoutOrElse({ duration: STORAGE_TIMEOUT, orElse: () => fail("StorageTimeout") }))

/**
 * Validates, presigns and PUTs the held image; succeeds with its public URL (the web's `uploadFile`).
 * The presign's transport, auth and rate-limit failures read as their common reason.
 */
const store = (
	api: HazelApiClient["Service"],
	target: UploadTarget,
	image: NativeImage,
): Effect.Effect<string, UploadFailedError> =>
	Effect.gen(function* () {
		const invalid = validateUploadFile(kindOf(target), image)
		if (invalid !== null) return yield* fail(invalid)
		const files = nativeFiles()
		if (files === null) return yield* fail("StorageCancelled")
		const base = appShell().server.cdn
		if (!base) return yield* fail("NotConfigured")
		const presigned = yield* api.uploads
			.presign({
				payload: { ...presignPayload(target), contentType: image.type, fileSize: image.size },
			})
			.pipe(
				Effect.catchTags({
					UploadError: () => fail("PresignRejected"),
					BotNotFoundForUploadError: () => fail("PresignRejected"),
					OrganizationNotFoundForUploadError: () => fail("PresignRejected"),
				}),
				Effect.mapError((error) =>
					error instanceof UploadFailedError
						? error
						: new UploadFailedError({ failure: reasonOf(error) }),
				),
			)
		yield* put(files, image, presigned.uploadUrl)
		// The client builds the public URL (the backend may not know its public bucket URL).
		return `${base}/${presigned.key}`
	})

// The picked images, by the handle the page holds (`PickedImage.id`); an upload takes its image, a
// crop replaces it. `ImageUploads` and `AvatarCropper` share them.
const picked = new Map<string, NativeImage>()

/**
 * Lets go of every held pick: a new pick supersedes them. The phone shows one page at a time, so a
 * pick still held then was abandoned (a logo picked, then cancelled or picked again), and
 * `ImageUploads` gives its callers nothing to release one with.
 */
const releaseAbandoned = Effect.suspend(() => {
	const handles = [...picked.keys()]
	picked.clear()
	return Effect.forEach(handles, releaseNative, { discard: true })
})

const pickedOf = (image: NativeImage): PickedImage => ({
	id: image.handle,
	name: image.name,
	type: image.type,
	size: image.size,
})

/** The settings uploads: Photos picks, the held file is presigned and PUT from disk. */
export const imageUploadsLayer: Layer.Layer<ImageUploads, never, HazelApiClient> = Layer.effect(
	ImageUploads,
	Effect.map(Effect.service(HazelApiClient), (api) =>
		ImageUploads.of({
			pick: (kind) =>
				pickNative(kind).pipe(
					// The page has no failure to show for a pick: an unreadable photo picks nothing.
					Effect.catchTag("ImageUnreadableError", ({ reason }) =>
						Effect.as(
							Effect.logWarning(`[photos] the picked image is unreadable: ${reason}`),
							null,
						),
					),
					Effect.flatMap((image) =>
						image === null
							? Effect.succeed(null)
							: Effect.andThen(
									releaseAbandoned,
									Effect.sync(() => {
										picked.set(image.handle, image)
										return pickedOf(image)
									}),
								),
					),
				),
			upload: (target, handle) =>
				Effect.suspend(() => {
					const image = picked.get(handle.id)
					picked.delete(handle.id)
					if (image === undefined) return fail("StorageCancelled")
					// The temporary copy goes whatever happened, as the web lets go of its file.
					return store(api, target, image).pipe(Effect.ensuring(releaseNative(image.handle)))
				}),
		}),
	),
)

/**
 * The avatar cropper on the same handles: the picked image shows by its `file://` URL at its upright
 * size; the crop is Core Graphics' 512px square, held as a new picked image (the original is let go).
 */
export const avatarCropperLayer: Layer.Layer<AvatarCropper> = Layer.succeed(AvatarCropper, {
	open: (image) =>
		Effect.suspend(() => {
			const held = picked.get(image.id)
			if (held === undefined || held.width === undefined || held.height === undefined)
				return Effect.fail(new CropFailedError({ reason: "LoadFailed" }))
			return Effect.succeed<CropSource>({ src: held.url, width: held.width, height: held.height })
		}),
	crop: (image, _source, rect) =>
		Effect.suspend(() => {
			const files = nativeFiles()
			if (files === null) return Effect.fail(new CropFailedError({ reason: "Unsupported" }))
			return heldImage(
				files,
				(done) => files.cropSquare(image.id, rect.x, rect.y, rect.size, AVATAR_SIZE, done),
				(error) => new CropFailedError({ reason: error === "load" ? "LoadFailed" : "EncodeFailed" }),
			).pipe(
				Effect.flatMap((cropped) =>
					cropped === null
						? Effect.fail(new CropFailedError({ reason: "EncodeFailed" }))
						: Effect.succeed(cropped),
				),
				Effect.map((cropped) => {
					picked.delete(image.id)
					files.release(image.id)
					picked.set(cropped.handle, cropped)
					return pickedOf(cropped)
				}),
			)
		}),
	release: (image) =>
		Effect.suspend(() => {
			picked.delete(image.id)
			return releaseNative(image.id)
		}),
})

// The emoji page's files, by preview URL (the held file's `file://` URL), until released.
const emojis = new Map<string, NativeImage>()

/** The picked file checked as the web checks it; one that fails is let go and fails the pick. */
const holdEmoji = (image: NativeImage | null): Effect.Effect<HeldFile | null, EmojiFileError> =>
	Effect.suspend(() => {
		if (image === null) return Effect.succeed(null)
		const problem = validateUploadFile("emoji", image)
		if (problem !== null)
			return Effect.andThen(
				releaseNative(image.handle),
				Effect.fail(new EmojiFileError({ reason: problem })),
			)
		emojis.set(image.url, image)
		return Effect.succeed({ previewUrl: image.url, fileName: image.name })
	})

/**
 * Custom emojis: Photos or Files picks (PNG, GIF or WebP, the web's `EMOJI_ACCEPT`; a photo of
 * another type becomes a small PNG); the phone has no drop zone, so nothing is ever dropped. An
 * image that would not read fails the pick as an invalid type.
 */
export const emojiFilesLayer: Layer.Layer<EmojiFiles, never, HazelApiClient> = Layer.effect(
	EmojiFiles,
	Effect.map(Effect.service(HazelApiClient), (api) =>
		EmojiFiles.of({
			pick: pickNative("emoji").pipe(
				Effect.catchTag("ImageUnreadableError", () =>
					Effect.fail(new EmojiFileError({ reason: "InvalidType" })),
				),
				Effect.flatMap(holdEmoji),
			),
			dropped: Effect.succeed(null),
			upload: (previewUrl: string, organizationId: OrganizationId) =>
				Effect.suspend(() => {
					const image = emojis.get(previewUrl)
					if (image === undefined)
						return Effect.fail(new EmojiFileError({ reason: "StorageCancelled" }))
					return store(api, { _tag: "CustomEmoji", organizationId }, image).pipe(
						Effect.mapError((error) => new EmojiFileError({ reason: error.failure })),
					)
				}),
			release: (previewUrl) =>
				Effect.suspend(() => {
					const image = emojis.get(previewUrl)
					emojis.delete(previewUrl)
					return image === undefined ? Effect.void : releaseNative(image.handle)
				}),
		}),
	),
)
