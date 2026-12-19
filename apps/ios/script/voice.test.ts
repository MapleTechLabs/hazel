import { KeyValue } from "@hazel/client-data/platform"
import { ChannelId } from "@hazel/schema"
import { VoicePresence } from "@hazel/shared-screens/app/voice"
import { CallHost } from "@hazel/shared-screens/voice/host"
import { CallMedia } from "@hazel/shared-screens/voice/media"
import type { VoiceEvent, VoiceStart } from "@hazel/shared-screens/voice/protocol"
import { Duration, Effect, Fiber, Layer, Option, Queue, Result, Stream } from "effect"
import { TestClock } from "effect/testing"
import { afterAll, beforeEach, describe, expect, it } from "vitest"
import type { AppShell, ShellVoice } from "./shell"
import {
	appCallName,
	callRequests,
	eventsOf,
	hostJoin,
	hostLeave,
	type NativeSnapshot,
	phoneCallLayer,
	RING_EVERY_MS,
	systemCallName,
} from "./voice"

const channelId = ChannelId.make("00000005-0000-4000-8000-000000000001")

/** The shell's voice member: records what it is asked and keeps the snapshot listener. */
const asked: Array<string> = []
let listener: ((json: string) => void) | null = null
let canShareScreen = false
const voice: ShellVoice = {
	connect: (url, token, channelId, name, muted, deafened, onSnapshot) => {
		asked.push(`connect ${url} ${token} ${channelId} ${name} muted=${muted} deafened=${deafened}`)
		listener = onSnapshot
	},
	setMuted: (muted) => asked.push(`muted ${muted}`),
	setDeafened: (deafened) => asked.push(`deafened ${deafened}`),
	setPeerVolume: (identity, volume) => asked.push(`volume ${identity} ${volume}`),
	setOutput: (id) => asked.push(`output ${id}`),
	setCamera: (enabled) => asked.push(`camera ${enabled}`),
	setCameraPosition: (position) => asked.push(`camera position ${position}`),
	setScreenShare: (enabled) => asked.push(`screen ${enabled}`),
	disconnect: () => asked.push("disconnect"),
	cue: (name, volume) => asked.push(`cue ${name} ${volume}`),
	systemRings: false,
	get canShareScreen() {
		return canShareScreen
	},
}
const globals = globalThis as { __native?: { shell: Partial<AppShell> } }
globals.__native = { shell: { voice } }
afterAll(() => {
	delete globals.__native
})
beforeEach(() => {
	asked.length = 0
	listener = null
	canShareScreen = false
})

const kept = new Map<string, string>()
const keyValue = Layer.succeed(KeyValue, {
	get: (key) => kept.get(key) ?? null,
	set: (key, value) => void kept.set(key, value),
	remove: (key) => void kept.delete(key),
})

const general = { type: "public", name: "general", organizationName: "Acme" }
const layer = phoneCallLayer({ channelOf: (id) => (id === channelId ? general : undefined) }).pipe(
	Layer.provide(keyValue),
)

/** A person in a snapshot; a picture's id rides on it while a camera or a screen shows. */
interface SnapshotPeer {
	readonly id: string
	readonly name: string
	readonly isSelf: boolean
	readonly isMuted: boolean
	readonly isDeafened: boolean
	readonly isSpeaking: boolean
	readonly cameraTrack?: string
	readonly screenTrack?: string
}

const peer = (id: string, isSelf = false): SnapshotPeer => ({
	id,
	name: id,
	isSelf,
	isMuted: false,
	isDeafened: false,
	isSpeaking: false,
})

/** What a snapshot may carry beyond its phase and peers. */
interface SnapshotMore {
	readonly reason?: string
	readonly quality?: string
	readonly ask?: "mute" | "unmute"
	readonly micDenied?: boolean
	readonly outputs?: ReadonlyArray<{ readonly id: string; readonly label: string; readonly kind: string }>
	readonly failure?: {
		readonly media: "camera" | "screen"
		readonly reason: "denied" | "missing" | "failed"
	}
}

const snapshot = (phase: string, peers: ReadonlyArray<SnapshotPeer>, more: SnapshotMore = {}) =>
	JSON.stringify({ phase, peers, outputs: [], micDenied: false, ...more })

const start: VoiceStart = {
	channelId,
	name: "general",
	muted: false,
	deafened: false,
	inputId: null,
	outputId: null,
	cameraId: null,
	peerVolumes: {},
	noise: "standard",
	input: { mode: "voice", sensitivity: null },
}
const credentials = { url: "wss://lk", token: "t", roomName: "r" }

/** Lets the snapshot listener and the forked control reader run. */
const settle = Effect.sleep("5 millis")

/** Everything the requests queue holds now. */
const drainRequests = Effect.map(Queue.clear(callRequests), (taken) => Array.from(taken))

describe("phone CallMedia", () => {
	it("joins under the system's name, reports the call, follows controls, and leaves on interrupt", async () => {
		const events: Array<VoiceEvent> = []
		await Effect.gen(function* () {
			const media = yield* CallMedia
			const session = yield* media.session(credentials, start).pipe(
				Stream.runForEach((event) => Effect.sync(() => events.push(event))),
				Effect.forkChild,
			)
			yield* settle
			expect(asked).toContain(
				"connect wss://lk t " + channelId + " #general · Acme muted=false deafened=false",
			)

			listener?.(snapshot("connecting", []))
			listener?.(snapshot("connected", [peer("ada", true)], { quality: "good" }))
			listener?.(snapshot("connected", [peer("ada", true), peer("grace")]))
			listener?.(snapshot("reconnecting", [peer("ada", true), peer("grace")]))
			listener?.(snapshot("connected", [peer("ada", true), peer("grace")]))
			yield* settle
			expect(events.map((event) => event._tag)).toEqual([
				"Connected",
				"ChangedQuality",
				"ChangedPeers",
				"Reconnecting",
				"Connected",
			])

			yield* media.control({ _tag: "SetMuted", muted: true })
			yield* media.control({ _tag: "SetPeerVolume", peerId: "grace", volume: 0.5 })
			yield* media.control({ _tag: "SetOutputDevice", deviceId: null })
			yield* media.control({ _tag: "SetOutputDevice", deviceId: "speaker" })
			yield* settle
			expect(asked.slice(-4)).toEqual([
				"muted true",
				"volume grace 0.5",
				"output system",
				"output speaker",
			])

			// The system's mute button asks the call, which decides as for its own button.
			listener?.(snapshot("connected", [peer("ada", true)], { ask: "unmute" }))
			expect(yield* drainRequests).toEqual([{ _tag: "SetVoiceMuted", muted: false }])

			yield* Fiber.interrupt(session)
			expect(asked.at(-1)).toBe("disconnect")
		}).pipe(Effect.provide(layer), Effect.scoped, Effect.runPromise)
	})

	it("fails a join that never connected, and ends quietly when left", async () => {
		await Effect.gen(function* () {
			const media = yield* CallMedia
			const failing = yield* media
				.session(credentials, start)
				.pipe(Stream.runCollect, Effect.result, Effect.forkChild)
			yield* settle
			listener?.(snapshot("disconnected", [], { reason: "failed" }))
			const failed = yield* Fiber.join(failing)
			expect(Result.isFailure(failed) && failed.failure._tag).toBe("CallJoinError")

			const leaving = yield* media.session(credentials, start).pipe(Stream.runCollect, Effect.forkChild)
			yield* settle
			listener?.(snapshot("connected", [peer("ada", true)]))
			listener?.(snapshot("disconnected", [], { reason: "ended" }))
			expect(Array.from(yield* Fiber.join(leaving)).map((event) => event._tag)).toEqual(["Connected"])
		}).pipe(Effect.provide(layer), Effect.scoped, Effect.runPromise)
	})

	it("tells the user an unmute the system will not give, and lists the outputs", async () => {
		const events: Array<VoiceEvent> = []
		await Effect.gen(function* () {
			const media = yield* CallMedia
			yield* media.session(credentials, start).pipe(
				Stream.runForEach((event) => Effect.sync(() => events.push(event))),
				Effect.forkChild,
			)
			yield* settle
			listener?.(
				snapshot("connected", [peer("ada", true)], {
					micDenied: true,
					outputs: [{ id: "speaker", label: "Speaker", kind: "speaker" }],
				}),
			)
			yield* media.control({ _tag: "SetMuted", muted: false })
			yield* settle
			expect(events.at(-1)).toEqual({
				_tag: "ControlFailed",
				control: "unmute",
				isMuted: true,
				isDeafened: false,
			})
			const devices = yield* media.devices.pipe(Stream.take(1), Stream.runHead)
			expect(Option.getOrThrow(devices)).toMatchObject({
				outputs: [{ id: "speaker", label: "Speaker" }],
				canPickOutput: true,
				micAccess: "denied",
			})
		}).pipe(Effect.provide(layer), Effect.scoped, Effect.runPromise)
	})

	it("turns the camera on and over, passes the peers' video, and tells a camera that failed", async () => {
		const events: Array<VoiceEvent> = []
		await Effect.gen(function* () {
			const media = yield* CallMedia
			yield* media.session(credentials, start).pipe(
				Stream.runForEach((event) => Effect.sync(() => events.push(event))),
				Effect.forkChild,
			)
			yield* settle
			listener?.(snapshot("connected", [peer("ada", true)]))
			yield* media.control({ _tag: "SetCamera", enabled: true })
			yield* media.control({ _tag: "SetCameraDevice", deviceId: "back" })
			yield* media.control({ _tag: "SetCameraDevice", deviceId: null })
			yield* settle
			expect(asked.filter((line) => line.startsWith("camera"))).toEqual([
				"camera true",
				"camera position back",
				"camera position front",
			])
			const devices = yield* media.devices.pipe(Stream.take(1), Stream.runHead)
			expect(Option.getOrThrow(devices).cameras.map((camera) => camera.id)).toEqual(["front", "back"])

			listener?.(
				snapshot("connected", [
					peer("ada", true),
					{ ...peer("grace"), cameraTrack: "TR_cam", screenTrack: "TR_screen" },
				]),
			)
			listener?.(
				snapshot("connected", [peer("ada", true)], {
					failure: { media: "camera", reason: "denied" },
				}),
			)
			listener?.(
				snapshot("connected", [peer("ada", true)], {
					failure: { media: "screen", reason: "failed" },
				}),
			)
			yield* settle
			const changed = events.filter((event) => event._tag === "ChangedPeers")
			expect(changed[0]).toMatchObject({
				peers: [{ id: "ada" }, { id: "grace", cameraTrack: "TR_cam", screenTrack: "TR_screen" }],
			})
			expect(events.filter((event) => event._tag === "MediaFailed")).toEqual([
				{ _tag: "MediaFailed", media: "camera", reason: "denied" },
				{ _tag: "MediaFailed", media: "screen", reason: "failed" },
			])
		}).pipe(Effect.provide(layer), Effect.scoped, Effect.runPromise)
	})

	it("shares the screen only from a build that carries the Broadcast extension", async () => {
		await Effect.gen(function* () {
			const media = yield* CallMedia
			expect((yield* media.capabilities).screenShare).toBe(false)
			canShareScreen = true
			expect((yield* media.capabilities).screenShare).toBe(true)
			yield* media.session(credentials, start).pipe(Stream.runDrain, Effect.forkChild)
			yield* settle
			listener?.(snapshot("connected", [peer("ada", true)]))
			yield* media.control({ _tag: "SetScreenShare", enabled: true })
			yield* media.control({ _tag: "SetScreenShare", enabled: false })
			yield* settle
			expect(asked.filter((line) => line.startsWith("screen"))).toEqual(["screen true", "screen false"])
		}).pipe(Effect.provide(layer), Effect.scoped, Effect.runPromise)
	})
})

describe("phone CallHost", () => {
	it("passes the host's joins (named from their channel) and hang-ups to the call", async () => {
		await Effect.gen(function* () {
			yield* drainRequests
			const host = yield* CallHost
			hostJoin("not a channel", "nowhere")
			hostJoin(channelId, "#general · Acme")
			hostLeave(channelId)
			const requests = yield* host.requests.pipe(Stream.take(2), Stream.runCollect)
			expect(Array.from(requests)).toEqual([
				{ _tag: "JoinVoice", channelId, name: "general" },
				{ _tag: "LeaveVoice", channelId },
			])
		}).pipe(Effect.provide(layer), Effect.scoped, Effect.runPromise)
	})

	it("shows the call at a glance, ends the system's call with the app's, and keeps the settings", async () => {
		await Effect.gen(function* () {
			const host = yield* CallHost
			const presence = yield* VoicePresence
			const glance = { channelId, name: "general", phase: "Connected" as const, people: 2 }
			yield* host.reportPresence(glance)
			expect(Option.getOrThrow(yield* presence.call.pipe(Stream.take(1), Stream.runHead))).toEqual(
				glance,
			)
			yield* host.reportPresence(null)
			expect(asked).toContain("disconnect")
			yield* host.settings.write("{}")
			expect(yield* host.settings.read).toEqual(Option.some("{}"))
			yield* host.playCue("joined", 0.5)
			expect(asked.at(-1)).toBe("cue joined 0.5")
		}).pipe(Effect.provide(layer), Effect.scoped, Effect.runPromise)
	})
})

describe("the phone's ringtone", () => {
	it("rings the app's chime at the volume while the card shows, where the system cannot ring", async () => {
		await Effect.gen(function* () {
			const host = yield* CallHost
			const fiber = yield* Effect.forkChild(Stream.runDrain(host.ringtone(0.4)))
			yield* TestClock.adjust(Duration.zero)
			expect(asked).toEqual(["cue ring 0.4"])
			yield* TestClock.adjust(Duration.millis(RING_EVERY_MS - 1))
			expect(asked).toEqual(["cue ring 0.4"])
			yield* TestClock.adjust(Duration.millis(1))
			expect(asked).toEqual(["cue ring 0.4", "cue ring 0.4"])
			// Answered or gone: the card stops ringing.
			yield* Fiber.interrupt(fiber)
			yield* TestClock.adjust(Duration.millis(RING_EVERY_MS * 3))
			expect(asked).toHaveLength(2)
		}).pipe(Effect.provide(layer), Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise)
	})

	it("rechecks native eligibility with the same ring identity on every read", async () => {
		let live = true
		const seen: Array<[string, number]> = []
		globals.__native = {
			shell: {
				voice: {
					...voice,
					systemRings: true,
					canOfferAnswer: (id, started, reply) => {
						seen.push([id, started])
						reply(live)
					},
				},
			},
		}
		await Effect.gen(function* () {
			const host = yield* CallHost
			const eligible = host.canOfferAnswer!(channelId, 1234)
			expect(yield* eligible).toBe(true)
			live = false
			expect(yield* eligible).toBe(false)
			expect(seen).toEqual([
				[channelId, 1234],
				[channelId, 1234],
			])
			globals.__native = { shell: { voice } }
			expect(yield* eligible).toBe(false)
		}).pipe(
			Effect.provide(layer),
			Effect.scoped,
			Effect.ensuring(Effect.sync(() => (globals.__native = { shell: { voice } }))),
			Effect.runPromise,
		)
	})

	it("leaves the ring to the system where it rings, and a silenced one to silence", async () => {
		await Effect.gen(function* () {
			const host = yield* CallHost
			yield* Stream.runDrain(host.ringtone(0))
			globals.__native = { shell: { voice: { ...voice, systemRings: true } } }
			yield* Stream.runDrain(host.ringtone(0.4))
			expect(asked).toEqual([])
		}).pipe(
			Effect.provide(layer),
			Effect.scoped,
			Effect.ensuring(Effect.sync(() => (globals.__native = { shell: { voice } }))),
			Effect.runPromise,
		)
	})
})

describe("snapshot events", () => {
	const of = (phase: NativeSnapshot["phase"], reason?: string): NativeSnapshot => ({
		phase,
		reason,
		peers: [],
		outputs: [],
		micDenied: false,
	})
	it("reports a refused microphone control even if the SDK is reconnecting", () => {
		const controlFailure = { control: "mute" as const, isMuted: false, isDeafened: false }
		for (const phase of ["connected", "reconnecting"] as const) {
			expect(eventsOf(phase, { ...of(phase), controlFailure })).toEqual(
				Result.succeed([
					{ _tag: "ChangedPeers", peers: [] },
					{ _tag: "ControlFailed", ...controlFailure },
				]),
			)
		}
	})
	it("says why a call ended under the user, and nothing for a leave", () => {
		expect(eventsOf("connected", of("disconnected", "lost"))).toEqual(
			Result.succeed([{ _tag: "Ended", reason: "lost" }]),
		)
		expect(eventsOf("connected", of("disconnected", "removed"))).toEqual(
			Result.succeed([{ _tag: "Ended", reason: "removed" }]),
		)
		expect(eventsOf("connected", of("disconnected", "left"))).toEqual(Result.succeed([]))
		expect(eventsOf("connected", of("disconnected", "ended"))).toEqual(Result.succeed([]))
		expect(Result.isFailure(eventsOf("connecting", of("disconnected", "failed")))).toBe(true)
	})

	it("passes a camera that failed while reconnecting on to the call", () => {
		const failed: NativeSnapshot = {
			...of("reconnecting"),
			failure: { media: "camera", reason: "denied" },
		}
		const mediaFailed = { _tag: "MediaFailed", media: "camera", reason: "denied" }
		expect(eventsOf("reconnecting", failed)).toEqual(
			Result.succeed([{ _tag: "ChangedPeers", peers: [] }, mediaFailed]),
		)
		expect(eventsOf("connected", failed)).toEqual(Result.succeed([{ _tag: "Reconnecting" }, mediaFailed]))
	})
})

describe("call names", () => {
	it("names a channel with its # and workspace outside the app, and a DM by itself", () => {
		expect(systemCallName("general", general)).toBe("#general · Acme")
		expect(systemCallName("ops", { type: "private", name: "ops", organizationName: undefined })).toBe(
			"#ops",
		)
		expect(systemCallName("Ada Lovelace", { type: "direct", name: "", organizationName: "Acme" })).toBe(
			"Ada Lovelace",
		)
		expect(systemCallName("Call", undefined)).toBe("Call")
	})
	it("names a call tapped in Recents from its channel, not from the name handed back", () => {
		expect(appCallName("#general · Acme", general)).toBe("general")
		expect(appCallName("Call", general)).toBe("general")
		expect(appCallName("Ada Lovelace", undefined)).toBe("Ada Lovelace")
	})
})
