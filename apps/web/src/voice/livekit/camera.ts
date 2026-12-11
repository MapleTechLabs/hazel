/**
 * Which camera a call's camera is, kept apart from the SDK (`room.ts` gives it LiveKit's side as a
 * `CameraPort`) so it is tested without one (`camera.test.ts`).
 *
 * LiveKit takes a device when it first captures a camera, and never again: turning a camera off
 * mutes its publication, and turning it on unmutes that publication on the device it had, whatever
 * is asked for then. So a pick is written to the published track itself, on or off: a track that is
 * on moves at once, one that is off opens on it. The device is asked for exactly: asked as a
 * preference, a browser keeps the camera it has. A camera that is gone (unplugged since it was
 * picked) is the system's, which for a camera is the first the browser lists: cameras have no
 * `default` alias.
 */
import { CallCaptureError } from "@hazel/shared-screens/voice/media"
import { Effect, Ref } from "effect"

/** The published camera's track: on, or muted (off, its publication kept). */
export interface CameraTrack {
	/** Capture from `device` exactly; false when the browser did not move to it (or refused). */
	readonly setDevice: (device: string) => Effect.Effect<boolean>
}

export interface CameraPort {
	/** The camera's track while it has a publication; undefined before the camera was ever on. */
	readonly track: () => CameraTrack | undefined
	/** Turn the camera on or off. `device` is where a first capture opens (null: the system's). */
	readonly setEnabled: (enabled: boolean, device: string | null) => Effect.Effect<void, CallCaptureError>
	/** The first camera the browser lists; null with none. */
	readonly firstCamera: Effect.Effect<string | null>
}

export interface Camera {
	/** On or off; fails when it would not start (refused, or no camera at all). */
	readonly setEnabled: (enabled: boolean) => Effect.Effect<void, CallCaptureError>
	/** The camera to use (null: the system's), now and for the next time it is turned on. */
	readonly setDevice: (device: string | null) => Effect.Effect<void, CallCaptureError>
}

/** The camera could not be moved to any camera, and was turned off: a live camera with no picture helps nobody. */
const lost = new CallCaptureError({ media: "camera", reason: "failed" })

export const makeCamera = (port: CameraPort, initial: string | null): Effect.Effect<Camera> =>
	Effect.map(Ref.make(initial), (chosen) => {
		/**
		 * The publication's track on `device` (null: the system's); a camera never on has none yet.
		 * A track that is on stops capturing before it opens the new device, so a device that will not
		 * open leaves it with no picture at all. It then gets the system's camera; and if that will not
		 * open either the camera is turned off and the failure is the caller's to say.
		 */
		const point = Effect.fn("Camera.point")(function* (device: string | null) {
			const track = port.track()
			if (track === undefined) return
			const first = yield* port.firstCamera
			const target = device ?? first
			if (target === null || (yield* track.setDevice(target))) return
			yield* Ref.set(chosen, null)
			if (first !== null && first !== target && (yield* track.setDevice(first))) return
			// Off: a camera that will not open anywhere is not left on with no picture.
			yield* port.setEnabled(false, null).pipe(Effect.catchTag("CallCaptureError", () => Effect.void))
			return yield* lost
		})
		return {
			setDevice: (device) => Effect.andThen(Ref.set(chosen, device), point(device)),
			setEnabled: (enabled) =>
				!enabled
					? port.setEnabled(false, null)
					: Effect.flatMap(Ref.get(chosen), (device) =>
							port.setEnabled(true, device).pipe(
								// The chosen camera is gone: the system's, on the publication too if there is one.
								Effect.catchTag("CallCaptureError", (error) =>
									device === null || error.reason !== "missing"
										? Effect.fail(error)
										: Ref.set(chosen, null).pipe(
												Effect.andThen(point(null)),
												Effect.andThen(port.setEnabled(true, null)),
											),
								),
							),
						),
		}
	})
