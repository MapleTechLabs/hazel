// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The browser's `ImageUploads` for the settings pages: the file input picks, the page keeps only a
 * handle, and the upload is today's presign and PUT (`page/settings/upload.ts`). The avatar cropper
 * (my settings' profile) works on the same handles.
 */
import { pickWithInput } from "@hazel/client-data/web"
import { reasonOf } from "@hazel/shared-screens/modals/feedback"
import { AvatarCropper, CropFailedError } from "@hazel/shared-screens/my-settings/platform"
import { cropImage, loadImage } from "~/utils/image-crop"
import {
	ImageUploads,
	type PickedImage,
	UploadFailedError,
	type UploadTarget,
} from "@hazel/shared-screens/settings/shared/upload"
import { Cause, Effect, Layer, Match, Option } from "effect"
import { UploadTarget as FoldkitTarget, uploadFile } from "../page/settings/upload"
import { HazelApiClient, HazelApiClientLive } from "../rpc"

const toFoldkit = (target: UploadTarget): FoldkitTarget =>
	Match.value(target).pipe(
		Match.tagsExhaustive({
			UserAvatar: () => FoldkitTarget.UserAvatar(),
			BotAvatar: ({ botId }) => FoldkitTarget.BotAvatar({ botId }),
			OrganizationAvatar: ({ organizationId }) => FoldkitTarget.OrganizationAvatar({ organizationId }),
			CustomEmoji: ({ organizationId }) => FoldkitTarget.CustomEmoji({ organizationId }),
		}),
	)

// The picked files, by the handle the page holds; an upload takes its file, a crop replaces it.
const held = new Map<string, File>()

const hold = (file: File): Effect.Effect<PickedImage> =>
	Effect.sync(() => {
		const id = `image-${crypto.randomUUID()}`
		held.set(id, file)
		return { id, name: file.name, type: file.type, size: file.size }
	})

/** The cropped avatar's side (`useProfilePictureUpload`). */
const AVATAR_SIZE = 512

/**
 * The browser's `AvatarCropper`: the picked file as an object URL, cropped on a canvas to a WebP
 * square that is held like a picked file, so `ImageUploads.upload` stores it.
 */
export const avatarCropperLayer = Layer.succeed(AvatarCropper, {
	open: (image) =>
		Effect.suspend(() => {
			const file = held.get(image.id)
			if (file === undefined) return Effect.fail(new CropFailedError({ reason: "LoadFailed" }))
			const src = URL.createObjectURL(file)
			return loadImage(src).pipe(
				Effect.map((loaded) => ({ src, width: loaded.naturalWidth, height: loaded.naturalHeight })),
				Effect.tapError(() => Effect.sync(() => URL.revokeObjectURL(src))),
				Effect.mapError((error) => new CropFailedError({ reason: error.reason })),
			)
		}),
	crop: (image, source, rect) =>
		loadImage(source.src).pipe(
			Effect.flatMap((loaded) => cropImage(loaded, rect, AVATAR_SIZE)),
			Effect.tap(() => Effect.sync(() => held.delete(image.id))),
			Effect.flatMap((blob) => hold(new File([blob], "avatar.webp", { type: "image/webp" }))),
			Effect.mapError((error) => new CropFailedError({ reason: error.reason })),
		),
	release: (image, source) =>
		Effect.sync(() => {
			held.delete(image.id)
			URL.revokeObjectURL(source.src)
		}),
})

export const imageUploadsLayer = Layer.effect(
	ImageUploads,
	Effect.gen(function* () {
		const api = yield* HazelApiClient
		return ImageUploads.of({
			pick: () =>
				Effect.flatMap(pickWithInput("media", false), (files) => {
					const file = files[0]
					return file === undefined ? Effect.succeed(null) : hold(file)
				}),
			upload: (target, image) =>
				Effect.suspend(() => {
					const file = held.get(image.id)
					held.delete(image.id)
					if (file === undefined)
						return Effect.fail(new UploadFailedError({ failure: "StorageCancelled" }))
					return uploadFile(toFoldkit(target), file).pipe(
						Effect.provideService(HazelApiClient, api),
						Effect.catchTag("UploadFailedError", (error) =>
							Effect.fail(new UploadFailedError({ failure: error.problem })),
						),
						// BOUNDARY: the presign's transport, auth and rate-limit failures read as their common reason.
						Effect.catchCause((cause) =>
							Effect.fail(
								Option.match(Cause.findErrorOption(cause), {
									onNone: () => new UploadFailedError({ failure: "Unexpected" }),
									onSome: (error) =>
										error instanceof UploadFailedError
											? error
											: new UploadFailedError({ failure: reasonOf(error) }),
								}),
							),
						),
					)
				}),
		})
	}),
).pipe(Layer.provide(HazelApiClientLive))
