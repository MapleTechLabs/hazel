import { describe, expect, it } from "vitest"
import {
	canBindTalkKey,
	defaultTalkKey,
	isModifierKey,
	type TalkKeyEvent,
	talkKeyLabel,
	talkSignalOf,
} from "./talk-key"

const key = (type: TalkKeyEvent["type"], code: string, more: Partial<TalkKeyEvent> = {}): TalkKeyEvent => ({
	type,
	code,
	repeat: false,
	isTyping: false,
	...more,
})

describe("the default key", () => {
	it("is a lone modifier on the right, which types nothing: Option on a Mac, Ctrl elsewhere", () => {
		expect(defaultTalkKey("mac")).toBe("AltRight")
		// Not Right Alt off the Mac: it is AltGr there, and types.
		expect(defaultTalkKey("windows")).toBe("ControlRight")
		expect(defaultTalkKey("linux")).toBe("ControlRight")
		for (const platform of ["mac", "windows", "linux"] as const)
			expect(isModifierKey(defaultTalkKey(platform))).toBe(true)
	})
})

describe("what a key event means for the mic", () => {
	it("a press opens it and a release closes it", () => {
		expect(talkSignalOf(key("keydown", "AltRight"), "AltRight")).toBe("press")
		expect(talkSignalOf(key("keyup", "AltRight"), "AltRight")).toBe("release")
	})

	it("another key is nothing", () => {
		expect(talkSignalOf(key("keydown", "AltLeft"), "AltRight")).toBeNull()
		expect(talkSignalOf(key("keyup", "KeyA"), "AltRight")).toBeNull()
	})

	it("a held key repeating is one press", () => {
		expect(talkSignalOf(key("keydown", "Backquote", { repeat: true }), "Backquote")).toBeNull()
	})

	it("a modifier talks while typing in a field; a key that types does not", () => {
		expect(talkSignalOf(key("keydown", "AltRight", { isTyping: true }), "AltRight")).toBe("press")
		expect(talkSignalOf(key("keydown", "Backquote", { isTyping: true }), "Backquote")).toBeNull()
		expect(talkSignalOf(key("keydown", "Backquote"), "Backquote")).toBe("press")
	})

	it("a release always counts, wherever the focus went while the key was down", () => {
		expect(talkSignalOf(key("keyup", "Backquote", { isTyping: true }), "Backquote")).toBe("release")
	})
})

describe("binding a key", () => {
	it("leaves the keys with a job a held key would take away", () => {
		for (const code of ["Escape", "Tab", "Enter", "NumpadEnter", "CapsLock", ""])
			expect(canBindTalkKey(code), code).toBe(false)
		for (const code of ["AltRight", "Backquote", "F8", "KeyK", "Space"])
			expect(canBindTalkKey(code), code).toBe(true)
	})

	it("says a key as its cap does", () => {
		expect(talkKeyLabel("AltRight", "mac")).toBe("Right ⌥")
		expect(talkKeyLabel("AltRight", "windows")).toBe("Right Alt")
		expect(talkKeyLabel("ControlRight", "linux")).toBe("Right Ctrl")
		expect(talkKeyLabel("MetaLeft", "mac")).toBe("Left ⌘")
		expect(talkKeyLabel("Backquote", "mac")).toBe("`")
		expect(talkKeyLabel("KeyK", "mac")).toBe("K")
		expect(talkKeyLabel("Digit4", "mac")).toBe("4")
		expect(talkKeyLabel("F8", "mac")).toBe("F8")
		expect(talkKeyLabel("Numpad0", "windows")).toBe("Num 0")
	})
})
