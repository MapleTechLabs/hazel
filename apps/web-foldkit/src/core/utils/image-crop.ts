import type { CropRect } from "@hazel/shared-screens/my-settings/pages/profile/crop"
import { Effect, Schema } from "effect"

/**
 * Image cropping on the browser's canvas (the crop's geometry is shared: `my-settings/pages/profile/crop.ts`).
 */

/** The image would not load, or the canvas could not crop it (no 2D context, or it would not encode). */
export class CropError extends Schema.TaggedError<CropError, { readonly brand: unique symbol }>()(
	"CropError",
	{
		reason: Schema.Literals(["LoadFailed", "NoCanvasContext", "EncodeFailed"]),
	},
) {}

/** Loads an image element from a (blob) URL. */
export const loadImage = (src: string): Effect.Effect<HTMLImageElement, CropError> =>
	Effect.callback<HTMLImageElement, CropError>((resume) => {
		const image = new Image()
		image.onload = () => resume(Effect.succeed(image))
		image.onerror = () => resume(Effect.fail(new CropError({ reason: "LoadFailed" })))
		image.src = src
	})

/**
 * Crops an image to the specified rectangle and outputs at target dimensions (WebP)
 */
export const cropImage = (
	image: HTMLImageElement,
	cropRect: CropRect,
	outputSize: number,
): Effect.Effect<Blob, CropError> =>
	Effect.suspend(() => {
		const canvas = document.createElement("canvas")
		canvas.width = outputSize
		canvas.height = outputSize

		const ctx = canvas.getContext("2d")
		if (!ctx) return Effect.fail(new CropError({ reason: "NoCanvasContext" }))

		// Draw the cropped portion scaled to output size
		ctx.drawImage(
			image,
			cropRect.x, // source x
			cropRect.y, // source y
			cropRect.size, // source width
			cropRect.size, // source height
			0, // dest x
			0, // dest y
			outputSize, // dest width
			outputSize, // dest height
		)

		return Effect.callback<Blob, CropError>((resume) => {
			canvas.toBlob(
				(blob) =>
					resume(
						blob ? Effect.succeed(blob) : Effect.fail(new CropError({ reason: "EncodeFailed" })),
					),
				"image/webp",
				0.9, // Quality
			)
		})
	})
