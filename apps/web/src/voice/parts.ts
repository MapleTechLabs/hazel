// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * What the call's surfaces draw alike (the sidebar's panel, a phone's bar, the call view): the
 * status and its signal glyph, the call's buttons, and the connection's numbers.
 */
import type { IconName, TabTint, TextTone } from "@hazel/ui/vocabulary/options"
import type { Hazel } from "@hazel/ui/vocabulary/index"
import { detectPlatform } from "@hazel/shared-screens/lib/keybindings/key-combo"
import { Match } from "effect"
import { isLiveKitCloud, type VoiceQuality, type VoiceStats } from "./protocol"
import {
	bitrateLabel,
	codecLabel,
	jitterRating,
	lossRating,
	millisecondsLabel,
	NO_VALUE,
	overallRating,
	percentLabel,
	type Rating,
	ratingLabel,
	routeLabel,
	routeNote,
	rttRating,
	worseOf,
} from "./stats"
import { talkKeyLabel } from "./talk-key"
import type { AudioSetting, Call, VoiceCallShared } from "./VoiceCall"
import { VoiceDevicePicker } from "./VoiceDevicePicker"

/** The call's state in a word or two; `Sound is off` while the browser holds the call's sound back. */
export const statusLabel = (call: Pick<Call, "phase" | "isAudioBlocked">): string =>
	Match.value(call.phase).pipe(
		Match.when("Joining", () => "Connecting…"),
		Match.when("Reconnecting", () => "Reconnecting…"),
		Match.when("Connected", () => (call.isAudioBlocked ? "Sound is off" : "Connected")),
		Match.exhaustive,
	)

/**
 * How to get a call's held-back sound, where the status has a second line: any press or key starts
 * it (`engine.ts`), so it asks for no particular button. Null while the call plays.
 */
export const soundHint = (call: Pick<Call, "phase" | "isAudioBlocked">): string | null =>
	call.phase === "Connected" && call.isAudioBlocked ? "Click anywhere to hear the call" : null

interface Signal {
	readonly name: IconName
	readonly tint: TabTint
	/** What the glyph says, for a reader that cannot see its bars or colour. */
	readonly label: string
}

const qualitySignal = (quality: VoiceQuality): Signal =>
	Match.value(quality).pipe(
		Match.when("excellent", () => ({ name: "signal", tint: "green", label: "Excellent" }) as const),
		Match.when("good", () => ({ name: "signal-medium", tint: "green", label: "Good" }) as const),
		Match.when("poor", () => ({ name: "signal-low", tint: "orange", label: "Poor" }) as const),
		Match.when("lost", () => ({ name: "signal-low", tint: "red", label: "Lost" }) as const),
		// Connected, and LiveKit has not rated the connection yet.
		Match.when("unknown", () => ({ name: "signal", tint: "gray", label: "Not rated yet" }) as const),
		Match.exhaustive,
	)

/** The signal bars for the call's phase, tinted by how LiveKit rates the connection. */
export const signalOf = (call: Pick<Call, "phase" | "quality">): Signal =>
	Match.value(call.phase).pipe(
		Match.when("Joining", () => ({ name: "signal-low", tint: "muted", label: "Connecting" }) as const),
		Match.when(
			"Reconnecting",
			() => ({ name: "signal-low", tint: "orange", label: "Reconnecting" }) as const,
		),
		Match.when("Connected", () => qualitySignal(call.quality)),
		Match.exhaustive,
	)

/** A peer's volume as the slider says it: `120%`. */
export const volumePercent = (volume: number) => Math.round(volume * 100)

/**
 * A push-to-talk mic, as the call's surfaces say it: null in voice activity, and while the mic is
 * off (muted is muted, whatever the key does). `label` is the state in a few words: the key to hold,
 * or that it is held.
 */
export interface Talk {
	readonly isTalking: boolean
	readonly label: string
}

export const talkOf = (
	voice: Pick<VoiceCallShared, "inputMode" | "isTalking" | "talkKey" | "isMuted" | "isDeafened">,
): Talk | null =>
	voice.inputMode !== "pushToTalk" || voice.isMuted || voice.isDeafened
		? null
		: {
				isTalking: voice.isTalking,
				label: voice.isTalking
					? "Talking"
					: `Hold ${talkKeyLabel(voice.talkKey, detectPlatform())} to talk`,
			}

/** What the call's buttons report; each surface maps them to its own Messages. */
export interface CallActions<Msg> {
	readonly mute: Msg
	readonly deafen: Msg
	readonly leave: Msg
}

interface CallButtonsInput<Msg> {
	readonly call: Call
	readonly isMuted: boolean
	readonly isDeafened: boolean
	/** `small` beside a pointer; `regular` is 44pt on the compact size class, for a thumb. */
	readonly size: "small" | "regular"
	readonly on: CallActions<Msg>
	/** The mic takes the focus when the dialog these buttons are in opens. */
	readonly autoFocus?: boolean
	/** Push to talk (`talkOf`): the mic's glyph is closed until the key is held. */
	readonly talk?: Talk | null
}

/**
 * The mic and deafen toggles. Pressed means off, as their glyphs and names say, and off is drawn as
 * a loss (danger ink on its tint), so a muted mic is seen without reading the glyph. A push-to-talk
 * mic that waits for its key has the closed glyph without the loss: it is not muted, and the button
 * still mutes it.
 */
export const toggleButtons = <Msg>(
	h: Hazel.H<Msg>,
	{ call, isMuted, isDeafened, size, on, autoFocus, talk }: CallButtonsInput<Msg>,
) => {
	const isConnected = call.phase === "Connected"
	// Deafened, the mic is off too: its button shows that, and pressing it brings both back.
	const isMicOff = isMuted || isDeafened
	const isClosed = isMicOff || (talk != null && !talk.isTalking)
	return [
		h.button
			.key("mute")
			.label(isMicOff ? "Unmute" : "Mute")
			.icon(isClosed ? "microphone-off" : "microphone")
			.iconOnly()
			.toggle()
			.selected(isMicOff)
			.destructive(isMicOff)
			.autoFocus(autoFocus === true)
			.disabled(!isConnected)
			.variant("ghost")
			.size(size)
			.on("press", on.mute),
		h.button
			.key("deafen")
			.label(isDeafened ? "Undeafen" : "Deafen")
			.icon(isDeafened ? "headphones-off" : "headphones")
			.iconOnly()
			.toggle()
			.selected(isDeafened)
			.destructive(isDeafened)
			.disabled(!isConnected)
			.variant("ghost")
			.size(size)
			.on("press", on.deafen),
	]
}

/**
 * Hanging up. `quiet` beside the other small buttons of the sidebar's panel and a phone's bar, where
 * a red block would shout all call long: the glyph alone is red. `loud` in the call view, where it
 * is the row's way out.
 */
export const leaveButton = <Msg>(
	h: Hazel.H<Msg>,
	{ size, on }: CallButtonsInput<Msg>,
	weight: "quiet" | "loud" = "loud",
) =>
	h.button
		.key("leave")
		.label("Leave call")
		.icon("phone-down")
		.iconOnly()
		.destructive(weight === "quiet")
		.variant(weight === "loud" ? "danger" : "ghost")
		.size(size)
		.on("press", on.leave)

interface DevicesPopoverInput<Msg> {
	readonly isOpen: boolean
	/** The call's settings, as its readers have them. */
	readonly voice: VoiceCallShared
	readonly size: "small" | "regular"
	readonly onPress: Msg
	readonly onDismiss: Msg
	readonly onChange: (setting: AudioSetting) => Msg
}

/** The gear and, under it while open, the call's audio settings (`VoiceDevicePicker.ts`). */
export const devicesPopover = <Msg>(h: Hazel.H<Msg>, input: DevicesPopoverInput<Msg>) =>
	h.popover
		.key("devices")
		.open(input.isOpen)
		// One width: its hints change with each choice, and the panel must not move under the pointer.
		.width("regular")
		.anchor(
			h.button
				.key("devices")
				.label("Call settings")
				.icon("gear")
				.iconOnly()
				.selected(input.isOpen)
				.variant("ghost")
				.size(input.size)
				.on("press", input.onPress),
		)
		.on("dismiss", input.onDismiss)
		.children(
			// Mounted only while open: it lists the devices and meters the mic while it is.
			input.isOpen
				? VoiceDevicePicker(h, {
						key: "picker",
						props: {
							inputId: input.voice.inputId,
							outputId: input.voice.outputId,
							cameraId: input.voice.cameraId,
							noise: input.voice.noise,
							noiseFallback: input.voice.noiseFallback,
							// Not before the call has its server: Krisp is offered once it is known.
							isCloud: isLiveKitCloud(input.voice.call?.credentials?.url ?? ""),
							inputMode: input.voice.inputMode,
							sensitivity: input.voice.sensitivity,
							talkKey: input.voice.talkKey,
							isTalking: input.voice.isTalking,
						},
						onEmit: {
							PickedInput: ({ deviceId }) => input.onChange({ _tag: "Input", deviceId }),
							PickedOutput: ({ deviceId }) => input.onChange({ _tag: "Output", deviceId }),
							PickedCamera: ({ deviceId }) => input.onChange({ _tag: "Camera", deviceId }),
							PickedNoise: ({ mode }) => input.onChange({ _tag: "Noise", mode }),
							PickedInputMode: ({ mode }) => input.onChange({ _tag: "InputMode", mode }),
							ChangedSensitivity: ({ sensitivity }) =>
								input.onChange({ _tag: "Sensitivity", sensitivity }),
							PickedTalkKey: ({ code }) => input.onChange({ _tag: "TalkKey", code }),
							Closed: () => input.onDismiss,
						},
					})
				: null,
		)

// THE CONNECTION

const ratingTone = (rating: Rating | null): TextTone =>
	rating === null
		? "muted"
		: Match.value(rating).pipe(
				Match.when("good", () => "success" as const),
				Match.when("okay", () => "warning" as const),
				Match.when("poor", () => "danger" as const),
				Match.exhaustive,
			)

/** A number's ink: the default while it is fine or unknown, the rating's once it is not. */
const valueTone = (rating: Rating | null): TextTone =>
	rating === null || rating === "good" ? "default" : ratingTone(rating)

/**
 * The connection in one word, before its numbers: `Good`, `Okay` or `Poor` with a dot in its tone
 * (`stats.ts`). Before the first reading it says so.
 */
export const verdict = <Msg>(h: Hazel.H<Msg>, stats: VoiceStats | null) => {
	const rating = overallRating(stats)
	return rating === null
		? h.text.key("verdict").role("label").tone("muted").children("Measuring…")
		: h.text
				.key("verdict")
				.role("label")
				.strong()
				.dot()
				.tone(ratingTone(rating))
				.children(ratingLabel(rating))
}

const lossLabel = (stats: VoiceStats) =>
	`${percentLabel(stats.lossInPercent)} in · ${percentLabel(stats.lossOutPercent)} out`

const bitrateBothLabel = (stats: VoiceStats | null) =>
	stats === null || (stats.bitrateOutKbps === null && stats.bitrateInKbps === null)
		? NO_VALUE
		: `↑ ${bitrateLabel(stats.bitrateOutKbps)} · ↓ ${bitrateLabel(stats.bitrateInKbps)}`

/**
 * The connection's numbers, a row each; `stats` null is before the first reading. A number that is
 * not fine is in its rating's ink, so the row to look at stands out.
 */
export const statsRows = <Msg>(h: Hazel.H<Msg>, call: Pick<Call, "stats" | "phase" | "quality">) => {
	const stats = call.stats
	const row = (key: string, label: string, value: string, rating: Rating | null = null) =>
		h.property
			.key(key)
			.label(label)
			.style("justified")
			.children(h.text.role("label").numeric().tone(valueTone(rating)).children(value))
	const note = routeNote(stats?.route ?? null)
	return [
		row("rtt", "Round trip", millisecondsLabel(stats?.rttMs ?? null), rttRating(stats?.rttMs ?? null)),
		row(
			"jitter",
			"Jitter",
			millisecondsLabel(stats?.jitterMs ?? null),
			jitterRating(stats?.jitterMs ?? null),
		),
		row(
			"loss",
			"Packet loss",
			stats === null ? NO_VALUE : lossLabel(stats),
			worseOf(lossRating(stats?.lossInPercent ?? null), lossRating(stats?.lossOutPercent ?? null)),
		),
		row("bitrate", "Bitrate", bitrateBothLabel(stats)),
		row("codec", "Codec", codecLabel(stats?.codec ?? null)),
		row("route", "Route", routeLabel(stats?.route ?? null)),
		// LiveKit's own word on the connection, which tints the signal glyph.
		row("signal", "Signal", signalOf(call).label),
		note === null ? null : h.text.key("note").role("caption").tone("warning").children(note),
	]
}

/** The connection's main numbers in one line, after the verdict under the call view. */
export const statsLine = (stats: VoiceStats | null): string =>
	stats === null
		? ""
		: [
				`${millisecondsLabel(stats.rttMs)} round trip`,
				`${millisecondsLabel(stats.jitterMs)} jitter`,
				`${percentLabel(stats.lossInPercent)} loss`,
			].join(" · ")
