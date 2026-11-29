// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The call's device picker: which microphone and which speaker, and a meter of the chosen mic, so
 * it can be checked before talking. Drawn only while its popover is open: mounting it starts the
 * device list and the meter's own capture (`devices.ts`), unmounting it stops both.
 */
import { Subscription, UiSchema } from "@effect/ui"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Effect, Schema, Stream } from "effect"
import { VoiceEngine } from "./engine"
import { type VoiceDevice, VoiceDevices } from "./protocol"

/** The select's value for "whatever the system uses"; a device id is never this. */
const SYSTEM = "system"

const VoiceDevicePickerMessage = UiSchema.TaggedEnum({
	UpdatedDevices: { devices: VoiceDevices },
	MeasuredLevel: { level: Schema.Finite },
	ChangedInput: { value: Schema.String },
	ChangedOutput: { value: Schema.String },
	PressedClose: {},
})
type VoiceDevicePickerMessage = typeof VoiceDevicePickerMessage.Type

export const VoiceDevicePickerEvents = UiSchema.TaggedEnum({
	PickedInput: { deviceId: Schema.NullOr(Schema.String) },
	PickedOutput: { deviceId: Schema.NullOr(Schema.String) },
	/** The close button: the popover holding the picker closes it. */
	Closed: {},
})

const optionsOf = (list: ReadonlyArray<VoiceDevice>) => [
	{ value: SYSTEM, label: "System default" },
	...list.map((device) => ({ value: device.id, label: device.label })),
]

/** The chosen device while it is still plugged in; else the system's. */
const selected = (list: ReadonlyArray<VoiceDevice>, deviceId: string | null) =>
	deviceId !== null && list.some((device) => device.id === deviceId) ? deviceId : SYSTEM

const deviceIdOf = (value: string) => (value === SYSTEM ? null : value)

/**
 * Whether a chosen device was unplugged. An empty list is not that: a browser lists nothing it can
 * name until the page has had the mic.
 */
const isGone = (list: ReadonlyArray<VoiceDevice>, deviceId: string | null) =>
	deviceId !== null && list.length > 0 && !list.some((device) => device.id === deviceId)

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
					description: "Allow the microphone for this site in your browser's settings.",
				}
			: // A browser lists no microphones before it was allowed any: only an allowed page knows. And a
				// listed mic it has not identified yet is still a mic, though it is no choice to offer.
				devices.micAccess === "granted" && !devices.hasMic
				? { title: "No microphone found", description: "Connect one and it will show up here." }
				: null

export const VoiceDevicePicker = Hazel.component({
	name: "VoiceDevicePicker",
	props: Schema.Struct({
		inputId: Schema.NullOr(Schema.String),
		outputId: Schema.NullOr(Schema.String),
	}),
	model: Schema.Struct({
		/** Null until the browser has listed them. */
		devices: Schema.NullOr(VoiceDevices),
		/** The chosen mic's level, 0 to 1. */
		level: Schema.Finite,
	}),
	message: VoiceDevicePickerMessage,
	events: VoiceDevicePickerEvents,
	// What is plugged in and how loud the room is are read again on every open.
	restore: false,
}).make({
	init: () => ({ devices: null, level: 0 }),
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
				),
			MeasuredLevel: ({ level }) => $.evolve({ level: () => level }),
			ChangedInput: ({ value }) =>
				$.emit(VoiceDevicePickerEvents.PickedInput({ deviceId: deviceIdOf(value) })),
			ChangedOutput: ({ value }) =>
				$.emit(VoiceDevicePickerEvents.PickedOutput({ deviceId: deviceIdOf(value) })),
			PressedClose: () => $.emit(VoiceDevicePickerEvents.Closed()),
		}),
	subscriptions: ({ props }) => [
		Subscription.make("devices", [], () =>
			Stream.unwrap(Effect.map(Effect.service(VoiceEngine), (engine) => engine.devices)).pipe(
				Stream.map((listed) => VoiceDevicePickerMessage.UpdatedDevices({ devices: listed })),
			),
		),
		// The meter follows the chosen mic: a new choice ends the old capture.
		Subscription.make("level", [props.inputId], ([inputId]) =>
			Stream.unwrap(
				Effect.map(Effect.service(VoiceEngine), (engine) => engine.inputLevels(inputId)),
			).pipe(Stream.map((level) => VoiceDevicePickerMessage.MeasuredLevel({ level }))),
		),
	],
	view: (h, model) => {
		const { inputId, outputId } = h.props
		const inputs = model.devices?.inputs ?? []
		const outputs = model.devices?.outputs ?? []
		const canPickOutput = model.devices?.canPickOutput ?? true
		const problem = micProblemOf(model.devices)
		return h.frame.surface("overlay").children(
			// A close button beside the title: a press outside or Escape closes it too, but a native
			// select's open list swallows the first outside press, so the way out is always in view.
			h.stack
				.key("title")
				.axis("horizontal")
				.align("center")
				.children(
					h.text.role("label").strong().children("Audio settings"),
					h.spacer,
					h.button
						.key("close")
						.label("Close audio settings")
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
			// The mic's test: its level on a capture of its own, so it moves while the call's mic is
			// muted. With no mic to hear, what is wrong and what to do stand in its place.
			problem === null
				? h.stack
						.key("test")
						.density("tight")
						.children(
							h.progress.key("level").label("Input level").value(model.level),
							h.text
								.key("hint")
								.role("caption")
								.tone("muted")
								.children("Say something: the bar moves when your mic hears you."),
						)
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
		)
	},
})
