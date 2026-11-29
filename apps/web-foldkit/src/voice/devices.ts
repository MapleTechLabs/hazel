/**
 * The machine's microphones and speakers, and how loud a microphone is right now. Neither needs a
 * call: the picker lists devices and meters the chosen mic on a capture of its own, so the level
 * shows while the call's mic is muted and nothing of the test is sent to anyone.
 */
import { Effect, Queue, Schedule, Stream } from "effect"
import { levelOf } from "./gate"
import type { MicAccess, VoiceCapabilities, VoiceDevice, VoiceDevices } from "./protocol"

/**
 * The browser's processing, on every capture of the mic (the call's and the meter's). The call turns
 * its noise suppression off while Krisp does that job, or the user wants none (`engine.ts`).
 */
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

/**
 * Whether Krisp runs in the browser `userAgent` names, by the filter's own rule (not Safari before
 * 17.4), asked here so the settings need not download the filter to say so. A WebKit browser that
 * does not say its version is taken at its word: the session asks the filter itself and falls back.
 */
export const krispRunsOn = (userAgent: string): boolean => {
	if (!/safari/i.test(userAgent) || /chrome|chromium|android|edg\//i.test(userAgent)) return true
	const version = /version\/(\d+)(?:\.(\d+))?/i.exec(userAgent)
	if (version === null) return true
	const major = Number(version[1])
	return major > 17 || (major === 17 && Number(version[2] ?? 0) >= 4)
}

/** What this browser can do for the mic (`VoiceCapabilities`). */
export const capabilities: Effect.Effect<VoiceCapabilities> = Effect.sync(() => ({
	krisp:
		typeof AudioWorkletNode !== "undefined" &&
		typeof WebAssembly !== "undefined" &&
		krispRunsOn(globalThis.navigator?.userAgent ?? ""),
	// A key is held on a keyboard: a mouse or trackpad says there is one, a phone's touch does not.
	pushToTalk: globalThis.matchMedia?.("(any-hover: hover) and (any-pointer: fine)").matches === true,
}))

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
