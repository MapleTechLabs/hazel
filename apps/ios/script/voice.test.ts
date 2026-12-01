import { HazelRpc } from "@hazel/client-data"
import { ChannelId } from "@hazel/schema"
import { PhoneCall, type PhoneCallState } from "@hazel/shared-screens/phone/call"
import { CallAction } from "@hazel/shared-screens/phone/call"
import type { ShellIntent } from "@hazel/shared-screens/phone/PhoneShell"
import { Effect, Fiber, Stream } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import type { AppShell, ShellVoice } from "./shell"
import {
	arrivals,
	endedToast,
	glanceOf,
	hostCancel,
	hostJoin,
	appCallName,
	makePhoneVoice,
	systemCallName,
} from "./voice"

const channelId = ChannelId.make("00000005-0000-4000-8000-000000000001")

/** The shell's voice member: records what it is asked and keeps the snapshot listener. */
const asked: Array<string> = []
let listener: ((json: string) => void) | null = null
const voice: ShellVoice = {
	connect: (url, token, channelId, name, muted, deafened, onSnapshot) => {
		asked.push(`connect ${url} ${token} ${channelId} ${name} muted=${muted} deafened=${deafened}`)
		listener = onSnapshot
	},
	setMuted: (muted) => asked.push(`muted ${muted}`),
	setDeafened: (deafened) => asked.push(`deafened ${deafened}`),
	setOutput: (id) => asked.push(`output ${id}`),
	disconnect: () => asked.push("disconnect"),
	cue: (name) => asked.push(`cue ${name}`),
}
const globals = globalThis as { __native?: { shell: Partial<AppShell> } }
globals.__native = { shell: { voice } }
afterAll(() => {
	delete globals.__native
})

/** The RPCs the call sends, by tag. */
const rpcs: Array<string> = []
// SAFETY: a test double for the three `voice.*` RPCs this module sends; nothing else is called.
const rpc = ((tag: string) => {
	rpcs.push(tag)
	return tag === "voice.join"
		? Effect.succeed({ url: "wss://lk", token: "t", roomName: "r" })
		: Effect.succeed(undefined)
}) as unknown as HazelRpc["Service"]

const intents: Array<ShellIntent> = []

const peer = (id: string, isSelf = false) => ({
	id,
	name: id,
	isSelf,
	isMuted: false,
	isDeafened: false,
	isSpeaking: false,
})

/** A peer as the call keeps it (an avatar or null). */
const full = (id: string, isSelf = false) => ({ ...peer(id, isSelf), avatarUrl: null })

const snapshot = (phase: string, peers: ReadonlyArray<ReturnType<typeof peer>>, reason?: string) =>
	JSON.stringify({ phase, reason, peers, outputs: [], micDenied: false })

describe("phone voice", () => {
	it("joins, beats while connected, and leaves", async () => {
		const states: Array<PhoneCallState | null> = []
		await Effect.gen(function* () {
			const phone = yield* makePhoneVoice({
				intend: (intent) => intents.push(intent),
				cueVolume: () => 1,
			})
			const control = yield* Effect.provide(Effect.service(PhoneCall), phone.layer)
			const reader = yield* Stream.runForEach(control.call, (call) =>
				Effect.sync(() => states.push(call)),
			).pipe(Effect.forkChild)
			yield* phone.join(channelId, "general")
			yield* Effect.sleep("10 millis")
			expect(rpcs).toContain("voice.join")
			expect(asked).toContain(`connect wss://lk t ${channelId} general muted=false deafened=false`)
			expect(intents.map((intent) => intent._tag)).toContain("ShowCall")

			listener?.(snapshot("connected", [peer("ada", true), peer("grace")]))
			yield* Effect.sleep("10 millis")
			expect(rpcs).toContain("voice.heartbeat")
			expect(asked).toContain("cue joined")
			expect(states.at(-1)?.phase).toBe("Connected")
			expect(states.at(-1)?.peers.map((each) => each.id)).toEqual(["ada", "grace"])

			// Unmuting while deafened brings both back.
			yield* control.control(CallAction.Deafen({ deafened: true }))
			yield* control.control(CallAction.Mute({ muted: false }))
			expect(asked.slice(-3)).toEqual(["deafened true", "muted false", "deafened false"])
			expect(states.at(-1)?.isDeafened).toBe(false)

			// Joining the call the user is in shows it; it does not join again.
			const joins = rpcs.filter((tag) => tag === "voice.join").length
			yield* phone.join(channelId, "general")
			expect(rpcs.filter((tag) => tag === "voice.join").length).toBe(joins)

			// Joining another channel's call replaces this one without a "no call" in between.
			const before = states.length
			yield* phone.join(ChannelId.make("00000005-0000-4000-8000-000000000002"), "random")
			yield* Effect.sleep("10 millis")
			expect(states.slice(before)).not.toContain(null)
			expect(states.at(-1)?.name).toBe("random")

			yield* control.control(CallAction.Leave())
			yield* Effect.sleep("10 millis")
			expect(asked).toContain("disconnect")
			expect(rpcs).toContain("voice.leave")
			expect(states.at(-1)).toBeNull()
			yield* Fiber.interrupt(reader)
		}).pipe(Effect.provideService(HazelRpc, rpc), Effect.scoped, Effect.runPromise)
	})

	it("names a Recents join from its channel once it syncs, even after the join", async () => {
		let synced = false
		const states: Array<PhoneCallState | null> = []
		await Effect.gen(function* () {
			const phone = yield* makePhoneVoice({
				intend: () => {},
				cueVolume: () => 0,
				channelOf: () =>
					synced ? { type: "public", name: "general", organizationName: "Acme" } : undefined,
			})
			const control = yield* Effect.provide(Effect.service(PhoneCall), phone.layer)
			const reader = yield* Stream.runForEach(control.call, (call) =>
				Effect.sync(() => states.push(call)),
			).pipe(Effect.forkChild)
			// A cold start: Recents hands back the system name before the channel has synced.
			yield* phone.join(channelId, "#general · Acme")
			yield* Effect.sleep("10 millis")
			expect(states.at(-1)?.name).toBe("#general · Acme")
			synced = true
			listener?.(snapshot("connected", [peer("ada", true)]))
			yield* Effect.sleep("10 millis")
			expect(states.at(-1)?.name).toBe("general")
			yield* control.control(CallAction.Leave())
			yield* Fiber.interrupt(reader)
		}).pipe(Effect.provideService(HazelRpc, rpc), Effect.scoped, Effect.runPromise)
	})

	it("tells the user when the call drops under them", async () => {
		intents.length = 0
		await Effect.gen(function* () {
			const phone = yield* makePhoneVoice({
				intend: (intent) => intents.push(intent),
				cueVolume: () => 0,
			})
			yield* phone.join(channelId, "general")
			yield* Effect.sleep("10 millis")
			listener?.(snapshot("connected", [peer("ada", true)]))
			listener?.(snapshot("disconnected", [], "lost"))
			yield* Effect.sleep("10 millis")
			const toast = intents.find((intent) => intent._tag === "Toast")
			expect(toast?._tag === "Toast" ? toast.toast.title : null).toBe("The call ended")
		}).pipe(Effect.provideService(HazelRpc, rpc), Effect.runPromise)
	})

	it("follows the system's call screen: its mute, and hanging up", async () => {
		intents.length = 0
		const states: Array<PhoneCallState | null> = []
		await Effect.gen(function* () {
			const phone = yield* makePhoneVoice({
				intend: (intent) => intents.push(intent),
				cueVolume: () => 0,
			})
			const control = yield* Effect.provide(Effect.service(PhoneCall), phone.layer)
			const reader = yield* Stream.runForEach(control.call, (call) =>
				Effect.sync(() => states.push(call)),
			).pipe(Effect.forkChild)
			yield* phone.join(channelId, "general")
			yield* Effect.sleep("10 millis")
			expect(asked.at(-1)).toBe(`connect wss://lk t ${channelId} general muted=false deafened=false`)
			listener?.(snapshot("connected", [peer("ada", true)]))

			// Unmuted there while deafened here: both come back, as the app's own button does.
			yield* control.control(CallAction.Deafen({ deafened: true }))
			listener?.(
				JSON.stringify({ ...JSON.parse(snapshot("connected", [peer("ada", true)])), ask: "unmute" }),
			)
			yield* Effect.sleep("10 millis")
			expect(asked.slice(-2)).toEqual(["muted false", "deafened false"])
			expect(states.at(-1)?.isDeafened).toBe(false)

			listener?.(
				JSON.stringify({ ...JSON.parse(snapshot("connected", [peer("ada", true)])), ask: "mute" }),
			)
			yield* Effect.sleep("10 millis")
			expect(states.at(-1)?.isMuted).toBe(true)

			// Hung up there: the call ends here, with no toast, and the server hears "gone".
			const leaves = rpcs.filter((tag) => tag === "voice.leave").length
			listener?.(snapshot("disconnected", [], "ended"))
			yield* Effect.sleep("10 millis")
			expect(states.at(-1)).toBeNull()
			expect(rpcs.filter((tag) => tag === "voice.leave").length).toBe(leaves + 1)
			expect(intents.some((intent) => intent._tag === "Toast")).toBe(false)
			yield* Fiber.interrupt(reader)
		}).pipe(Effect.provideService(HazelRpc, rpc), Effect.scoped, Effect.runPromise)
	})
})

describe("host joins", () => {
	it("joins a call the host asks for (an answered ring, Recents), once a shell can", async () => {
		const other = ChannelId.make("00000005-0000-4000-8000-000000000003")
		await Effect.gen(function* () {
			const phone = yield* makePhoneVoice({ intend: () => {}, cueVolume: () => 0 })
			hostJoin("not a channel", "nowhere")
			hostJoin(other, "Grace Hopper")
			yield* Effect.sleep("10 millis")
			expect(asked.at(-1)).toBe(`connect wss://lk t ${other} Grace Hopper muted=false deafened=false`)
			const control = yield* Effect.provide(Effect.service(PhoneCall), phone.layer)
			yield* control.control(CallAction.Leave())
		}).pipe(Effect.provideService(HazelRpc, rpc), Effect.runPromise)
	})
})

describe("host join cancels", () => {
	it("leaves a host join hung up before it was joined; later joins there still run", async () => {
		const other = ChannelId.make("00000005-0000-4000-8000-000000000004")
		const states: Array<PhoneCallState | null> = []
		await Effect.gen(function* () {
			const phone = yield* makePhoneVoice({ intend: () => {}, cueVolume: () => 0 })
			const control = yield* Effect.provide(Effect.service(PhoneCall), phone.layer)
			const reader = yield* Stream.runForEach(control.call, (call) =>
				Effect.sync(() => states.push(call)),
			).pipe(Effect.forkChild)
			const connects = () => asked.filter((line) => line.includes(other)).length
			hostJoin(other, "Grace Hopper")
			hostCancel(other)
			yield* Effect.sleep("10 millis")
			// (This test's `voice.join` answers at once, so the join got as far as the room: left.)
			expect(asked.at(-1)).toBe("disconnect")
			expect(states.at(-1)).toBeNull()

			const before = connects()
			yield* phone.join(other, "Grace Hopper")
			yield* Effect.sleep("10 millis")
			expect(connects()).toBe(before + 1)
			expect(states.at(-1)?.channelId).toBe(other)
			yield* control.control(CallAction.Leave())
			yield* Fiber.interrupt(reader)
		}).pipe(Effect.provideService(HazelRpc, rpc), Effect.scoped, Effect.runPromise)
	})
})

describe("host join cancels in flight", () => {
	it("drops a host join cancelled while voice.join is still out: its answer never connects", async () => {
		const other = ChannelId.make("00000005-0000-4000-8000-000000000005")
		// SAFETY: as `rpc`, with a `voice.join` that answers late, as the network does.
		const slow = ((tag: string) =>
			tag === "voice.join"
				? Effect.as(Effect.sleep("20 millis"), { url: "wss://lk", token: "t", roomName: "r" })
				: Effect.succeed(undefined)) as unknown as HazelRpc["Service"]
		await Effect.gen(function* () {
			const phone = yield* makePhoneVoice({ intend: () => {}, cueVolume: () => 0 })
			const control = yield* Effect.provide(Effect.service(PhoneCall), phone.layer)
			hostJoin(other, "Grace Hopper")
			hostCancel(other)
			yield* Effect.sleep("40 millis")
			expect(asked.some((line) => line.includes(other))).toBe(false)
			const states: Array<PhoneCallState | null> = []
			const reader = yield* Stream.runForEach(control.call, (call) =>
				Effect.sync(() => states.push(call)),
			).pipe(Effect.forkChild)
			yield* Effect.sleep("5 millis")
			expect(states.at(-1)).toBeNull()
			yield* Fiber.interrupt(reader)
		}).pipe(Effect.provideService(HazelRpc, slow), Effect.scoped, Effect.runPromise)
	})
})

describe("voice helpers", () => {
	it("counts who came and went, the user aside", () => {
		expect(arrivals([full("ada", true)], [full("ada", true), full("grace")])).toEqual({
			joined: 1,
			left: 0,
		})
		expect(arrivals([full("ada", true), full("grace")], [full("ada", true)])).toEqual({
			joined: 0,
			left: 1,
		})
	})

	it("names why a call ended", () => {
		expect(endedToast("failed")).toBe("Couldn't connect to the call")
		expect(endedToast("removed")).toBe("You were removed from the call")
		expect(endedToast(null)).toBe("The call ended")
	})

	it("shows the call at a glance for the headers", () => {
		expect(glanceOf(null)).toBeNull()
		expect(
			glanceOf({
				channelId,
				name: "general",
				phase: "Connected",
				peers: [{ ...peer("ada", true), avatarUrl: null }],
				isMuted: false,
				isDeafened: false,
				outputs: [],
				output: null,
				isMicDenied: false,
			}),
		).toEqual({ channelId, name: "general", phase: "Connected", people: 1 })
	})
})

describe("call names", () => {
	const general = { type: "public", name: "general", organizationName: "Acme" }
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
		expect(systemCallName("Call", general)).toBe("#general · Acme")
		expect(appCallName("Ada Lovelace", undefined)).toBe("Ada Lovelace")
	})
})
