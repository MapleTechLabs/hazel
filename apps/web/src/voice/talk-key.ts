/**
 * The push-to-talk key: one physical key (`KeyboardEvent.code`), held to open the mic.
 *
 * By default it is a modifier on the right of the keyboard, held alone: Right Option on a Mac, Right
 * Ctrl elsewhere. In a chat app the composer nearly always has the focus, and a key that types
 * (the backquote, say) must not open the mic while it is typing, so it would almost never work. A
 * lone modifier types nothing, so it talks from anywhere, the composer included. Right Ctrl and not
 * Right Alt off the Mac, because Right Alt is AltGr there and types `@` and `{` on many layouts.
 *
 * Any other key can be bound. One that types is then left alone while the focus is in a field, and
 * is the app's elsewhere (it does not also type into the composer).
 */
import type { Platform } from "@hazel/shared-screens/lib/keybindings/key-combo"
import { Effect, Queue, Stream } from "effect"

export const defaultTalkKey = (platform: Platform): string =>
	platform === "mac" ? "AltRight" : "ControlRight"

/** A modifier key's cap: which side it is on, and its sign on a Mac and elsewhere. */
interface ModifierCap {
	readonly side: string
	readonly mac: string
	readonly other: string
}

const MODIFIERS = new Map<string, ModifierCap>([
	["AltLeft", { side: "Left", mac: "⌥", other: "Alt" }],
	["AltRight", { side: "Right", mac: "⌥", other: "Alt" }],
	["ControlLeft", { side: "Left", mac: "⌃", other: "Ctrl" }],
	["ControlRight", { side: "Right", mac: "⌃", other: "Ctrl" }],
	["MetaLeft", { side: "Left", mac: "⌘", other: "Meta" }],
	["MetaRight", { side: "Right", mac: "⌘", other: "Meta" }],
	["ShiftLeft", { side: "Left", mac: "⇧", other: "Shift" }],
	["ShiftRight", { side: "Right", mac: "⇧", other: "Shift" }],
])

/** A modifier held alone types nothing, so it talks while the focus is in a field too. */
export const isModifierKey = (code: string) => MODIFIERS.has(code)

/** Keys with a job a held key would take away: leaving a dialog, moving the focus, sending. */
const UNBINDABLE = new Set(["", "Escape", "Tab", "Enter", "NumpadEnter", "CapsLock", "Unidentified"])
export const canBindTalkKey = (code: string) => !UNBINDABLE.has(code)

/** The keys whose cap is not in their code. */
const NAMED = new Map([
	["Backquote", "`"],
	["Minus", "-"],
	["Equal", "="],
	["BracketLeft", "["],
	["BracketRight", "]"],
	["Backslash", "\\"],
	["Semicolon", ";"],
	["Quote", "'"],
	["Comma", ","],
	["Period", "."],
	["Slash", "/"],
	["Space", "Space"],
	["ArrowUp", "↑"],
	["ArrowDown", "↓"],
	["ArrowLeft", "←"],
	["ArrowRight", "→"],
])

/** The key as its cap says it: `Right ⌥`, `Right Ctrl`, `` ` ``, `F8`, `K`. */
export const talkKeyLabel = (code: string, platform: Platform): string => {
	const modifier = MODIFIERS.get(code)
	if (modifier !== undefined)
		return `${modifier.side} ${platform === "mac" ? modifier.mac : modifier.other}`
	const named = NAMED.get(code)
	if (named !== undefined) return named
	if (code.startsWith("Key")) return code.slice(3)
	if (code.startsWith("Digit")) return code.slice(5)
	if (code.startsWith("Numpad")) return `Num ${code.slice(6)}`
	return code
}

/** What a key event says of the talk key, as far as the mic cares. */
export interface TalkKeyEvent {
	readonly type: "keydown" | "keyup"
	readonly code: string
	readonly repeat: boolean
	/** The focus is where keys type: an input, a text area, the composer. */
	readonly isTyping: boolean
}

export type TalkSignal = "press" | "release"

/**
 * What `event` means for a mic bound to `key`. A press of a key that types is not one while the
 * focus is in a field; a release always is, wherever the focus went meanwhile, so the mic is never
 * left open.
 */
export const talkSignalOf = (event: TalkKeyEvent, key: string): TalkSignal | null => {
	if (event.code !== key) return null
	if (event.type === "keyup") return "release"
	if (event.repeat) return null
	return event.isTyping && !isModifierKey(key) ? null : "press"
}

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

/** What the key recorder heard: a key to bind, or that it was given up. */
export type RecordedKey = { readonly _tag: "Key"; readonly code: string } | { readonly _tag: "Cancelled" }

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
