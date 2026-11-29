// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * What the call's surfaces draw alike (the sidebar's panel, a phone's bar, the call view): the
 * status and its signal glyph, the call's buttons, and the connection's numbers.
 */
import type { IconName, TabTint } from "@hazel/ui/vocabulary/options"
import type { Hazel } from "@hazel/ui/vocabulary/index"
import { Match } from "effect"
import type { VoiceQuality, VoiceStats } from "./protocol"
import { bitrateLabel, codecLabel, millisecondsLabel, percentLabel, routeLabel, routeNote } from "./stats"
import { type Call, otherProvider, PROVIDER_LABEL } from "./VoiceCall"
import { VoiceDevicePicker } from "./VoiceDevicePicker"

/** The call's state in a few words; in a call whose sound the browser holds back, how to get it. */
export const statusLabel = (call: Pick<Call, "phase" | "isAudioBlocked">): string =>
	Match.value(call.phase).pipe(
		Match.when("Joining", () => "Connecting…"),
		Match.when("Reconnecting", () => "Reconnecting…"),
		// Any press or key starts it (`engine.ts`), this row included.
		Match.when("Connected", () => (call.isAudioBlocked ? "Click to enable audio" : "Voice connected")),
		Match.exhaustive,
	)

interface Signal {
	readonly name: IconName
	readonly tint: TabTint
	/** What the glyph says, for a reader that cannot see its bars or colour. */
	readonly label: string
}

const qualitySignal = (quality: VoiceQuality): Signal =>
	Match.value(quality).pipe(
		Match.when(
			"excellent",
			() => ({ name: "signal", tint: "green", label: "Excellent connection" }) as const,
		),
		Match.when(
			"good",
			() => ({ name: "signal-medium", tint: "green", label: "Good connection" }) as const,
		),
		Match.when("poor", () => ({ name: "signal-low", tint: "orange", label: "Poor connection" }) as const),
		Match.when("lost", () => ({ name: "signal-low", tint: "red", label: "Connection lost" }) as const),
		// Connected, and the provider has not rated the connection yet.
		Match.when("unknown", () => ({ name: "signal", tint: "gray", label: "Connected" }) as const),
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
}

/** The mic and deafen toggles: pressed means off, as their glyphs and names say. */
export const toggleButtons = <Msg>(
	h: Hazel.H<Msg>,
	{ call, isMuted, isDeafened, size, on }: CallButtonsInput<Msg>,
) => {
	const isConnected = call.phase === "Connected"
	// Deafened, the mic is off too: its button shows that, and pressing it brings both back.
	const isMicOff = isMuted || isDeafened
	return [
		h.button
			.key("mute")
			.label(isMicOff ? "Unmute microphone" : "Mute microphone")
			.icon(isMicOff ? "microphone-off" : "microphone")
			.iconOnly()
			.toggle()
			.selected(isMicOff)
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
			.disabled(!isConnected)
			.variant("ghost")
			.size(size)
			.on("press", on.deafen),
	]
}

export const switchButton = <Msg>(h: Hazel.H<Msg>, { call, size, on }: CallButtonsInput<Msg>) =>
	h.button
		.key("switch")
		.label(`Switch to ${PROVIDER_LABEL[otherProvider(call.provider)]}`)
		.icon("swap")
		.iconOnly()
		.variant("ghost")
		.size(size)
		.on("press", on.switchProvider)

/**
 * Hanging up. `quiet` beside the other small buttons of the sidebar's panel, where a red block would
 * shout all call long; `loud` where it is the row's one way out (a phone's bar, the call view).
 */
export const leaveButton = <Msg>(
	h: Hazel.H<Msg>,
	{ size, on }: CallButtonsInput<Msg>,
	weight: "quiet" | "loud" = "loud",
) =>
	h.button
		.key("leave")
		.label("Disconnect")
		.icon("phone-down")
		.iconOnly()
		.variant(weight === "loud" ? "danger" : "ghost")
		.size(size)
		.on("press", on.leave)

interface DevicesPopoverInput<Msg> {
	/** What its button is called; "Audio devices" unless the button also has to say a state. */
	readonly label?: string
	readonly isOpen: boolean
	readonly inputId: string | null
	readonly outputId: string | null
	readonly size: "xsmall" | "small"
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
				.label(input.label ?? "Audio devices")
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
						},
					})
				: null,
		)

const lossLabel = (stats: VoiceStats) =>
	`${percentLabel(stats.lossInPercent)} in · ${percentLabel(stats.lossOutPercent)} out`

/** The connection's numbers, a row each; `stats` null is before the first reading. */
export const statsRows = <Msg>(h: Hazel.H<Msg>, stats: VoiceStats | null) => {
	const row = (key: string, label: string, value: string) =>
		h.property
			.key(key)
			.label(label)
			.style("justified")
			.children(h.text.role("label").numeric().children(value))
	const note = routeNote(stats?.route ?? null)
	return [
		row("rtt", "Round trip", millisecondsLabel(stats?.rttMs ?? null)),
		row("jitter", "Jitter", millisecondsLabel(stats?.jitterMs ?? null)),
		row("loss", "Packet loss", stats === null ? percentLabel(null) : lossLabel(stats)),
		row("out", "Sending", bitrateLabel(stats?.bitrateOutKbps ?? null)),
		row("in", "Receiving", bitrateLabel(stats?.bitrateInKbps ?? null)),
		row("codec", "Codec", codecLabel(stats?.codec ?? null)),
		row("route", "Route", routeLabel(stats?.route ?? null)),
		note === null ? null : h.text.key("note").role("caption").tone("warning").children(note),
	]
}

/** The numbers that tell two providers apart at a glance, on one line under the call view. */
export const statsLine = (stats: VoiceStats | null): string =>
	stats === null
		? "Reading the connection…"
		: [
				`Round trip ${millisecondsLabel(stats.rttMs)}`,
				`jitter ${millisecondsLabel(stats.jitterMs)}`,
				`loss ${percentLabel(stats.lossInPercent)}`,
				`↑ ${bitrateLabel(stats.bitrateOutKbps)}`,
				`↓ ${bitrateLabel(stats.bitrateInKbps)}`,
			].join(" · ")
