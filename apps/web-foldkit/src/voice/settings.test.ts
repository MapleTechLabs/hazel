import { describe, expect, it } from "vitest"
import { settingsOf, type VoiceSettings } from "./settings"

const defaults: VoiceSettings = {
	noise: "krisp",
	inputMode: "voice",
	sensitivity: null,
	talkKey: "ControlRight",
}

describe("the stored mic settings", () => {
	it("are the defaults with nothing stored, or with something that is not JSON", () => {
		expect(settingsOf(null, defaults)).toEqual(defaults)
		expect(settingsOf("not json", defaults)).toEqual(defaults)
		expect(settingsOf("[]", defaults)).toEqual(defaults)
	})

	it("are what was stored", () => {
		const stored: VoiceSettings = {
			noise: "krispVoices",
			inputMode: "pushToTalk",
			sensitivity: 0.35,
			talkKey: "Backquote",
		}
		expect(settingsOf(JSON.stringify(stored), defaults)).toEqual(stored)
	})

	it("lose only the fields this build does not know", () => {
		expect(
			settingsOf(
				JSON.stringify({
					noise: "deepfilter",
					inputMode: "pushToTalk",
					sensitivity: "loud",
					talkKey: 7,
				}),
				defaults,
			),
		).toEqual({ ...defaults, inputMode: "pushToTalk" })
	})

	it("keep a sensitivity on the meter's scale, and automatic as automatic", () => {
		expect(settingsOf(JSON.stringify({ sensitivity: 7 }), defaults).sensitivity).toBe(1)
		expect(
			settingsOf(JSON.stringify({ sensitivity: null }), { ...defaults, sensitivity: 0.5 }).sensitivity,
		).toBe(0.5)
	})

	it("refuse a key that cannot be held to talk", () => {
		expect(settingsOf(JSON.stringify({ talkKey: "Escape" }), defaults).talkKey).toBe("ControlRight")
	})
})
