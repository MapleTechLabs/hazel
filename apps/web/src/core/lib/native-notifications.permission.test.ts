// @vitest-environment jsdom
import { Effect } from "effect"
import { describe, expect, it, vi } from "vitest"
import { makeNativeNotifications, type NotificationPlugin } from "./native-notifications"

/** A desktop whose notification plugin rejects its permission check (a broken plugin, not a "no"). */
const brokenPlugin: NotificationPlugin = {
	isPermissionGranted: () => Promise.reject(new Error("plugin gone")),
	requestPermission: () => Promise.reject(new Error("plugin gone")),
	sendNotification: () => undefined,
	onAction: () => Promise.reject(new Error("plugin gone")),
	registerActionTypes: () => Promise.resolve(),
}

describe("a notification plugin that fails its permission check", () => {
	it("fails the send, so the event is tried again, rather than reading as a denial", async () => {
		vi.spyOn(document, "hasFocus").mockReturnValue(false)
		const notifications = await Effect.runPromise(makeNativeNotifications(brokenPlugin))
		const result = await Effect.runPromise(notifications.send({ title: "T", body: "B" }))
		expect(result.status).toBe("failed")
		expect(result.reason).toBe("error")
		expect(await Effect.runPromise(notifications.test)).toBe(false)
	})
})

describe("a notification while the user is being asked for permission", () => {
	it("answers at once as not allowed, rather than wait for the answer and send with the rest", async () => {
		vi.spyOn(document, "hasFocus").mockReturnValue(false)
		let answer: ((value: "granted") => void) | undefined
		const sent = vi.fn()
		const asking: NotificationPlugin = {
			isPermissionGranted: () => Promise.resolve(false),
			requestPermission: () => new Promise((resolve) => (answer = resolve)),
			sendNotification: sent,
			onAction: () => Promise.resolve({ unregister: () => Promise.resolve() } as never),
			registerActionTypes: () => Promise.resolve(),
		}
		const notifications = await Effect.runPromise(makeNativeNotifications(asking))
		const started = Effect.runPromise(notifications.start)
		await vi.waitFor(() => expect(answer).not.toBe(undefined))
		const result = await Effect.runPromise(notifications.send({ title: "T", body: "B" }))
		expect(result.status).not.toBe("sent")
		expect(sent).not.toHaveBeenCalled()
		answer?.("granted")
		expect(await started).toBe(true)
	})
})
