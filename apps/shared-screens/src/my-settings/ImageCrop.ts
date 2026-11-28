// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * `ImageCrop` (today's `my-settings/profile/crop.ts`, `AvatarCropModal`'s crop area): a web-only
 * extension that shows a picked image with a square over it, moved by dragging it and resized from
 * its corners. The page holds the square (image pixels); the extension reports it when a drag ends
 * (`change`). Elsewhere it falls back to the image alone, cropped to the largest centred square.
 */
import { extension, type H } from "@hazel/ui/vocabulary/Hazel"
import { Schema } from "effect"
import { CropRect } from "./pages/profile/crop"

export const ImageCropExtension = extension({
	name: "ImageCrop",
	props: Schema.Struct({
		/** The image, as the platform's cropper opened it. */
		src: Schema.String,
		width: Schema.Finite,
		height: Schema.Finite,
		crop: CropRect,
	}),
	events: { change: Schema.Struct({ crop: CropRect }) },
	platforms: ["web"],
})

export interface ImageCropOptions<Msg> {
	readonly src: string
	readonly width: number
	readonly height: number
	readonly crop: CropRect
	readonly onChange: (crop: CropRect) => Msg
}

export const ImageCrop = <Msg>(h: H<Msg>, options: ImageCropOptions<Msg>) =>
	h
		.extension(ImageCropExtension, {
			src: options.src,
			width: options.width,
			height: options.height,
			crop: options.crop,
		})
		.on("change", ({ crop }) => options.onChange(crop))
		.fallback(h.image.src(options.src).alt("Crop preview"))
