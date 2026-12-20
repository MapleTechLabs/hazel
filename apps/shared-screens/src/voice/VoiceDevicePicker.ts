/**
 * The call's settings, top to bottom: which microphone, which speaker, which camera, what cleans the mic's
 * sound (noise suppression), and when the mic sends (its input: voice activity with a sensitivity,
 * or a key held to talk). The mic's level is drawn where it decides something: under the input, as a
 * plain meter, or as the sensitivity's own track with its marker. It is the level after noise
 * suppression: what the call sends, and what the sensitivity is measured against.
 *
 * Drawn only while its popover is open: mounting it starts the device list and the meter's own
 * capture (`devices.ts`), unmounting it stops both.
 */
import { Subscription, UiSchema } from "@effect/ui"
import { detectPlatform } from "../lib/keybindings/key-combo"
import { Tessera } from "@hazel/ui/vocabulary/index"
import { Effect, Match, Option, Schema, Stream } from "effect"
import { CallMedia } from "./media"
import {
	InputMode,
	isKrisp,
	NoiseFallback,
	NoiseMode,
	noiseWanted,
	VoiceCapabilities,
	type VoiceDevice,
	VoiceDevices,
} from "./protocol"
import { fromHost } from "./host"
import { isModifierKey, talkKeyLabel } from "./talk-key"
import { DEFAULT_SENSITIVITY, noiseInUse } from "./VoiceCall"

/** The select's value for "whatever the system uses"; a device id is never this. */
const SYSTEM = "system"

const VoiceDevicePickerMessage = UiSchema.TaggedEnum({
	UpdatedDevices: { devices: VoiceDevices },
	LearnedCapabilities: { capabilities: VoiceCapabilities },
	MeasuredLevel: { level: Schema.Finite },
	ChangedInput: { value: Schema.String },
	ChangedOutput: { value: Schema.String },
	ChangedCamera: { value: Schema.String },
	ChangedNoise: { value: Schema.String },
	ChangedInputMode: { selected: Schema.Array(Schema.String) },
	ToggledAutomatic: { checked: Schema.Boolean },
	ChangedSensitivity: { percent: Schema.Finite },
	/** The key's button: the next key pressed is bound (`RecordedKey`), Escape gives up. */
	PressedTalkKey: {},
	RecordedKey: { code: Schema.String },
	CancelledRecording: {},
	PressedClose: {},
})
type VoiceDevicePickerMessage = typeof VoiceDevicePickerMessage.Type

export const VoiceDevicePickerEvents = UiSchema.TaggedEnum({
	PickedInput: { deviceId: Schema.NullOr(Schema.String) },
	PickedOutput: { deviceId: Schema.NullOr(Schema.String) },
	PickedCamera: { deviceId: Schema.NullOr(Schema.String) },
	PickedNoise: { mode: NoiseMode },
	PickedInputMode: { mode: InputMode },
	ChangedSensitivity: { sensitivity: Schema.NullOr(Schema.Finite) },
	PickedTalkKey: { code: Schema.String },
	/** The close button: the popover holding the picker closes it. */
	Closed: {},
})

const optionsOf = (list: ReadonlyArray<VoiceDevice>) => [
	{ value: SYSTEM, label: "System default" },
	...list.map((device) => ({ value: device.id, label: device.label })),
]

/** The chosen device while it is still plugged in; else the system's. */
const selected = (list: ReadonlyArray<VoiceDevice>, chosen: string | null) =>
	chosen !== null && list.some((device) => device.id === chosen) ? chosen : SYSTEM

const deviceIdOf = (value: string) => (value === SYSTEM ? null : value)

/**
 * Whether a chosen device was unplugged. An empty list is not that: a browser lists nothing it can
 * name until the page has had the mic.
 */
const isGone = (list: ReadonlyArray<VoiceDevice>, chosen: string | null) =>
	chosen !== null && list.length > 0 && !list.some((device) => device.id === chosen)

/**
 * Why there is no mic to test, in the picker's words: the page may not use it, or none is plugged
 * in. Null while there is one, and before the browser has listed any.
 */
export const micProblemOf = (
	devices: VoiceDevices | null,
): { readonly title: string; readonly description: string } | null =>
	devices === null
		? null
		: devices.micAccess === "denied"
			? {
					title: "Microphone access is blocked",
					description: "Allow the microphone for Hazel in your browser or device settings.",
				}
			: // A browser lists no microphones before it was allowed any: only an allowed page knows. And a
				// listed mic it has not identified yet is still a mic, though it is no choice to offer.
				devices.micAccess === "granted" && !devices.hasMic
				? { title: "No microphone found", description: "Connect one and it will show up here." }
				: null

/** The noise suppression choices in the order they are offered, by what each is called. */
const NOISE_CHOICES = [
	{ value: "hazel", label: "Hazel (on-device)" },
	{ value: "krisp", label: "Krisp" },
	{ value: "krispVoices", label: "Krisp + background voices" },
	{ value: "standard", label: "Standard" },
	{ value: "off", label: "Off" },
] as const satisfies ReadonlyArray<{ readonly value: NoiseMode; readonly label: string }>
const decodeNoise = Schema.decodeUnknownOption(NoiseMode)
const decodeInputMode = Schema.decodeUnknownOption(InputMode)

/**
 * The noise suppression choices. Krisp's are offered only where Krisp can run (`canKrisp`: the
 * call's server is LiveKit Cloud, and this browser runs it): a choice that can never be taken is
 * left out, so a self-hosted server shows what it has.
 */
export const noiseOptions = (canKrisp: boolean) =>
	NOISE_CHOICES.filter((choice) => canKrisp || !isKrisp(choice.value))

/**
 * The line under the noise suppression choice: what the filter in use does, or why the filter that
 * was asked for is not the one in use.
 */
export const noiseHint = (
	chosen: NoiseMode,
	fallback: NoiseFallback | null,
	canKrisp: boolean,
): { readonly text: string; readonly isWarning: boolean } => {
	const wanted = noiseWanted(chosen, canKrisp)
	const failed = (text: string) => ({ text, isWarning: fallback === "failed" })
	if (fallback !== null && wanted === "hazel")
		return failed(
			fallback === "unsupported"
				? "Hazel's noise suppression doesn't run in this browser, so Standard is on."
				: "Hazel's noise suppression couldn't start on this call, so Standard is on. Pick Hazel to try again.",
		)
	if (fallback !== null && isKrisp(wanted))
		return failed(
			fallback === "unsupported"
				? "Krisp doesn't run in this browser, so Standard is on."
				: "Krisp couldn't start on this call, so Standard is on. Pick Krisp to try again.",
		)
	return {
		text: Match.value(wanted).pipe(
			Match.when("hazel", () => "Removes background noise, on this device."),
			Match.when("krisp", () => "Removes background noise around you."),
			Match.when("krispVoices", () => "Also removes other people talking near you."),
			Match.when("standard", () => "Your browser's own noise suppression."),
			Match.when("off", () => "Your microphone is sent as it is."),
			Match.exhaustive,
		),
		isWarning: false,
	}
}

const INPUT_MODES = [
	{ value: "voice", label: "Voice activity" },
	{ value: "pushToTalk", label: "Push to talk" },
] as const

const percentOf = (level: number) => Math.round(Math.min(1, Math.max(0, level)) * 100)

/**
 * Whether Krisp can run on this call: on LiveKit Cloud, in a browser that runs it. A browser that
 * has not said yet is taken to.
 */
const canKrispOf = (
	props: { readonly isCloud: boolean },
	model: { readonly capabilities: VoiceCapabilities | null },
): boolean => props.isCloud && (model.capabilities?.krisp ?? true)

export const VoiceDevicePicker = Tessera.component({
	name: "VoiceDevicePicker",
	props: Schema.Struct({
		inputId: Schema.NullOr(Schema.String),
		outputId: Schema.NullOr(Schema.String),
		cameraId: Schema.NullOr(Schema.String),
		noise: NoiseMode,
		noiseFallback: Schema.NullOr(NoiseFallback),
		/** The call's server is LiveKit Cloud: the only place Krisp may run. */
		isCloud: Schema.Boolean,
		inputMode: InputMode,
		sensitivity: Schema.NullOr(Schema.Finite),
		talkKey: Schema.String,
		isTalking: Schema.Boolean,
	}),
	model: Schema.Struct({
		/** Null until the browser has listed them. */
		devices: Schema.NullOr(VoiceDevices),
		/** Null until asked; everything the server allows is offered meanwhile. */
		capabilities: Schema.NullOr(VoiceCapabilities),
		/** The chosen mic's level, 0 to 1. */
		level: Schema.Finite,
		/** The next key pressed becomes the push-to-talk key. */
		isRecording: Schema.Boolean,
	}),
	message: VoiceDevicePickerMessage,
	events: VoiceDevicePickerEvents,
	// What is plugged in and how loud the room is are read again on every open.
	restore: false,
}).make({
	init: () => ({ devices: null, capabilities: null, level: 0, isRecording: false }),
	update: ($, message) =>
		VoiceDevicePickerMessage.match(message, {
			// A chosen device that was unplugged shows as "System default" (`selected`), which is
			// what the call falls back to: the choice is given up, so the two stay the same.
			UpdatedDevices: ({ devices: listed }) =>
				$.evolve({ devices: () => listed }).emit(
					...(isGone(listed.inputs, $.props.inputId)
						? [VoiceDevicePickerEvents.PickedInput({ deviceId: null })]
						: []),
					...(isGone(listed.outputs, $.props.outputId)
						? [VoiceDevicePickerEvents.PickedOutput({ deviceId: null })]
						: []),
					...(isGone(listed.cameras, $.props.cameraId)
						? [VoiceDevicePickerEvents.PickedCamera({ deviceId: null })]
						: []),
				),
			LearnedCapabilities: ({ capabilities }) => $.evolve({ capabilities: () => capabilities }),
			MeasuredLevel: ({ level }) => $.evolve({ level: () => level }),
			ChangedInput: ({ value }) =>
				$.emit(VoiceDevicePickerEvents.PickedInput({ deviceId: deviceIdOf(value) })),
			ChangedOutput: ({ value }) =>
				$.emit(VoiceDevicePickerEvents.PickedOutput({ deviceId: deviceIdOf(value) })),
			ChangedCamera: ({ value }) =>
				$.emit(VoiceDevicePickerEvents.PickedCamera({ deviceId: deviceIdOf(value) })),
			ChangedNoise: ({ value }) =>
				Option.match(decodeNoise(value), {
					onNone: () => $.model,
					onSome: (mode) => $.emit(VoiceDevicePickerEvents.PickedNoise({ mode })),
				}),
			ChangedInputMode: ({ selected: [value] }) =>
				Option.match(decodeInputMode(value), {
					onNone: () => $.model,
					// A key being recorded for the other mode is given up.
					onSome: (mode) =>
						$.evolve({ isRecording: () => false }).emit(
							VoiceDevicePickerEvents.PickedInputMode({ mode }),
						),
				}),
			// Off automatic, the mic gets a sensitivity to start from; the slider then moves it.
			ToggledAutomatic: ({ checked }) =>
				$.emit(
					VoiceDevicePickerEvents.ChangedSensitivity({
						sensitivity: checked ? null : DEFAULT_SENSITIVITY,
					}),
				),
			ChangedSensitivity: ({ percent }) =>
				$.emit(VoiceDevicePickerEvents.ChangedSensitivity({ sensitivity: percent / 100 })),
			PressedTalkKey: () => $.evolve({ isRecording: (on) => !on }),
			RecordedKey: ({ code }) =>
				$.evolve({ isRecording: () => false }).emit(VoiceDevicePickerEvents.PickedTalkKey({ code })),
			CancelledRecording: () => $.evolve({ isRecording: () => false }),
			PressedClose: () => $.emit(VoiceDevicePickerEvents.Closed()),
		}),
	subscriptions: ({ props, model }) => [
		Subscription.make("devices", [], () =>
			Stream.unwrap(Effect.map(Effect.service(CallMedia), (media) => media.devices)).pipe(
				Stream.map((listed) => VoiceDevicePickerMessage.UpdatedDevices({ devices: listed })),
			),
		),
		Subscription.make("capabilities", [], () =>
			Stream.fromEffect(Effect.flatMap(Effect.service(CallMedia), (media) => media.capabilities)).pipe(
				Stream.map((capabilities) => VoiceDevicePickerMessage.LearnedCapabilities({ capabilities })),
			),
		),
		// The meter follows the chosen mic and what cleans it: a new choice ends the old capture.
		Subscription.make(
			"level",
			[
				props.inputId,
				noiseInUse(props, canKrispOf(props, model)),
				model.capabilities !== null && model.capabilities.inputLevel !== false,
			],
			([inputId, noise, available]) =>
				!available
					? Stream.empty
					: Stream.unwrap(
							Effect.map(Effect.service(CallMedia), (media) =>
								media.inputLevels(inputId, noise),
							),
						).pipe(Stream.map((level) => VoiceDevicePickerMessage.MeasuredLevel({ level }))),
		),
		Subscription.make("recording", [model.isRecording], ([isRecording]) =>
			isRecording
				? fromHost((host) => host.recordedKeys).pipe(
						Stream.map((recorded) =>
							recorded._tag === "Key"
								? VoiceDevicePickerMessage.RecordedKey({ code: recorded.code })
								: VoiceDevicePickerMessage.CancelledRecording(),
						),
					)
				: Stream.empty,
		),
	],
	view: (h, model) => {
		const {
			inputId,
			outputId,
			cameraId,
			noise,
			noiseFallback,
			inputMode,
			sensitivity,
			talkKey,
			isTalking,
		} = h.props
		const inputs = model.devices?.inputs ?? []
		const outputs = model.devices?.outputs ?? []
		const cameras = model.devices?.cameras ?? []
		const canPickOutput = model.devices?.canPickOutput ?? true
		const canKrisp = canKrispOf(h.props, model)
		const canPushToTalk = model.capabilities?.pushToTalk ?? true
		const problem = micProblemOf(model.devices)
		const hint = noiseHint(noise, noiseFallback, canKrisp)
		// Push to talk is offered where there is a key to hold, and wherever it is on already: a
		// device that lost its keyboard still needs the way back to voice activity.
		const offersModes = canPushToTalk || inputMode === "pushToTalk"
		const keyLabel = talkKeyLabel(talkKey, detectPlatform())
		const meter =
			!model.capabilities || model.capabilities.inputLevel === false
				? null
				: h.progress.key("level").label("Input level").value(model.level)
		return h.frame.surface("overlay").children(
			// A close button beside the title: a press outside or Escape closes it too, but a native
			// select's open list swallows the first outside press, so the way out is always in view.
			h.stack
				.key("title")
				.axis("horizontal")
				.align("center")
				.children(
					h.text.role("label").strong().children("Call settings"),
					h.spacer,
					h.button
						.key("close")
						.label("Close call settings")
						.icon("close")
						.iconOnly()
						.variant("ghost")
						.size("small")
						.on("press", VoiceDevicePickerMessage.PressedClose()),
				),
			h.select
				.key("input")
				.label("Microphone")
				.options(optionsOf(inputs))
				.value(selected(inputs, inputId))
				.disabled(problem !== null)
				.on("change", ({ value }) => VoiceDevicePickerMessage.ChangedInput({ value })),
			// With no mic to hear, what is wrong and what to do stand under it.
			problem === null
				? null
				: h.banner
						.key("problem")
						.tone("warning")
						.title(problem.title)
						.description(problem.description),
			canPickOutput
				? h.select
						.key("output")
						.label("Speaker")
						.options(optionsOf(outputs))
						.value(selected(outputs, outputId))
						.on("change", ({ value }) => VoiceDevicePickerMessage.ChangedOutput({ value }))
				: h.text
						.key("output")
						.role("caption")
						.tone("muted")
						.children("This browser plays the call through your system's speaker."),
			// Offered once the browser lists one: a machine without a camera has nothing to pick.
			cameras.length === 0
				? null
				: h.select
						.key("camera")
						.label("Camera")
						.options(optionsOf(cameras))
						.value(selected(cameras, cameraId))
						.on("change", ({ value }) => VoiceDevicePickerMessage.ChangedCamera({ value })),
			h.stack
				.key("noise")
				.density("tight")
				.children(
					// What runs, not only what was chosen: Hazel's where Krisp cannot run, Standard
					// while the filter asked for is not running.
					h.select
						.key("mode")
						.label("Noise suppression")
						.options(noiseOptions(canKrisp))
						.value(noiseInUse({ noise, noiseFallback }, canKrisp))
						.on("change", ({ value }) => VoiceDevicePickerMessage.ChangedNoise({ value })),
					h.text
						.key("hint")
						.role("caption")
						.tone(hint.isWarning ? "warning" : "muted")
						.children(hint.text),
				),
			offersModes
				? h.choiceGroup
						.key("mode")
						.label("Input")
						.appearance("segmented")
						.options(INPUT_MODES)
						.selected([inputMode])
						.on("change", ({ selected: chosen }) =>
							VoiceDevicePickerMessage.ChangedInputMode({ selected: chosen }),
						)
				: null,
			inputMode === "voice"
				? !model.capabilities || model.capabilities.sensitivity === false
					? meter
					: h.stack
							.key("voice")
							.density("compact")
							.children(
								// The mic's test, on a capture of its own, so it moves while the call's mic is
								// muted. With a sensitivity it is the slider's track, the thumb its marker.
								problem !== null
									? null
									: sensitivity === null
										? meter
										: h.slider
												.key("sensitivity")
												.label("Input sensitivity")
												.value(percentOf(sensitivity))
												.min(0)
												.max(100)
												.step(1)
												.valueText(`${percentOf(sensitivity)}%`)
												.level(percentOf(model.level))
												.on("change", ({ value }) =>
													VoiceDevicePickerMessage.ChangedSensitivity({
														percent: value,
													}),
												),
								h.toggle
									.annotate(Tessera.Presentation, "adaptive")
									.key("automatic")
									.label("Automatic sensitivity")
									.description(
										sensitivity === null
											? "Your mic sends everything it hears."
											: "Sounds below the marker aren't sent.",
									)
									.checked(sensitivity === null)
									.on("change", ({ checked }) =>
										VoiceDevicePickerMessage.ToggledAutomatic({ checked }),
									),
							)
				: h.stack
						.key("pushToTalk")
						.density("compact")
						.children(
							problem === null ? meter : null,
							h.stack
								.key("key")
								.axis("horizontal")
								.density("compact")
								.align("center")
								.children(
									h.text
										.key("label")
										.role("label")
										.tone(isTalking ? "success" : "default")
										.strong(isTalking)
										.dot(isTalking)
										.children(isTalking ? "Talking" : "Hold to talk"),
									h.spacer,
									h.button
										.key("record")
										.label(model.isRecording ? "Press a key…" : keyLabel)
										.selected(model.isRecording)
										.variant("secondary")
										.size("small")
										.on("press", VoiceDevicePickerMessage.PressedTalkKey()),
								),
							h.text
								.key("hint")
								.role("caption")
								.tone("muted")
								.children(
									model.isRecording
										? "Press the key to hold. Esc keeps the one you have."
										: isModifierKey(talkKey)
											? "Works while you type, too. Let go to close your mic."
											: "Not while you type in a field. Let go to close your mic.",
								),
						),
		)
	},
})
