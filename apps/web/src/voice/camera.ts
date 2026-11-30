/**
 * Which camera a call's camera is, kept apart from the SDK (`engine.ts` gives it LiveKit's side as
 * a `CameraPort`) so it is tested without one (`camera.test.ts`).
 *
 * LiveKit takes a device when it first captures a camera, and never again: turning a camera off
 * mutes its publication, and turning it on unmutes that publication on the device it had, whatever
 * is asked for then. So a pick is written to the published track itself, on or off: a track that is
 * on moves at once, one that is off opens on it. The device is asked for exactly: asked as a
 * preference, a browser keeps the camera it has. A camera that is gone (unplugged since it was
 * picked) is the system's, which for a camera is the first the browser lists: cameras have no
 * `default` alias.
 */
import { mediaFailureOf } from "./protocol"

/** The published camera's track: on, or muted (off, its publication kept). */
export interface CameraTrack {
	/** Capture from `deviceId` exactly; false, or a rejection, when the browser did not move to it. */
	readonly setDevice: (deviceId: string) => Promise<boolean>
}

export interface CameraPort {
	/** The camera's track while it has a publication; undefined before the camera was ever on. */
	readonly track: () => CameraTrack | undefined
	/** Turn the camera on or off. `deviceId` is where a first capture opens (null: the system's). */
	readonly setEnabled: (enabled: boolean, deviceId: string | null) => Promise<void>
	/** The first camera the browser lists; null with none. */
	readonly firstCamera: () => Promise<string | null>
}

export interface Camera {
	/** On or off; rejects when it would not start (refused, or no camera at all). */
	readonly setEnabled: (enabled: boolean) => Promise<void>
	/** The camera to use (null: the system's), now and for the next time it is turned on. */
	readonly setDevice: (deviceId: string | null) => Promise<void>
}

/** The camera could not be moved to any camera, and was turned off: a live camera with no picture helps nobody. */
export class CameraLost extends Error {
	override readonly name = "NotReadableError"
}

export const makeCamera = (port: CameraPort, initial: string | null): Camera => {
	let chosen = initial
	const moved = (track: CameraTrack, deviceId: string) => track.setDevice(deviceId).catch(() => false)
	/**
	 * The publication's track on `deviceId` (null: the system's); a camera never on has none yet.
	 * A track that is on stops capturing before it opens the new device, so a device that will not
	 * open leaves it with no picture at all. It then gets the system's camera; and if that will not
	 * open either the camera is turned off and the failure is the caller's to say.
	 */
	const point = async (deviceId: string | null) => {
		const track = port.track()
		if (track === undefined) return
		const first = await port.firstCamera()
		const target = deviceId ?? first
		if (target === null || (await moved(track, target))) return
		chosen = null
		if (first !== null && first !== target && (await moved(track, first))) return
		await port.setEnabled(false, null).catch(() => undefined)
		throw new CameraLost("The camera could not be opened on any device.")
	}
	return {
		setDevice: async (deviceId) => {
			chosen = deviceId
			await point(deviceId)
		},
		setEnabled: async (enabled) => {
			if (!enabled) return port.setEnabled(false, null)
			try {
				await port.setEnabled(true, chosen)
			} catch (cause) {
				// The chosen camera is gone: the system's, on the publication too if there is one.
				const isGone =
					chosen !== null && cause instanceof Error && mediaFailureOf(cause.name) === "missing"
				if (!isGone) throw cause
				chosen = null
				await point(null)
				await port.setEnabled(true, null)
			}
		},
	}
}
