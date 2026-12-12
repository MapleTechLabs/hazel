/**
 * What the voice call says when something goes wrong (`VoiceCall.ts`): a toast's title and words.
 */
import { Match } from "effect"
import type { JoinFailure } from "./call-state"
import type { JoinFailureReason } from "./media"
import type { InputMode, MediaFailure, NoiseFilterName, VoiceMedia } from "./protocol"

/** Why a join failed on this device (`CallJoinError`), as the toast says it. */
export const joinFailureOf = (reason: JoinFailureReason): JoinFailure =>
	Match.value(reason).pipe(
		Match.when("micBlocked", () => "MicBlocked" as const),
		Match.when("micMissing", () => "MicMissing" as const),
		Match.whenOr("timedOut", "failed", () => "Media" as const),
		Match.exhaustive,
	)

export const failureToast = (reason: JoinFailure, detail: string) =>
	Match.value(reason).pipe(
		Match.when("NotConfigured", () => ({
			title: "Voice calls aren't set up here",
			description: "This server has no LiveKit keys.",
		})),
		Match.when("Unauthorized", () => ({
			title: "Couldn't join the call",
			description: "You don't have access to this channel.",
		})),
		// A refused or missing mic gets its own words and what to do; anything else is shown as it came.
		Match.when("MicBlocked", () => ({
			title: "Microphone access is blocked",
			description: "Allow the microphone in your browser or device settings, then join again.",
		})),
		Match.when("MicMissing", () => ({
			title: "No microphone found",
			description: "Connect one, then join again.",
		})),
		Match.when("Media", () => ({
			title: "Couldn't join the call",
			description: detail || "Check your connection, then try again.",
		})),
		Match.when("Server", () => ({
			title: "Couldn't join the call",
			description: detail || "Try again in a moment.",
		})),
		Match.exhaustive,
	)

/** Why the mic switch failed, for its toast. */
export const controlToast = (control: "mute" | "unmute") =>
	Match.value(control).pipe(
		Match.when("mute", () => ({
			title: "Couldn't mute",
			description: "Your microphone is still on. Try again, or leave the call.",
		})),
		Match.when("unmute", () => ({
			title: "Couldn't unmute",
			description: "Check that this site may use your microphone.",
		})),
		Match.exhaustive,
	)

/** A noise filter would not load or start: said once, calmly, with what runs in its place. */
export const noiseToast = (filter: NoiseFilterName) => ({
	title: Match.value(filter).pipe(
		Match.when("hazel", () => "Noise suppression couldn't start"),
		Match.when("krisp", () => "Krisp noise suppression couldn't start"),
		Match.exhaustive,
	),
	description: "Your browser's standard noise suppression is on instead.",
})

/** A camera or a screen share that did not start: what happened, and what to do about it. */
export const mediaFailedToast = (media: VoiceMedia, reason: MediaFailure) =>
	Match.value(media).pipe(
		Match.when("camera", () =>
			Match.value(reason).pipe(
				Match.when("denied", () => ({
					title: "Camera access is blocked",
					description: "Allow the camera in your browser or device settings, then try again.",
				})),
				Match.when("missing", () => ({
					title: "No camera found",
					description: "Connect one, then try again.",
				})),
				Match.when("failed", () => ({
					title: "Couldn't turn the camera on",
					description: "Another app may be using it. Close it, then try again.",
				})),
				Match.exhaustive,
			),
		),
		Match.when("screen", () =>
			Match.value(reason).pipe(
				// Refused before any picker: the system's own permission, not this site's.
				Match.when("denied", () => ({
					title: "Screen sharing is blocked",
					description:
						"Allow your browser to record the screen in your system's privacy settings, then try again.",
				})),
				Match.whenOr("missing", "failed", () => ({
					title: "Couldn't share your screen",
					description: "Try again, or pick another window.",
				})),
				Match.exhaustive,
			),
		),
		Match.exhaustive,
	)

/** The gate would not run, by the mode it was for. */
export const inputToast = (mode: InputMode) =>
	Match.value(mode).pipe(
		Match.when("pushToTalk", () => ({
			title: "Push to talk couldn't start",
			description: "Your microphone is muted. Switch to voice activity to talk.",
		})),
		Match.when("voice", () => ({
			title: "Input sensitivity couldn't start",
			description: "Your microphone sends everything, as with automatic sensitivity.",
		})),
		Match.exhaustive,
	)
