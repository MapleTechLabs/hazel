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
})
type VoiceDevicePickerMessage = typeof VoiceDevicePickerMessage.Type

export const VoiceDevicePickerEvents = UiSchema.TaggedEnum({
	PickedInput: { deviceId: Schema.NullOr(Schema.String) },
	PickedOutput: { deviceId: Schema.NullOr(Schema.String) },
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
		return h.frame.surface("overlay").children(
			h.select
				.key("input")
				.label("Microphone")
				.options(optionsOf(inputs))
				.value(selected(inputs, inputId))
				.on("change", ({ value }) => VoiceDevicePickerMessage.ChangedInput({ value })),
			h.progress.key("level").label("Input level").value(model.level),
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
						.children("This browser plays the call through the system's speaker."),
		)
	},
})
