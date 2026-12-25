/**
 * The web's `CallHost` (`@hazel/shared-screens/voice/host`): what the call's surfaces need of the
 * browser. Joins come off the app's bus (`JoinVoice`, `ShowVoiceCall`); the push-to-talk key and its
 * recorder listen on this window (`talk-key.ts`); the mic's settings are kept in local storage and
 * the tab's announced call in session storage (Effect's `KeyValueStore`); the sounds are drawn with
 * Web Audio (`cues.ts`, `ringtone.ts`); the desktop app rings in a window of its own
 * (`platform/call-popup.ts`).
 */
import { BrowserKeyValueStore } from "@effect/platform-browser"
import { CallHost, type CallRequest, type KeptText } from "@hazel/shared-screens/voice/host"
import { CALL_CHAT_KEY } from "@hazel/shared-screens/voice/VoiceStage"
import { Clock, Effect, Layer, Option, Queue, type Scope, Stream } from "effect"
import { KeyValueStore, layerMemory } from "effect/persistence/KeyValueStore"
import { callPopupActions } from "../platform/call-popup"
import { windowFocus } from "../platform/presence/activity"
import { subscribed } from "../root/bus"
import { playCue } from "./cues"
import { setVoicePresence } from "./presence"
import { startRingtone } from "./ringtone"
import { VOICE_STAGE_SLOT } from "./stage"
import { recordedKeys, talkSignals } from "./talk-key"

/**
 * Escape, where nothing else took it: an open popover or menu closes itself first (and consumes
 * the key), and a field keeps Escape for itself.
 */
const escapes: Stream.Stream<void> = Stream.callback<void>((queue) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const onKey = (event: KeyboardEvent) => {
				if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
				const target = event.target
				if (
					target instanceof HTMLElement &&
					(target.isContentEditable ||
						target.matches("input, textarea, select") ||
						// The chat beside the call: its own keys, and its sheet's on a phone.
						target.closest(`[data-ts-key=${CALL_CHAT_KEY}]`) !== null)
				)
					return
				Queue.offerUnsafe(queue, undefined)
			}
			window.addEventListener("keydown", onKey)
			return () => window.removeEventListener("keydown", onKey)
		}),
		(stop) => Effect.sync(stop),
	),
)

/**
 * A link pressed outside the view (a channel in the sidebar, the one under the view included): the
 * user is going to a page, so the view steps aside even when the page is the one already there,
 * which changes no route. Plain presses only: a modified one opens elsewhere and leaves the call
 * where it is.
 */
const linkPresses: Stream.Stream<void> = Stream.callback<void>((queue) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const onClick = (event: MouseEvent) => {
				if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
					return
				const target = event.target
				if (!(target instanceof Element)) return
				const link = target.closest("a[href]")
				if (link === null || link.closest(`[data-slot=${VOICE_STAGE_SLOT}]`) !== null) return
				Queue.offerUnsafe(queue, undefined)
			}
			// Capture: a link's own handler (the app's navigation) may stop the click.
			window.addEventListener("click", onClick, { capture: true })
			return () => window.removeEventListener("click", onClick, { capture: true })
		}),
		(stop) => Effect.sync(stop),
	),
)

/** How long a press waits for a call that is not listening yet. */
const PRESS_WAITS_MS = 2000

/**
 * The calls asked for on the app's bus. Heard from here on, not from when the call starts to listen:
 * the shell draws its "Join call" a moment before that, and a press then waits for the call.
 *
 * Only that moment: a press nobody was there to hear (signed out, between organizations) must not
 * start a call when the next shell's call listens. So one that starts to listen passes over what was
 * pressed before the last one stopped, or more than {@link PRESS_WAITS_MS} ago.
 */
export const callRequests: Effect.Effect<Stream.Stream<CallRequest>, never, Scope.Scope> = Effect.map(
	subscribed,
	(events) => {
		let stoppedAt = Number.NEGATIVE_INFINITY
		return Stream.unwrap(
			Effect.map(Clock.currentTimeMillis, (listensAt) =>
				events.pipe(
					Stream.filter(({ at }) => at > stoppedAt && at >= listensAt - PRESS_WAITS_MS),
					Stream.flatMap(({ event }) => {
						if (event._tag !== "AppRequest") return Stream.empty
						const { request } = event
						return request._tag === "JoinVoice" || request._tag === "ShowVoiceCall"
							? Stream.make(request)
							: Stream.empty
					}),
					Stream.ensuring(
						Effect.map(Clock.currentTimeMillis, (now) => {
							stoppedAt = now
						}),
					),
				),
			),
		)
	},
)

/** The ringtone, for as long as the stream runs. */
const ringtone = (volume: number): Stream.Stream<never> =>
	Stream.callback<never>(() =>
		Effect.acquireRelease(
			Effect.sync(() => startRingtone(volume)),
			(stop) => Effect.sync(stop),
		).pipe(Effect.andThen(Effect.never)),
	)

/**
 * `key` in `layer`'s store. A store the browser refuses (a private window, a full quota) keeps
 * nothing: what was asked holds for this page only. Where reaching the storage itself throws (a
 * sandboxed frame, blocked site data) the store is memory, so the app still mounts.
 */
export const keptIn = (layer: Layer.Layer<KeyValueStore>, key: string): Effect.Effect<KeptText> =>
	Effect.provide(Effect.service(KeyValueStore), layer).pipe(
		Effect.catchDefect((defect) =>
			Effect.logDebug("The browser refused a call's storage", defect).pipe(
				Effect.andThen(Effect.provide(Effect.service(KeyValueStore), layerMemory)),
			),
		),
		Effect.map((store) => ({
			read: store.get(key).pipe(
				Effect.map(Option.fromNullishOr),
				Effect.catchTag("KeyValueStoreError", (error) =>
					Effect.as(Effect.logDebug("Reading a call's kept text failed", error), Option.none()),
				),
			),
			write: (text) =>
				store
					.set(key, text)
					.pipe(
						Effect.catchTag("KeyValueStoreError", (error) =>
							Effect.logDebug("Keeping a call's text failed", error),
						),
					),
		})),
	)

export const webCallHostLayer = Layer.effect(
	CallHost,
	Effect.gen(function* () {
		const requests = yield* callRequests
		const settings = yield* keptIn(BrowserKeyValueStore.layerLocalStorage, "hazel.voice.settings")
		const announced = yield* keptIn(BrowserKeyValueStore.layerSessionStorage, "hazel.voice.presence")
		return CallHost.of({
			requests,
			talkSignals,
			recordedKeys,
			windowFocus,
			stageDismissals: Stream.merge(escapes, linkPresses),
			settings,
			announced,
			playCue: (cue, volume) => Effect.sync(() => playCue(cue, volume)),
			reportPresence: (call) => Effect.sync(() => setVoicePresence(call)),
			ringtone,
			ringWindow: (caller) => callPopupActions(caller),
		})
	}),
)
