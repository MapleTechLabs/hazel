// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * What the call's surfaces draw alike (the sidebar's panel, a phone's bar, the call view): the
 * status and its signal glyph, the call's buttons, and the connection's numbers.
 */
import type { IconName, TabTint, TextTone } from "@hazel/ui/vocabulary/options"
import type { Hazel } from "@hazel/ui/vocabulary/index"
import { Match } from "effect"
import type { VoiceQuality, VoiceStats } from "./protocol"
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
import { type Call, otherProvider, PROVIDER_LABEL } from "./VoiceCall"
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

/**
 * Who carries the call and where it is: `LiveKit · general`. The provider leads, so a long channel
 * name gives way and the provider being compared is still read.
 */
export const whereLabel = (call: Pick<Call, "name" | "provider">): string =>
	`${PROVIDER_LABEL[call.provider]} · ${call.name}`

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
		// Connected, and the provider has not rated the connection yet.
		Match.when("unknown", () => ({ name: "signal", tint: "gray", label: "Not rated yet" }) as const),
		Match.exhaustive,
	)

/** The signal bars for the call's phase, tinted by how the provider rates the connection. */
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

/** What the call's buttons report; each surface maps them to its own Messages. */
export interface CallActions<Msg> {
	readonly mute: Msg
	readonly deafen: Msg
	readonly leave: Msg
	readonly switchProvider: Msg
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
}

/**
 * The mic and deafen toggles. Pressed means off, as their glyphs and names say, and off is drawn as
 * a loss (danger ink on its tint), so a muted mic is seen without reading the glyph.
 */
export const toggleButtons = <Msg>(
	h: Hazel.H<Msg>,
	{ call, isMuted, isDeafened, size, on, autoFocus }: CallButtonsInput<Msg>,
) => {
	const isConnected = call.phase === "Connected"
	// Deafened, the mic is off too: its button shows that, and pressing it brings both back.
	const isMicOff = isMuted || isDeafened
	return [
		h.button
			.key("mute")
			.label(isMicOff ? "Unmute" : "Mute")
			.icon(isMicOff ? "microphone-off" : "microphone")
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

export const switchLabel = (call: Pick<Call, "provider">) =>
	`Switch to ${PROVIDER_LABEL[otherProvider(call.provider)]}`

export const switchButton = <Msg>(h: Hazel.H<Msg>, { call, size, on }: CallButtonsInput<Msg>) =>
	h.button
		.key("switch")
		.label(switchLabel(call))
		.icon("swap")
		.iconOnly()
		.variant("ghost")
		.size(size)
		.on("press", on.switchProvider)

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
	readonly inputId: string | null
	readonly outputId: string | null
	readonly size: "small" | "regular"
	readonly onPress: Msg
	readonly onDismiss: Msg
	readonly onPickInput: (deviceId: string | null) => Msg
	readonly onPickOutput: (deviceId: string | null) => Msg
}

/** The gear and, under it while open, the microphone, its level and the speaker. */
export const devicesPopover = <Msg>(h: Hazel.H<Msg>, input: DevicesPopoverInput<Msg>) =>
	h.popover
		.key("devices")
		.open(input.isOpen)
		.anchor(
			h.button
				.key("devices")
				.label("Audio settings")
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
						props: { inputId: input.inputId, outputId: input.outputId },
						onEmit: {
							PickedInput: ({ deviceId }) => input.onPickInput(deviceId),
							PickedOutput: ({ deviceId }) => input.onPickOutput(deviceId),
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
 * The connection in one word, before its numbers: `Good`, `Okay` or `Poor` with a dot in its tone,
 * rated the same way on both providers (`stats.ts`). Before the first reading it says so.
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
export const statsRows = <Msg>(
	h: Hazel.H<Msg>,
	call: Pick<Call, "stats" | "phase" | "quality" | "provider">,
) => {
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
		// The provider's own word on the connection, which tints the signal glyph.
		row("rated", `${PROVIDER_LABEL[call.provider]} rates it`, signalOf(call).label),
		note === null ? null : h.text.key("note").role("caption").tone("warning").children(note),
	]
}

/** The numbers that tell two providers apart at a glance, after the verdict under the call view. */
export const statsLine = (stats: VoiceStats | null): string =>
	stats === null
		? ""
		: [
				`${millisecondsLabel(stats.rttMs)} round trip`,
				`${millisecondsLabel(stats.jitterMs)} jitter`,
				`${percentLabel(stats.lossInPercent)} loss`,
			].join(" · ")
