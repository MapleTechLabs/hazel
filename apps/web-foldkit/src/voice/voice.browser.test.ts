// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The call's surfaces in Chromium, on a scripted call: the real owner (`VoiceCall`), panel, bar and
 * call view on the web host with the app's stylesheet, and an engine that says what a test tells it
 * to. A headless browser has no microphone, so this is as close as a test gets to a call.
 *
 * `bun run test:browser`. With `VITE_VOICE_SHOTS=<dir>` it also writes the screenshots a PR shows.
 */
import { Component, Renderer } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { LiveKitCredentials } from "@hazel/domain/rpc"
import { AppRequest, ShowToast } from "@hazel/shared-screens/app/requests"
import { ChannelId } from "@hazel/schema"
import * as WebHost from "@hazel/ui/web/host"
import { Effect, Fiber, Layer, Queue, Schema, Stream } from "effect"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { publish } from "../root/bus"
import { VoiceEngine } from "./engine"
import type { VoiceControl, VoiceEvent, VoicePeer, VoiceStats } from "./protocol"
import {
	FetchVoiceCredentials,
	PlayVoiceCue,
	SendVoiceControls,
	VoiceCall,
	VoiceCallMessage,
} from "./VoiceCall"
import { VOICE_SLOT_EMPTY, VoicePanel } from "./VoicePanel"
import { VoiceStage } from "./VoiceStage"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)
const shotsDir: string | undefined = import.meta.env.VITE_VOICE_SHOTS

const channelId = ChannelId.make("00000000-0000-4000-8000-000000000001")

const peer = (id: string, name: string, state: Partial<VoicePeer> = {}): VoicePeer => ({
	id,
	name,
	avatarUrl: null,
	isSelf: false,
	isMuted: false,
	isDeafened: false,
	isSpeaking: false,
	...state,
})

const ada = peer("ada", "Ada Lovelace", { isSelf: true })
const four = [
	ada,
	peer("grace", "Grace Hopper", { isSpeaking: true }),
	peer("linus", "Linus Torvalds", { isMuted: true }),
	peer("margaret", "Margaret Hamilton", { isMuted: true, isDeafened: true }),
]
const eight = [
	...four,
	peer("alan", "Alan Turing"),
	peer("barbara", "Barbara Liskov"),
	peer("donald", "Donald Knuth", { isMuted: true }),
	peer("katherine", "Katherine Johnson"),
]

const reading: VoiceStats = {
	rttMs: 23.4,
	jitterMs: 2.1,
	lossInPercent: 0,
	lossOutPercent: 0.4,
	bitrateOutKbps: 31.6,
	bitrateInKbps: 58.2,
	codec: {
		mimeType: "audio/opus",
		clockRate: 48000,
		channels: 2,
		parameters: "minptime=10;useinbandfec=1;usedtx=1",
	},
	route: { local: "srflx", remote: "host", protocol: "udp", relayProtocol: null },
}

/** The scripted call: what the running session was told, and how a test makes it speak. */
interface Script {
	readonly controls: Array<VoiceControl>
	emit: (event: VoiceEvent) => void
	sessions: number
	/** How often a mic was opened for the picker's meter. */
	meters: number
}

const fixtureLayer = (script: Script) =>
	Layer.mergeAll(
		Layer.succeed(VoiceEngine, {
			session: () =>
				Stream.callback<VoiceEvent>((queue) =>
					Effect.sync(() => {
						script.sessions += 1
						script.emit = (event) => Queue.offerUnsafe(queue, event)
					}),
				),
			devices: Stream.make({
				inputs: [
					{ id: "mic-1", label: "MacBook Pro Microphone" },
					{ id: "mic-2", label: "Shure MV7" },
				],
				outputs: [
					{ id: "out-1", label: "MacBook Pro Speakers" },
					{ id: "out-2", label: "AirPods Pro" },
				],
				canPickOutput: true,
			}),
			inputLevels: () => {
				script.meters += 1
				return Stream.make(0.62)
			},
		}),
		FetchVoiceCredentials.toLayer(
			Effect.succeed(({ session }) =>
				Effect.succeed(
					VoiceCallMessage.SucceededCredentials({
						session,
						credentials: new LiveKitCredentials({
							url: "wss://fixture",
							token: "t",
							roomName: "r",
						}),
					}),
				),
			),
		),
		SendVoiceControls.toLayer(
			Effect.succeed(({ controls }) =>
				Effect.sync(() => {
					script.controls.push(...controls)
					return Component.noop
				}),
			),
		),
		PlayVoiceCue.toLayer(Effect.succeed(() => Effect.succeed(Component.noop))),
		ShowToast.toLayer(Effect.succeed(() => Effect.succeed(Component.noop))),
	)

const Fixture = Html.component({
	name: "VoiceFixture",
	props: Schema.Struct({ phone: Schema.Boolean }),
	model: Schema.Null,
	message: Schema.Never,
}).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) =>
		VoiceCall(h, {
			key: "voice",
			props: { orgSlug: "hazel", soundEnabled: false, soundVolume: 0 },
			view: (() =>
				h.props.phone
					? h.div
							.class("flex h-dvh flex-col bg-bg text-fg")
							.children(
								h.div
									.class("shrink-0 px-3 pt-2")
									.children(VoicePanel(h, { key: "bar", props: { layout: "bar" } })),
								h.div.class("flex-1 p-4 text-sm text-muted-fg").children("# general"),
								VoiceStage(h, { key: "stage", props: {} }),
							)
					: h.div.class("flex h-dvh bg-bg text-fg").children(
							// The secondary sidebar's width beside the rail (`frame.ts`: 350px less 3.25rem).
							h.div
								.class(
									"flex w-74 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-fg",
								)
								.children(
									h.div
										.class("border-b border-sidebar-border p-4 text-sm font-medium")
										.children("Hazel"),
									h.div.class("flex-1 p-4 text-sm text-muted-fg").children("# general"),
									h.div
										.attr("data-slot", "sidebar-voice")
										.class(`shrink-0 px-4 pt-3 ${VOICE_SLOT_EMPTY}`)
										.children(
											VoicePanel(h, { key: "panel", props: { layout: "panel" } }),
										),
									h.div.class("p-4 text-sm").children("Ada Lovelace"),
								),
							h.div.class("flex-1 p-6 text-sm text-muted-fg").children("# general"),
							VoiceStage(h, { key: "stage", props: {} }),
						)) as never,
		}),
})

const settle = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms))
const button = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)
const press = async (name: string) => {
	const found = button(name)
	if (found === null) throw new Error(`no button "${name}"`)
	found.click()
	await settle()
}

let browser: typeof import("vitest/browser")
let stop: (() => void) | undefined

beforeAll(async () => {
	if (!inBrowser) return
	browser = await import("vitest/browser")
	await import("@fontsource/inter/400.css")
	await import("@fontsource/inter/500.css")
	await import("@fontsource/inter/600.css")
	await import("../styles.css")
	await import("@hazel/ui/tokens.css")
})

afterEach(() => {
	stop?.()
	stop = undefined
	if (inBrowser) document.body.replaceChildren()
})

/** The fixture mounted and in a connected call with `peers`. */
const inCall = async (options: { phone: boolean; dark?: boolean; peers: ReadonlyArray<VoicePeer> }) => {
	await browser.page.viewport(options.phone ? 390 : 1180, options.phone ? 760 : 720)
	document.documentElement.classList.remove("light", "dark")
	document.documentElement.classList.add(options.dark === true ? "dark" : "light")
	const script: Script = { controls: [], emit: () => undefined, sessions: 0, meters: 0 }
	const container = document.createElement("div")
	document.body.append(container)
	const fiber = Effect.runFork(
		Layer.launch(
			Layer.effectDiscard(
				Renderer.mount(Fixture, { phone: options.phone }, container) as Effect.Effect<unknown>,
			).pipe(Layer.provide(fixtureLayer(script)), Layer.provide(WebHost.layer())),
		),
	)
	stop = () => void Effect.runFork(Fiber.interrupt(fiber))
	await settle()
	publish({
		_tag: "AppRequest",
		request: AppRequest.JoinVoice({ channelId, provider: "livekit", name: "general" }),
	})
	await settle()
	script.emit({ _tag: "Connected", peers: options.peers })
	script.emit({ _tag: "ChangedQuality", quality: "excellent" })
	await settle()
	return script
}

const shoot = async (name: string) => {
	if (shotsDir === undefined) return
	// Popovers and the dialog fade in.
	await settle(350)
	await browser.page.screenshot({ path: `${shotsDir}/${name}.png` })
}

describe.runIf(inBrowser)("the call's panel", () => {
	it("shows the call in the sidebar, and its toggles say what they are", async () => {
		const script = await inCall({ phone: false, peers: four })
		expect(document.body.textContent).toContain("Voice connected")
		expect(document.body.textContent).toContain("LiveKit")
		expect(
			document.querySelector('a[href="/hazel/chat/00000000-0000-4000-8000-000000000001"]'),
		).not.toBeNull()
		// The session heard the call's wishes once it connected.
		expect(script.controls.map((control) => control._tag)).toEqual([
			"SetDeafened",
			"SetMuted",
			"SetInputDevice",
			"SetOutputDevice",
			"SetSampling",
		])
		expect(button("Mute microphone")?.getAttribute("aria-pressed")).toBe("false")
		await shoot("panel-light")

		await press("Mute microphone")
		expect(button("Unmute microphone")?.getAttribute("aria-pressed")).toBe("true")
		expect(script.controls.at(-1)).toEqual({ _tag: "SetMuted", muted: true })

		// Deafen closes the mic with the sound; unmuting brings both back.
		await press("Unmute microphone")
		await press("Deafen")
		expect(button("Undeafen")?.getAttribute("aria-pressed")).toBe("true")
		expect(button("Unmute microphone")?.getAttribute("aria-pressed")).toBe("true")
		await press("Unmute microphone")
		expect(button("Deafen")?.getAttribute("aria-pressed")).toBe("false")
		expect(script.controls.slice(-2)).toEqual([
			{ _tag: "SetDeafened", deafened: false },
			{ _tag: "SetMuted", muted: false },
		])
	})

	it("takes no room once the call is over", async () => {
		await inCall({ phone: false, peers: four })
		const slot = document.querySelector<HTMLElement>("[data-slot=sidebar-voice]")
		expect(slot === null ? "" : getComputedStyle(slot).display).toBe("block")
		await press("Disconnect")
		expect(document.body.textContent).not.toContain("Voice connected")
		// The slot's own padding goes with the panel (`VOICE_SLOT_EMPTY`).
		expect(slot === null ? "" : getComputedStyle(slot).display).toBe("none")
	})

	it("reads the connection only while its numbers show", async () => {
		const script = await inCall({ phone: false, peers: four })
		const status = Array.from(document.querySelectorAll<HTMLElement>("[data-hz=item]")).find((item) =>
			item.textContent?.includes("Voice connected"),
		)
		const pressable = status?.querySelector<HTMLElement>("button, a, [role=button]") ?? status
		pressable?.click()
		await settle()
		expect(script.controls.at(-1)).toEqual({ _tag: "SetSampling", enabled: true })
		script.emit({ _tag: "SampledStats", stats: reading })
		await settle()
		expect(document.body.textContent).toContain("23 ms")
		expect(document.body.textContent).toContain("Opus · 48 kHz · mono · FEC · DTX")
		expect(document.body.textContent).toContain("Direct (STUN) · UDP")
		await shoot("stats-light")

		document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
		await settle()
		expect(script.controls.at(-1)).toEqual({ _tag: "SetSampling", enabled: false })
	})

	it("picks devices and meters the mic", async () => {
		const script = await inCall({ phone: false, dark: true, peers: four })
		await press("Audio devices")
		expect(document.body.textContent).toContain("Microphone")
		expect(document.body.textContent).toContain("Input level")
		await shoot("devices-dark")
		expect(script.sessions).toBe(1)
	})

	it("rejoins the same channel on the other provider, keeping the mic's state", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Mute microphone")
		await press("Switch to RealtimeKit")
		expect(script.sessions).toBe(2)
		expect(document.body.textContent).toContain("Connecting…")
		expect(document.body.textContent).toContain("RealtimeKit")
		script.emit({ _tag: "Connected", peers: [{ ...ada, isMuted: true }] })
		await settle()
		expect(button("Unmute microphone")?.getAttribute("aria-pressed")).toBe("true")
		expect(script.controls.filter((control) => control._tag === "SetMuted").at(-1)).toEqual({
			_tag: "SetMuted",
			muted: true,
		})
	})
})

describe.runIf(inBrowser)("the call view", () => {
	it("draws a tile per person with their state", async () => {
		await inCall({ phone: false, peers: four })
		await press("Open call view")
		const speaking = Array.from(document.querySelectorAll("[data-hz=avatar][data-speaking]"))
		// Grace, on her tile (the panel's own avatar is Ada's, who is quiet).
		expect(speaking).toHaveLength(1)
		expect(document.body.textContent).toContain("(you)")
		expect(document.body.textContent).toContain("Deafened")
		// Your own tile sets your devices; another's sets how loud they play here.
		expect(button("Volume for Ada Lovelace")).toBeNull()
		expect(button("Volume for Grace Hopper")).not.toBeNull()
		const heights = Array.from(document.querySelectorAll("[data-hz=frame][data-surface=tile]"), (tile) =>
			Math.round(tile.getBoundingClientRect().height),
		)
		expect(new Set(heights).size).toBe(1)
		await shoot("stage-light")
	})

	it("sets one person's volume from their tile", async () => {
		const script = await inCall({ phone: false, dark: true, peers: four })
		await press("Open call view")
		script.emit({ _tag: "SampledStats", stats: reading })
		await press("Volume for Grace Hopper")
		const slider = document.querySelector("[data-hz=slider] [role=slider]")
		expect(slider?.getAttribute("aria-valuemax")).toBe("200")
		expect(slider?.getAttribute("aria-valuetext")).toBe("100%")
		await shoot("stage-volume-dark")
	})

	it("opens a popover for one call: the next call has it closed, and meters no mic", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Open call view")
		const inStage = (name: string) =>
			Array.from(document.querySelectorAll<HTMLButtonElement>(`button[aria-label="${name}"]`)).at(-1)
		// Your own tile's devices button: the picker under it meters the mic while it is open.
		inStage("Audio devices")?.click()
		await settle()
		expect(script.meters).toBe(1)
		// From the keyboard, so nothing was pressed outside the popover to dismiss it first. The
		// call view stays open over the new call, and its tiles are drawn again once it connects.
		inStage("Switch to RealtimeKit")?.click()
		await settle()
		expect(script.sessions).toBe(2)
		script.emit({ _tag: "Connected", peers: four })
		await settle()
		expect(inStage("Audio devices")?.closest("[data-surface=tile]")).not.toBeNull()
		expect(script.meters).toBe(1)
	})

	it("keeps eight people in even rows", async () => {
		await inCall({ phone: false, peers: eight })
		await press("Open call view")
		const grid = document.querySelector<HTMLElement>("[data-hz=grid]")
		expect(grid?.dataset.columns).toBe("3")
		expect(grid?.querySelectorAll("[data-hz=avatar]")).toHaveLength(8)
		// Three columns have no room for the state's word, so the tile's button says it.
		expect(button("Volume for Linus Torvalds (muted)")).not.toBeNull()
		// Your own tile has no such button: its devices button says whether you are heard.
		expect(button("Audio devices (listening)")).not.toBeNull()
		// Nothing leaves its tile, however long the name.
		for (const tile of Array.from(
			document.querySelectorAll<HTMLElement>("[data-hz=frame][data-surface=tile]"),
		))
			expect(tile.scrollWidth, tile.textContent ?? "").toBeLessThanOrEqual(tile.clientWidth)
		await shoot("stage-eight-light")
	})
})

describe.runIf(inBrowser)("on a phone", () => {
	it("is one row with thumb-sized buttons, and the call view has the rest", async () => {
		await inCall({ phone: true, peers: four })
		for (const name of ["Mute microphone", "Open call view", "Disconnect"]) {
			const box = button(name)?.getBoundingClientRect()
			expect(box?.width, name).toBeGreaterThanOrEqual(44)
			expect(box?.height, name).toBeGreaterThanOrEqual(44)
		}
		await shoot("phone-bar-light")
		await press("Open call view")
		expect(document.querySelector<HTMLElement>("[data-hz=grid]")?.dataset.compact).toBe("2")
		await shoot("phone-stage-light")
	})
})
