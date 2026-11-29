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
import { VoiceCallGlance, VoicePresence } from "@hazel/shared-screens/app/voice"
import { liveCallLabel, voiceEntries } from "@hazel/shared-screens/chat/header/ChannelHeader"
import { ChannelId } from "@hazel/schema"
import { Hazel } from "@hazel/ui/vocabulary/index"
import * as WebHost from "@hazel/ui/web/host"
import { Effect, Fiber, Layer, Queue, Schema, Stream } from "effect"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { publish } from "../root/bus"
import { VoiceAnnouncer } from "./announce"
import { VoiceEngine } from "./engine"
import { voicePresenceWeb } from "./presence"
import type { MicAccess, VoiceControl, VoiceEvent, VoicePeer, VoiceStats } from "./protocol"
import {
	FetchVoiceCredentials,
	PlayVoiceCue,
	ReportVoicePresence,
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
const three = four.slice(0, 3)
const six = [...four, ...eight.slice(4, 6)]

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
	micAccess: MicAccess
	/** What the server was told about who is in the call (`announce.ts`), in order. */
	readonly announced: Array<string>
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
				micAccess: script.micAccess,
				hasMic: true,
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
		ReportVoicePresence.layer,
		Layer.succeed(VoiceAnnouncer, {
			here: ({ provider }) => Effect.sync(() => void script.announced.push(`here ${provider}`)),
			gone: () => Effect.sync(() => void script.announced.push("gone")),
		}),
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
/** A button by the words on it (one that is not icon only). */
const labelled = (text: string) =>
	Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
		(found) => found.textContent?.trim() === text,
	)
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
const inCall = async (options: {
	phone: boolean
	dark?: boolean
	peers: ReadonlyArray<VoicePeer>
	connect?: boolean
	micAccess?: MicAccess
	/** The channel's title, as the header gave it. */
	name?: string
}) => {
	await browser.page.viewport(options.phone ? 390 : 1180, options.phone ? 760 : 720)
	document.documentElement.classList.remove("light", "dark")
	document.documentElement.classList.add(options.dark === true ? "dark" : "light")
	const script: Script = {
		controls: [],
		emit: () => undefined,
		sessions: 0,
		meters: 0,
		micAccess: options.micAccess ?? "granted",
		announced: [],
	}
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
		request: AppRequest.JoinVoice({ channelId, provider: "livekit", name: options.name ?? "general" }),
	})
	await settle()
	if (options.connect === false) return script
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
		expect(document.body.textContent).toContain("Connected")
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
		expect(button("Mute")?.getAttribute("aria-pressed")).toBe("false")
		// A mic that is on is drawn like its neighbours.
		const idle = getComputedStyle(button("Mute") ?? document.body).backgroundColor

		await press("Mute")
		const muted = button("Unmute")
		expect(muted?.getAttribute("aria-pressed")).toBe("true")
		// Off is seen without reading the glyph: the pressed fill, in the danger tint.
		expect(muted?.dataset.destructive).toBe("")
		expect(getComputedStyle(muted ?? document.body).backgroundColor).not.toBe(idle)
		expect(script.controls.at(-1)).toEqual({ _tag: "SetMuted", muted: true })

		// Deafen closes the mic with the sound; unmuting brings both back.
		await press("Unmute")
		await press("Deafen")
		expect(button("Undeafen")?.getAttribute("aria-pressed")).toBe("true")
		expect(button("Unmute")?.getAttribute("aria-pressed")).toBe("true")
		await press("Unmute")
		expect(button("Deafen")?.getAttribute("aria-pressed")).toBe("false")
		expect(script.controls.slice(-2)).toEqual([
			{ _tag: "SetDeafened", deafened: false },
			{ _tag: "SetMuted", muted: false },
		])
	})

	it("says how to get sound the browser holds back", async () => {
		const script = await inCall({ phone: false, peers: four })
		script.emit({ _tag: "ChangedPlayback", isBlocked: true })
		await settle()
		expect(document.body.textContent).toContain("Sound is off")
		expect(document.body.textContent).toContain("Click anywhere to hear the call")
		script.emit({ _tag: "ChangedPlayback", isBlocked: false })
		await settle()
		expect(document.body.textContent).not.toContain("Sound is off")
	})

	it("tells the server who is in the call while it is connected, and when it is over", async () => {
		const script = await inCall({ phone: false, peers: four })
		// Not while joining: once connected, at once.
		expect(script.announced).toEqual(["here livekit"])
		await press("Leave call")
		expect(script.announced).toEqual(["here livekit", "gone"])
	})

	it("takes no room once the call is over", async () => {
		await inCall({ phone: false, peers: four })
		const slot = document.querySelector<HTMLElement>("[data-slot=sidebar-voice]")
		expect(slot === null ? "" : getComputedStyle(slot).display).toBe("block")
		// Hanging up is quiet here (a red glyph, no red block), and still the row's last button.
		expect(button("Leave call")?.dataset.destructive).toBe("")
		await press("Leave call")
		expect(document.body.textContent).not.toContain("Connected")
		// The slot's own padding goes with the panel (`VOICE_SLOT_EMPTY`).
		expect(slot === null ? "" : getComputedStyle(slot).display).toBe("none")
	})

	it("reads the connection only while its numbers show", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Connection")
		expect(script.controls.at(-1)).toEqual({ _tag: "SetSampling", enabled: true })
		// Before the first reading it says so, and rates nothing.
		expect(document.body.textContent).toContain("Measuring…")
		script.emit({ _tag: "SampledStats", stats: reading })
		await settle()
		// One word first, then the numbers behind it.
		expect(document.querySelector("[data-hz=popover] [data-hz=text][data-dot]")?.textContent).toBe("Good")
		expect(document.body.textContent).toContain("23 ms")
		expect(document.body.textContent).toContain("↑ 32 kbps · ↓ 58 kbps")
		expect(document.body.textContent).toContain("Opus · 48 kHz · mono · FEC · DTX")
		expect(document.body.textContent).toContain("Direct (STUN) · UDP")
		expect(document.body.textContent).toContain("LiveKit rates it")
		script.emit({ _tag: "SampledStats", stats: { ...reading, lossInPercent: 7.5 } })
		await settle()
		expect(document.querySelector("[data-hz=popover] [data-hz=text][data-dot]")?.textContent).toBe("Poor")

		document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
		await settle()
		expect(script.controls.at(-1)).toEqual({ _tag: "SetSampling", enabled: false })
	})

	it("picks devices and meters the mic", async () => {
		const script = await inCall({ phone: false, dark: true, peers: four })
		await press("Audio settings")
		expect(document.body.textContent).toContain("Microphone")
		expect(document.body.textContent).toContain("Input level")
		expect(document.body.textContent).toContain("Say something")
		expect(script.sessions).toBe(1)
	})

	it("audio settings close: their button again, a press outside, Escape (panel and call view)", async () => {
		await inCall({ phone: false, peers: four })
		const isOpen = () => document.body.textContent?.includes("Input level") === true
		const outside = (target: Element) => {
			target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }))
			target.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, composed: true }))
			;(target as HTMLElement).click?.()
		}
		// The sidebar panel.
		await press("Audio settings")
		expect(isOpen()).toBe(true)
		await press("Audio settings")
		expect(isOpen(), "panel: its button again").toBe(false)
		await press("Audio settings")
		outside(document.body)
		await settle()
		expect(isOpen(), "panel: a press outside").toBe(false)
		await press("Audio settings")
		document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
		await settle()
		expect(isOpen(), "panel: Escape").toBe(false)
		await press("Audio settings")
		await press("Close audio settings")
		expect(isOpen(), "panel: its close button").toBe(false)

		// The call view's.
		await press("Open call")
		const inStage = (name: string) =>
			Array.from(document.querySelectorAll<HTMLButtonElement>(`button[aria-label="${name}"]`)).at(-1)!
		inStage("Audio settings").click()
		await settle()
		expect(isOpen()).toBe(true)
		inStage("Audio settings").click()
		await settle()
		expect(isOpen(), "call view: its button again").toBe(false)
		inStage("Audio settings").click()
		await settle()
		const tile =
			inStage("Audio settings").closest("dialog")!.querySelector("h2, [role=heading]") ??
			inStage("Mute")
		outside(tile)
		await settle()
		expect(isOpen(), "call view: a press outside, inside the call view").toBe(false)
		inStage("Audio settings").click()
		await settle()
		document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
		await settle()
		expect(isOpen(), "call view: Escape").toBe(false)
	})

	it("says why there is no mic to test when the browser blocks it", async () => {
		await inCall({ phone: false, peers: four, micAccess: "denied" })
		await press("Audio settings")
		expect(document.body.textContent).toContain("Microphone access is blocked")
		expect(document.body.textContent).not.toContain("Input level")
	})

	it("switches provider from the connection's numbers, which stay open, keeping the mic's state", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Mute")
		await press("Connection")
		labelled("Switch to RealtimeKit")?.click()
		await settle()
		expect(script.sessions).toBe(2)
		expect(document.body.textContent).toContain("Connecting…")
		// Still open, on the new call: the two providers are compared from here.
		expect(labelled("Switch to LiveKit")).toBeDefined()
		expect(script.controls.at(-1)).not.toEqual({ _tag: "SetSampling", enabled: false })
		script.emit({ _tag: "Connected", peers: [{ ...ada, isMuted: true }] })
		await settle()
		expect(script.controls.at(-1)).toEqual({ _tag: "SetSampling", enabled: true })
		expect(button("Unmute")?.getAttribute("aria-pressed")).toBe("true")
		expect(script.controls.filter((control) => control._tag === "SetMuted").at(-1)).toEqual({
			_tag: "SetMuted",
			muted: true,
		})
	})
})

describe.runIf(inBrowser)("the call view", () => {
	it("draws a tile per person with their state", async () => {
		await inCall({ phone: false, peers: four })
		await press("Open call")
		const speaking = Array.from(document.querySelectorAll("[data-hz=avatar][data-speaking]"))
		// Grace, on her tile (the panel's own avatar is Ada's, who is quiet).
		expect(speaking).toHaveLength(1)
		expect(document.querySelector("[data-surface=tile] [data-hz=badge]")?.textContent).toBe("You")
		expect(document.body.textContent).toContain("Deafened")
		// Another person's tile sets how loud they play here; your own has nothing to set.
		expect(button("Volume for Ada Lovelace")).toBeNull()
		expect(button("Volume for Grace Hopper")).not.toBeNull()
		const heights = Array.from(document.querySelectorAll("[data-hz=frame][data-surface=tile]"), (tile) =>
			Math.round(tile.getBoundingClientRect().height),
		)
		expect(new Set(heights).size).toBe(1)
	})

	it("opens with the mic focused, and gives the focus back when it closes", async () => {
		await inCall({ phone: false, peers: four })
		const opener = button("Open call")
		opener?.focus()
		await press("Open call")
		await settle(200)
		// The call's first control, not the first tile's button or the dialog's close.
		const inDialog = Array.from(document.querySelectorAll<HTMLElement>("dialog button[aria-label=Mute]"))
		expect(inDialog).toHaveLength(1)
		expect(document.activeElement).toBe(inDialog[0])
		document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
		await settle(200)
		expect(document.querySelector("dialog[open]")).toBeNull()
		expect(document.activeElement).toBe(opener)
	})

	it("alone, says how the others get in", async () => {
		const script = await inCall({ phone: false, peers: [ada] })
		await press("Open call")
		expect(document.querySelector("[data-hz=grid]")).toBeNull()
		expect(document.querySelectorAll("[data-hz=frame][data-surface=tile]")).toHaveLength(1)
		expect(document.body.textContent).toContain("You're the only one here.")
		// Someone joins: the tiles are a grid, and the hint is gone.
		script.emit({ _tag: "ChangedPeers", peers: [ada, four[1] ?? ada] })
		await settle()
		expect(document.querySelector<HTMLElement>("[data-hz=grid]")?.dataset.columns).toBe("2")
		expect(document.body.textContent).not.toContain("You're the only one here.")
	})

	it("says the connection in one word under the tiles", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Open call")
		expect(document.querySelector("dialog")?.textContent).toContain("Measuring…")
		script.emit({ _tag: "SampledStats", stats: reading })
		await settle()
		expect(document.querySelector("dialog [data-hz=text][data-dot]")?.textContent).toBe("Good")
		expect(document.querySelector("dialog")?.textContent).toContain("23 ms round trip · 2.1 ms jitter")
	})

	it("sets one person's volume from their tile", async () => {
		const script = await inCall({ phone: false, dark: true, peers: four })
		await press("Open call")
		script.emit({ _tag: "SampledStats", stats: reading })
		await press("Volume for Grace Hopper")
		const slider = document.querySelector("[data-hz=slider] [role=slider]")
		// No louder than as sent: remote audio plays through elements, so echo cancellation hears it.
		expect(slider?.getAttribute("aria-valuemax")).toBe("100")
		expect(slider?.getAttribute("aria-valuetext")).toBe("100%")
	})

	it("opens a popover for one call: the next call has it closed, and meters no mic", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Open call")
		const inStage = (name: string) =>
			Array.from(document.querySelectorAll<HTMLButtonElement>(`button[aria-label="${name}"]`)).at(-1)
		// The call view's own settings button: the picker under it meters the mic while it is open.
		inStage("Audio settings")?.click()
		await settle()
		expect(script.meters).toBe(1)
		// From the keyboard, so nothing was pressed outside the popover to dismiss it first. The
		// call view stays open over the new call, and its tiles are drawn again once it connects.
		inStage("Switch to RealtimeKit")?.click()
		await settle()
		expect(script.sessions).toBe(2)
		script.emit({ _tag: "Connected", peers: four })
		await settle()
		expect(inStage("Audio settings")?.closest("dialog")).not.toBeNull()
		expect(document.body.textContent).not.toContain("Input level")
		expect(script.meters).toBe(1)
	})

	it("keeps eight people in even rows", async () => {
		await inCall({ phone: false, peers: eight })
		await press("Open call")
		const grid = document.querySelector<HTMLElement>("[data-hz=grid]")
		expect(grid?.dataset.columns).toBe("3")
		expect(grid?.querySelectorAll("[data-hz=avatar]")).toHaveLength(8)
		// Three columns have no room for the state's word, so the tile's button says it.
		expect(button("Volume for Linus Torvalds (muted)")).not.toBeNull()
		// Your own tile has no such button, so it keeps the word.
		expect(document.querySelector("[data-surface=tile]")?.textContent).toContain("YouListening")
		// Nothing leaves its tile, however long the name.
		for (const tile of Array.from(
			document.querySelectorAll<HTMLElement>("[data-hz=frame][data-surface=tile]"),
		))
			expect(tile.scrollWidth, tile.textContent ?? "").toBeLessThanOrEqual(tile.clientWidth)
	})

	it("puts three people in one row", async () => {
		await inCall({ phone: false, peers: [ada, four[1] ?? ada, four[2] ?? ada] })
		await press("Open call")
		const tiles = Array.from(document.querySelectorAll("[data-hz=frame][data-surface=tile]"), (tile) =>
			tile.getBoundingClientRect(),
		)
		expect(new Set(tiles.map((box) => Math.round(box.top))).size).toBe(1)
		// Yours has no button, and is still as tall as the two beside it.
		expect(new Set(tiles.map((box) => Math.round(box.height))).size).toBe(1)
	})
})

describe.runIf(inBrowser)("the call at a glance", () => {
	const glances = () => {
		const seen: Array<VoiceCallGlance | null> = []
		const fiber = Effect.runFork(
			Effect.flatMap(Effect.service(VoicePresence), (presence) =>
				Stream.runForEach(presence.call, (call) => Effect.sync(() => seen.push(call))),
			).pipe(Effect.provide(voicePresenceWeb)),
		)
		return { seen, end: () => void Effect.runFork(Fiber.interrupt(fiber)) }
	}

	it("is what a channel's header hears: the call, its people, and its end", async () => {
		const script = await inCall({ phone: false, peers: four })
		// A reader that starts mid-call gets the call as it is.
		const { seen, end } = glances()
		await settle()
		expect(seen.at(-1)).toEqual({
			channelId,
			name: "general",
			provider: "livekit",
			phase: "Connected",
			people: 4,
		})
		script.emit({ _tag: "ChangedPeers", peers: three })
		await settle()
		expect(seen.at(-1)?.people).toBe(3)
		// Someone talking changes nothing a header shows: no new glance.
		const count = seen.length
		script.emit({ _tag: "ChangedPeers", peers: [{ ...ada, isSpeaking: true }, ...three.slice(1)] })
		await settle()
		expect(seen).toHaveLength(count)
		await press("Leave call")
		expect(seen.at(-1)).toBeNull()
		end()
	})

	it('ends with the call\'s owner, so nothing is left saying "In call"', async () => {
		await inCall({ phone: false, peers: four })
		const { seen, end } = glances()
		await settle()
		expect(seen.at(-1)).not.toBeNull()
		stop?.()
		stop = undefined
		await settle(150)
		expect(seen.at(-1)).toBeNull()
		end()
	})
})

describe.runIf(inBrowser)("a long channel name", () => {
	const name = "customer-acme-enterprise-support-escalations"

	it("gives way in the panel and on a phone, so every button stays in reach", async () => {
		for (const phone of [false, true]) {
			await inCall({ phone, peers: four, name })
			const row = button("Leave call")?.closest<HTMLElement>("[data-hz=frame]")
			const edge = row?.getBoundingClientRect().right ?? 0
			for (const label of ["Mute", "Open call", "Leave call"])
				expect(button(label)?.getBoundingClientRect().right, label).toBeLessThanOrEqual(edge)
			expect(row?.scrollWidth).toBeLessThanOrEqual(row?.clientWidth ?? 0)
			stop?.()
			document.body.replaceChildren()
			await settle()
		}
	})
})

describe.runIf(inBrowser)("on a phone", () => {
	it("is one row with thumb-sized buttons, and the call view has the rest", async () => {
		await inCall({ phone: true, peers: four })
		for (const name of ["Mute", "Open call", "Leave call"]) {
			const box = button(name)?.getBoundingClientRect()
			expect(box?.width, name).toBeGreaterThanOrEqual(44)
			expect(box?.height, name).toBeGreaterThanOrEqual(44)
		}
		await press("Open call")
		expect(document.querySelector<HTMLElement>("[data-hz=grid]")?.dataset.compact).toBe("2")
		// Everything the bar left out is here, at a thumb's size.
		for (const name of ["Mute", "Deafen", "Audio settings", "Switch to RealtimeKit", "Leave call"]) {
			const box = document.querySelector(`dialog button[aria-label="${name}"]`)?.getBoundingClientRect()
			expect(box?.width, name).toBeGreaterThanOrEqual(44)
			expect(box?.height, name).toBeGreaterThanOrEqual(44)
		}
	})
})

// SHOTS: what a PR shows of the call, in both themes (`VITE_VOICE_SHOTS=<dir>`).

/** The channel header's phone button as `ChannelHeader` draws it, beside its neighbours. */
const HeaderFixture = Hazel.component({
	name: "HeaderFixture",
	props: Schema.Struct({ call: Schema.NullOr(VoiceCallGlance), phone: Schema.Boolean }),
	model: Schema.Null,
	message: Schema.Never,
}).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) => {
		const live = h.props.call
		return h.screen
			.title("general")
			.surface("page")
			.back(h.props.phone)
			.toolbar(
				live !== null && live.channelId === channelId
					? h.button
							.key("voice-live")
							.label(liveCallLabel(live))
							.icon("phone")
							.iconOnly(h.props.phone)
							.variant("secondary")
							.size("small")
					: h.menu
							.key("voice")
							.label("Start voice call")
							.entries(voiceEntries(live))
							.trigger(
								h.button
									.label("Start voice call")
									.icon("phone")
									.iconOnly()
									.variant("ghost")
									.size("small"),
							),
				h.button
					.key("bell")
					.label("Notifications")
					.icon("bell")
					.iconOnly()
					.variant("ghost")
					.size("small"),
				h.button.key("pin").label("Pins").icon("pin").iconOnly().variant("ghost").size("small"),
			)
	},
})

const themes = [false, true] as const
const tag = (dark: boolean) => (dark ? "dark" : "light")
const unfocus = () => {
	const focused = document.activeElement
	if (focused instanceof HTMLElement) focused.blur()
}

const header = async (dark: boolean, call: VoiceCallGlance | null, phone = false) => {
	await browser.page.viewport(phone ? 390 : 760, 260)
	document.documentElement.classList.remove("light", "dark")
	document.documentElement.classList.add(dark ? "dark" : "light")
	const container = document.createElement("div")
	container.className = "bg-bg text-fg h-dvh"
	document.body.append(container)
	const fiber = Effect.runFork(
		Layer.launch(
			Layer.effectDiscard(
				Renderer.mount(HeaderFixture, { call, phone }, container) as Effect.Effect<unknown>,
			).pipe(Layer.provide(WebHost.layer())),
		),
	)
	stop = () => void Effect.runFork(Fiber.interrupt(fiber))
	await settle()
}

const inGeneral: VoiceCallGlance = {
	channelId,
	name: "general",
	provider: "livekit",
	phase: "Connected",
	people: 3,
}

describe.runIf(inBrowser && shotsDir !== undefined)("shots", () => {
	for (const dark of themes) {
		it(`header ${tag(dark)}`, async () => {
			await header(dark, null)
			await shoot(`header-${tag(dark)}`)
			await press("Start voice call")
			await shoot(`header-menu-${tag(dark)}`)
		})
		it(`header in call ${tag(dark)}`, async () => {
			await header(dark, inGeneral)
			await shoot(`header-live-${tag(dark)}`)
		})
		it(`panel ${tag(dark)}`, async () => {
			const script = await inCall({ phone: false, dark, peers: four })
			await shoot(`panel-connected-${tag(dark)}`)
			await press("Mute")
			unfocus()
			await shoot(`panel-muted-${tag(dark)}`)
			await press("Deafen")
			unfocus()
			await shoot(`panel-deafened-${tag(dark)}`)
			script.emit({ _tag: "Reconnecting" })
			await settle()
			await shoot(`panel-reconnecting-${tag(dark)}`)
		})
		it(`panel edge cases ${tag(dark)}`, async () => {
			const script = await inCall({
				phone: false,
				dark,
				peers: four,
				name: "customer-acme-enterprise-support-escalations",
			})
			script.emit({ _tag: "ChangedPlayback", isBlocked: true })
			script.emit({ _tag: "ChangedQuality", quality: "poor" })
			script.emit({ _tag: "ChangedPeers", peers: [{ ...ada, isSpeaking: true }, ...four.slice(1)] })
			await settle()
			await shoot(`panel-edge-${tag(dark)}`)
		})
		it(`phone edge cases ${tag(dark)}`, async () => {
			const script = await inCall({
				phone: true,
				dark,
				peers: four,
				name: "customer-acme-enterprise-support-escalations",
			})
			script.emit({ _tag: "ChangedPlayback", isBlocked: true })
			await settle()
			await press("Mute")
			unfocus()
			await shoot(`phone-edge-${tag(dark)}`)
		})
		it(`panel connecting ${tag(dark)}`, async () => {
			await inCall({ phone: false, dark, peers: four, connect: false })
			await shoot(`panel-connecting-${tag(dark)}`)
		})
		it(`stats ${tag(dark)}`, async () => {
			const script = await inCall({ phone: false, dark, peers: four })
			await press("Connection")
			unfocus()
			await shoot(`stats-empty-${tag(dark)}`)
			script.emit({ _tag: "SampledStats", stats: reading })
			await settle()
			await shoot(`stats-${tag(dark)}`)
			script.emit({ _tag: "SampledStats", stats: { ...reading, rttMs: 212, lossInPercent: 7.5 } })
			await settle()
			await shoot(`stats-poor-${tag(dark)}`)
		})
		it(`devices ${tag(dark)}`, async () => {
			await inCall({ phone: false, dark, peers: four })
			await press("Audio settings")
			unfocus()
			await shoot(`devices-${tag(dark)}`)
		})
		it(`devices blocked ${tag(dark)}`, async () => {
			await inCall({ phone: false, dark, peers: four, micAccess: "denied" })
			await press("Audio settings")
			unfocus()
			await shoot(`devices-blocked-${tag(dark)}`)
		})
		for (const [name, peers] of [
			["1", [ada]],
			["3", three],
			["6", six],
			["8", eight],
		] as const)
			it(`stage ${name} ${tag(dark)}`, async () => {
				const script = await inCall({ phone: false, dark, peers })
				await press("Open call")
				script.emit({ _tag: "SampledStats", stats: reading })
				await settle()
				unfocus()
				await shoot(`stage-${name}-${tag(dark)}`)
			})
		it(`phone ${tag(dark)}`, async () => {
			const script = await inCall({ phone: true, dark, peers: three })
			await shoot(`phone-bar-${tag(dark)}`)
			await press("Open call")
			script.emit({ _tag: "SampledStats", stats: reading })
			await settle()
			unfocus()
			await shoot(`phone-stage-${tag(dark)}`)
		})
	}
})
