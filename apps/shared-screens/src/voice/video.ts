/**
 * A call's picture in a tile (`ts:callTile`'s `media` slot): one camera or one shared screen, by the
 * id the call's people carry (`VoicePeer.cameraTrack`, `screenTrack`). Each host draws it from its
 * own live tracks: the web's `video-extension.ts`, the iOS app's `Hazel/Voice/CallVideo.swift`. The
 * picture is a track of the device, not data a view can hold.
 *
 * `cover` fills the tile and crops the picture to it (a camera in a grid); `contain` shows all of
 * it (a screen, always; a camera shown large). A user's own camera is `mirrored`, as a mirror is.
 */
import { extension } from "@hazel/ui/vocabulary/Tessera"
import { Schema } from "effect"

export const CallVideoFit = Schema.Literals(["cover", "contain"])
export type CallVideoFit = typeof CallVideoFit.Type

export const CallVideo = extension({
	name: "CallVideo",
	props: Schema.Struct({
		/** The picture's id (`VoicePeer.cameraTrack`, `screenTrack`). */
		track: Schema.String,
		fit: CallVideoFit,
		mirrored: Schema.Boolean,
		/** What the picture is, for a screen reader: "Ada's camera". */
		label: Schema.String,
	}),
	platforms: ["web", "ios"],
})
