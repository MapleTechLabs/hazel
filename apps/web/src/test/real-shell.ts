/**
 * The real shell in Chromium, for a browser test: the app's own root (`root/app.ts`, mounted as
 * `entry.ts` mounts it, on the real Router, sidebar, pages and data layer) over the offline fixture
 * (`apps/ios/fixture`: its HTTP and sync sockets answered in this page), with a call that is
 * scripted (a headless browser has no microphone). One shell per test file: the Router and the
 * data client are the page's own.
 */
import { Component, Renderer, Router } from "@effect/ui"
import { BrowserRouter } from "@effect/ui/html"
import { AppRequest, ShowToast } from "@hazel/shared-screens/app/requests"
import { hazel } from "@hazel/ui/style/index"
import * as WebHost from "@hazel/ui/web/host"
import type { SyncSourceKind } from "@hazel/domain/sync"
import { Clock, Effect, Fiber, Layer, Queue, Stream } from "effect"
import { afterAll, beforeAll } from "vitest"
import {
	type FixtureServer,
	makeFixtureServer,
	makeFixtureWebSocket,
} from "../../../ios/fixture/fixture-socket"
import { makeOfflineFetch } from "../../../ios/fixture/offline-backend"
import { currentUser } from "../../../ios/fixture/offline-session"
import { channelRows, type FixtureTables, generalChannelId } from "../../../ios/fixture/snapshot"
import { seedCall } from "../../../ios/fixture/voice-seed"
import { apiUrl } from "~/config/server"
import { detectPlatform } from "~/lib/keybindings/key-combo"
import { NotificationSinks } from "../app/notification-sinks"
import { HazelAuthClientLive } from "../auth/client"
import { DEFAULT_SOUND_SETTINGS } from "../notification-sound"
import { HazelRpcLive } from "../rpc"
import { defaultThemePreference } from "../theme"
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
import { keepVideo, streamSource } from "../voice/media"
import type { VoiceControl, VoiceEvent, VoicePeer } from "@hazel/shared-screens/voice/protocol"
import { webCallHostLayer } from "../voice/host"
import { App, type Boot } from "../root/app"
import { appWebExtensions } from "../root/web-extensions"
import { publish } from "../root/bus"
import { callChatLayer, shellCommandsLayer } from "../root/commands"
import { AppRoutes } from "../root/routes"
import { MOBILE_QUERY } from "../root/viewport"

export const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)
const shotsDir: string | undefined = import.meta.env.VITE_VOICE_SHOTS

export const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms))
export const until = async <A>(
	what: string,
	read: () => A | null | undefined | false,
	ms = 15_000,
): Promise<A> => {
	const started = Date.now()
	for (;;) {
		const value = read()
		if (value !== null && value !== undefined && value !== false) return value
		if (Date.now() - started > ms) throw new Error(`timed out waiting for ${what}`)
		await settle(50)
	}
}

/** The scripted call: what the session was asked, and how a test makes it speak. */
interface Script {
	readonly controls: Array<VoiceControl>
	emit: (event: VoiceEvent) => void
	sessions: number
}
export const script: Script = { controls: [], emit: () => undefined, sessions: 0 }

const voiceLayer = Layer.mergeAll(
	Layer.succeed(CallMedia, {
		control: () => Effect.void,
		session: () =>
			Stream.callback<VoiceEvent>((queue) =>
				Effect.sync(() => {
					script.sessions += 1
					script.emit = (event) => Queue.offerUnsafe(queue, event)
				}),
			),
		devices: Stream.never,
		inputLevels: () => Stream.never,
		capabilities: Effect.succeed({ krisp: false, pushToTalk: true, screenShare: true }),
	}),
	FetchVoiceCredentials.toLayer(
		Effect.succeed(({ session }) =>
			Effect.succeed(
				VoiceCallMessage.SucceededCredentials({
					session,
					credentials: { url: "wss://livekit.fixture.test", token: "t", roomName: "r" },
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
	SaveVoiceSettings.toLayer(Effect.succeed(() => Effect.succeed(Component.noop))),
	PlayVoiceCue.toLayer(Effect.succeed(() => Effect.succeed(Component.noop))),
	ReportVoicePresence.layer,
	Layer.succeed(VoiceAnnouncer, { here: () => Effect.void, gone: () => Effect.void }),
).pipe(Layer.provideMerge(webCallHostLayer))

/** A picture that plays in this page, kept as a call's camera or screen is (`media.ts`). */
export const picture = (from: string, to: string, name: string, width = 640, height = 360): string => {
	const canvas = document.createElement("canvas")
	canvas.width = width
	canvas.height = height
	const paint = canvas.getContext("2d")
	if (paint !== null) {
		const ground = paint.createLinearGradient(0, 0, width, height)
		ground.addColorStop(0, from)
		ground.addColorStop(1, to)
		paint.fillStyle = ground
		paint.fillRect(0, 0, width, height)
		paint.fillStyle = "rgba(255, 255, 255, 0.92)"
		paint.font = `600 ${Math.round(height / 12)}px Inter, sans-serif`
		paint.textAlign = "center"
		paint.fillText(name, width / 2, height / 2)
	}
	return keepVideo(streamSource(canvas.captureStream(1))).id
}

export const person = (id: string, name: string, state: Partial<VoicePeer> = {}): VoicePeer => ({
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

export const stage = () => document.querySelector<HTMLElement>("[data-ts=callStage]")
export const tiles = (slot: "tiles" | "strip") =>
	Array.from(
		stage()?.querySelectorAll<HTMLElement>(`[data-ts-slot=${slot}] [data-ts=callTile]`) ?? [],
		(tile) => tile.getAttribute("aria-label"),
	)
export const sidebar = () => document.querySelector<HTMLElement>("[data-slot=sidebar-inner]")
/** A channel list row by its title (the dock's on a wide screen, the Home page's on a phone). */
export const row = (title: string) =>
	Array.from(document.querySelectorAll<HTMLElement>("[data-ts=item]")).find(
		(item) => stage()?.contains(item) !== true && (item.textContent ?? "").includes(title),
	)
export const pressRow = async (title: string) => {
	const found = row(title)
	const control = found?.querySelector<HTMLElement>("a[href], button") ?? found
	if (control == null) throw new Error(`no sidebar row "${title}"`)
	control.focus()
	control.click()
	await settle()
	return control
}
export const escape = async () => {
	;(document.activeElement ?? document.body).dispatchEvent(
		new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
	)
	await settle(150)
}
export const shoot = async (name: string) => {
	if (shotsDir === undefined) return
	const { page } = await import("vitest/browser")
	await settle(400)
	await page.screenshot({ path: `${shotsDir}/${name}.png` })
}

export const otherChannel = channelRows.find(
	(channel) => channel.id !== generalChannelId && channel.type === "public",
)
const realFetch = globalThis.fetch
const RealWebSocket = globalThis.WebSocket
const firstPath = typeof location === "undefined" ? "/" : `${location.pathname}${location.search}`
let stop: (() => void) | undefined

/** The real app at `path`, on the fixture, as `entry.ts` starts it. */
export const start = async (
	path: string,
	options: {
		readonly phone: boolean
		readonly dark?: boolean
		/** More rows than #general's call, written before the app starts. */
		readonly seed?: (server: FixtureServer) => void
		/** The rows each source serves, where the fixture's own have none (a thread's). */
		readonly snapshot?: (kind: SyncSourceKind, sourceId: string) => FixtureTables | undefined
	},
) => {
	const { page } = await import("vitest/browser")
	await page.viewport(options.phone ? 390 : 1180, options.phone ? 760 : 720)
	const server = makeFixtureServer()
	// Grace is in #general's call, as everyone's sidebar shows it.
	seedCall(server, generalChannelId, [1])
	options.seed?.(server)
	const offline = makeOfflineFetch({ backendUrl: apiUrl(), user: currentUser, server })
	const backend = new URL(apiUrl()).origin
	globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
		new URL(input instanceof Request ? input.url : String(input), location.href).origin === backend
			? offline(input, init)
			: realFetch(input, init)) as typeof fetch
	const Fixture = makeFixtureWebSocket(
		options.snapshot === undefined ? { server } : { server, snapshot: options.snapshot },
	)
	// The sync sockets are the fixture's; the test runner's own socket stays real.
	globalThis.WebSocket = new Proxy(RealWebSocket, {
		construct: (target, args: [string | URL, (string | Array<string>)?]) =>
			String(args[0]).includes("/sync/")
				? new Fixture(String(args[0]), args[1] ?? [])
				: new target(...args),
	})
	history.replaceState(null, "", path)
	const boot: Effect.Effect<Boot> = Effect.map(Clock.currentTimeMillis, (sessionStartMs) => ({
		themePreference: { ...defaultThemePreference(), mode: options.dark === true ? "dark" : "light" },
		systemTheme: "light" as const,
		soundSettings: DEFAULT_SOUND_SETTINGS,
		keybindingOverrides: {},
		keyboardPlatform: detectPlatform(),
		sessionStartMs,
		isMobile: globalThis.matchMedia(MOBILE_QUERY).matches,
		isCreateChannelHintDismissed: true,
		rememberedUser: null,
		aiPanel: { isOpen: false, width: null },
	}))
	const container = document.createElement("div")
	container.style.display = "contents"
	document.body.append(container)
	const main = Layer.effectDiscard(
		Renderer.mount(App, Effect.all({ route: Router.currentRoute(AppRoutes), boot }), container),
	).pipe(
		Layer.provide(Layer.mergeAll(shellCommandsLayer, voiceLayer, callChatLayer)),
		Layer.provide(
			Layer.mergeAll(
				WebHost.layer({ extensions: appWebExtensions, designSystem: hazel }),
				BrowserRouter.layer({ routes: AppRoutes, scroll: false, announce: false, focus: false }),
			),
		),
		Layer.provide(Layer.mergeAll(HazelRpcLive, HazelAuthClientLive, NotificationSinks.layer)),
		Layer.provide(ShowToast.toLayer(Effect.succeed(() => Effect.succeed(Component.noop)))),
	)
	// As in `entry.ts`: lazy pages widen the view's requirements; everything is provided above.
	const fiber = Effect.runFork(Layer.launch(main as Layer.Layer<never>))
	stop = () => {
		void Effect.runFork(Fiber.interrupt(fiber))
		container.remove()
	}
	// The real sidebar, from the fixture's rows through the real sync client.
	await until("the sidebar's call row", () => row("in a call"))
}

/** In #general's call with `peers`, joined from the sidebar row's own "Join call". */
export const join = async (peers: ReadonlyArray<VoicePeer>) => {
	const joinButton = await until("the row's Join", () =>
		row("in a call")?.querySelector<HTMLButtonElement>('button[aria-label="Join call"]'),
	)
	joinButton.click()
	await until("the session to start", () => script.sessions > 0)
	script.emit({ _tag: "Connected", peers })
	script.emit({ _tag: "ChangedQuality", quality: "excellent" })
	// Both events reached the call: its panel says so, and who is in it is known.
	await until("the call's panel, connected", () =>
		document.querySelector("[data-slot=sidebar-voice]")?.textContent?.includes("Connected ·"),
	)
	// Its own call now: the row has nothing to join.
	await until("the row to be the user's own", () =>
		row("in a call")?.querySelector('button[aria-label="Join call"]') === null ? true : null,
	)
}

/** The app's styles before the first test, and the page's own `fetch`, sockets and URL after the last. */
export const useRealShell = () => {
	beforeAll(async () => {
		if (!inBrowser) return
		await import("@fontsource/inter/400.css")
		await import("@fontsource/inter/500.css")
		await import("@fontsource/inter/600.css")
		await import("../styles.css")
		await import("@hazel/ui/tokens.css")
	})
	afterAll(() => {
		stop?.()
		if (!inBrowser) return
		globalThis.fetch = realFetch
		globalThis.WebSocket = RealWebSocket
		history.replaceState(null, "", firstPath)
	})
}

export { currentUser, generalChannelId, publish, AppRequest }
