/**
 * The call's mic on LiveKit: opening it, the gate before it (a sensitivity, push to talk) and the
 * filter that cleans it. Between the mic and the call sits the input stage (`input-stage.ts`): the
 * filter, then the gate that holds back what is too quiet, or everything until the push-to-talk key
 * is down.
 *
 * Noise is a filter's to remove: Hazel's own (`noise-filter.ts`, an open model run in this browser,
 * on any LiveKit), or Krisp where the server is LiveKit Cloud and the user chose it. Either is
 * downloaded when a call first wants it, and runs with the browser's own noise suppression off so the
 * two do not stack; without a filter the browser's is on, or none at all (`NoiseMode`).
 */
import { CallControlError } from "@hazel/shared-screens/voice/media"
import {
	filterNameOf,
	isLiveKitCloud,
	type NoiseFallback,
	type NoiseFilterName,
	type NoiseMode,
	noisePlan,
	type VoiceEvent,
	type VoiceInput,
	type VoiceStart,
} from "@hazel/shared-screens/voice/protocol"
import type { LocalAudioTrack, Room } from "livekit-client"
import { Data, Duration, Effect, type Fiber, Semaphore } from "effect"
import { AUDIO_PROCESSING, krispRunsHere, runsNoiseFilters } from "../devices"
import { type GateConfig, gateConfigOf } from "../gate"
import type { InputStage, NoiseFilter, NoiseFilterKind } from "../input-stage"
import { publishCaptured } from "./capture"
import { type LiveKit, said, sdkCall, skipped } from "./sdk"

/** How long a filter may take to load its model and start, before the browser's own is used. */
const FILTER_TIMEOUT = Duration.seconds(15)

/** A filter that is not running: this browser cannot run it, or it would not load or start. */
class NoiseFilterError extends Data.TaggedError("NoiseFilterError")<{ readonly reason: NoiseFallback }> {}

const filterFailed = () => new NoiseFilterError({ reason: "failed" })

type Mic = LocalAudioTrack

/**
 * What the mic asks of this browser for its filters, and the code it loads on first use (the
 * filters and the input stage are their own chunks). The app's is `browserMicPlatform`.
 */
export interface MicPlatform {
	/** Hazel's filter runs here: audio worklets and WebAssembly. */
	readonly runsNoiseFilters: () => boolean
	readonly krispRunsHere: () => boolean
	readonly loadHazelFilter: () => Promise<(onCrash: () => void) => NoiseFilter>
	/** Krisp, by its voice isolation; null where its code says this browser cannot run it. */
	readonly loadKrisp: () => Promise<((voices: boolean) => NoiseFilter) | null>
	readonly loadStage: () => Promise<
		new (config: GateConfig, onNoiseLost: (kind: NoiseFilterKind) => void) => InputStage
	>
}

export const browserMicPlatform: MicPlatform = {
	runsNoiseFilters,
	krispRunsHere,
	loadHazelFilter: () =>
		import("../noise-filter").then(
			({ HazelNoiseFilter }) =>
				(onCrash) =>
					new HazelNoiseFilter(onCrash),
		),
	loadKrisp: () =>
		import("@livekit/krisp-noise-filter").then(({ isKrispNoiseFilterSupported, KrispNoiseFilter }) =>
			isKrispNoiseFilterSupported() ? (voices) => KrispNoiseFilter({ useBVC: voices }) : null,
		),
	loadStage: () => import("../input-stage").then(({ InputStage: Stage }) => Stage),
}

/** What the mic needs of the call around it. */
export interface MicContext {
	readonly sdk: LiveKit
	readonly room: Room
	readonly url: string
	readonly start: VoiceStart
	readonly emit: (event: VoiceEvent) => void
	/** The call's people changed (the mic's state among them). */
	readonly changed: () => void
	/** Runs `effect` beside the call, until the call is left. */
	readonly fork: (effect: Effect.Effect<void>) => Fiber.Fiber<void>
	/** The browser's filters and stage; `browserMicPlatform` unless a test passes its own. */
	readonly platform?: MicPlatform
}

export interface CallMic {
	/**
	 * The mic, open and sending; false when it was left closed on purpose (push to talk with no gate
	 * to hold it, which the call was already told).
	 */
	readonly open: Effect.Effect<boolean, CallControlError>
	readonly close: Effect.Effect<void, CallControlError>
	/** The mic a mic not open yet opens on (null: the system's). */
	readonly useDevice: (device: string | null) => void
	/** What cleans the mic; `retry` asks for a filter again though it failed on this call. */
	readonly setNoise: (mode: NoiseMode, retry: boolean) => Effect.Effect<void>
	readonly setGate: (input: VoiceInput) => Effect.Effect<void>
	readonly setTalking: (talking: boolean) => Effect.Effect<void>
}

export const makeMic = Effect.fn("LiveKit.makeMic")(function* (context: MicContext) {
	const { sdk, room, start, emit, changed, fork } = context
	const platform = context.platform ?? browserMicPlatform
	const { LocalAudioTrack: LocalAudio, Track } = sdk
	let noise = start.noise
	let input = start.input
	// A push-to-talk mic starts closed: no key is down yet.
	let talking = false
	let device = start.inputId
	/** Krisp may run on this call: its server is LiveKit Cloud, and this browser runs it. */
	const canKrisp = isLiveKitCloud(context.url) && platform.krispRunsHere()
	/** Why a filter is not tried again on this call, by filter; absent while it has not failed. */
	const down = new Map<NoiseFilterName, NoiseFallback>()
	let stage: InputStage | null = null
	/** One stage put in at a time; one change of filter at a time. */
	const stageLock = yield* Semaphore.make(1)
	const noiseLock = yield* Semaphore.make(1)

	const micTrack = (): Mic | undefined => {
		const track = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track
		return track instanceof LocalAudio ? track : undefined
	}
	const gateNow = () => gateConfigOf(input, talking)

	/**
	 * The stage's filter stopped on its own and is out of the path: its model crashed, or it would
	 * not follow the mic onto another device. Not tried again on this call; the browser's own noise
	 * suppression, which was turned off for it, takes over, and the call is told.
	 */
	const noiseLost = (kind: NoiseFilterKind): void => {
		if (down.has(filterNameOf(kind))) return
		fellBack(kind, "failed")
		fork(applyNoise)
	}

	/**
	 * The input stage in `track`'s path, put there if it is not. Once in, it stays for the track's
	 * life: with nothing to do it passes the mic through. Null when the browser will not run it.
	 */
	const ensureStage = (track: Mic): Effect.Effect<InputStage | null> =>
		stageLock.withPermit(
			Effect.suspend(() => {
				if (stage !== null && track.getProcessor() === stage) return Effect.succeed(stage)
				return Effect.gen(function* () {
					const Stage = yield* sdkCall("stage", platform.loadStage)
					const next = new Stage(gateNow(), noiseLost)
					yield* sdkCall("stage", () => track.setProcessor(next))
					// As the key and the settings are now, not as they were when it started loading.
					next.setGate(gateNow())
					stage = next
					return next as InputStage | null
				}).pipe(
					Effect.catchTag("CallControlError", (error) =>
						Effect.as(
							Effect.sync(() => {
								stage = null
							}).pipe(
								Effect.andThen(Effect.logWarning(`[voice] input stage: ${error.message}`)),
							),
							null,
						),
					),
				)
			}),
		)

	/**
	 * The gate as the settings and the key want it; true while the mic may be open. A gate the
	 * browser will not run holds nothing back: voice activity then sends everything, and a
	 * push-to-talk mic is muted, because it must never be open with no key down. The call is told.
	 */
	const applyGate: Effect.Effect<boolean> = Effect.gen(function* () {
		const track = micTrack()
		if (track === undefined) return true
		if (stage !== null && track.getProcessor() === stage) {
			stage.setGate(gateNow())
			return true
		}
		if (gateNow().kind === "open") return true
		if ((yield* ensureStage(track)) !== null) return true
		const mustClose = input.mode === "pushToTalk"
		if (mustClose)
			yield* skipped(sdkCall("mute", () => room.localParticipant.setMicrophoneEnabled(false)))
		// Voice activity goes on without its gate, as the call now shows it.
		else input = { ...input, sensitivity: null }
		// Every time: the call drops the sensitivity it shows each time the gate is given up (the
		// toast, once, is the call's to say).
		emit({ _tag: "InputUnavailable", isMuted: !room.localParticipant.isMicrophoneEnabled })
		changed()
		return !mustClose
	})

	/**
	 * The browser's own noise suppression on the mic's capture, `on` or off (its voice isolation
	 * with it, where a browser has one). Changed on the live capture where the browser does that.
	 * Chromium does not: the setting reads back unchanged, and the mic is then opened again with it,
	 * which the stage follows (`InputStage.restart`). Echo cancellation and gain control stay on.
	 */
	const setCaptureNoise = (track: Mic, on: boolean) =>
		Effect.gen(function* () {
			const processing = {
				echoCancellation: true,
				autoGainControl: true,
				noiseSuppression: on,
				voiceIsolation: on,
			}
			yield* skipped(sdkCall("noise", () => track.applyConstraints(processing)))
			const settings = track.getSourceTrackSettings()
			// A browser that does not report the setting is taken at its word.
			if (settings.noiseSuppression === undefined || settings.noiseSuppression === on) return
			yield* sdkCall("noise", () => track.restartTrack({ ...processing, deviceId: settings.deviceId }))
		})

	/** What makes the filter `kind`, once its code is here; fails where it cannot run. */
	const filterOf = (
		kind: NoiseFilterKind,
	): Effect.Effect<(onCrash: () => void) => NoiseFilter, NoiseFilterError> =>
		kind === "hazel"
			? platform.runsNoiseFilters()
				? Effect.tryPromise({ try: platform.loadHazelFilter, catch: filterFailed })
				: Effect.fail(new NoiseFilterError({ reason: "unsupported" }))
			: Effect.tryPromise({ try: platform.loadKrisp, catch: filterFailed }).pipe(
					Effect.flatMap((krisp) =>
						krisp === null
							? Effect.fail(new NoiseFilterError({ reason: "unsupported" }))
							: Effect.succeed(() => krisp(kind === "krispVoices")),
					),
				)

	/** The filter `kind` before the gate; fails when it will not run. */
	const setFilter = (track: Mic, kind: NoiseFilterKind) =>
		Effect.gen(function* () {
			const make = yield* filterOf(kind)
			const installed = yield* ensureStage(track)
			if (installed === null) return yield* filterFailed()
			if (installed.noise === kind) return
			yield* Effect.tryPromise({
				try: () => installed.setNoise({ kind, make }),
				catch: filterFailed,
			}).pipe(
				// Given up on: what it was doing goes on, and the stage cancels it with the next filter.
				Effect.timeoutOrElse({ duration: FILTER_TIMEOUT, orElse: () => Effect.fail(filterFailed()) }),
			)
		})

	/** `kind` is not running, and why: the call is told, and it is not tried again on this call. */
	const fellBack = (kind: NoiseFilterKind, reason: NoiseFallback) => {
		const filter = filterNameOf(kind)
		down.set(filter, reason)
		emit({ _tag: "NoiseUnavailable", filter, reason })
	}

	const cleanNoise = Effect.gen(function* () {
		const track = micTrack()
		if (track === undefined) return
		const { filter: kind } = noisePlan(noise, canKrisp, new Set(down.keys()))
		if (kind !== null) {
			// The filter cleans the mic from here: the browser's own is turned off so the two do not
			// stack (Krisp asks for that itself as it starts, which not every browser does on a live
			// capture), and a mic opened again later (another device) stays without it.
			const failure = yield* setFilter(track, kind).pipe(
				Effect.as(null),
				Effect.catchTag("NoiseFilterError", ({ reason }) =>
					Effect.succeed<NoiseFallback | null>(reason),
				),
			)
			// Started: the browser's own suppression goes off beside it. A capture that refuses that is
			// the mic's failure, not the filter's: the filter stays on.
			if (failure === null) {
				yield* skipped(setCaptureNoise(track, false))
				return
			}
			// The mic was closed, or the call left, while it loaded: nothing failed.
			if (micTrack() !== track) return
			fellBack(kind, failure)
		}
		// Without a filter (not chosen, or not running): the browser's own on, unless the user wants
		// none, and then the filter out of the path. In that order, so the mic is not sent uncleaned
		// in between. Planned again: the filter may just have failed.
		yield* skipped(setCaptureNoise(track, noisePlan(noise, canKrisp, new Set(down.keys())).browser))
		const current = stage
		if (current !== null) yield* skipped(sdkCall("noise", () => current.setNoise(null)))
	})
	/** One change of filter at a time: a second choice waits for the first to land. */
	const applyNoise: Effect.Effect<void> = noiseLock.withPermit(cleanNoise)

	/**
	 * The mic, open and sending. The first time, it is captured and published here, not by the SDK's
	 * switch: a gated mic (a sensitivity, push to talk) is published muted and unmuted once the gate
	 * is in its path, so not a sound leaves before it. The noise filter follows on its own: its model
	 * takes a moment, and until it runs the browser's noise suppression does. A mic the browser hands
	 * over after the call was left is stopped (`capture.ts`).
	 */
	const open: Effect.Effect<boolean, CallControlError> = Effect.gen(function* () {
		if (micTrack() === undefined) {
			const isGated = gateNow().kind !== "open"
			yield* publishCaptured({
				// The browser's own noise suppression until the filter runs, unless the user wants none.
				acquire: () =>
					sdk
						.createLocalAudioTrack({
							...AUDIO_PROCESSING,
							noiseSuppression: noise !== "off",
							voiceIsolation: noise !== "off",
							deviceId: device ?? undefined,
						})
						.then((track) => [track]),
				onFailure: (cause) => new CallControlError({ control: "unmute", message: said(cause) }),
				publish: (track) =>
					Effect.andThen(
						isGated ? sdkCall("unmute", () => track.mute()) : Effect.void,
						sdkCall("unmute", () =>
							room.localParticipant.publishTrack(track, { source: Track.Source.Microphone }),
						),
					),
			})
			const mayOpen = !isGated || (yield* applyGate)
			fork(applyNoise)
			if (!isGated || !mayOpen) return mayOpen
		}
		// A mic published earlier opens behind its gate too, or not at all.
		else if (!(yield* applyGate)) return false
		yield* sdkCall("unmute", () => room.localParticipant.setMicrophoneEnabled(true))
		return true
	})

	return {
		open,
		close: Effect.asVoid(sdkCall("mute", () => room.localParticipant.setMicrophoneEnabled(false))),
		useDevice: (next) => {
			device = next
		},
		setNoise: (mode, retry) =>
			Effect.suspend(() => {
				// A filter chosen again is tried again; what a reconnect repeats is not.
				if (retry) down.clear()
				noise = mode
				return applyNoise
			}),
		setGate: (next) =>
			Effect.suspend(() => {
				input = next
				// Another mode starts with no key down.
				if (next.mode !== "pushToTalk") talking = false
				return Effect.asVoid(applyGate)
			}),
		setTalking: (next) =>
			Effect.suspend(() => {
				talking = next
				return Effect.asVoid(applyGate)
			}),
	} satisfies CallMic
})
