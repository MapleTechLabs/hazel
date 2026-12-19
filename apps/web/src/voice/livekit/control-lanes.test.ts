import type { VoiceControl } from "@hazel/shared-screens/voice/protocol"
import { Deferred, Effect, Queue, Stream } from "effect"
import { describe, expect, test } from "vitest"
import { laneOf, runControls } from "./control-lanes"

/** What a running call is asked, while the browser holds a capture prompt open. */

const muted: VoiceControl = { _tag: "SetMuted", muted: true }
const released: VoiceControl = { _tag: "SetTalking", talking: false }
const share: VoiceControl = { _tag: "SetScreenShare", enabled: true }
const cameraOn: VoiceControl = { _tag: "SetCamera", enabled: true }
const cameraPick: VoiceControl = { _tag: "SetCameraDevice", deviceId: "cam-2" }

describe("the lanes", () => {
	test("the camera and its device share a lane, a screen has its own, the rest is the call's", () => {
		expect([cameraOn, cameraPick, share, muted, released].map(laneOf)).toEqual([
			"camera",
			"camera",
			"screen",
			"call",
			"call",
		])
		expect(laneOf({ _tag: "SetDeafened", deafened: true })).toBe("call")
	})

	test("a screen picker left open holds back neither the mic nor the camera", () =>
		Effect.gen(function* () {
			const controls = yield* Queue.unbounded<VoiceControl>()
			const picker = yield* Deferred.make<void>()
			const opened = yield* Deferred.make<void>()
			const applied = yield* Queue.unbounded<string>()
			yield* runControls(Stream.fromQueue(controls), (control) =>
				Effect.gen(function* () {
					if (control._tag === "SetScreenShare") {
						yield* Deferred.succeed(opened, undefined)
						yield* Deferred.await(picker)
					}
					yield* Queue.offer(applied, control._tag)
				}),
			)
			yield* Queue.offer(controls, share)
			yield* Deferred.await(opened)
			yield* Queue.offerAll(controls, [muted, released, cameraOn])
			// The picker is still open: the mic closed all the same, and the camera turned on.
			expect(yield* Queue.takeN(applied, 3)).toEqual(["SetMuted", "SetTalking", "SetCamera"])
			yield* Deferred.succeed(picker, undefined)
			expect(yield* Queue.take(applied)).toBe("SetScreenShare")
			expect(yield* Queue.size(applied)).toBe(0)
		}).pipe(Effect.scoped, Effect.runPromise))

	test("a camera prompt holds back the mic no more, and its own lane keeps its order", () =>
		Effect.gen(function* () {
			const controls = yield* Queue.unbounded<VoiceControl>()
			const prompt = yield* Deferred.make<void>()
			const opened = yield* Deferred.make<void>()
			const applied = yield* Queue.unbounded<VoiceControl>()
			yield* runControls(Stream.fromQueue(controls), (control) =>
				Effect.gen(function* () {
					if (control._tag === "SetCamera" && control.enabled) {
						yield* Deferred.succeed(opened, undefined)
						yield* Deferred.await(prompt)
					}
					yield* Queue.offer(applied, control)
				}),
			)
			const cameraOff: VoiceControl = { _tag: "SetCamera", enabled: false }
			yield* Queue.offer(controls, cameraOn)
			yield* Deferred.await(opened)
			yield* Queue.offerAll(controls, [cameraPick, cameraOff, muted])
			expect(yield* Queue.take(applied)).toEqual(muted)
			yield* Deferred.succeed(prompt, undefined)
			// On, then the pick, then off: as asked, so the camera ends off.
			expect(yield* Queue.takeN(applied, 3)).toEqual([cameraOn, cameraPick, cameraOff])
			expect(yield* Queue.size(applied)).toBe(0)
		}).pipe(Effect.scoped, Effect.runPromise))

	test("the call's own controls keep their order", () =>
		Effect.gen(function* () {
			const controls = yield* Queue.unbounded<VoiceControl>()
			const applied = yield* Queue.unbounded<string>()
			yield* runControls(Stream.fromQueue(controls), (control) =>
				Effect.asVoid(Queue.offer(applied, control._tag)),
			)
			yield* Queue.offerAll(controls, [
				muted,
				{ _tag: "SetDeafened", deafened: true },
				{ _tag: "SetDeafened", deafened: false },
				{ _tag: "SetMuted", muted: false },
			])
			expect(yield* Queue.takeN(applied, 4)).toEqual([
				"SetMuted",
				"SetDeafened",
				"SetDeafened",
				"SetMuted",
			])
			expect(yield* Queue.size(applied)).toBe(0)
		}).pipe(Effect.scoped, Effect.runPromise))
})
