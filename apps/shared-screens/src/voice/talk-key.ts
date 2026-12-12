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
import type { Platform } from "../lib/keybindings/key-combo"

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

/** What the key recorder heard: a key to bind, or that it was given up. */
export type RecordedKey = { readonly _tag: "Key"; readonly code: string } | { readonly _tag: "Cancelled" }
