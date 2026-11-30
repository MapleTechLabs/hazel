/**
 * The pictures of a call that play in this page: each camera and shared screen, kept under the id
 * the call's people carry (`VoicePeer.cameraTrack`, `screenTrack`). The call's state is plain data
 * (`protocol.ts`), and a live track is not: the session (`engine.ts`) keeps each one here while it
 * plays, and a tile's video (`video-extension.ts`) finds it by its id.
 *
 * A source is asked to play in an element, not handed over as a `MediaStreamTrack`: LiveKit only
 * sends the picture, and picks its resolution, for the elements it attached itself (adaptive stream).
 */

export interface VideoSource {
	/** Play in `element`. */
	readonly attach: (element: HTMLVideoElement) => void
	/** Stop playing in `element`; the element is the caller's to remove. */
	readonly detach: (element: HTMLVideoElement) => void
}

const sources = new Map<string, VideoSource>()
const watchers = new Set<(id: string) => void>()
let kept = 0

/** `source`, kept under the `id` it is given until `release` (the track ended, or the call did). */
export const keepVideo = (source: VideoSource): { readonly id: string; readonly release: () => void } => {
	kept += 1
	const id = `video-${kept}`
	sources.set(id, source)
	for (const watcher of watchers) watcher(id)
	return { id, release: () => void sources.delete(id) }
}

export const videoOf = (id: string): VideoSource | undefined => sources.get(id)

/**
 * `listener` hears each id as its source arrives, until the returned stop is called: a tile drawn a
 * moment before its picture was kept starts playing when it is.
 */
export const watchVideos = (listener: (id: string) => void): (() => void) => {
	watchers.add(listener)
	return () => void watchers.delete(listener)
}

/** A plain stream as a source (a test's or a fixture's canvas). */
export const streamSource = (stream: MediaStream): VideoSource => ({
	attach: (element) => {
		element.srcObject = stream
	},
	detach: (element) => {
		if (element.srcObject === stream) element.srcObject = null
	},
})
