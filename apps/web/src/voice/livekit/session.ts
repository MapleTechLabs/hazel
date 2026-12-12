/**
 * The web's `CallMedia`, on LiveKit's JS SDK: `session(credentials, start)` is a Stream of what the
 * call looks like. Running it joins (`room.ts`), interrupting it leaves. What the app asks of the
 * running call (the mic, deafen, a peer's volume, the devices, stats sampling, the camera, a screen)
 * comes in through `control`, so no switch ever restarts the call.
 *
 * LiveKit's SDK is imported on the first join, so it does not weigh on the app's first download. It
 * runs with the browser's echo cancellation and gain control; noise is the mic's (`mic.ts`).
 */
import type { VoiceCredentials } from "@hazel/domain/rpc"
import { type CallCaptureError, CallJoinError, CallMedia } from "@hazel/shared-screens/voice/media"
import type { VoiceControl, VoiceEvent, VoiceMedia, VoiceStart } from "@hazel/shared-screens/voice/protocol"
import { Clock, Duration, Effect, Fiber, Layer, Match, PubSub, Queue, Stream } from "effect"
import { capabilities, devices, inputLevels } from "../devices"
import { type StatsTotals, summarize } from "../stats"
import { runControls } from "./control-lanes"
import { joinCall } from "./room"
import { loadLiveKit, skipped } from "./sdk"

/** How often a watched connection is read. */
export const STATS_INTERVAL_MS = 2000

/** How long a join may take: a blocked mic prompt or an unreachable server never settles alone. */
const JOIN_TIMEOUT = Duration.seconds(20)

/**
 * Joining the call: LiveKit's SDK, loaded on the first join, then the room (`room.ts`). The session
 * is written over it, so a test can run the session on a call of its own.
 */
const liveKitJoin = (credentials: VoiceCredentials, start: VoiceStart, emit: (event: VoiceEvent) => void) =>
	Effect.flatMap(loadLiveKit, (sdk) => joinCall(sdk, credentials, start, emit))

export type CallJoin = typeof liveKitJoin

const timedOut = () =>
	new CallJoinError({
		reason: "timedOut",
		message: "Joining took too long. Check microphone access and your connection.",
	})

/**
 * The call on `credentials`, joined by `join`, while the stream runs, steered by what `controls`
 * publishes: `Connected` once joined, then every change. Fails with `CallJoinError` when the join
 * does.
 */
export const session = (
	join: CallJoin,
	controls: PubSub.PubSub<VoiceControl>,
	credentials: VoiceCredentials,
	start: VoiceStart,
): Stream.Stream<VoiceEvent, CallJoinError> =>
	Stream.callback<VoiceEvent, CallJoinError>((queue) =>
		Effect.gen(function* () {
			const emit = (event: VoiceEvent) => void Queue.offerUnsafe(queue, event)
			// Given up on after `JOIN_TIMEOUT`: the join is interrupted, and its scope (this stream's)
			// leaves whatever room it entered.
			const call = yield* join(credentials, start, emit).pipe(
				Effect.timeoutOrElse({ duration: JOIN_TIMEOUT, orElse: () => Effect.fail(timedOut()) }),
			)

			// Listening before `Connected` goes out: what the call sends in answer to it is heard.
			const asked = yield* PubSub.subscribe(controls)

			let totals: StatsTotals | null = null
			// A failed read (a connection closing) skips the sample: an empty one would zero the totals,
			// and the next rate would be measured from nothing.
			const sample = call.statsEntries.pipe(
				Effect.flatMap((entries) =>
					Effect.map(Clock.currentTimeMillis, (now) => {
						const reading = summarize(entries, totals, now)
						totals = reading.totals
						emit({ _tag: "SampledStats", stats: reading.stats })
					}),
				),
				skipped,
			)
			let sampler: Fiber.Fiber<never> | null = null
			const setSampling = (enabled: boolean) =>
				Effect.gen(function* () {
					if (enabled === (sampler !== null)) return
					if (sampler !== null) {
						yield* Fiber.interrupt(sampler)
						sampler = null
						return
					}
					totals = null
					sampler = yield* sample.pipe(
						Effect.andThen(Effect.sleep(STATS_INTERVAL_MS)),
						Effect.forever,
						Effect.forkScoped,
					)
				})

			/** This client as the SDK has it, which a switch that failed did not change. */
			const self = () => call.peers().find((peer) => peer.isSelf)
			const isMicOff = () => self()?.isMuted === true
			/**
			 * The mic switch. A mute that failed leaves the mic live, so it is never quiet: refused by
			 * the SDK, or taken and not done, the call is told (`ControlFailed`) and shows the mic as it
			 * is.
			 */
			const setMuted = (muted: boolean) =>
				Effect.gen(function* () {
					const isDone = yield* call.setMuted(muted).pipe(
						Effect.map((isExplained) => isExplained || isMicOff() === muted),
						Effect.catchTag("CallControlError", (error) =>
							Effect.as(Effect.logWarning(`[voice] ${error.control}: ${error.message}`), false),
						),
					)
					if (isDone) return
					// A mic that would not close is not deafened either: the others read that as off.
					if (muted && self()?.isDeafened === true) yield* call.setDeafened(false)
					const now = self()
					emit({
						_tag: "ControlFailed",
						control: muted ? "mute" : "unmute",
						// Unknown reads as live: the one wrong answer is a mic shown off that is on.
						isMuted: now?.isMuted ?? false,
						isDeafened: now?.isDeafened ?? false,
					})
				})

			/**
			 * The camera or a screen share. One that would not start is told to the call, which shows
			 * what the people carry and so never a camera that is not on. A screen picker the user
			 * closed is their answer, not a failure (`room.ts`).
			 */
			const setMedia = <R>(media: VoiceMedia, run: Effect.Effect<void, CallCaptureError, R>) =>
				run.pipe(
					Effect.catchTag("CallCaptureError", ({ reason }) =>
						Effect.sync(() => emit({ _tag: "MediaFailed", media, reason })),
					),
				)

			const apply = (control: VoiceControl) =>
				Match.valueTags(control, {
					SetMuted: ({ muted }) => setMuted(muted),
					// Deafened tells the others the mic is off, so it waits for a mic that is. The call
					// sends the mic first then: a mute that failed has already said so.
					SetDeafened: ({ deafened }) =>
						deafened && !isMicOff() ? Effect.void : call.setDeafened(deafened),
					SetPeerVolume: ({ peerId, volume }) => call.setPeerVolume(peerId, volume),
					SetSampling: ({ enabled }) => setSampling(enabled),
					SetInputDevice: ({ deviceId }) => skipped(call.setInput(deviceId)),
					SetOutputDevice: ({ deviceId }) => skipped(call.setOutput(deviceId)),
					// Said when it fails: a camera that was on and could not be moved anywhere is off now.
					SetCameraDevice: ({ deviceId }) => setMedia("camera", call.setCameraDevice(deviceId)),
					// Not waited for: a filter's model takes a moment, and the key must not wait on it.
					SetNoise: ({ mode, retry }) =>
						Effect.asVoid(Effect.forkScoped(call.setNoise(mode, retry))),
					SetInput: ({ input }) => call.setGate(input),
					SetTalking: ({ talking }) => call.setTalking(talking),
					SetCamera: ({ enabled }) => setMedia("camera", call.setCamera(enabled)),
					SetScreenShare: ({ enabled }) => setMedia("screen", call.setScreenShare(enabled)),
				})
			// The camera and a screen share in lanes of their own: a prompt or a picker left open holds
			// back no mute (`control-lanes.ts`).
			yield* runControls(Stream.fromSubscription(asked), apply)

			emit({ _tag: "Connected", peers: call.peers() })
		}),
	)

/**
 * Everything the call takes from this browser: the call itself, the devices plugged in, a
 * microphone's level, and what this browser can do for the mic.
 */
export const liveKitMediaLayer = Layer.effect(
	CallMedia,
	Effect.map(PubSub.unbounded<VoiceControl>(), (controls) =>
		CallMedia.of({
			session: (credentials, start) => session(liveKitJoin, controls, credentials, start),
			control: (control) => Effect.asVoid(PubSub.publish(controls, control)),
			devices,
			inputLevels,
			capabilities,
		}),
	),
)
