import { describe, expect, it } from "vitest"
import {
	isLiveKitCloud,
	type NoiseFilterName,
	noisePlan,
	noiseWanted,
} from "@hazel/shared-screens/voice/protocol"
import { defaultVoiceSettings, settingsOf, type VoiceSettings } from "./settings"

const defaults: VoiceSettings = {
	noise: "hazel",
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

	it("start on Krisp, which runs Hazel's own filter where Krisp cannot", () => {
		expect(defaultVoiceSettings().noise).toBe("krisp")
		// Off LiveKit Cloud, or in a browser Krisp does not run in, the same default is Hazel's.
		expect(noiseWanted(defaultVoiceSettings().noise, false)).toBe("hazel")
		expect(noiseWanted(defaultVoiceSettings().noise, true)).toBe("krisp")
	})

	it("keep a Krisp choice as it was made, whatever server reads it next", () => {
		const stored = JSON.stringify({ noise: "krisp" })
		expect(settingsOf(stored, defaults).noise).toBe("krisp")
	})
})

describe("a stored noise choice, read for a call's server", () => {
	it("is the choice where Krisp can run", () => {
		expect(noiseWanted("krisp", true)).toBe("krisp")
		expect(noiseWanted("krispVoices", true)).toBe("krispVoices")
	})

	it("is Hazel's own filter for a Krisp choice where Krisp cannot run", () => {
		expect(noiseWanted("krisp", false)).toBe("hazel")
		expect(noiseWanted("krispVoices", false)).toBe("hazel")
	})

	it("is never changed for the choices that run everywhere", () => {
		for (const canKrisp of [true, false]) {
			expect(noiseWanted("hazel", canKrisp)).toBe("hazel")
			expect(noiseWanted("standard", canKrisp)).toBe("standard")
			expect(noiseWanted("off", canKrisp)).toBe("off")
		}
	})
})

describe("a LiveKit Cloud server", () => {
	it("is a project under livekit.cloud, whatever the scheme or the case", () => {
		expect(isLiveKitCloud("wss://hazel-abc123.livekit.cloud")).toBe(true)
		expect(isLiveKitCloud("https://hazel-abc123.livekit.cloud/")).toBe(true)
		expect(isLiveKitCloud("wss://Hazel-ABC123.LiveKit.Cloud")).toBe(true)
		expect(isLiveKitCloud("wss://eu.hazel-abc123.livekit.cloud:443/rtc")).toBe(true)
		// Escaped, as a configured URL may be: the same host.
		expect(isLiveKitCloud("wss://hazel-abc123%2Elivekit.cloud")).toBe(true)
	})

	it("is not a self-hosted LiveKit, wherever it lives", () => {
		expect(isLiveKitCloud("wss://livekit.example.com")).toBe(false)
		expect(isLiveKitCloud("ws://localhost:7880")).toBe(false)
		expect(isLiveKitCloud("ws://192.168.1.20:7880")).toBe(false)
		// A name that only looks like it.
		expect(isLiveKitCloud("wss://livekit.cloud.example.com")).toBe(false)
		expect(isLiveKitCloud("wss://notlivekit.cloud")).toBe(false)
		expect(isLiveKitCloud("wss://example.com/?to=x.livekit.cloud")).toBe(false)
	})

	it("is not a URL that cannot be read", () => {
		expect(isLiveKitCloud("")).toBe(false)
		expect(isLiveKitCloud("not a url")).toBe(false)
	})
})

describe("how a call cleans its mic", () => {
	const none: ReadonlySet<NoiseFilterName> = new Set()
	const failed = (...filters: ReadonlyArray<NoiseFilterName>): ReadonlySet<NoiseFilterName> =>
		new Set(filters)

	it("runs the filter that was chosen, with the browser's own off: the two never stack", () => {
		expect(noisePlan("hazel", false, none)).toEqual({ filter: "hazel", browser: false })
		expect(noisePlan("hazel", true, none)).toEqual({ filter: "hazel", browser: false })
		expect(noisePlan("krisp", true, none)).toEqual({ filter: "krisp", browser: false })
		expect(noisePlan("krispVoices", true, none)).toEqual({ filter: "krispVoices", browser: false })
	})

	it("runs Hazel's own for a Krisp choice where Krisp cannot run", () => {
		expect(noisePlan("krisp", false, none)).toEqual({ filter: "hazel", browser: false })
		expect(noisePlan("krispVoices", false, none)).toEqual({ filter: "hazel", browser: false })
	})

	it("runs the browser's own for Standard, and nothing for Off", () => {
		expect(noisePlan("standard", true, none)).toEqual({ filter: null, browser: true })
		expect(noisePlan("off", true, none)).toEqual({ filter: null, browser: false })
	})

	it("falls back to the browser's own when the filter failed on this call, and does not try it again", () => {
		expect(noisePlan("hazel", false, failed("hazel"))).toEqual({ filter: null, browser: true })
		expect(noisePlan("krisp", true, failed("krisp"))).toEqual({ filter: null, browser: true })
		expect(noisePlan("krispVoices", true, failed("krisp"))).toEqual({ filter: null, browser: true })
		// A Krisp choice read as Hazel's own, which failed.
		expect(noisePlan("krisp", false, failed("hazel"))).toEqual({ filter: null, browser: true })
	})

	it("one filter's failure is not the other's", () => {
		expect(noisePlan("hazel", true, failed("krisp"))).toEqual({ filter: "hazel", browser: false })
		expect(noisePlan("krisp", true, failed("hazel"))).toEqual({ filter: "krisp", browser: false })
	})

	it("a failure never turns the browser's own on for someone who wants none", () => {
		expect(noisePlan("off", false, failed("hazel", "krisp"))).toEqual({ filter: null, browser: false })
	})
})
