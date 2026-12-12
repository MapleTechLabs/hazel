/**
 * The push-to-talk key on this window (`@hazel/shared-screens/voice/talk-key` says what a key event
 * means), and the key recorder of the audio settings: the web host's `talkSignals` and
 * `recordedKeys` (`host.ts`).
 */
import {
	canBindTalkKey,
	isModifierKey,
	type RecordedKey,
	type TalkSignal,
	talkSignalOf,
} from "@hazel/shared-screens/voice/talk-key"
import { Effect, Queue, Stream } from "effect"

const isTypingTarget = (target: EventTarget | null): boolean => {
	if (!(target instanceof HTMLElement)) return false
	const tag = target.tagName
	return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable
}

/**
 * `key` going down and up on this window, while the stream runs. The window losing the focus, or
 * the page being hidden, is a release: the key's own would never arrive.
 */
export const talkSignals = (key: string): Stream.Stream<TalkSignal> =>
	Stream.callback<TalkSignal>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const onKey = (event: KeyboardEvent) => {
					if (event.code !== key || (event.type !== "keydown" && event.type !== "keyup")) return
					const isTyping = isTypingTarget(event.target)
					// A key that types is the mic's outside a field: it does not also reach the composer
					// (`channel-page-host.ts` sends stray typing there), held or repeating.
					if (!isTyping && !isModifierKey(key)) event.preventDefault()
					const signal = talkSignalOf(
						{ type: event.type, code: event.code, repeat: event.repeat, isTyping },
						key,
					)
					if (signal !== null) Queue.offerUnsafe(queue, signal)
				}
				const release = () => Queue.offerUnsafe(queue, "release")
				const onHidden = () => {
					if (document.visibilityState === "hidden") release()
				}
				// Before anything else hears the key, a page's own hotkeys included.
				window.addEventListener("keydown", onKey, true)
				window.addEventListener("keyup", onKey, true)
				window.addEventListener("blur", release)
				document.addEventListener("visibilitychange", onHidden)
				return () => {
					window.removeEventListener("keydown", onKey, true)
					window.removeEventListener("keyup", onKey, true)
					window.removeEventListener("blur", release)
					document.removeEventListener("visibilitychange", onHidden)
				}
			}),
			(stop) => Effect.sync(stop),
		),
	)

/**
 * The next key pressed, taken before anything else hears it, so recording `K` does not also type it
 * and Escape gives up without closing the settings. A key that cannot be bound is swallowed and the
 * recorder keeps listening; the window losing the focus gives up.
 */
export const recordedKeys: Stream.Stream<RecordedKey> = Stream.callback<RecordedKey>((queue) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const onKeyDown = (event: KeyboardEvent) => {
				event.preventDefault()
				event.stopImmediatePropagation()
				if (event.repeat || event.isComposing) return
				if (event.code === "Escape") Queue.offerUnsafe(queue, { _tag: "Cancelled" })
				else if (canBindTalkKey(event.code))
					Queue.offerUnsafe(queue, { _tag: "Key", code: event.code })
			}
			const cancel = () => Queue.offerUnsafe(queue, { _tag: "Cancelled" })
			window.addEventListener("keydown", onKeyDown, true)
			window.addEventListener("blur", cancel)
			return () => {
				window.removeEventListener("keydown", onKeyDown, true)
				window.removeEventListener("blur", cancel)
			}
		}),
		(stop) => Effect.sync(stop),
	),
)
