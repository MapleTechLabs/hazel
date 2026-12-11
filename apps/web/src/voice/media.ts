/**
 * The pictures of a call that play in this page: each camera and shared screen, kept under the id
 * the call's people carry (`VoicePeer.cameraTrack`, `screenTrack`). The call's state is plain data
 * (`protocol.ts`), and a live track is not: the session (`livekit/room.ts`) keeps each one here while it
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

/**
 * `source`, kept under an id of its own (or `id`, a test's) until `release` (the track ended, or the
 * call did).
 */
export const keepVideo = (
	source: VideoSource,
	id = `video-${crypto.randomUUID()}`,
): { readonly id: string; readonly release: () => void } => {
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

/**
 * A session's own video tracks in the keep above: each kept under one id while it plays. `drop`
 * lets a track go that may play again (a local track republished after a reconnect); `end` lets go
 * of one for good, and it is then never kept again. That matters because an SDK can say a track
 * is over while its publication still names it (LiveKit's `TrackUnsubscribed`): asked for its id
 * in that moment, an ended track has none, and nothing of it is kept a second time.
 */
export const makeVideoKeep = <Track extends object>(sourceOf: (track: Track) => VideoSource) => {
	const kept = new Map<Track, { readonly id: string; readonly release: () => void }>()
	const ended = new WeakSet<Track>()
	const drop = (track: Track) => {
		kept.get(track)?.release()
		kept.delete(track)
	}
	return {
		/** The id `track` plays under, keeping it if it is not kept yet; null once it has ended. */
		idOf: (track: Track): string | null => {
			if (ended.has(track)) return null
			const known = kept.get(track)
			if (known !== undefined) return known.id
			const next = keepVideo(sourceOf(track))
			kept.set(track, next)
			return next.id
		},
		drop,
		end: (track: Track) => {
			ended.add(track)
			drop(track)
		},
		/** The session is over: everything it kept goes. */
		clear: () => {
			for (const each of kept.values()) each.release()
			kept.clear()
		},
	}
}
