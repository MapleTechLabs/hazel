/**
 * The mic's input stage in Chromium, on real audio: an oscillator stands in for the microphone (a
 * headless browser has none), the stage is run as LiveKit runs a track processor, and what comes out
 * of it is measured. So the gate's worklet is loaded and heard here, not only reasoned about
 * (`gate.test.ts`).
 *
 * `bun run test:browser`.
 */
import type { AudioProcessorOptions } from "livekit-client"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { audioAtFullSpeed, played } from "./audio-clock.testing"
import { levelOf, RELEASE_MS, TALK_RELEASE_MS, VOICE_HOLD_MS } from "./gate"
import { InputStage, type NoiseFilter, type NoiseFilterKind } from "./input-stage"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

let context: AudioContext
const stages: Array<InputStage> = []

beforeAll(async () => {
	if (!inBrowser) return
	const { userEvent } = await import("vitest/browser")
	// A real press: a browser starts no audio before one.
	await userEvent.click(document.body)
	context = new AudioContext()
	await context.resume()
	await audioAtFullSpeed(context)
}, 30_000)

afterEach(async () => {
	for (const stage of stages.splice(0)) await stage.destroy()
})

/** A steady tone as a microphone's track; `amplitude` 0.1 reads about 0.6 on the meter's scale. */
const microphone = (amplitude: number, frequency = 440) => {
	const oscillator = context.createOscillator()
	oscillator.frequency.value = frequency
	const gain = context.createGain()
	gain.gain.value = amplitude
	const output = context.createMediaStreamDestination()
	oscillator.connect(gain).connect(output)
	oscillator.start()
	const [track] = output.stream.getAudioTracks()
	if (track === undefined) throw new Error("no track")
	return { track, setAmplitude: (next: number) => (gain.gain.value = next) }
}

/** How loud `track` is now, 0 to 1 on the meter's scale, heard for a moment of sound. */
const heard = async (track: MediaStreamTrack | undefined, ms = 120): Promise<number> => {
	if (track === undefined) throw new Error("the stage gave no track")
	const source = context.createMediaStreamSource(new MediaStream([track]))
	const analyser = context.createAnalyser()
	analyser.fftSize = 2048
	source.connect(analyser)
	await played(context, ms)
	const samples = new Float32Array(analyser.fftSize)
	analyser.getFloatTimeDomainData(samples)
	source.disconnect()
	return levelOf(samples)
}

/**
 * `track` once it is heard, within a moment: a graph just built, or a gate just opened, takes a few
 * blocks to carry sound. The level it reached, or the last one read.
 */
const loud = async (track: MediaStreamTrack | undefined, within = 1000): Promise<number> => {
	const until = performance.now() + within
	let level = 0
	while (performance.now() < until) {
		level = await heard(track, 60)
		if (level > 0.5) return level
	}
	return level
}

/** What LiveKit hands a processor for `track`. */
const optionsFor = (track: MediaStreamTrack): AudioProcessorOptions =>
	// SAFETY: the stage reads `track` and `audioContext`; `kind` is the audio kind's literal.
	({ kind: "audio", track, audioContext: context }) as AudioProcessorOptions

const started = async (stage: InputStage, track: MediaStreamTrack) => {
	stages.push(stage)
	await stage.init(optionsFor(track))
	return stage
}

const TONE = 0.1

/** An audio worklet that says how long its input was loud, and audible, after the `released` message. */
const LISTENER = `
registerProcessor("release-listener", class extends AudioWorkletProcessor {
	constructor() {
		super()
		this.port.onmessage = () => (this.released = this.loud = this.audible = currentTime)
	}
	process([input]) {
		if (this.released === undefined || this.done) return true
		const peak = Math.max(0, ...(input[0] ?? []).map(Math.abs))
		const end = currentTime + 128 / sampleRate
		if (peak > ${TONE * 0.9}) this.loud = end
		if (peak > 0) this.audible = end
		if (currentTime - this.released < 1) return true
		this.done = true
		this.port.postMessage({
			loud: (this.loud - this.released) * 1000,
			audible: (this.audible - this.released) * 1000,
		})
		return true
	}
})`

/**
 * Releases the push-to-talk key and answers how long, in milliseconds of sound, the gate went on
 * sending the tone at full loudness (`loud`), and anything of it (`audible`). It listens on the gate
 * itself, from before the release: a new listener on the sent track hears nothing for its first tens
 * of milliseconds, and one on the track lags by an unknown time, so a gate that closed at once could
 * look open to it.
 */
const openAfterRelease = async (stage: InputStage) => {
	const gate = stage["graph"]?.gate
	if (gate === undefined) throw new Error("the stage is not running")
	const url = URL.createObjectURL(new Blob([LISTENER], { type: "text/javascript" }))
	await context.audioWorklet.addModule(url)
	URL.revokeObjectURL(url)
	const listener = new AudioWorkletNode(context, "release-listener", { numberOfOutputs: 1 })
	// Connected through to the speakers so that it runs; its own output is silent.
	gate.connect(listener).connect(context.destination)
	await played(context, 100)
	const open = new Promise<{ readonly loud: number; readonly audible: number }>((resolve) => {
		listener.port.onmessage = (event) => resolve(event.data)
	})
	// Both messages go to the audio thread together, the release first: the time is never too long.
	stage.setGate({ kind: "held", held: false })
	listener.port.postMessage("released")
	const times = await open
	gate.disconnect(listener)
	listener.disconnect()
	return times
}

/** Longer than the gate takes to close after its hold. */
const CLOSED_AFTER = VOICE_HOLD_MS + RELEASE_MS + 120

describe.runIf(inBrowser)("the input stage", () => {
	it("passes the mic through an open gate", async () => {
		const mic = microphone(TONE)
		const stage = await started(new InputStage({ kind: "open" }), mic.track)
		expect(await loud(stage.processedTrack)).toBeGreaterThan(0.5)
	})

	it("holds back what is quieter than the sensitivity, and lets through what reaches it", async () => {
		const mic = microphone(TONE)
		const level = await loud(mic.track)
		expect(level).toBeGreaterThan(0.5)
		expect(level).toBeLessThan(0.7)
		const stage = await started(new InputStage({ kind: "threshold", threshold: 0.8 }), mic.track)
		expect(await heard(stage.processedTrack)).toBe(0)
		// A lower sensitivity, on the running stage: the same sound now passes.
		stage.setGate({ kind: "threshold", threshold: 0.4 })
		expect(await loud(stage.processedTrack)).toBeGreaterThan(0.5)
		// The room goes quiet: the gate closes after its hold.
		mic.setAmplitude(0.0005)
		await played(context, CLOSED_AFTER)
		expect(await heard(stage.processedTrack)).toBe(0)
	})

	it("is closed until the push-to-talk key is held, and closes again after the release delay", async () => {
		const mic = microphone(TONE)
		const stage = await started(new InputStage({ kind: "held", held: false }), mic.track)
		expect(await heard(stage.processedTrack)).toBe(0)
		stage.setGate({ kind: "held", held: true })
		expect(await loud(stage.processedTrack)).toBeGreaterThan(0.5)
		// Still open for the release delay, so a word's end is not cut, and closed after it.
		const { loud: open, audible } = await openAfterRelease(stage)
		// A fixed floor too: the limits below move with the constant.
		expect(open).toBeGreaterThan(100)
		expect(open).toBeGreaterThan(TALK_RELEASE_MS * 0.8)
		expect(open).toBeLessThan(TALK_RELEASE_MS + RELEASE_MS)
		// Silent soon after: the fade is as short as it should be.
		expect(audible).toBeLessThan(TALK_RELEASE_MS + RELEASE_MS + 60)
		expect(await heard(stage.processedTrack)).toBe(0)
	})

	it("follows the mic onto another track (another device) with the gate as it was", async () => {
		const first = microphone(TONE)
		const stage = await started(new InputStage({ kind: "threshold", threshold: 0.4 }), first.track)
		const sent = stage.processedTrack
		expect(await loud(sent)).toBeGreaterThan(0.5)
		// A quieter device: under the sensitivity, so nothing of it is sent.
		const second = microphone(0.001)
		first.track.stop()
		await stage.restart(optionsFor(second.track))
		// The call keeps sending the same track.
		expect(stage.processedTrack).toBe(sent)
		await played(context, CLOSED_AFTER)
		expect(await heard(sent)).toBe(0)
		second.setAmplitude(TONE)
		expect(await loud(sent)).toBeGreaterThan(0.5)
	})
})

/**
 * A noise filter as the stage runs Krisp: it turns the mic into `cleaned`, or refuses to start
 * (`works`). It has its track once it has started, which waits on `loaded` (its models).
 */
const filter = (
	cleaned: MediaStreamTrack,
	works = true,
	loaded: Promise<void> = Promise.resolve(),
	follows = true,
) => {
	const log: Array<string> = []
	let enabled = false
	let track: MediaStreamTrack | undefined
	const made: NoiseFilter = {
		get processedTrack() {
			return track
		},
		init: async () => {
			await loaded
			log.push("init")
			track = cleaned
		},
		restart: async () => {
			log.push("restart")
			if (!follows) throw new Error("The filter did not follow the mic.")
		},
		onPublish: async () => void log.push("publish"),
		setEnabled: async (next) => {
			log.push(`enable:${next}`)
			enabled = next && works
			return enabled
		},
		isEnabled: () => enabled,
		destroy: async () => {
			log.push("destroy")
			enabled = false
		},
	}
	return { made, log }
}

/** `made` without Krisp's switch, as Hazel's own filter is: it runs once it is started. */
const switchless = (made: NoiseFilter): NoiseFilter => ({
	get processedTrack() {
		return made.processedTrack
	},
	init: made.init,
	restart: made.restart,
	onPublish: made.onPublish,
	destroy: made.destroy,
})

describe.runIf(inBrowser)("the input stage with a noise filter", () => {
	it("puts the filter before the gate, so the gate hears the cleaned sound", async () => {
		const mic = microphone(TONE)
		// What the filter makes of it: quiet enough to stay under the sensitivity.
		const cleaned = microphone(0.001)
		const stage = await started(new InputStage({ kind: "threshold", threshold: 0.4 }), mic.track)
		const sent = stage.processedTrack
		expect(await loud(sent)).toBeGreaterThan(0.5)
		expect(stage.noise).toBeNull()

		const krisp = filter(cleaned.track)
		await stage.setNoise({ kind: "krisp", make: () => krisp.made })
		expect(krisp.log).toEqual(["init", "enable:true"])
		expect(stage.noise).toBe("krisp")
		expect(stage.processedTrack).toBe(sent)
		await played(context, CLOSED_AFTER)
		// The mic is still loud: it is the cleaned sound the gate measures.
		expect(await heard(sent)).toBe(0)

		// Taken out again: the mic's own sound, and the filter is torn down.
		await stage.setNoise(null)
		expect(krisp.log.at(-1)).toBe("destroy")
		expect(stage.noise).toBeNull()
		expect(await loud(sent)).toBeGreaterThan(0.5)
	})

	it("says which model runs, and tells LiveKit's listeners that it does", async () => {
		const mic = microphone(TONE)
		const stage = await started(new InputStage({ kind: "open" }), mic.track)
		const said: Array<string> = []
		for (const name of ["enable-lk-krisp-noise-filter", "disable-lk-krisp-noise-filter"])
			stage.processedTrack?.addEventListener(name, (event) => said.push(event.type))
		await stage.setNoise({ kind: "krispVoices", make: () => filter(microphone(TONE).track).made })
		expect(stage.noise).toBe("krispVoices")
		expect(said).toEqual(["enable-lk-krisp-noise-filter"])
		await stage.setNoise(null)
		expect(said.at(-1)).toBe("disable-lk-krisp-noise-filter")
	})

	it("a filter that will not start is torn down, and the mic's own sound goes on", async () => {
		const mic = microphone(TONE)
		const stage = await started(new InputStage({ kind: "open" }), mic.track)
		const refused = filter(microphone(0.001).track, false)
		await expect(stage.setNoise({ kind: "krisp", make: () => refused.made })).rejects.toThrow()
		expect(refused.log.at(-1)).toBe("destroy")
		expect(stage.noise).toBeNull()
		expect(await loud(stage.processedTrack)).toBeGreaterThan(0.5)
	})

	it("follows the mic onto another device with its filter", async () => {
		const mic = microphone(TONE)
		const stage = await started(new InputStage({ kind: "open" }), mic.track)
		const krisp = filter(microphone(TONE).track)
		await stage.setNoise({ kind: "krisp", make: () => krisp.made })
		await stage.restart(optionsFor(microphone(TONE).track))
		expect(krisp.log.at(-1)).toBe("restart")
		expect(stage.noise).toBe("krisp")
		expect(await loud(stage.processedTrack)).toBeGreaterThan(0.5)
	})

	it("a filter that will not follow the mic is dropped, said, and the mic is not left dead", async () => {
		const mic = microphone(0.001)
		const lost: Array<NoiseFilterKind> = []
		const stage = await started(new InputStage({ kind: "open" }, (kind) => lost.push(kind)), mic.track)
		const krisp = filter(microphone(0.001).track, true, Promise.resolve(), false)
		await stage.setNoise({ kind: "krisp", make: () => krisp.made })
		// LiveKit has let go of the old track by now: the swap has to go through.
		await stage.restart(optionsFor(microphone(TONE).track))
		expect(krisp.log.slice(-2)).toEqual(["restart", "destroy"])
		expect(stage.noise).toBeNull()
		expect(lost).toEqual(["krisp"])
		// The new mic's own sound is what the call gets.
		expect(await loud(stage.processedTrack)).toBeGreaterThan(0.5)
	})

	it("a filter still loading when another choice is made is not the one plugged in", async () => {
		const mic = microphone(TONE)
		const stage = await started(new InputStage({ kind: "open" }), mic.track)
		let load: () => void = () => undefined
		const loading = new Promise<void>((resolve) => (load = resolve))
		const slow = filter(microphone(0.001).track, true, loading)
		const first = stage.setNoise({ kind: "krisp", make: () => slow.made })
		// The user picks Standard while Krisp's models are still coming.
		await stage.setNoise(null)
		load()
		await expect(first).rejects.toThrow()
		// It started, found it was no longer wanted, and was torn down.
		expect(slow.log).toEqual(["init", "enable:true", "destroy"])
		expect(stage.noise).toBeNull()
		expect(await loud(stage.processedTrack)).toBeGreaterThan(0.5)
	})

	it("a filter that is not Krisp's is not said to LiveKit as Krisp", async () => {
		const mic = microphone(TONE)
		const stage = await started(new InputStage({ kind: "open" }), mic.track)
		const said: Array<string> = []
		for (const name of ["enable-lk-krisp-noise-filter", "disable-lk-krisp-noise-filter"])
			stage.processedTrack?.addEventListener(name, (event) => said.push(event.type))
		// A filter with no switch of its own (Hazel's) runs once it is started.
		const { made, log } = filter(microphone(TONE).track)
		await stage.setNoise({ kind: "hazel", make: () => switchless(made) })
		expect(log).toEqual(["init"])
		expect(stage.noise).toBe("hazel")
		await stage.setNoise(null)
		expect(said).toEqual([])
	})

	it("a filter that stops on its own is taken out at once, and the stage says which it lost", async () => {
		const mic = microphone(TONE)
		const lost: Array<NoiseFilterKind> = []
		const stage = await started(new InputStage({ kind: "open" }, (kind) => lost.push(kind)), mic.track)
		// A filter whose track has gone silent, as a crashed model's does.
		const crashed = filter(microphone(0).track)
		let crash: () => void = () => undefined
		await stage.setNoise({
			kind: "hazel",
			make: (onCrash) => {
				crash = onCrash
				return crashed.made
			},
		})
		await played(context, 200)
		expect(await heard(stage.processedTrack)).toBe(0)
		crash()
		// The mic's own sound goes on to the gate, and the dead filter is torn down.
		expect(await loud(stage.processedTrack)).toBeGreaterThan(0.5)
		expect(stage.noise).toBeNull()
		expect(crashed.log.at(-1)).toBe("destroy")
		expect(lost).toEqual(["hazel"])
		// A filter that was already replaced has nothing to lose.
		crash()
		await wait(50)
		expect(lost).toEqual(["hazel"])
	})

	it("a running filter stays in the path until the one replacing it is ready", async () => {
		const mic = microphone(TONE)
		const stage = await started(new InputStage({ kind: "open" }), mic.track)
		// The first filter turns the mic into silence, so it is heard for as long as it is in the path.
		const first = filter(microphone(0).track)
		await stage.setNoise({ kind: "hazel", make: () => switchless(first.made) })
		await played(context, 200)
		expect(await heard(stage.processedTrack)).toBe(0)

		let load: () => void = () => undefined
		const loading = new Promise<void>((resolve) => (load = resolve))
		const second = filter(microphone(TONE).track, true, loading)
		const swapping = stage.setNoise({ kind: "krisp", make: () => second.made })
		await wait(300)
		// Krisp's models are still coming: the mic is not sent as it is, the first filter cleans it.
		expect(first.log).toEqual(["init"])
		expect(await heard(stage.processedTrack)).toBe(0)
		expect(stage.noise).toBe("hazel")
		load()
		await swapping
		expect(stage.noise).toBe("krisp")
		expect(first.log.at(-1)).toBe("destroy")
		expect(await loud(stage.processedTrack)).toBeGreaterThan(0.5)
	})

	it("a replacement that will not start leaves the running filter where it was", async () => {
		const mic = microphone(TONE)
		const stage = await started(new InputStage({ kind: "open" }), mic.track)
		const running = filter(microphone(0).track)
		await stage.setNoise({ kind: "hazel", make: () => switchless(running.made) })
		const refused = filter(microphone(TONE).track, false)
		await expect(stage.setNoise({ kind: "krisp", make: () => refused.made })).rejects.toThrow()
		expect(refused.log.at(-1)).toBe("destroy")
		expect(running.log).toEqual(["init"])
		expect(stage.noise).toBe("hazel")
		await played(context, 200)
		expect(await heard(stage.processedTrack)).toBe(0)
	})

	it("one of Krisp's models is stopped before its other one starts", async () => {
		const mic = microphone(TONE)
		const stage = await started(new InputStage({ kind: "open" }), mic.track)
		const log: Array<string> = []
		const named = (name: string) => {
			const made = filter(microphone(TONE).track)
			return (): NoiseFilter => ({
				get processedTrack() {
					return made.made.processedTrack
				},
				init: async (options) => {
					log.push(`${name}:init`)
					await made.made.init(options)
				},
				restart: made.made.restart,
				onPublish: made.made.onPublish,
				setEnabled: made.made.setEnabled,
				isEnabled: made.made.isEnabled,
				destroy: async () => {
					log.push(`${name}:destroy`)
					await made.made.destroy()
				},
			})
		}
		await stage.setNoise({ kind: "krisp", make: named("noise") })
		await stage.setNoise({ kind: "krispVoices", make: named("voices") })
		expect(log).toEqual(["noise:init", "noise:destroy", "voices:init"])
		expect(stage.noise).toBe("krispVoices")
	})

	it("a filter that starts while the mic changes device follows it", async () => {
		const first = microphone(TONE)
		const stage = await started(new InputStage({ kind: "open" }), first.track)
		let load: () => void = () => undefined
		const loading = new Promise<void>((resolve) => (load = resolve))
		const slow = filter(microphone(TONE).track, true, loading)
		const starting = stage.setNoise({ kind: "hazel", make: () => switchless(slow.made) })
		// Another device, while the model is still loading.
		await wait(50)
		await stage.restart(optionsFor(microphone(TONE).track))
		load()
		await starting
		expect(slow.log).toEqual(["init", "restart"])
		expect(stage.noise).toBe("hazel")
	})
})
