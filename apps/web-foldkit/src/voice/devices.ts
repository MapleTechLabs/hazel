/**
 * The machine's microphones and speakers, and how loud a microphone is right now. Neither needs a
 * call: the picker lists devices and meters the chosen mic on a capture of its own, so the level
 * shows while the call's mic is muted and nothing of the test is sent to anyone.
 */
import { Effect, Queue, Schedule, Stream } from "effect"
import type { MicAccess, VoiceDevice, VoiceDevices } from "./protocol"

/** The browser's processing, on every capture of the mic (the call's and the meter's). */
export const AUDIO_PROCESSING = {
	echoCancellation: true,
	noiseSuppression: true,
	autoGainControl: true,
} as const

/** What `enumerateDevices` lists, as far as the picker reads it. */
export interface ListedDevice {
	readonly kind: string
	readonly deviceId: string
	readonly label: string
}

/** Chrome lists the system's choices twice, as these ids; the picker has its own "System default". */
const ALIASES = new Set(["default", "communications", ""])

const ofKind = (list: ReadonlyArray<ListedDevice>, kind: string, noun: string): ReadonlyArray<VoiceDevice> =>
	list
		.filter((device) => device.kind === kind && !ALIASES.has(device.deviceId))
		// Labels are empty until the page has had the mic once.
		.map((device, index) => ({ id: device.deviceId, label: device.label || `${noun} ${index + 1}` }))

export const devicesOf = (
	list: ReadonlyArray<ListedDevice>,
	canPickOutput: boolean,
	micAccess: MicAccess = "unknown",
): VoiceDevices => ({
	inputs: ofKind(list, "audioinput", "Microphone"),
	outputs: canPickOutput ? ofKind(list, "audiooutput", "Speaker") : [],
	canPickOutput,
	micAccess,
	hasMic: list.some((device) => device.kind === "audioinput"),
})

/** What a permission's state says of the mic; anything else reads as not known. */
export const micAccessOf = (state: string | undefined): MicAccess =>
	state === "granted" || state === "denied" || state === "prompt" ? state : "unknown"

/** The `microphone` permission, where the browser has one to ask about. */
const micPermission = async (): Promise<PermissionStatus | null> => {
	try {
		// SAFETY: `microphone` is a permission name Chromium and Safari 16 know; the DOM's list lags.
		return await navigator.permissions.query({ name: "microphone" as PermissionName })
	} catch {
		return null
	}
}

/** The call plays through media elements (`engine.ts`), so a speaker is picked on the element. */
const canPickOutput = () =>
	typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype

/** The devices now, and again whenever one is plugged in or removed. */
export const devices: Stream.Stream<VoiceDevices> = Stream.callback<VoiceDevices>((queue) =>
	Effect.gen(function* () {
		const media = globalThis.navigator?.mediaDevices
		if (media === undefined) return
		// Asked once; its `change` (the user allowed or blocked the mic) reads the devices again.
		const permission = yield* Effect.promise(micPermission)
		// Two reads can overlap (the first, and a `devicechange`): only the newest one's list counts.
		let requests = 0
		const read = () => {
			const request = ++requests
			void media.enumerateDevices().then(
				(list) => {
					if (request === requests)
						Queue.offerUnsafe(
							queue,
							devicesOf(list, canPickOutput(), micAccessOf(permission?.state)),
						)
				},
				() => undefined,
			)
		}
		yield* Effect.acquireRelease(
			Effect.sync(() => {
				media.addEventListener("devicechange", read)
				permission?.addEventListener("change", read)
				read()
			}),
			() =>
				Effect.sync(() => {
					media.removeEventListener("devicechange", read)
					permission?.removeEventListener("change", read)
				}),
		)
	}),
)

/** The quietest level the meter shows anything for, in dBFS. */
const FLOOR_DB = -60

/** 0 to 1 from a block of samples: its RMS in decibels, from `FLOOR_DB` (0) to full scale (1). */
export const levelOf = (samples: ArrayLike<number>): number => {
	if (samples.length === 0) return 0
	let squares = 0
	for (let index = 0; index < samples.length; index++) {
		const sample = samples[index] ?? 0
		squares += sample * sample
	}
	const rms = Math.sqrt(squares / samples.length)
	if (rms <= 0) return 0
	const decibels = 20 * Math.log10(rms)
	return Math.min(1, Math.max(0, 1 - decibels / FLOOR_DB))
}

interface Meter {
	readonly stream: MediaStream
	readonly context: AudioContext
	readonly analyser: AnalyserNode
}

const closeMeter = (meter: Partial<Pick<Meter, "stream" | "context">>) => {
	for (const track of meter.stream?.getTracks() ?? []) track.stop()
	void meter.context?.close().catch(() => undefined)
}

const openMeter = async (deviceId: string | null): Promise<Meter | null> => {
	let stream: MediaStream | undefined
	let context: AudioContext | undefined
	try {
		// An undefined device is the system's, as leaving the key out is.
		stream = await navigator.mediaDevices.getUserMedia({
			audio: { ...AUDIO_PROCESSING, deviceId: deviceId === null ? undefined : { exact: deviceId } },
		})
		context = new AudioContext()
		const analyser = context.createAnalyser()
		analyser.fftSize = 1024
		context.createMediaStreamSource(stream).connect(analyser)
		return { stream, context, analyser }
	} catch {
		// No mic, or it was refused: the meter stays empty. A mic that did open (the browser then
		// refused the audio context) is closed again, so it is never left capturing.
		closeMeter({ stream, context })
		return null
	}
}

const METER_INTERVAL = "80 millis"

/** The level of microphone `deviceId` (null: the system's), 0 to 1, while the stream runs. */
export const inputLevels = (deviceId: string | null): Stream.Stream<number> =>
	Stream.callback<number>((queue) =>
		Effect.gen(function* () {
			const meter = yield* Effect.acquireRelease(
				Effect.promise(() => openMeter(deviceId)),
				(opened) => Effect.sync(() => (opened === null ? undefined : closeMeter(opened))),
			)
			if (meter === null) return
			const samples = new Float32Array(meter.analyser.fftSize)
			yield* Effect.sync(() => {
				meter.analyser.getFloatTimeDomainData(samples)
				Queue.offerUnsafe(queue, levelOf(samples))
			}).pipe(Effect.repeat(Schedule.spaced(METER_INTERVAL)), Effect.forkScoped)
		}),
	)
