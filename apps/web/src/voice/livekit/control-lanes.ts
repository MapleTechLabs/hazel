/**
 * The order a running call takes what it is asked (`VoiceControl`, `session.ts`). One thing at a
 * time, in the order asked, within a lane; the lanes run beside each other.
 *
 * The camera and a screen share wait on the browser: a permission prompt, or a picker the user
 * may leave open. Nothing about the mic may wait behind that: a mute, or a push-to-talk key let go,
 * closes the mic now. So each capture has a lane of its own, and everything else is the call's.
 */
import type { VoiceControl } from "@hazel/shared-screens/voice/protocol"
import { Effect, Match, Queue, type Scope, Stream } from "effect"

export type ControlLane = "call" | "camera" | "screen"

export const laneOf = (control: VoiceControl): ControlLane =>
	Match.value(control._tag).pipe(
		// The camera's device with the camera: a pick made while it turns on lands after it.
		Match.whenOr("SetCamera", "SetCameraDevice", () => "camera" as const),
		Match.when("SetScreenShare", () => "screen" as const),
		Match.orElse(() => "call" as const),
	)

/**
 * Applies every control taken from `controls`, each lane in its own order, until the scope closes.
 * It is listening once this returns.
 */
export const runControls = <R>(
	controls: Stream.Stream<VoiceControl>,
	apply: (control: VoiceControl) => Effect.Effect<void, never, R>,
): Effect.Effect<void, never, Scope.Scope | R> =>
	Effect.gen(function* () {
		const camera = yield* Queue.unbounded<VoiceControl>()
		const screen = yield* Queue.unbounded<VoiceControl>()
		for (const lane of [camera, screen])
			yield* Stream.fromQueue(lane).pipe(Stream.runForEach(apply), Effect.forkScoped)
		yield* controls.pipe(
			Stream.runForEach((control) =>
				Match.value(laneOf(control)).pipe(
					Match.when("call", () => apply(control)),
					Match.when("camera", () => Queue.offer(camera, control)),
					Match.when("screen", () => Queue.offer(screen, control)),
					Match.exhaustive,
				),
			),
			Effect.forkScoped,
		)
	})
