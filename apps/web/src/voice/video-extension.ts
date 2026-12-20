/**
 * A call's picture in a tile (`ts:callTile`'s `media` slot): one camera or one shared screen,
 * played from the page's keep of live tracks (`media.ts`) by the id the call's people carry. A
 * web-only extension: the picture is a WebRTC track of this browser, not data a view can hold.
 *
 * `cover` fills the tile and crops the picture to it (a camera in a grid); `contain` shows all of
 * it (a screen, always; a camera shown large). A user's own camera is `mirrored`, as a mirror is.
 * Never the sound: a call's audio plays through elements of the session's own.
 */
import { hazelAppStyles } from "@hazel/ui/style/index"
import { webExtension } from "@hazel/ui/web/extensions"
import { applyWebStyle } from "@hazel/ui/web/style"
import { type VideoSource, videoOf, watchVideos } from "./media"

import { CallVideo } from "@hazel/shared-screens/voice/video"

type Props = typeof CallVideo.props.Type

export const callVideoExtension = webExtension(CallVideo, (container, initial) => {
	const video = container.ownerDocument.createElement("video")
	video.dataset.tsPart = "video"
	applyWebStyle(video, hazelAppStyles.callVideo)
	video.autoplay = true
	video.playsInline = true
	// The call's sound is the session's; a picture's element is silent, so it may always autoplay.
	video.muted = true
	video.disablePictureInPicture = true
	container.append(video)

	// The source itself, not only its id: a picture that stopped (a share ended) is out of the keep
	// before this tile hears of it, and it must still be let go of this element.
	let playing: { readonly id: string; readonly source: VideoSource } | null = null
	const stop = () => {
		playing?.source.detach(video)
		playing = null
	}
	const play = (id: string) => {
		if (playing?.id === id) return
		stop()
		const source = videoOf(id)
		if (source === undefined) return
		source.attach(video)
		playing = { id, source }
	}
	let props = initial
	const draw = (next: Props) => {
		props = next
		video.style.objectFit = next.fit
		video.style.transform = next.mirrored ? "scaleX(-1)" : ""
		video.setAttribute("aria-label", next.label)
		play(next.track)
	}
	// A tile drawn a moment before its picture was kept starts when it is.
	const unwatch = watchVideos((id) => {
		if (id === props.track) play(id)
	})
	draw(initial)
	return {
		update: draw,
		dispose: () => {
			unwatch()
			stop()
			video.remove()
		},
	}
})
