/**
 * The call's surfaces in Chromium, on a scripted call: the real owner (`VoiceCall`), panel, bar and
 * full view on the web host with the app's stylesheet, and an engine that says what a test tells it
 * to. A headless browser has no microphone, so this is as close as a test gets to a call.
 *
 * `bun run test:browser`. With `VITE_VOICE_SHOTS=<dir>` it also writes the screenshots a PR shows.
 */
import { Component, Renderer, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { AppRequest, ShowToast } from "@hazel/shared-screens/app/requests"
import { VoiceCallGlance, VoicePresence } from "@hazel/shared-screens/app/voice"
import { liveCallLabel, startCallHint } from "@hazel/shared-screens/chat/header/ChannelHeader"
import { detectPlatform } from "@hazel/shared-screens/lib/keybindings/key-combo"
import { ChannelId } from "@hazel/schema"
import { Tessera } from "@hazel/ui/vocabulary/index"
import * as WebHost from "@hazel/ui/web/host"
import { callVideoExtension } from "./video-extension"
import { Effect, Fiber, Layer, Queue, Schema, Stream } from "effect"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { publish } from "../root/bus"
import { VoiceAnnouncer } from "@hazel/shared-screens/voice/announce"
import {
	FetchVoiceCredentials,
	PlayVoiceCue,
	ReportVoicePresence,
	SaveVoiceSettings,
	SendVoiceControls,
} from "@hazel/shared-screens/voice/call-commands"
import { VoiceCallMessage } from "@hazel/shared-screens/voice/call-state"
import { CallMedia } from "@hazel/shared-screens/voice/media"
import { keepVideo, streamSource } from "./media"
import { voicePresenceWeb } from "./presence"
import type {
	MicAccess,
	NoiseMode,
	VoiceCapabilities,
	VoiceControl,
	VoiceDevice,
	VoiceEvent,
	VoicePeer,
	VoiceStats,
} from "@hazel/shared-screens/voice/protocol"
import type { VoiceSettings } from "@hazel/shared-screens/voice/settings"
import { defaultTalkKey, talkKeyLabel } from "@hazel/shared-screens/voice/talk-key"
import { VoiceCall } from "@hazel/shared-screens/voice/VoiceCall"
import { VoicePanel } from "@hazel/shared-screens/voice/VoicePanel"
import { webCallHostLayer } from "./host"
import {
	CALL_CHAT_FRAME,
	PAGE_UNDER_VOICE_STAGE,
	SHELL_UNDER_VOICE_STAGE,
	VOICE_SLOT_EMPTY,
	VOICE_STAGE_SLOT,
	VoiceStage,
} from "./stage"

/** The call's chat's inputs, which no test here opens. */
const STAGE_INPUTS = {
	nowMs: 0,
	cdnUrl: "https://cdn.example.com",
	linkPreviewUrl: "https://preview.example.com",
}

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)
const shotsDir: string | undefined = import.meta.env.VITE_VOICE_SHOTS

const channelId = ChannelId.make("00000000-0000-4000-8000-000000000001")
const otherChannelId = ChannelId.make("00000000-0000-4000-8000-000000000002")

const peer = (id: string, name: string, state: Partial<VoicePeer> = {}): VoicePeer => ({
	id,
	name,
	avatarUrl: null,
	isSelf: false,
	isMuted: false,
	isDeafened: false,
	isSpeaking: false,
	cameraTrack: null,
	screenTrack: null,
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
	/** What cleaned each of those captures, as the meter was asked. */
	readonly metered: Array<NoiseMode>
	/** The call's server, as `voice.join` gives it. */
	url: string
	micAccess: MicAccess
	/** The cameras plugged in. */
	cameras: ReadonlyArray<VoiceDevice>
	/** What this browser can do for the mic, as the settings are told. */
	capabilities: VoiceCapabilities
	/** The mic's settings as last kept for the next page. */
	saved: VoiceSettings | null
	/** What the server was told about who is in the call (`announce.ts`), in order. */
	readonly announced: Array<string>
}

const fixtureLayer = (script: Script) =>
	Layer.mergeAll(
		Layer.succeed(CallMedia, {
			control: () => Effect.void,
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
				cameras: script.cameras,
				canPickOutput: true,
				micAccess: script.micAccess,
				hasMic: true,
			}),
			inputLevels: (_deviceId, noise) => {
				script.meters += 1
				script.metered.push(noise)
				return Stream.make(0.62)
			},
			capabilities: Effect.sync(() => script.capabilities),
		}),
		FetchVoiceCredentials.toLayer(
			Effect.succeed(({ session }) =>
				Effect.succeed(
					VoiceCallMessage.SucceededCredentials({
						session,
						credentials: { url: script.url, token: "t", roomName: "r" },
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
		// Kept on the script, not in the browser: one test's settings are not the next one's.
		SaveVoiceSettings.toLayer(
			Effect.succeed(({ settings }) =>
				Effect.sync(() => {
					script.saved = settings
					return Component.noop
				}),
			),
		),
		PlayVoiceCue.toLayer(Effect.succeed(() => Effect.succeed(Component.noop))),
		ReportVoicePresence.layer,
		Layer.succeed(VoiceAnnouncer, {
			here: () => Effect.sync(() => void script.announced.push("here")),
			gone: () => Effect.sync(() => void script.announced.push("gone")),
		}),
		ShowToast.toLayer(Effect.succeed(() => Effect.succeed(Component.noop))),
	).pipe(Layer.provideMerge(webCallHostLayer))

/** The app going somewhere else under the call, as a test says it (`goTo`). */
const FIXTURE_ROUTE = "voice-fixture-route"
const FixtureMessage = UiSchema.TaggedEnum({ Went: { to: Schema.String } })
const goTo = async (to: string) => {
	window.dispatchEvent(new CustomEvent(FIXTURE_ROUTE, { detail: to }))
	await settle()
}

const Fixture = Html.component({
	name: "VoiceFixture",
	props: Schema.Struct({ phone: Schema.Boolean }),
	model: Schema.Struct({ route: Schema.String }),
	message: FixtureMessage,
}).make({
	init: () => ({ route: "/hazel/chat/general" }),
	update: ($, message) => $.set({ route: message.to }),
	subscriptions: () => [
		Subscription.make("route", [], () =>
			Stream.fromEventListener<CustomEvent<string>>(window, FIXTURE_ROUTE).pipe(
				Stream.map((event) => FixtureMessage.Went({ to: event.detail })),
			),
		),
	],
	view: (h, model) =>
		VoiceCall(h, {
			key: "voice",
			props: { orgSlug: "hazel", soundEnabled: false, soundVolume: 0, routeKey: model.route },
			view: (() =>
				h.props.phone
					? // A phone's shell: its column, and the call's full view over the whole screen
						// (`root/app.ts` `phoneShell`, `voiceStage`).
						h.div.class(SHELL_UNDER_VOICE_STAGE).children(
							h.div
								.attr("data-slot", "phone-column")
								.class("flex h-dvh flex-col bg-bg text-fg")
								.children(
									h.div
										.class("shrink-0 px-3 pt-2")
										.children(VoicePanel(h, { key: "bar", props: { layout: "bar" } })),
									h.div.class("flex-1 p-4 text-sm text-muted-fg").children("# general"),
								),
							h.div
								.attr("data-slot", VOICE_STAGE_SLOT)
								.class(`fixed inset-0 z-40 bg-bg ${VOICE_SLOT_EMPTY} ${CALL_CHAT_FRAME}`)
								.children(
									VoiceStage(h, {
										key: "stage",
										props: { routeKey: model.route, ...STAGE_INPUTS },
									}),
								),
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
							// The main column, with the call's full view over it (`root/app.ts` `voiceStage`).
							h.div.class(`relative flex-1 ${PAGE_UNDER_VOICE_STAGE}`).children(
								h.div
									.attr("data-slot", "page")
									.class("p-6 text-sm text-muted-fg")
									.children(
										"# general",
										h.button.attr("aria-label", "In the page").children("Reply"),
									),
								h.div
									.attr("data-slot", VOICE_STAGE_SLOT)
									.class(
										`absolute inset-0 z-30 bg-bg ${VOICE_SLOT_EMPTY} ${CALL_CHAT_FRAME}`,
									)
									.children(
										VoiceStage(h, {
											key: "stage",
											props: { routeKey: model.route, ...STAGE_INPUTS },
										}),
									),
							),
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

/** The call's full view while it is open, and what it draws. */
const stage = () => document.querySelector<HTMLElement>("[data-ts=callStage]")
/** `gallery` is the default, which a default option leaves unsaid. */
const stageLayout = () => stage()?.dataset.layout ?? "gallery"
const stageTiles = (slot: "tiles" | "strip" = "tiles") =>
	Array.from(stage()?.querySelectorAll<HTMLElement>(`[data-ts-slot=${slot}] [data-ts=callTile]`) ?? [])
const tileNamed = (name: string) =>
	Array.from(stage()?.querySelectorAll<HTMLElement>("[data-ts=callTile]") ?? []).find((tile) =>
		(tile.getAttribute("aria-label") ?? "").startsWith(name),
	)
const inStage = (name: string) => stage()?.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)
const pressInStage = async (name: string) => {
	const found = inStage(name)
	if (found == null) throw new Error(`no button "${name}" in the call view`)
	found.click()
	await settle()
}

/**
 * A picture that plays in this page: a painted canvas, kept as a call's camera or screen is
 * (`media.ts`), under the id a peer then carries. A camera is a person in soft light with their
 * name under them, everything inside the middle of the frame so a cropped tile cuts none of it;
 * a wide canvas (`width` over 640) is a screen: a window with a document in it. `flipped` paints
 * the name back to front, for the user's own camera, which their tile mirrors.
 */
const picture = (color: string, text: string, width = 640, height = 360, flipped = false): string => {
	const canvas = document.createElement("canvas")
	canvas.width = width
	canvas.height = height
	const paint = canvas.getContext("2d")
	if (paint !== null) {
		if (width > 640) paintScreen(paint, text, width, height)
		else paintCamera(paint, color, text, width, height, flipped)
	}
	return keepVideo(streamSource(canvas.captureStream(1))).id
}

const paintCamera = (
	paint: CanvasRenderingContext2D,
	color: string,
	name: string,
	width: number,
	height: number,
	flipped: boolean,
) => {
	// A room: the colour falling off to a corner, and a soft light behind the person.
	const room = paint.createLinearGradient(0, 0, width, height)
	room.addColorStop(0, color)
	room.addColorStop(1, "#16181d")
	paint.fillStyle = room
	paint.fillRect(0, 0, width, height)
	const light = paint.createRadialGradient(
		width / 2,
		height * 0.4,
		0,
		width / 2,
		height * 0.4,
		height * 0.7,
	)
	light.addColorStop(0, "rgba(255, 255, 255, 0.28)")
	light.addColorStop(1, "rgba(255, 255, 255, 0)")
	paint.fillStyle = light
	paint.fillRect(0, 0, width, height)
	// The person: a head over shoulders, out of focus.
	paint.filter = `blur(${Math.round(height / 60)}px)`
	paint.fillStyle = "rgba(255, 255, 255, 0.82)"
	paint.beginPath()
	paint.arc(width / 2, height * 0.4, height * 0.15, 0, Math.PI * 2)
	paint.fill()
	paint.beginPath()
	paint.ellipse(width / 2, height * 1.02, height * 0.34, height * 0.38, 0, Math.PI, 0)
	paint.fill()
	paint.filter = "none"
	paint.fillStyle = "rgba(22, 24, 29, 0.78)"
	paint.font = `600 ${Math.round(height / 13)}px Inter, sans-serif`
	paint.textAlign = "center"
	paint.textBaseline = "middle"
	if (flipped) {
		paint.translate(width, 0)
		paint.scale(-1, 1)
	}
	paint.fillText(name, width / 2, height * 0.82)
}

const paintScreen = (paint: CanvasRenderingContext2D, title: string, width: number, height: number) => {
	paint.fillStyle = "#f4f4f5"
	paint.fillRect(0, 0, width, height)
	// A window's bar, a sidebar, and a document: a heading over lines of text and a chart.
	paint.fillStyle = "#e4e4e7"
	paint.fillRect(0, 0, width, height * 0.07)
	for (const [index, dot] of ["#f87171", "#fbbf24", "#4ade80"].entries()) {
		paint.fillStyle = dot
		paint.beginPath()
		paint.arc(height * 0.045 + index * height * 0.04, height * 0.035, height * 0.012, 0, Math.PI * 2)
		paint.fill()
	}
	paint.fillStyle = "#ececef"
	paint.fillRect(0, height * 0.07, width * 0.18, height)
	paint.fillStyle = "#d4d4d8"
	for (let line = 0; line < 7; line++)
		paint.fillRect(
			width * 0.03,
			height * (0.14 + line * 0.06),
			width * (0.1 - (line % 3) * 0.02),
			height * 0.018,
		)
	paint.fillStyle = "#18181b"
	paint.font = `600 ${Math.round(height / 14)}px Inter, sans-serif`
	paint.textBaseline = "middle"
	paint.fillText(title, width * 0.24, height * 0.2)
	paint.fillStyle = "#d4d4d8"
	for (let line = 0; line < 4; line++)
		paint.fillRect(
			width * 0.24,
			height * (0.3 + line * 0.05),
			width * (0.62 - (line % 2) * 0.1),
			height * 0.02,
		)
	for (const [index, bar] of [0.22, 0.34, 0.28, 0.46, 0.4, 0.58].entries()) {
		paint.fillStyle = index === 5 ? "#6938ef" : "#c4b5fd"
		paint.fillRect(
			width * (0.24 + index * 0.09),
			height * (0.9 - bar * 0.6),
			width * 0.06,
			height * bar * 0.6,
		)
	}
}

/** Where the mic's settings are kept between pages (`settings.ts`). */
const STORED_SETTINGS = "hazel.voice.settings"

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
	if (!inBrowser) return
	document.body.replaceChildren()
	localStorage.removeItem(STORED_SETTINGS)
})

/** The fixture mounted and in a connected call with `peers`. */
const inCall = async (options: {
	phone: boolean
	dark?: boolean
	peers: ReadonlyArray<VoicePeer>
	connect?: boolean
	micAccess?: MicAccess
	cameras?: ReadonlyArray<VoiceDevice>
	capabilities?: Partial<VoiceCapabilities>
	/** The call's server is LiveKit Cloud (where Krisp may run), not a self-hosted LiveKit. */
	cloud?: boolean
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
		metered: [],
		url: options.cloud === true ? "wss://fixture-abc123.livekit.cloud" : "wss://livekit.fixture.test",
		micAccess: options.micAccess ?? "granted",
		cameras: options.cameras ?? [
			{ id: "cam-1", label: "FaceTime HD Camera" },
			{ id: "cam-2", label: "Logitech Brio" },
		],
		capabilities: { krisp: true, pushToTalk: true, screenShare: true, ...options.capabilities },
		saved: null,
		announced: [],
	}
	const container = document.createElement("div")
	document.body.append(container)
	const fiber = Effect.runFork(
		Layer.launch(
			Layer.effectDiscard(
				Renderer.mount(Fixture, { phone: options.phone }, container) as Effect.Effect<unknown>,
			).pipe(
				Layer.provide(fixtureLayer(script)),
				Layer.provide(WebHost.layer({ extensions: [callVideoExtension] })),
			),
		),
	)
	stop = () => void Effect.runFork(Fiber.interrupt(fiber))
	await settle()
	publish({
		_tag: "AppRequest",
		request: AppRequest.JoinVoice({ channelId, name: options.name ?? "general" }),
	})
	await settle()
	if (options.connect === false) return script
	script.emit({ _tag: "Connected", peers: options.peers })
	script.emit({ _tag: "ChangedQuality", quality: "excellent" })
	await settle()
	return script
}

/** Asked to join another channel's call while in this one's. */
const joinOther = async () => {
	publish({
		_tag: "AppRequest",
		request: AppRequest.JoinVoice({ channelId: otherChannelId, name: "design" }),
	})
	await settle()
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
		expect(document.body.textContent).toContain("general")
		expect(
			document.querySelector('a[href="/hazel/chat/00000000-0000-4000-8000-000000000001"]'),
		).not.toBeNull()
		// The session heard the call's wishes once it connected.
		expect(script.controls.map((control) => control._tag)).toEqual([
			"SetInput",
			"SetTalking",
			"SetDeafened",
			"SetMuted",
			"SetNoise",
			"SetInputDevice",
			"SetOutputDevice",
			"SetCameraDevice",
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
		expect(script.announced).toEqual(["here"])
		await press("Leave call")
		expect(script.announced).toEqual(["here", "gone"])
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
		expect(document.querySelector("[data-ts=popover] [data-ts=text][data-dot]")?.textContent).toBe("Good")
		expect(document.body.textContent).toContain("23 ms")
		expect(document.body.textContent).toContain("↑ 32 kbps · ↓ 58 kbps")
		expect(document.body.textContent).toContain("Opus · 48 kHz · mono · FEC · DTX")
		expect(document.body.textContent).toContain("Direct (STUN) · UDP")
		// LiveKit's own rating, in words.
		expect(document.body.textContent).toContain("SignalExcellent")
		script.emit({ _tag: "SampledStats", stats: { ...reading, lossInPercent: 7.5 } })
		await settle()
		expect(document.querySelector("[data-ts=popover] [data-ts=text][data-dot]")?.textContent).toBe("Poor")

		document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
		await settle()
		expect(script.controls.at(-1)).toEqual({ _tag: "SetSampling", enabled: false })
	})

	it("picks devices and meters the mic", async () => {
		const script = await inCall({ phone: false, dark: true, peers: four })
		await press("Call settings")
		// Top to bottom: the mic, the speaker, the camera, what cleans the mic, when it sends.
		const text = document.body.textContent ?? ""
		const places = ["Microphone", "Speaker", "Camera", "Noise suppression", "Input", "Input level"].map(
			(label) => text.indexOf(label),
		)
		expect(places.every((place) => place >= 0)).toBe(true)
		expect(places).toEqual([...places].sort((a, b) => a - b))
		expect(script.sessions).toBe(1)
	})

	it("picks the camera: the session is told, and a call with no camera listed offers none", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Call settings")
		const select = Array.from(
			document.querySelectorAll<HTMLSelectElement>("[data-ts=select] select"),
		).find((each) => Array.from(each.options).some((option) => option.textContent === "Logitech Brio"))
		if (select === undefined) throw new Error("no camera select")
		expect(Array.from(select.options, (option) => option.textContent)).toEqual([
			"System default",
			"FaceTime HD Camera",
			"Logitech Brio",
		])
		select.value = "cam-2"
		select.dispatchEvent(new Event("change", { bubbles: true }))
		await settle()
		expect(script.controls.at(-1)).toEqual({ _tag: "SetCameraDevice", deviceId: "cam-2" })
		expect(select.value).toBe("cam-2")
		stop?.()
		stop = undefined
		document.body.replaceChildren()

		await inCall({ phone: false, peers: four, cameras: [] })
		await press("Call settings")
		expect(document.body.textContent).toContain("Microphone")
		expect(document.body.textContent).not.toContain("Camera")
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
		await press("Call settings")
		expect(isOpen()).toBe(true)
		await press("Call settings")
		expect(isOpen(), "panel: its button again").toBe(false)
		await press("Call settings")
		outside(document.body)
		await settle()
		expect(isOpen(), "panel: a press outside").toBe(false)
		await press("Call settings")
		document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
		await settle()
		expect(isOpen(), "panel: Escape").toBe(false)
		await press("Call settings")
		await press("Close call settings")
		expect(isOpen(), "panel: its close button").toBe(false)

		// The call view's.
		await press("Open call")
		await pressInStage("Call settings")
		expect(isOpen()).toBe(true)
		await pressInStage("Call settings")
		expect(isOpen(), "call view: its button again").toBe(false)
		await pressInStage("Call settings")
		outside(stageTiles()[0] ?? document.body)
		await settle()
		expect(isOpen(), "call view: a press outside, inside the call view").toBe(false)
		await pressInStage("Call settings")
		document.activeElement?.dispatchEvent(
			new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
		)
		await settle()
		expect(isOpen(), "call view: Escape").toBe(false)
		// The key closed the popover, and that is all it did: the view is still open.
		expect(stage(), "call view: Escape closed only the popover").not.toBeNull()
	})

	it("says why there is no mic to test when the browser blocks it", async () => {
		await inCall({ phone: false, peers: four, micAccess: "denied" })
		await press("Call settings")
		expect(document.body.textContent).toContain("Microphone access is blocked")
		expect(document.body.textContent).not.toContain("Input level")
	})

	it("joins another channel's call in this one's place, keeping the mic's state", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Mute")
		await joinOther()
		expect(script.sessions).toBe(2)
		expect(document.body.textContent).toContain("Connecting…")
		expect(document.body.textContent).toContain("design")
		script.emit({ _tag: "Connected", peers: [{ ...ada, isMuted: true }] })
		await settle()
		expect(button("Unmute")?.getAttribute("aria-pressed")).toBe("true")
		expect(script.controls.filter((control) => control._tag === "SetMuted").at(-1)).toEqual({
			_tag: "SetMuted",
			muted: true,
		})
	})
})

// THE AUDIO SETTINGS

/** The settings' select under `label`. */
const selectOf = (label: string) => {
	const found = Array.from(document.querySelectorAll<HTMLElement>("[data-ts=select]")).find((each) =>
		each.textContent?.startsWith(label),
	)
	const select = found?.querySelector("select")
	if (select === null || select === undefined) throw new Error(`no select "${label}"`)
	return select
}
const choose = async (label: string, value: string) => {
	const select = selectOf(label)
	select.value = value
	select.dispatchEvent(new Event("change", { bubbles: true }))
	await settle()
}
/** A segmented control's option, by what it says. */
const segment = (label: string) =>
	Array.from(document.querySelectorAll<HTMLButtonElement>("[data-ts=choiceGroup] [role=radio]")).find(
		(each) => each.textContent === label,
	)
/** The switch named `label`. */
const toggleOf = (label: string) =>
	Array.from(document.querySelectorAll<HTMLElement>("[data-ts=toggle]"))
		.find((each) => each.textContent?.startsWith(label))
		?.querySelector<HTMLButtonElement>("[role=switch]")
const settings = () =>
	document.querySelector<HTMLElement>("[data-ts=popover] > [data-ts-part=panel][data-open]")

/** The push-to-talk key a fresh browser has, and how its cap reads here. */
const platform = detectPlatform()
const talkKey = defaultTalkKey(platform)
const talkKeyName = talkKeyLabel(talkKey, platform)

/** A key going down or up, as the page hears it; where it lands is `target`. */
const key = (type: "keydown" | "keyup", code: string, target: EventTarget = document.body) => {
	const event = new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true })
	target.dispatchEvent(event)
	return event
}
const lastOf = <Tag extends VoiceControl["_tag"]>(script: Script, tag: Tag) =>
	script.controls
		.filter((control): control is Extract<VoiceControl, { _tag: Tag }> => control._tag === tag)
		.at(-1)

describe.runIf(inBrowser)("the audio settings: noise suppression", () => {
	it("on a self-hosted server, offers Hazel's own, the browser's and none: Krisp is not there to pick", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Call settings")
		const select = selectOf("Noise suppression")
		expect(Array.from(select.options, (option) => option.textContent)).toEqual([
			"Hazel (on-device)",
			"Standard",
			"Off",
		])
		// Nothing chosen yet: the default is Krisp, which here (no LiveKit Cloud) runs as Hazel's own,
		// and the settings show what runs.
		expect(select.value).toBe("hazel")
		expect(lastOf(script, "SetNoise")).toEqual({ _tag: "SetNoise", mode: "krisp", retry: false })
		expect(Array.from(select.options).some((option) => option.disabled)).toBe(false)
		expect(settings()?.textContent).toContain("Removes background noise, on this device.")

		// A pick reaches the running call at once, and is kept for the next page.
		await choose("Noise suppression", "standard")
		expect(lastOf(script, "SetNoise")).toEqual({ _tag: "SetNoise", mode: "standard", retry: true })
		expect(script.saved?.noise).toBe("standard")
		expect(settings()?.textContent).toContain("Your browser's own noise suppression.")
		await choose("Noise suppression", "off")
		expect(settings()?.textContent).toContain("Your microphone is sent as it is.")
		await choose("Noise suppression", "hazel")
		expect(lastOf(script, "SetNoise")).toEqual({ _tag: "SetNoise", mode: "hazel", retry: true })
		// The call was never joined again for any of it.
		expect(script.sessions).toBe(1)
	})

	it("on LiveKit Cloud, offers Krisp and its background voices model too, with Krisp the default", async () => {
		const script = await inCall({ phone: false, peers: four, cloud: true })
		await press("Call settings")
		const select = selectOf("Noise suppression")
		expect(Array.from(select.options, (option) => option.textContent)).toEqual([
			"Hazel (on-device)",
			"Krisp",
			"Krisp + background voices",
			"Standard",
			"Off",
		])
		expect(select.value).toBe("krisp")
		await choose("Noise suppression", "hazel")
		expect(lastOf(script, "SetNoise")).toEqual({ _tag: "SetNoise", mode: "hazel", retry: true })
		expect(script.saved?.noise).toBe("hazel")
		await choose("Noise suppression", "krisp")
		expect(lastOf(script, "SetNoise")).toEqual({ _tag: "SetNoise", mode: "krisp", retry: true })
		expect(script.saved?.noise).toBe("krisp")
		expect(settings()?.textContent).toContain("Removes background noise around you.")
		await choose("Noise suppression", "krispVoices")
		expect(lastOf(script, "SetNoise")).toEqual({ _tag: "SetNoise", mode: "krispVoices", retry: true })
		expect(settings()?.textContent).toContain("Also removes other people talking near you.")
		expect(script.sessions).toBe(1)
	})

	it("on LiveKit Cloud in a browser Krisp does not run in, Krisp is not offered either", async () => {
		await inCall({ phone: false, peers: four, cloud: true, capabilities: { krisp: false } })
		await press("Call settings")
		const select = selectOf("Noise suppression")
		expect(Array.from(select.options, (option) => option.value)).toEqual(["hazel", "standard", "off"])
		expect(select.value).toBe("hazel")
	})

	it("a Krisp choice kept from a Cloud server is Hazel's own on a self-hosted one, and stays kept", async () => {
		localStorage.setItem(STORED_SETTINGS, JSON.stringify({ noise: "krispVoices" }))
		const script = await inCall({ phone: false, peers: four })
		// The session is told the choice as it is kept; it reads it for its server.
		expect(lastOf(script, "SetNoise")).toEqual({ _tag: "SetNoise", mode: "krispVoices", retry: false })
		await press("Call settings")
		const select = selectOf("Noise suppression")
		expect(Array.from(select.options, (option) => option.value)).toEqual(["hazel", "standard", "off"])
		// What runs, and what the meter is cleaned by.
		expect(select.value).toBe("hazel")
		expect(settings()?.textContent).toContain("Removes background noise, on this device.")
		expect(script.metered).toEqual(["hazel"])
		// Nothing was rewritten: on a Cloud server it is Krisp again.
		expect(script.saved).toBeNull()
	})

	it("a Krisp choice is Krisp on LiveKit Cloud", async () => {
		localStorage.setItem(STORED_SETTINGS, JSON.stringify({ noise: "krisp" }))
		await inCall({ phone: false, peers: four, cloud: true })
		await press("Call settings")
		expect(selectOf("Noise suppression").value).toBe("krisp")
	})

	it("Hazel's filter that would not start on this call shows Standard and why; picking it tries again", async () => {
		const script = await inCall({ phone: false, peers: four })
		script.emit({ _tag: "NoiseUnavailable", filter: "hazel", reason: "failed" })
		await settle()
		// (Its one calm notice is the call's to give: `VoiceCall.test.ts`.)
		await press("Call settings")
		expect(selectOf("Noise suppression").value).toBe("standard")
		expect(settings()?.textContent).toContain(
			"Hazel's noise suppression couldn't start on this call, so Standard is on.",
		)
		// The meter shows what the call sends now: the browser's own.
		expect(script.metered).toEqual(["standard"])
		await choose("Noise suppression", "hazel")
		expect(lastOf(script, "SetNoise")).toEqual({ _tag: "SetNoise", mode: "hazel", retry: true })
		expect(selectOf("Noise suppression").value).toBe("hazel")
		expect(settings()?.textContent).not.toContain("couldn't start")
		expect(script.metered).toEqual(["standard", "hazel"])
	})

	it("Krisp that would not start on this call shows Standard and why; picking it tries again", async () => {
		localStorage.setItem(STORED_SETTINGS, JSON.stringify({ noise: "krisp" }))
		const script = await inCall({ phone: false, peers: four, cloud: true })
		script.emit({ _tag: "NoiseUnavailable", filter: "krisp", reason: "failed" })
		await settle()
		await press("Call settings")
		expect(selectOf("Noise suppression").value).toBe("standard")
		expect(settings()?.textContent).toContain("Krisp couldn't start on this call, so Standard is on.")
		// Still offered: the failure is this call's, not the browser's.
		await choose("Noise suppression", "krisp")
		expect(lastOf(script, "SetNoise")).toEqual({ _tag: "SetNoise", mode: "krisp", retry: true })
		expect(selectOf("Noise suppression").value).toBe("krisp")
		expect(settings()?.textContent).not.toContain("couldn't start")
	})

	it("the meter is cleaned as the call's mic is, and follows the choice", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Call settings")
		expect(script.metered).toEqual(["hazel"])
		await choose("Noise suppression", "off")
		expect(script.metered).toEqual(["hazel", "off"])
		await choose("Noise suppression", "standard")
		expect(script.metered).toEqual(["hazel", "off", "standard"])
	})
})

describe.runIf(inBrowser)("the audio settings: input sensitivity", () => {
	it("is automatic until switched off; then the meter is a slider with its marker", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Call settings")
		// Automatic: the plain meter, and no gate.
		expect(toggleOf("Automatic sensitivity")?.getAttribute("aria-checked")).toBe("true")
		expect(settings()?.querySelector("[data-ts=slider]")).toBeNull()
		expect(settings()?.querySelector("[data-ts=progress]")).not.toBeNull()

		toggleOf("Automatic sensitivity")?.click()
		await settle()
		expect(lastOf(script, "SetInput")).toEqual({
			_tag: "SetInput",
			input: { mode: "voice", sensitivity: 0.4 },
		})
		const slider = settings()?.querySelector<HTMLElement>("[data-ts=slider]")
		const thumb = slider?.querySelector<HTMLElement>("[role=slider]")
		expect(thumb?.getAttribute("aria-valuenow")).toBe("40")
		expect(thumb?.getAttribute("aria-valuetext")).toBe("40%")
		// The mic's level (62% in this fixture) is drawn in the slider's own track, past the marker.
		expect(slider?.style.getPropertyValue("--ts-slider-level")).toBe("62%")
		expect(slider?.hasAttribute("data-passing")).toBe(true)
		expect(settings()?.querySelector("[data-ts=progress]")).toBeNull()
		expect(settings()?.textContent).toContain("Sounds below the marker aren't sent.")

		// Moving the marker past the level: the sound no longer passes.
		for (let step = 0; step < 3; step++) {
			thumb?.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true }))
			await settle(20)
		}
		expect(lastOf(script, "SetInput")).toEqual({
			_tag: "SetInput",
			input: { mode: "voice", sensitivity: 0.7 },
		})
		expect(settings()?.querySelector("[data-ts=slider]")?.hasAttribute("data-passing")).toBe(false)
		expect(script.saved?.sensitivity).toBe(0.7)

		// Back to automatic: no gate, the plain meter again.
		toggleOf("Automatic sensitivity")?.click()
		await settle()
		expect(lastOf(script, "SetInput")).toEqual({
			_tag: "SetInput",
			input: { mode: "voice", sensitivity: null },
		})
		expect(settings()?.querySelector("[data-ts=slider]")).toBeNull()
	})
})

describe.runIf(inBrowser)("the audio settings: push to talk", () => {
	/** In a call with push to talk chosen in the settings, which stay open. */
	const armed = async (options: Parameters<typeof inCall>[0] = { phone: false, peers: four }) => {
		const script = await inCall(options)
		await press("Call settings")
		segment("Push to talk")?.click()
		await settle()
		return script
	}
	const panel = () => document.querySelector<HTMLElement>("[data-slot=sidebar-voice]")

	it("holding the key opens the mic, letting go closes it, and the panel says which", async () => {
		const script = await armed()
		expect(lastOf(script, "SetInput")).toEqual({
			_tag: "SetInput",
			input: { mode: "pushToTalk", sensitivity: null },
		})
		expect(script.saved?.inputMode).toBe("pushToTalk")
		expect(segment("Push to talk")?.getAttribute("aria-checked")).toBe("true")
		// The key up: the mic is closed, not muted, and the panel says what to hold.
		expect(panel()?.textContent).toContain(`Hold ${talkKeyName} to talk`)
		expect(button("Mute")?.getAttribute("aria-pressed")).toBe("false")
		const closedGlyph = button("Mute")?.querySelector("svg")?.innerHTML

		key("keydown", talkKey)
		await settle()
		expect(lastOf(script, "SetTalking")).toEqual({ _tag: "SetTalking", talking: true })
		expect(panel()?.textContent).toContain("Talking")
		expect(settings()?.textContent).toContain("Talking")
		// The mic's glyph opens with it.
		expect(button("Mute")?.querySelector("svg")?.innerHTML).not.toBe(closedGlyph)
		// A held key repeats: it is still one press.
		const asked = script.controls.length
		key("keydown", talkKey)
		await settle()
		expect(script.controls).toHaveLength(asked)

		key("keyup", talkKey)
		await settle()
		expect(lastOf(script, "SetTalking")).toEqual({ _tag: "SetTalking", talking: false })
		expect(panel()?.textContent).toContain(`Hold ${talkKeyName} to talk`)
		expect(button("Mute")?.querySelector("svg")?.innerHTML).toBe(closedGlyph)
	})

	it("the window losing the focus lets the key go", async () => {
		const script = await armed()
		key("keydown", talkKey)
		await settle()
		expect(lastOf(script, "SetTalking")).toEqual({ _tag: "SetTalking", talking: true })
		window.dispatchEvent(new Event("blur"))
		await settle()
		expect(lastOf(script, "SetTalking")).toEqual({ _tag: "SetTalking", talking: false })
		expect(panel()?.textContent).not.toContain("Talking")
	})

	it("a muted mic stays muted, whatever the key does", async () => {
		const script = await armed()
		await press("Mute")
		const asked = script.controls.length
		key("keydown", talkKey)
		await settle()
		expect(script.controls).toHaveLength(asked)
		expect(panel()?.textContent).not.toContain("Talking")
		// Muted is said by the mic's button; the key's line gives way to it.
		expect(panel()?.textContent).not.toContain(`Hold ${talkKeyName} to talk`)
	})

	it("binds another key: one that types talks only outside a field, and is not typed there", async () => {
		const script = await armed()
		const record = Array.from(settings()?.querySelectorAll("button") ?? []).find(
			(each) => each.textContent === talkKeyName,
		)
		record?.click()
		await settle()
		expect(settings()?.textContent).toContain("Press a key…")
		// Escape keeps the key, and the settings stay open.
		key("keydown", "Escape")
		await settle()
		expect(settings()?.textContent).toContain(talkKeyName)
		expect(settings()?.textContent).not.toContain("Press a key…")

		Array.from(settings()?.querySelectorAll("button") ?? [])
			.find((each) => each.textContent === talkKeyName)
			?.click()
		await settle()
		const recorded = key("keydown", "Backquote")
		await settle()
		// The press that bound it was the recorder's alone.
		expect(recorded.defaultPrevented).toBe(true)
		expect(script.saved?.talkKey).toBe("Backquote")
		expect(lastOf(script, "SetTalking")?.talking).toBe(false)
		expect(panel()?.textContent).toContain("Hold ` to talk")
		expect(settings()?.textContent).toContain("Not while you type in a field.")
		key("keyup", "Backquote")

		// In a field the key types, and the mic stays closed.
		const field = document.createElement("input")
		document.body.append(field)
		field.focus()
		const typed = key("keydown", "Backquote", field)
		await settle()
		expect(typed.defaultPrevented).toBe(false)
		expect(lastOf(script, "SetTalking")?.talking).toBe(false)
		key("keyup", "Backquote", field)

		// Anywhere else it is the mic's, and does not reach the composer as typing.
		field.blur()
		const held = key("keydown", "Backquote")
		await settle()
		expect(held.defaultPrevented).toBe(true)
		expect(lastOf(script, "SetTalking")).toEqual({ _tag: "SetTalking", talking: true })
		// Let go over a field (the focus moved while it was down): still a release.
		key("keyup", "Backquote", field)
		await settle()
		expect(lastOf(script, "SetTalking")).toEqual({ _tag: "SetTalking", talking: false })
	})

	it("the default key is a lone modifier, so it talks while typing in a field", async () => {
		const script = await armed()
		expect(settings()?.textContent).toContain("Works while you type, too.")
		const field = document.createElement("textarea")
		document.body.append(field)
		field.focus()
		key("keydown", talkKey, field)
		await settle()
		expect(lastOf(script, "SetTalking")).toEqual({ _tag: "SetTalking", talking: true })
		key("keyup", talkKey, field)
		await settle()
		expect(lastOf(script, "SetTalking")).toEqual({ _tag: "SetTalking", talking: false })
	})

	it("is said on your tile in the call view", async () => {
		await armed()
		await press("Close call settings")
		await press("Open call")
		const mine = () => tileNamed("Ada Lovelace")
		expect(mine()?.textContent).toContain(`Hold ${talkKeyName} to talk`)
		// Not open yet: the closed mic is marked, as it is on the button.
		expect(mine()?.querySelector("[data-ts-slot=marks] [data-ts=icon]")).not.toBeNull()
		key("keydown", talkKey)
		await settle()
		expect(mine()?.textContent).toContain("Talking")
		key("keyup", talkKey)
		await settle()
		expect(mine()?.textContent).not.toContain("Talking")
	})

	it("is not offered where there is no key to hold; the mic is voice activity there", async () => {
		await inCall({ phone: true, peers: three, capabilities: { pushToTalk: false } })
		await press("Open call")
		await press("Call settings")
		expect(settings()?.textContent).not.toContain("Push to talk")
		expect(settings()?.textContent).toContain("Automatic sensitivity")
	})
})

describe.runIf(inBrowser)("the mic's settings from the last page", () => {
	const stored = { noise: "standard", inputMode: "pushToTalk", sensitivity: 0.3, talkKey: "F8" }

	it("are what the next call starts with and is told", async () => {
		localStorage.setItem(STORED_SETTINGS, JSON.stringify(stored))
		const script = await inCall({ phone: false, peers: four })
		expect(lastOf(script, "SetNoise")).toEqual({ _tag: "SetNoise", mode: "standard", retry: false })
		expect(lastOf(script, "SetInput")).toEqual({
			_tag: "SetInput",
			input: { mode: "pushToTalk", sensitivity: 0.3 },
		})
		expect(document.querySelector("[data-slot=sidebar-voice]")?.textContent).toContain("Hold F8 to talk")
		await press("Call settings")
		expect(selectOf("Noise suppression").value).toBe("standard")
		expect(segment("Push to talk")?.getAttribute("aria-checked")).toBe("true")
		// The stored key is the one listened for.
		key("keydown", "F8")
		await settle()
		expect(lastOf(script, "SetTalking")).toEqual({ _tag: "SetTalking", talking: true })
		key("keyup", "F8")
	})

	it("push to talk kept from a keyboard still shows the way back where there is no key now", async () => {
		localStorage.setItem(STORED_SETTINGS, JSON.stringify(stored))
		const script = await inCall({ phone: false, peers: four, capabilities: { pushToTalk: false } })
		await press("Call settings")
		segment("Voice activity")?.click()
		await settle()
		expect(lastOf(script, "SetInput")?.input.mode).toBe("voice")
		// Back in voice activity, the mode it cannot use is no longer offered.
		expect(segment("Push to talk")).toBeUndefined()
	})
})

describe.runIf(inBrowser)("the audio settings on a phone", () => {
	it("fit a 390px screen, and scroll inside it when they are taller than it", async () => {
		await inCall({ phone: true, peers: three })
		await press("Open call")
		await press("Call settings")
		segment("Push to talk")?.click()
		await settle(250)
		const fits = () => {
			const box = settings()?.getBoundingClientRect()
			expect(box?.left).toBeGreaterThanOrEqual(0)
			expect(box?.right).toBeLessThanOrEqual(window.innerWidth)
			expect(box?.top).toBeGreaterThanOrEqual(0)
			expect(box?.bottom).toBeLessThanOrEqual(window.innerHeight)
		}
		fits()
		// Nothing spills sideways.
		expect(settings()?.scrollWidth).toBeLessThanOrEqual(settings()?.clientWidth ?? 0)

		// A short screen (a phone on its side): the settings stay inside it and scroll.
		await browser.page.viewport(390, 360)
		await settle(250)
		fits()
		const panel = settings()
		expect(panel?.scrollHeight).toBeGreaterThan(panel?.clientHeight ?? 0)
		panel?.scrollTo({ top: panel.scrollHeight })
		await settle()
		expect(panel?.scrollTop).toBeGreaterThan(0)
	})
})

describe.runIf(inBrowser)("the call view", () => {
	const sizes = (tiles: ReadonlyArray<HTMLElement>) =>
		tiles.map((tile) => {
			const box = tile.getBoundingClientRect()
			return `${Math.round(box.width)}x${Math.round(box.height)}`
		})
	const within = (inner: DOMRect, outer: DOMRect) =>
		inner.left >= outer.left - 1 &&
		inner.right <= outer.right + 1 &&
		inner.top >= outer.top - 1 &&
		inner.bottom <= outer.bottom + 1

	it("draws a tile per person with their state", async () => {
		await inCall({ phone: false, peers: four })
		await press("Open call")
		expect(stage()?.getAttribute("aria-label")).toBe("Call in general")
		expect(stageLayout()).toBe("gallery")
		expect(stageTiles().map((tile) => tile.getAttribute("aria-label"))).toEqual([
			"Ada Lovelace (you), Listening",
			"Grace Hopper, Speaking",
			"Linus Torvalds, Muted",
			"Margaret Hamilton, Deafened",
		])
		// Grace is ringed; nobody else is.
		expect(stageTiles().filter((tile) => tile.hasAttribute("data-speaking"))).toEqual([
			tileNamed("Grace Hopper"),
		])
		// What is off is marked: nothing for Ada, the mic for Linus, the mic and the sound for Margaret.
		const marksOf = (name: string) =>
			tileNamed(name)?.querySelectorAll("[data-ts-slot=marks] [data-ts=icon]").length
		expect([marksOf("Ada"), marksOf("Linus"), marksOf("Margaret")]).toEqual([0, 1, 2])
		// Nobody's camera is on: every tile shows its avatar.
		expect(stage()?.querySelectorAll("[data-ts=callTile] [data-ts=avatar]")).toHaveLength(4)
		expect(stage()?.querySelector("video")).toBeNull()
		// Another person's tile sets how loud they play here; your own has nothing to set.
		expect(inStage("Volume for Ada Lovelace")).toBeNull()
		expect(inStage("Volume for Grace Hopper")).not.toBeNull()
		expect(new Set(sizes(stageTiles())).size).toBe(1)
	})

	it("is over the page and beside the sidebar, and goes back to the panel", async () => {
		await inCall({ phone: false, peers: four })
		expect(stage()).toBeNull()
		// Minimised, its surface takes no room and no presses.
		const surface = document.querySelector<HTMLElement>("[data-slot=voice-stage]")
		expect(surface?.getBoundingClientRect().width).toBe(0)
		await press("Open call")
		const view = stage()?.getBoundingClientRect()
		const sidebar = document.querySelector("[data-slot=sidebar-voice]")?.getBoundingClientRect()
		if (view === undefined || sidebar === undefined) throw new Error("no call view beside a sidebar")
		// The sidebar and its panel stay, to the view's left; the view has the rest of the window.
		expect(view.left).toBeGreaterThanOrEqual(sidebar.right)
		expect(Math.round(view.right)).toBe(window.innerWidth)
		expect(Math.round(view.height)).toBe(window.innerHeight)
		// The page under it is out of reach, not only out of sight: no Tab stop, nothing read out.
		const page = document.querySelector<HTMLElement>("[data-slot=page]")
		expect(page === null ? "" : getComputedStyle(page).visibility).toBe("hidden")
		expect(
			getComputedStyle(view === undefined ? document.body : (stage() ?? document.body)).visibility,
		).toBe("visible")
		// The panel's own button is now the way back.
		expect(button("Open call")).toBeNull()
		await press("Back to chat")
		expect(stage()).toBeNull()
		expect(button("Open call")).not.toBeNull()
		expect(page === null ? "" : getComputedStyle(page).visibility).toBe("visible")
		// Escape with nothing open over the view does the same.
		await press("Open call")
		document.body.dispatchEvent(
			new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
		)
		await settle()
		expect(stage()).toBeNull()
	})

	it("takes the focus when it opens, and gives it back when it goes", async () => {
		await inCall({ phone: false, peers: four })
		const opener = button("Open call")
		opener?.focus()
		await press("Open call")
		await settle(100)
		// On the view itself: a screen reader says "Call in general", and Tab goes on inside it.
		expect(document.activeElement).toBe(stage())
		document.activeElement?.dispatchEvent(
			new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
		)
		await settle(100)
		expect(stage()).toBeNull()
		expect(document.activeElement).toBe(opener)

		// Focus the user put elsewhere is left where it is.
		await press("Open call")
		await settle(100)
		const mute = button("Mute")
		mute?.focus()
		await press("Back to chat")
		await settle(100)
		expect(document.activeElement).toBe(mute)
	})

	it("gives way when the app goes somewhere else, and the call goes on", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Open call")
		expect(stage()).not.toBeNull()
		// A channel pressed in the sidebar: the page is what was asked for, so the view steps aside.
		await goTo("/hazel/chat/design")
		expect(stage()).toBeNull()
		expect(button("Open call")).not.toBeNull()
		expect(script.sessions).toBe(1)
		// Opened again, it stays open while the app stays where it is.
		await press("Open call")
		script.emit({ _tag: "ChangedPeers", peers: four.slice(0, 3) })
		await settle()
		expect(stageTiles()).toHaveLength(3)
	})

	it("is what the sidebar's call row asks for: this call's, not another channel's", async () => {
		await inCall({ phone: false, peers: four })
		publish({ _tag: "AppRequest", request: AppRequest.ShowVoiceCall({ channelId: otherChannelId }) })
		await settle()
		expect(stage()).toBeNull()
		publish({ _tag: "AppRequest", request: AppRequest.ShowVoiceCall({ channelId }) })
		await settle()
		expect(stage()).not.toBeNull()
	})

	it("alone, says how the others get in", async () => {
		const script = await inCall({ phone: false, peers: [ada] })
		await press("Open call")
		expect(stageTiles()).toHaveLength(1)
		expect(stage()?.textContent).toContain("You're the only one here.")
		// One tile is the same picture in either layout: nothing to switch.
		expect(inStage("Show as spotlight")).toBeNull()
		// Someone joins: two tiles, and the hint is gone.
		script.emit({ _tag: "ChangedPeers", peers: [ada, four[1] ?? ada] })
		await settle()
		expect(stageTiles()).toHaveLength(2)
		expect(stage()?.textContent).not.toContain("You're the only one here.")
		expect(inStage("Show as spotlight")).not.toBeNull()
	})

	it("says the connection in one word in its header", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Open call")
		const header = () => stage()?.querySelector<HTMLElement>("[data-ts-slot=header]")
		expect(header()?.textContent).toContain("general")
		expect(header()?.textContent).toContain("Measuring…")
		expect(header()?.textContent).toContain("4 people")
		script.emit({ _tag: "SampledStats", stats: reading })
		await settle()
		expect(header()?.querySelector("[data-ts=text][data-dot]")?.textContent).toBe("Good")
		expect(header()?.textContent).toContain("23 ms round trip · 2.1 ms jitter")
	})

	it("sets one person's volume from their tile", async () => {
		const script = await inCall({ phone: false, dark: true, peers: four })
		await press("Open call")
		script.emit({ _tag: "SampledStats", stats: reading })
		await pressInStage("Volume for Grace Hopper")
		const slider = document.querySelector("[data-ts=slider] [role=slider]")
		// No louder than as sent: remote audio plays through elements, so echo cancellation hears it.
		expect(slider?.getAttribute("aria-valuemax")).toBe("100")
		expect(slider?.getAttribute("aria-valuetext")).toBe("100%")
	})

	it("opens a popover for one call: the next call has it closed, and meters no mic", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Open call")
		// The call view's own settings button: the picker under it meters the mic while it is open.
		await pressInStage("Call settings")
		expect(script.meters).toBe(1)
		// Another channel's call takes this one's place, with nothing pressed outside the popover to
		// dismiss it first. The call view stays open over the new call, and its tiles are drawn again
		// once it connects.
		await joinOther()
		expect(script.sessions).toBe(2)
		script.emit({ _tag: "Connected", peers: four })
		await settle()
		expect(inStage("Call settings")).not.toBeNull()
		expect(stageTiles()).toHaveLength(4)
		expect(document.body.textContent).not.toContain("Input level")
		expect(script.meters).toBe(1)
	})

	it("fits eight people at one size, the last row centred", async () => {
		await inCall({ phone: false, peers: eight })
		await press("Open call")
		const tiles = stageTiles()
		expect(tiles).toHaveLength(8)
		expect(new Set(sizes(tiles)).size).toBe(1)
		// Nothing scrolls and nothing is cut: every tile is whole, inside the room the bars leave.
		const room = stage()?.querySelector("[data-ts-slot=tiles]")?.getBoundingClientRect()
		if (room === undefined) throw new Error("no tiles")
		for (const tile of tiles) expect(within(tile.getBoundingClientRect(), room)).toBe(true)
		expect(stage()?.hasAttribute("data-crowded")).toBe(false)
		// Three, three, and two in the middle.
		const rows = new Map<number, Array<DOMRect>>()
		for (const tile of tiles) {
			const box = tile.getBoundingClientRect()
			rows.set(Math.round(box.top), [...(rows.get(Math.round(box.top)) ?? []), box])
		}
		expect(Array.from(rows.values(), (row) => row.length)).toEqual([3, 3, 2])
		const last = Array.from(rows.values()).at(-1) ?? []
		const leftGap = (last[0]?.left ?? 0) - room.left
		const rightGap = room.right - (last.at(-1)?.right ?? 0)
		expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(2)
		// The state's word is on every tile, and the volume button keeps one name, for what it does.
		expect(tileNamed("Linus Torvalds")?.textContent).toContain("Muted")
		expect(inStage("Volume for Linus Torvalds")).not.toBeNull()
		// No name chip leaves its tile, however long the name.
		for (const tile of tiles) {
			const chip = tile.querySelector("[data-ts-part=label]")?.getBoundingClientRect()
			expect(chip !== undefined && within(chip, tile.getBoundingClientRect())).toBe(true)
		}
	})

	it("keeps a crowd's tiles readable and scrolls them", async () => {
		const crowd = Array.from({ length: 40 }, (_, index) =>
			index === 0 ? ada : peer(`p${index}`, `Person ${index}`),
		)
		await inCall({ phone: false, peers: crowd })
		await press("Open call")
		const tiles = stageTiles()
		expect(tiles).toHaveLength(40)
		expect(stage()?.hasAttribute("data-crowded")).toBe(true)
		expect(tiles[0]?.getBoundingClientRect().width).toBeGreaterThanOrEqual(144)
		const room = stage()?.querySelector<HTMLElement>("[data-ts-slot=tiles]")
		expect(room?.scrollHeight).toBeGreaterThan(room?.clientHeight ?? 0)
		// The bars stay where they are while the tiles scroll.
		expect(inStage("Leave call")?.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight)
	})
})

describe.runIf(inBrowser)("the call view: cameras and shared screens", () => {
	const lastOf = <Tag extends VoiceControl["_tag"]>(script: Script, tag: Tag) =>
		script.controls.findLast((control) => control._tag === tag)

	it("the camera and screen buttons ask the session, and say what it then shows", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Open call")
		expect(inStage("Turn camera on")?.getAttribute("aria-pressed")).toBe("false")
		await pressInStage("Turn camera on")
		expect(lastOf(script, "SetCamera")).toEqual({ _tag: "SetCamera", enabled: true })
		// Nothing is shown on before the session says the camera is: a refused camera never looks on.
		expect(inStage("Turn camera on")).not.toBeNull()
		script.emit({
			_tag: "ChangedPeers",
			peers: [{ ...ada, cameraTrack: picture("#3b5bdb", "Ada") }, ...four.slice(1)],
		})
		await settle()
		expect(inStage("Turn camera off")?.getAttribute("aria-pressed")).toBe("true")
		await pressInStage("Turn camera off")
		expect(lastOf(script, "SetCamera")).toEqual({ _tag: "SetCamera", enabled: false })

		await pressInStage("Share screen")
		expect(lastOf(script, "SetScreenShare")).toEqual({ _tag: "SetScreenShare", enabled: true })
		script.emit({
			_tag: "ChangedPeers",
			peers: [{ ...ada, screenTrack: picture("#0b7285", "Ada's screen") }, ...four.slice(1)],
		})
		await settle()
		expect(inStage("Stop sharing")?.getAttribute("aria-pressed")).toBe("true")
		await pressInStage("Stop sharing")
		expect(lastOf(script, "SetScreenShare")).toEqual({ _tag: "SetScreenShare", enabled: false })
	})

	it("offers no screen share where the browser cannot capture one", async () => {
		await inCall({ phone: true, peers: four, capabilities: { screenShare: false } })
		await press("Open call")
		expect(inStage("Turn camera on")).not.toBeNull()
		expect(inStage("Share screen")).toBeNull()
	})

	it("a camera fills its tile, your own mirrored, and the avatar comes back when it goes off", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Open call")
		const withCameras = [
			{ ...ada, cameraTrack: picture("#3b5bdb", "Ada") },
			{ ...(four[1] ?? ada), cameraTrack: picture("#2f9e44", "Grace") },
			...four.slice(2),
		]
		script.emit({ _tag: "ChangedPeers", peers: withCameras })
		await settle()
		const videoOf = (name: string) => tileNamed(name)?.querySelector("video")
		const mine = videoOf("Ada Lovelace")
		const hers = videoOf("Grace Hopper")
		expect(mine?.srcObject).toBeInstanceOf(MediaStream)
		expect(mine?.style.transform).toBe("scaleX(-1)")
		expect(hers?.style.transform).toBe("")
		// In a grid a camera is cropped to its tile, and covers all of it.
		expect(hers?.style.objectFit).toBe("cover")
		const tile = tileNamed("Grace Hopper")?.getBoundingClientRect()
		const drawn = hers?.getBoundingClientRect()
		expect(
			[drawn?.left, drawn?.top, drawn?.width, drawn?.height].map((value) => Math.round(value ?? 0)),
		).toEqual([tile?.left, tile?.top, tile?.width, tile?.height].map((value) => Math.round(value ?? -1)))
		// The picture is silent: the call's sound is the session's.
		expect(hers?.muted).toBe(true)
		expect(hers?.getAttribute("aria-label")).toBe("Grace Hopper's camera")
		// The avatar stands in only where there is no picture, and the ring is the tile's either way.
		expect(tileNamed("Grace Hopper")?.hasAttribute("data-video")).toBe(true)
		expect(tileNamed("Grace Hopper")?.hasAttribute("data-speaking")).toBe(true)
		// Drawn over the picture, not under it: the ring's layer is above the video's.
		const ring = getComputedStyle(tileNamed("Grace Hopper") ?? document.body, "::after")
		expect(Number(ring.zIndex)).toBeGreaterThan(0)
		expect(ring.boxShadow).toContain("inset")
		expect(ring.boxShadow).not.toContain("rgba(0, 0, 0, 0)")
		expect(tileNamed("Linus Torvalds")?.querySelector("video")).toBeNull()
		// Still a gallery: a camera is not a reason to make anyone large.
		expect(stageLayout()).toBe("gallery")

		script.emit({ _tag: "ChangedPeers", peers: four })
		await settle()
		expect(stage()?.querySelector("video")).toBeNull()
		expect(tileNamed("Grace Hopper")?.hasAttribute("data-video")).toBe(false)
	})

	it("a shared screen is a tile of its own, shown large over a strip of everyone", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Open call")
		const sharing = [
			ada,
			{
				...(four[1] ?? ada),
				cameraTrack: picture("#2f9e44", "Grace"),
				screenTrack: picture("#1c1c1c", "Quarterly plan", 1280, 800),
			},
			...four.slice(2),
		]
		script.emit({ _tag: "ChangedPeers", peers: sharing })
		await settle()
		expect(stageLayout()).toBe("spotlight")
		expect(stageTiles().map((tile) => tile.getAttribute("aria-label"))).toEqual(["Grace Hopper's screen"])
		// Her camera's tile is still hers, in the strip with the others.
		expect(stageTiles("strip").map((tile) => tile.getAttribute("aria-label"))).toEqual([
			"Ada Lovelace (you), Listening",
			"Grace Hopper, Speaking",
			"Linus Torvalds, Muted",
			"Margaret Hamilton, Deafened",
		])
		// A small tile's name gives way to its marks: a long name ends before them, not under them.
		const margaret = stageTiles("strip").find((tile) =>
			tile.getAttribute("aria-label")?.startsWith("Margaret"),
		)
		const chip = margaret?.querySelector("[data-ts-part=label]")?.getBoundingClientRect()
		const marks = margaret?.querySelector("[data-ts-slot=marks]")?.getBoundingClientRect()
		expect(margaret?.getBoundingClientRect().width ?? 999).toBeLessThan(224)
		expect(chip?.right ?? 999).toBeLessThanOrEqual(marks?.left ?? 0)
		const name = margaret?.querySelector<HTMLElement>("[data-ts-part=name]")
		expect(name?.scrollWidth ?? 0).toBeGreaterThan(name?.clientWidth ?? 0)
		const share = stageTiles()[0]
		expect(share?.dataset.kind).toBe("screen")
		// A screen is never cropped or mirrored, and it is not anyone speaking.
		expect(share?.querySelector("video")?.style.objectFit).toBe("contain")
		expect(share?.querySelector("video")?.style.transform).toBe("")
		expect(share?.hasAttribute("data-speaking")).toBe(false)
		// It has the room: wider and taller than everything in the strip together is tall.
		const large = share?.getBoundingClientRect()
		const small = stageTiles("strip")[0]?.getBoundingClientRect()
		expect(large?.height ?? 0).toBeGreaterThan((small?.height ?? 0) * 3)
		expect(large?.bottom ?? 0).toBeLessThanOrEqual((small?.top ?? 0) + 1)

		// She stops: back to the gallery by itself.
		script.emit({ _tag: "ChangedPeers", peers: four })
		await settle()
		expect(stageLayout()).toBe("gallery")
		expect(stageTiles()).toHaveLength(4)
	})

	it("pins a tile to show it large, and unpins it", async () => {
		await inCall({ phone: false, peers: four })
		await press("Open call")
		await pressInStage("Pin Linus Torvalds")
		expect(stageLayout()).toBe("spotlight")
		expect(stageTiles().map((tile) => tile.getAttribute("aria-label"))).toEqual(["Linus Torvalds, Muted"])
		expect(stageTiles("strip")).toHaveLength(3)
		expect(inStage("Unpin Linus Torvalds")?.getAttribute("aria-pressed")).toBe("true")
		// A strip's tile is one button: pressed, it is the pinned one instead.
		const grace = stageTiles("strip").find((tile) =>
			tile.getAttribute("aria-label")?.startsWith("Grace Hopper"),
		)
		expect(grace?.getAttribute("role")).toBe("button")
		grace?.click()
		await settle()
		expect(stageTiles().map((tile) => tile.getAttribute("aria-label"))).toEqual([
			"Grace Hopper, Speaking",
		])
		await pressInStage("Unpin Grace Hopper")
		expect(stageLayout()).toBe("gallery")
		expect(stageTiles()).toHaveLength(4)
	})

	it("a pin wins over a share, and the header switches between gallery and spotlight", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Open call")
		const sharing = [
			ada,
			{ ...(four[1] ?? ada), screenTrack: picture("#1c1c1c", "Quarterly plan", 1280, 800) },
			...four.slice(2),
		]
		script.emit({ _tag: "ChangedPeers", peers: sharing })
		await settle()
		// The gallery, asked for by name: the share is one tile among the others.
		await pressInStage("Show as gallery")
		expect(stageLayout()).toBe("gallery")
		expect(stageTiles()).toHaveLength(5)
		await pressInStage("Show as spotlight")
		expect(stageTiles().map((tile) => tile.getAttribute("aria-label"))).toEqual(["Grace Hopper's screen"])
		// Pinning a person takes the share's place; the share waits in the strip.
		stageTiles("strip")
			.find((tile) => tile.getAttribute("aria-label")?.startsWith("Linus Torvalds"))
			?.click()
		await settle()
		expect(stageTiles().map((tile) => tile.getAttribute("aria-label"))).toEqual(["Linus Torvalds, Muted"])
		expect(stageTiles("strip").map((tile) => tile.getAttribute("aria-label"))).toContain(
			"Grace Hopper's screen",
		)
		// Unpinned, the share is large again.
		await pressInStage("Unpin Linus Torvalds")
		expect(stageTiles().map((tile) => tile.getAttribute("aria-label"))).toEqual(["Grace Hopper's screen"])

		// A gallery asked for lasts while the same screens are shared: a new share is news.
		await pressInStage("Show as gallery")
		expect(stageLayout()).toBe("gallery")
		script.emit({
			_tag: "ChangedPeers",
			peers: [{ ...ada, screenTrack: picture("#0b7285", "Ada's screen") }, ...sharing.slice(1)],
		})
		await settle()
		expect(stageLayout()).toBe("spotlight")
		expect(stageTiles().map((tile) => tile.getAttribute("aria-label"))).toEqual(["Your screen"])
	})

	it("what is pinned is kept while the view is minimised, and not for the next call", async () => {
		const script = await inCall({ phone: false, peers: four })
		await press("Open call")
		await pressInStage("Pin Linus Torvalds")
		await press("Back to chat")
		await press("Open call")
		expect(stageTiles().map((tile) => tile.getAttribute("aria-label"))).toEqual(["Linus Torvalds, Muted"])
		await joinOther()
		script.emit({ _tag: "Connected", peers: four })
		await settle()
		expect(stageLayout()).toBe("gallery")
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
			const row = button("Leave call")?.closest<HTMLElement>("[data-ts=frame]")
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
		// The whole screen: the call's own bar is under it, and draws nothing meanwhile. The shell's
		// column is out of reach as well as out of sight.
		const column = document.querySelector<HTMLElement>("[data-slot=phone-column]")
		expect(column === null ? "" : getComputedStyle(column).visibility).toBe("hidden")
		const view = stage()?.getBoundingClientRect()
		expect([Math.round(view?.width ?? 0), Math.round(view?.height ?? 0)]).toEqual([
			window.innerWidth,
			window.innerHeight,
		])
		expect(button("Open call")).toBeNull()
		// Every tile whole and one size, between the bars: nothing is cut and nothing scrolls.
		const tiles = stageTiles().map((tile) => tile.getBoundingClientRect())
		expect(tiles).toHaveLength(4)
		expect(new Set(tiles.map((box) => `${Math.round(box.width)}x${Math.round(box.height)}`)).size).toBe(1)
		const controls = inStage("Mute")?.getBoundingClientRect()
		for (const box of tiles) {
			expect(box.left).toBeGreaterThanOrEqual(0)
			expect(box.right).toBeLessThanOrEqual(window.innerWidth)
			expect(box.bottom).toBeLessThanOrEqual(controls?.top ?? 0)
		}
		// Everything the bar left out is here, at a thumb's size, in one row that fits the screen.
		for (const name of ["Mute", "Deafen", "Turn camera on", "Call settings", "Leave call"]) {
			const box = inStage(name)?.getBoundingClientRect()
			expect(box?.width, name).toBeGreaterThanOrEqual(44)
			expect(box?.height, name).toBeGreaterThanOrEqual(44)
			expect(box?.right, name).toBeLessThanOrEqual(window.innerWidth)
			expect(box?.left, name).toBeGreaterThanOrEqual(0)
		}
		const back = inStage("Back to chat")?.getBoundingClientRect()
		expect(back?.width).toBeGreaterThanOrEqual(44)
	})

	it("opened from the bar, it gives the focus back to the bar's button", async () => {
		await inCall({ phone: true, peers: four })
		const opener = button("Open call")
		opener?.focus()
		await press("Open call")
		await settle(100)
		expect(document.activeElement).toBe(stage())
		// The bar is still there under the view, out of sight and reach: the same button, not a new one.
		expect(opener?.isConnected).toBe(true)
		expect(getComputedStyle(opener ?? document.body).visibility).toBe("hidden")
		await pressInStage("Back to chat")
		await settle(100)
		expect(stage()).toBeNull()
		expect(document.activeElement).toBe(opener)
		expect(getComputedStyle(opener ?? document.body).visibility).toBe("visible")
		expect(opener?.getAttribute("aria-label")).toBe("Open call")
	})

	it("a share has the screen's width, over a strip that scrolls sideways", async () => {
		const script = await inCall({ phone: true, peers: eight })
		await press("Open call")
		script.emit({
			_tag: "ChangedPeers",
			peers: [
				ada,
				{ ...(eight[1] ?? ada), screenTrack: picture("#1c1c1c", "Quarterly plan", 1280, 800) },
				...eight.slice(2),
			],
		})
		await settle()
		expect(stageLayout()).toBe("spotlight")
		const strip = stage()?.querySelector<HTMLElement>("[data-ts-slot=strip]")
		expect(strip?.querySelectorAll("[data-ts=callTile]")).toHaveLength(8)
		expect(strip?.scrollWidth).toBeGreaterThan(strip?.clientWidth ?? 0)
		// The page itself never scrolls sideways for it.
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
		const large = stageTiles()[0]?.getBoundingClientRect()
		expect(large?.width ?? 0).toBeGreaterThan(window.innerWidth - 40)
	})
})

// SHOTS: what a PR shows of the call, in both themes (`VITE_VOICE_SHOTS=<dir>`).

/** The channel header's phone button as `ChannelHeader` draws it, beside its neighbours. */
const HeaderFixture = Tessera.component({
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
					: h.tooltip
							.key("voice")
							.label(startCallHint(live))
							.children(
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
	phase: "Connected",
	people: 3,
}

describe.runIf(inBrowser && shotsDir !== undefined)("shots", () => {
	for (const dark of themes) {
		it(`header ${tag(dark)}`, async () => {
			await header(dark, null)
			await shoot(`header-${tag(dark)}`)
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
			await press("Call settings")
			unfocus()
			await shoot(`devices-${tag(dark)}`)
		})
		// The audio settings' input controls, for `voice-calls/input/`.
		it(`input: voice activity ${tag(dark)}`, async () => {
			await inCall({ phone: false, dark, peers: four })
			await press("Call settings")
			unfocus()
			await shoot(`input-voice-automatic-${tag(dark)}`)
			toggleOf("Automatic sensitivity")?.click()
			await settle()
			unfocus()
			await shoot(`input-voice-sensitivity-${tag(dark)}`)
			// The marker above the level: the sound is held back.
			const thumb = settings()?.querySelector<HTMLElement>("[role=slider]")
			for (let step = 0; step < 4; step++) {
				thumb?.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true }))
				await settle(20)
			}
			unfocus()
			await shoot(`input-voice-gated-${tag(dark)}`)
		})
		it(`input: noise suppression ${tag(dark)}`, async () => {
			const script = await inCall({ phone: false, dark, peers: four, cloud: true })
			await press("Call settings")
			unfocus()
			await shoot(`input-noise-hazel-${tag(dark)}`)
			await choose("Noise suppression", "krispVoices")
			unfocus()
			await shoot(`input-noise-voices-${tag(dark)}`)
			await choose("Noise suppression", "off")
			unfocus()
			await shoot(`input-noise-off-${tag(dark)}`)
			await choose("Noise suppression", "hazel")
			script.emit({ _tag: "NoiseUnavailable", filter: "hazel", reason: "failed" })
			await settle()
			unfocus()
			await shoot(`input-noise-failed-${tag(dark)}`)
		})
		it(`input: push to talk ${tag(dark)}`, async () => {
			await inCall({ phone: false, dark, peers: four })
			await press("Call settings")
			segment("Push to talk")?.click()
			await settle()
			unfocus()
			await shoot(`input-push-to-talk-${tag(dark)}`)
			key("keydown", talkKey)
			await settle()
			await shoot(`input-push-to-talk-held-${tag(dark)}`)
			key("keyup", talkKey)
			await settle()
			Array.from(settings()?.querySelectorAll("button") ?? [])
				.find((each) => each.textContent === talkKeyName)
				?.click()
			await settle()
			await shoot(`input-push-to-talk-recording-${tag(dark)}`)
			key("keydown", "Escape")
			await press("Close call settings")
			await press("Open call")
			unfocus()
			await shoot(`input-push-to-talk-stage-${tag(dark)}`)
			key("keydown", talkKey)
			await settle()
			await shoot(`input-push-to-talk-stage-held-${tag(dark)}`)
			key("keyup", talkKey)
		})
		it(`input: phone ${tag(dark)}`, async () => {
			await inCall({ phone: true, dark, peers: three })
			await press("Open call")
			await press("Call settings")
			unfocus()
			await shoot(`input-phone-${tag(dark)}`)
			segment("Push to talk")?.click()
			await settle()
			unfocus()
			await shoot(`input-phone-push-to-talk-${tag(dark)}`)
		})
		it(`devices blocked ${tag(dark)}`, async () => {
			await inCall({ phone: false, dark, peers: four, micAccess: "denied" })
			await press("Call settings")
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
		const cameras = (peers: ReadonlyArray<VoicePeer>) =>
			peers.map((each, index) =>
				index % 3 === 2
					? each
					: {
							...each,
							cameraTrack: picture(
								["#4c6ef5", "#2f9e44", "#e8590c", "#ae3ec9", "#0c8599"][index % 5] ??
									"#4c6ef5",
								each.name.split(" ")[0] ?? "",
								640,
								360,
								each.isSelf,
							),
						},
			)
		const sharing = (peers: ReadonlyArray<VoicePeer>) =>
			peers.map((each, index) =>
				index === 1 ? { ...each, screenTrack: picture("", "Quarterly plan", 1280, 800) } : each,
			)
		// What a PR shows of the view, at a desk's width and a phone's: `after-<scene>-<width>-<theme>`.
		for (const phone of [false, true]) {
			const named = (scene: string) => `after-${scene}-${phone ? 390 : 1180}-${tag(dark)}`
			const opened = async (peers: ReadonlyArray<VoicePeer>, shown: ReadonlyArray<VoicePeer>) => {
				const script = await inCall({ phone, dark, peers })
				await press("Open call")
				script.emit({ _tag: "ChangedPeers", peers: shown })
				script.emit({ _tag: "SampledStats", stats: reading })
				await settle(200)
				return script
			}
			it(`pr alone ${phone ? 390 : 1180} ${tag(dark)}`, async () => {
				await opened([ada], [ada])
				unfocus()
				await shoot(named("alone"))
			})
			it(`pr cameras ${phone ? 390 : 1180} ${tag(dark)}`, async () => {
				await opened(four, cameras(four))
				unfocus()
				await shoot(named("cameras"))
			})
			it(`pr share ${phone ? 390 : 1180} ${tag(dark)}`, async () => {
				await opened(four, sharing(cameras(four)))
				unfocus()
				await shoot(named("share-spotlight"))
			})
			it(`pr pinned ${phone ? 390 : 1180} ${tag(dark)}`, async () => {
				await opened(four, cameras(four))
				await pressInStage("Pin Grace Hopper")
				// The pointer over the large tile, as it is when a pin was just pressed: its actions show.
				inStage("Unpin Grace Hopper")?.focus()
				await shoot(named("pinned"))
			})
		}
		it(`stage cameras ${tag(dark)}`, async () => {
			const script = await inCall({ phone: false, dark, peers: four })
			await press("Open call")
			script.emit({ _tag: "ChangedPeers", peers: cameras(four) })
			script.emit({ _tag: "SampledStats", stats: reading })
			await settle()
			unfocus()
			await shoot(`stage-cameras-${tag(dark)}`)
		})
		it(`stage share ${tag(dark)}`, async () => {
			const script = await inCall({ phone: false, dark, peers: six })
			await press("Open call")
			script.emit({ _tag: "ChangedPeers", peers: sharing(cameras(six)) })
			script.emit({ _tag: "SampledStats", stats: reading })
			await settle()
			unfocus()
			await shoot(`stage-share-${tag(dark)}`)
			await pressInStage("Show as gallery")
			unfocus()
			await shoot(`stage-share-gallery-${tag(dark)}`)
		})
		it(`stage pinned ${tag(dark)}`, async () => {
			const script = await inCall({ phone: false, dark, peers: four })
			await press("Open call")
			script.emit({ _tag: "ChangedPeers", peers: cameras(four) })
			await settle()
			await pressInStage("Pin Grace Hopper")
			tileNamed("Grace Hopper")?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }))
			unfocus()
			await shoot(`stage-pinned-${tag(dark)}`)
		})
		it(`phone ${tag(dark)}`, async () => {
			const script = await inCall({ phone: true, dark, peers: three })
			await shoot(`phone-bar-${tag(dark)}`)
			await press("Open call")
			script.emit({ _tag: "SampledStats", stats: reading })
			await settle()
			unfocus()
			await shoot(`phone-stage-${tag(dark)}`)
			script.emit({ _tag: "ChangedPeers", peers: sharing(cameras(three)) })
			await settle()
			unfocus()
			await shoot(`phone-stage-share-${tag(dark)}`)
		})
	}
})
