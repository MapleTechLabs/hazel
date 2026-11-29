/**
 * The avatar crop's geometry (today's `my-settings/profile/crop.ts` and `utils/image-crop.ts`): a
 * square in image pixels, the largest centred one to start, moved or resized from a corner and kept
 * inside the image. The page holds the square; the web's `ImageCrop` drags it.
 */
import { Schema } from "effect"

export const CropRect = Schema.Struct({ x: Schema.Finite, y: Schema.Finite, size: Schema.Finite })
export type CropRect = typeof CropRect.Type

export type DragMode = "move" | "resize-nw" | "resize-ne" | "resize-sw" | "resize-se"

export interface Drag {
	readonly mode: DragMode
	readonly startX: number
	readonly startY: number
	readonly startCrop: CropRect
}

export interface CropImage {
	readonly width: number
	readonly height: number
}

const MAX_DISPLAY_SIZE = 400
const MIN_SIZE = 50

/** The largest centred square. */
export const calculateInitialCrop = (imageWidth: number, imageHeight: number): CropRect => {
	const size = Math.min(imageWidth, imageHeight)
	return {
		x: Math.floor((imageWidth - size) / 2),
		y: Math.floor((imageHeight - size) / 2),
		size,
	}
}

/** Keeps the square within the image, at least 50px and at most the image's shorter side. */
const clampCropRect = (rect: CropRect, imageWidth: number, imageHeight: number): CropRect => {
	const size = Math.max(MIN_SIZE, Math.min(rect.size, Math.min(imageWidth, imageHeight)))
	return {
		x: Math.max(0, Math.min(rect.x, imageWidth - size)),
		y: Math.max(0, Math.min(rect.y, imageHeight - size)),
		size,
	}
}

/** Fits the image into the 400px box, keeping its aspect ratio. */
export const displaySizeOf = (image: CropImage) => {
	const aspectRatio = image.width / image.height
	const width =
		aspectRatio >= 1
			? Math.min(image.width, MAX_DISPLAY_SIZE)
			: Math.min(image.height, MAX_DISPLAY_SIZE) * aspectRatio
	const height = aspectRatio >= 1 ? width / aspectRatio : Math.min(image.height, MAX_DISPLAY_SIZE)
	return { width, height, scale: width / image.width }
}

const isGrowing = (mode: DragMode, deltaX: number, deltaY: number) => {
	if (mode === "resize-nw") return deltaX < 0 || deltaY < 0
	if (mode === "resize-ne") return deltaX > 0 || deltaY < 0
	if (mode === "resize-sw") return deltaX < 0 || deltaY > 0
	return deltaX > 0 || deltaY > 0
}

/** Moves or resizes (square, anchored at the opposite corner) by the pointer's travel, then clamps. */
export const dragTo = (image: CropImage, drag: Drag, clientX: number, clientY: number): CropRect => {
	const { scale } = displaySizeOf(image)
	const deltaX = (clientX - drag.startX) / scale
	const deltaY = (clientY - drag.startY) / scale
	const start = drag.startCrop
	if (drag.mode === "move")
		return clampCropRect(
			{ x: start.x + deltaX, y: start.y + deltaY, size: start.size },
			image.width,
			image.height,
		)
	const sizeDelta = Math.max(Math.abs(deltaX), Math.abs(deltaY))
	const size = isGrowing(drag.mode, deltaX, deltaY) ? start.size + sizeDelta : start.size - sizeDelta
	const isLeft = drag.mode === "resize-nw" || drag.mode === "resize-sw"
	const isTop = drag.mode === "resize-nw" || drag.mode === "resize-ne"
	return clampCropRect(
		{
			x: isLeft ? start.x + start.size - size : start.x,
			y: isTop ? start.y + start.size - size : start.y,
			size,
		},
		image.width,
		image.height,
	)
}
