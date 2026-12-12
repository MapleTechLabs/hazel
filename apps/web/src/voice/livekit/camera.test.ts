import { CallCaptureError } from "@hazel/shared-screens/voice/media"
import { Effect, Exit } from "effect"
import { describe, expect, test } from "vitest"
import { type CameraPort, makeCamera as makeCameraEffect } from "./camera"

/** The camera, its calls run to their end: a failure rejects with the `CallCaptureError`. */
const makeCamera = (port: CameraPort, initial: string | null) => {
	const camera = Effect.runSync(makeCameraEffect(port, initial))
	return {
		setEnabled: (enabled: boolean) => Effect.runPromise(camera.setEnabled(enabled)),
		setDevice: (device: string | null) => Effect.runPromise(camera.setDevice(device)),
	}
}

/** A capture the browser refused, as LiveKit's side reports it. */
const refusal = (name: string) =>
	new CallCaptureError({
		media: "camera",
		reason:
			name === "NotAllowedError" ? "denied" : name === "OverconstrainedError" ? "missing" : "failed",
	})

/**
 * The camera's device, on a camera that behaves as LiveKit's does: the device asked for is taken
 * only by the first capture. After that the publication is muted and unmuted, on the device its
 * track holds, and what `setEnabled` is passed is ignored.
 */
const fakeCamera = (plugged: ReadonlyArray<string>) => {
	const state = {
		/** The publication's device once the camera was on; null before. */
		published: null as string | null,
		isOn: false,
		/** The device capturing now; null while off. */
		capturing: null as string | null,
		plugged: [...plugged],
	}
	const open = (deviceId: string | null) => {
		const target = deviceId ?? state.plugged[0]
		return target === undefined || !state.plugged.includes(target)
			? Exit.fail(refusal("OverconstrainedError"))
			: Exit.succeed(target)
	}
	const port: CameraPort = {
		track: () =>
			state.published === null
				? undefined
				: {
						setDevice: (deviceId) =>
							Effect.sync(() => {
								state.published = deviceId
								// A muted track waits for its unmute. One that is on restarts: it stops
								// what it captures first, so a device that will not open leaves nothing.
								if (!state.isOn) return true
								state.capturing = null
								const opened = open(deviceId)
								if (Exit.isFailure(opened)) return false
								state.capturing = opened.value
								return true
							}),
					},
		setEnabled: (enabled, deviceId) =>
			Effect.suspend(() => {
				if (!enabled) {
					state.isOn = false
					state.capturing = null
					return Effect.void
				}
				// An existing publication is unmuted where it was: the device passed now is ignored.
				return Effect.map(open(state.published ?? deviceId), (target) => {
					state.published = target
					state.isOn = true
					state.capturing = target
				})
			}),
		firstCamera: Effect.sync(() => state.plugged[0] ?? null),
	}
	return { state, port }
}

describe("the camera's device", () => {
	test("a camera never on opens on the one picked, or the system's with none picked", async () => {
		const picked = fakeCamera(["a", "b"])
		await makeCamera(picked.port, "b").setEnabled(true)
		expect(picked.state.capturing).toBe("b")
		const system = fakeCamera(["a", "b"])
		await makeCamera(system.port, null).setEnabled(true)
		expect(system.state.capturing).toBe("a")
	})

	test("a camera that is on moves to the one picked", async () => {
		const { state, port } = fakeCamera(["a", "b"])
		const camera = makeCamera(port, null)
		await camera.setEnabled(true)
		await camera.setDevice("b")
		expect(state.capturing).toBe("b")
		// Back to the system's: the first listed.
		await camera.setDevice(null)
		expect(state.capturing).toBe("a")
	})

	test("on, off, another camera picked, on again: the one picked opens", async () => {
		const { state, port } = fakeCamera(["a", "b"])
		const camera = makeCamera(port, "a")
		await camera.setEnabled(true)
		expect(state.capturing).toBe("a")
		await camera.setEnabled(false)
		// Picked while off: nothing is captured for it.
		await camera.setDevice("b")
		expect(state.capturing).toBeNull()
		await camera.setEnabled(true)
		expect(state.capturing).toBe("b")
	})

	test("a picked camera that is gone gives way to the system's, first time and after an off", async () => {
		const first = fakeCamera(["a"])
		await makeCamera(first.port, "gone").setEnabled(true)
		expect(first.state.capturing).toBe("a")

		const { state, port } = fakeCamera(["a", "b"])
		const camera = makeCamera(port, "b")
		await camera.setEnabled(true)
		await camera.setEnabled(false)
		state.plugged = ["a"]
		await camera.setEnabled(true)
		expect(state.capturing).toBe("a")
	})

	test("a camera that is on, moved to one that will not open, gets the system's and says nothing", async () => {
		const { state, port } = fakeCamera(["a", "b"])
		const camera = makeCamera(port, "b")
		await camera.setEnabled(true)
		expect(state.capturing).toBe("b")
		// Listed a moment ago, unplugged since: the switch stops B and cannot open the pick.
		await camera.setDevice("gone")
		expect(state.capturing).toBe("a")
		expect(state.isOn).toBe(true)
		// The pick is given up: off and on again is the system's too.
		await camera.setEnabled(false)
		await camera.setEnabled(true)
		expect(state.capturing).toBe("a")
	})

	test("a live switch the browser answers with another device is a failed one", async () => {
		const { state, port } = fakeCamera(["a", "b"])
		const stubborn: CameraPort = {
			...port,
			track: () => {
				const track = port.track()
				return track === undefined
					? undefined
					: {
							setDevice: (deviceId) =>
								deviceId === "b" ? Effect.succeed(false) : track.setDevice(deviceId),
						}
			},
		}
		const camera = makeCamera(stubborn, "a")
		await camera.setEnabled(true)
		await camera.setDevice("b")
		expect(state.capturing).toBe("a")
	})

	test("moved to one that will not open with no other to fall back to: turned off, and said", async () => {
		const { state, port } = fakeCamera(["a"])
		const camera = makeCamera(port, null)
		await camera.setEnabled(true)
		// Its one camera is taken away mid-call, and a pick lands on nothing.
		state.plugged = []
		await expect(camera.setDevice("gone")).rejects.toMatchObject({ reason: "failed" })
		// Not left on with no picture: the others see the camera off.
		expect(state.isOn).toBe(false)
		expect(state.capturing).toBeNull()
	})

	test("a pick made while the camera is off is never a failure: nothing is opened for it", async () => {
		const { state, port } = fakeCamera(["a", "b"])
		const camera = makeCamera(port, "a")
		await camera.setEnabled(true)
		await camera.setEnabled(false)
		await camera.setDevice("gone")
		expect(state.capturing).toBeNull()
		// It is found gone when the camera is turned on, and the system's opens.
		await camera.setEnabled(true)
		expect(state.capturing).toBe("a")
	})

	test("no camera at all, or a refusal, is the caller's to say", async () => {
		const none = fakeCamera([])
		await expect(makeCamera(none.port, null).setEnabled(true)).rejects.toMatchObject({
			reason: "missing",
		})
		const refused: CameraPort = {
			track: () => undefined,
			setEnabled: () => Effect.fail(refusal("NotAllowedError")),
			firstCamera: Effect.succeed("a"),
		}
		await expect(makeCamera(refused, "a").setEnabled(true)).rejects.toMatchObject({
			reason: "denied",
		})
	})
})
