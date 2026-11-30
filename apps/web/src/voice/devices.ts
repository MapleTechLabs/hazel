/**
 * The machine's microphones, speakers and cameras, and how loud a microphone is right now. Neither needs a
 * call: the picker lists devices and meters the chosen mic on a capture of its own, so the level
 * shows while the call's mic is muted and nothing of the test is sent to anyone. The meter's capture
 * is cleaned as the call's is, so the level it shows is the one the call's gate measures.
 */
import { Effect, Queue, Schedule, Stream } from "effect"
import { levelOf } from "./gate"
import type { Denoiser } from "./noise-filter"
import type { MicAccess, NoiseMode, VoiceCapabilities, VoiceDevice, VoiceDevices } from "./protocol"

/**
 * The browser's processing, on every capture of the mic (the call's and the meter's). Its noise
 * suppression is turned off while a filter of the call's does that job (Hazel's own, or Krisp), or
 * the user wants none (`engine.ts`).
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
	cameras: ofKind(list, "videoinput", "Camera"),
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

/** Whether this browser runs a model on the audio thread: Hazel's own filter needs no more. */
export const runsNoiseFilters = (): boolean =>
	typeof AudioWorkletNode !== "undefined" && typeof WebAssembly !== "undefined"

/** Whether Krisp runs in this browser. Whether it may is also the call's server's to say. */
export const krispRunsHere = (): boolean =>
	runsNoiseFilters() && krispRunsOn(globalThis.navigator?.userAgent ?? "")

/** What this browser can do for the mic (`VoiceCapabilities`). */
export const capabilities: Effect.Effect<VoiceCapabilities> = Effect.sync(() => ({
	krisp: krispRunsHere(),
	// A key is held on a keyboard: a mouse or trackpad says there is one, a phone's touch does not.
	pushToTalk: globalThis.matchMedia?.("(any-hover: hover) and (any-pointer: fine)").matches === true,
	screenShare: typeof globalThis.navigator?.mediaDevices?.getDisplayMedia === "function",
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
	/** Hazel's filter between the mic and the analyser, while that is what cleans the call's mic. */
	readonly denoiser: Denoiser | null
}

const closeMeter = (meter: Partial<Pick<Meter, "stream" | "context" | "denoiser">>) => {
	for (const track of meter.stream?.getTracks() ?? []) track.stop()
	// The model first, then the context its node lives in.
	void (meter.denoiser?.close() ?? Promise.resolve())
		.catch(() => undefined)
		.then(() => meter.context?.close())
		.catch(() => undefined)
}

/**
 * What the meter's capture asks of the browser for `noise`, the filter in use on the call. The
 * browser's own noise suppression is on where it is the call's too, and for Krisp, which cannot run
 * without a call: its nearest stand-in. Off for Hazel's filter (the meter runs it itself) and for
 * none.
 */
export const meterProcessing = (noise: NoiseMode) => ({
	...AUDIO_PROCESSING,
	noiseSuppression: noise !== "hazel" && noise !== "off",
})

/**
 * `stream` into an analyser in `context`, through Hazel's filter when that is what cleans the call's
 * mic. A filter that will not start leaves the mic's own sound on the meter.
 */
export const meterGraph = async (
	context: AudioContext,
	stream: MediaStream,
	noise: NoiseMode,
): Promise<Pick<Meter, "analyser" | "denoiser">> => {
	const analyser = context.createAnalyser()
	analyser.fftSize = 1024
	const source = context.createMediaStreamSource(stream)
	const denoiser =
		noise === "hazel" && runsNoiseFilters()
			? await import("./noise-filter")
					// One that stops later goes silent: the mic's own sound takes its place.
					.then(({ openDenoiser }) => openDenoiser(context, () => source.connect(analyser)))
					.catch(() => null)
			: null
	if (denoiser === null) source.connect(analyser)
	else source.connect(denoiser.node).connect(analyser)
	return { analyser, denoiser }
}

const openMeter = async (deviceId: string | null, noise: NoiseMode): Promise<Meter | null> => {
	let stream: MediaStream | undefined
	let context: AudioContext | undefined
	try {
		// An undefined device is the system's, as leaving the key out is.
		stream = await navigator.mediaDevices.getUserMedia({
			audio: {
				...meterProcessing(noise),
				deviceId: deviceId === null ? undefined : { exact: deviceId },
			},
		})
		context = new AudioContext()
		return { stream, context, ...(await meterGraph(context, stream, noise)) }
	} catch {
		// No mic, or it was refused: the meter stays empty. A mic that did open (the browser then
		// refused the audio context) is closed again, so it is never left capturing.
		closeMeter({ stream, context })
		return null
	}
}

const METER_INTERVAL = "80 millis"

/**
 * The level of microphone `deviceId` (null: the system's), 0 to 1, while the stream runs, cleaned as
 * `noise` cleans the call's mic: what the call sends, before its gate.
 */
export const inputLevels = (deviceId: string | null, noise: NoiseMode): Stream.Stream<number> =>
	Stream.callback<number>((queue) =>
		Effect.gen(function* () {
			const meter = yield* Effect.acquireRelease(
				Effect.promise(() => openMeter(deviceId, noise)),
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
