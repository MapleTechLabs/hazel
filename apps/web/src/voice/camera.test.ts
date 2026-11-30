import { describe, expect, test } from "vitest"
import { type CameraPort, makeCamera } from "./camera"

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
		if (target === undefined || !state.plugged.includes(target))
			throw Object.assign(new Error("no such camera"), { name: "OverconstrainedError" })
		return target
	}
	const port: CameraPort = {
		track: () =>
			state.published === null
				? undefined
				: {
						setDevice: async (deviceId) => {
							state.published = deviceId
							// A track that is on restarts on it; a muted one waits for its unmute.
							if (state.isOn) state.capturing = open(deviceId)
							return true
						},
					},
		setEnabled: async (enabled, deviceId) => {
			if (!enabled) {
				state.isOn = false
				state.capturing = null
				return
			}
			// An existing publication is unmuted where it was: the device passed now is ignored.
			const target = open(state.published ?? deviceId)
			state.published = target
			state.isOn = true
			state.capturing = target
		},
		firstCamera: async () => state.plugged[0] ?? null,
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

	test("no camera at all, or a refusal, is the caller's to say", async () => {
		const none = fakeCamera([])
		await expect(makeCamera(none.port, null).setEnabled(true)).rejects.toMatchObject({
			name: "OverconstrainedError",
		})
		const refused: CameraPort = {
			track: () => undefined,
			setEnabled: async () => {
				throw Object.assign(new Error("denied"), { name: "NotAllowedError" })
			},
			firstCamera: async () => "a",
		}
		await expect(makeCamera(refused, "a").setEnabled(true)).rejects.toMatchObject({
			name: "NotAllowedError",
		})
	})
})
