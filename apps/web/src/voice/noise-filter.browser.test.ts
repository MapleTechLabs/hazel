/**
 * Hazel's noise filter in Chromium, on real audio: a made-up fan's rumble and a made-up vowel stand
 * in for the microphone (a headless browser has none), the filter is run as LiveKit runs a track processor,
 * and what comes out of it is measured. So the worklet and the model are loaded, run and torn down here as a call
 * does it, and what the model costs per frame is read off the audio thread.
 *
 * What this cannot say is how a real voice sounds through it: that is an ear's to judge.
 *
 * `bun run test:browser`.
 */
import type { AudioProcessorOptions } from "livekit-client"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import plainUrl from "@sapphi-red/web-noise-suppressor/rnnoise.wasm?url"
import simdUrl from "@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url"
import { audioAtFullSpeed } from "./audio-clock.testing"
import { FRAME_SIZE, MODEL_DELAY, MODEL_RATE } from "./denoise"
import { meterGraph } from "./devices"
import { levelOf } from "./gate"
import { InputStage } from "./input-stage"
import { HazelNoiseFilter, openDenoiser } from "./noise-filter"
import { startRnnoise } from "./rnnoise"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Waits until `audio`'s clock keeps up with the page's. A machine's first context can say it is
 * running seconds before its device takes sound at full speed (CI's Macs), and what is measured
 * until then is silence, or a model that runs at a fraction of its rate.
 */
const audioAtFullSpeed = async (audio: AudioContext, within = 20_000) => {
	const from = performance.now()
	let steady = 0
	while (steady < 3) {
		const page = performance.now()
		if (page - from > within)
			throw new Error(`the audio clock is at ${audio.currentTime.toFixed(2)} s after ${within} ms`)
		const sound = audio.currentTime
		await wait(200)
		const speed = ((audio.currentTime - sound) * 1000) / (performance.now() - page)
		steady = speed > 0.9 ? steady + 1 : 0
	}
	console.log(`[hazel-denoise] audio at full speed after ${Math.round(performance.now() - from)} ms`)
}

let context: AudioContext
const cleanups: Array<() => Promise<void> | void> = []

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
	vi.restoreAllMocks()
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** A fan across the room: about 0.43 on the meter's scale (-34 dBFS). */
const RUMBLE = 0.02
/** Someone talking into the mic: about 0.61 on the meter's scale (-23 dBFS). */
const VOICE = 0.07
/** Over this, a voice is coming through. */
const HEARD = 0.5
/** Under this, the room's noise is gone: it started near 0.43. */
const GONE = 0.15

/** `samples` at full scale: a gain then makes it as loud as the gain says. */
const normalized = (samples: Float32Array) => {
	let squares = 0
	for (const sample of samples) squares += sample * sample
	const loudness = Math.sqrt(squares / samples.length)
	for (let index = 0; index < samples.length; index++) samples[index] = (samples[index] ?? 0) / loudness
}

/** Two seconds of a fan's rumble (noise under 400 Hz), to loop. */
const rumbleInto = (samples: Float32Array, rate: number) => {
	const smoothing = 1 - Math.exp((-2 * Math.PI * 400) / rate)
	let seed = 1
	let low = 0
	for (let index = 0; index < samples.length; index++) {
		seed = (seed * 1_664_525 + 1_013_904_223) >>> 0
		low += smoothing * ((seed / 2 ** 32) * 2 - 1 - low)
		samples[index] = low
	}
	normalized(samples)
}

/**
 * Two seconds of a voice-like sound, to loop: a pulse train at a speaking pitch that rises and
 * falls, through three resonances that glide from an "ah" to an "ee" and back. Not speech, but
 * pitched and moving as speech is, which is what the model keeps. (A bare tone will not do: with a
 * fan in the room the model takes a steady tone for part of the noise.)
 */
const voiceInto = (samples: Float32Array, rate: number) => {
	const ah = [700, 1220, 2600]
	const ee = [300, 2300, 3000]
	const widths = [80, 90, 120]
	const state = ah.map(() => ({ last: 0, before: 0 }))
	let phase = 0
	for (let index = 0; index < samples.length; index++) {
		const seconds = index / rate
		const pitch =
			120 + 25 * Math.sin(2 * Math.PI * 1.5 * seconds) + 6 * Math.sin(2 * Math.PI * 5.5 * seconds)
		phase += pitch / rate
		const pulse = phase >= 1 ? 1 : 0
		if (pulse === 1) phase -= 1
		const glide = 0.5 - 0.5 * Math.cos(2 * Math.PI * seconds)
		let sum = 0
		for (const [which, resonance] of state.entries()) {
			const frequency = (ah[which] ?? 0) * (1 - glide) + (ee[which] ?? 0) * glide
			const radius = Math.exp((-Math.PI * (widths[which] ?? 0)) / rate)
			const value =
				pulse +
				2 * radius * Math.cos((2 * Math.PI * frequency) / rate) * resonance.last -
				radius * radius * resonance.before
			resonance.before = resonance.last
			resonance.last = value
			sum += value
		}
		samples[index] = sum
	}
	normalized(samples)
}

/**
 * A microphone's track with a fan in the room and someone talking: each as loud as asked (its RMS,
 * 0 to 1), and changed while it runs.
 */
const microphone = (
	sound: { readonly rumble?: number; readonly voice?: number },
	audio: AudioContext = context,
) => {
	const output = audio.createMediaStreamDestination()
	const looped = (fill: (samples: Float32Array, rate: number) => void, level: number) => {
		const buffer = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate)
		fill(buffer.getChannelData(0), audio.sampleRate)
		const source = audio.createBufferSource()
		source.buffer = buffer
		source.loop = true
		const gain = audio.createGain()
		gain.gain.value = level
		source.connect(gain).connect(output)
		source.start()
		cleanups.push(() => source.stop())
		return gain
	}
	const rumble = looped(rumbleInto, sound.rumble ?? 0)
	const voice = looped(voiceInto, sound.voice ?? 0)
	const [track] = output.stream.getAudioTracks()
	if (track === undefined) throw new Error("no track")
	return {
		track,
		stream: output.stream,
		setRumble: (next: number) => (rumble.gain.value = next),
		setVoice: (next: number) => (voice.gain.value = next),
	}
}

/** How loud `track` is now, 0 to 1 on the meter's scale, heard for a moment. */
const heard = async (track: MediaStreamTrack | undefined, ms = 250): Promise<number> => {
	if (track === undefined) throw new Error("the filter gave no track")
	const source = context.createMediaStreamSource(new MediaStream([track]))
	const analyser = context.createAnalyser()
	analyser.fftSize = 8192
	source.connect(analyser)
	await wait(ms)
	const samples = new Float32Array(analyser.fftSize)
	analyser.getFloatTimeDomainData(samples)
	source.disconnect()
	return levelOf(samples)
}

/**
 * `track` once a voice is heard on it, within a moment: the level it reached, or the last one read.
 * A voice's level moves with its vowels, and a filter just started takes a few frames to carry
 * sound, so one reading can fall in a dip.
 */
const voiced = async (track: MediaStreamTrack | undefined, within = 1500): Promise<number> => {
	const until = performance.now() + within
	let level = 0
	while (performance.now() < until) {
		level = await heard(track, 180)
		if (level > HEARD) return level
	}
	return level
}

/** What LiveKit hands a processor for `track`. */
const optionsFor = (track: MediaStreamTrack): AudioProcessorOptions =>
	// SAFETY: the filter reads `track` and `audioContext`; `kind` is the audio kind's literal.
	({ kind: "audio", track, audioContext: context }) as AudioProcessorOptions

const started = async (filter: HazelNoiseFilter, track: MediaStreamTrack) => {
	cleanups.push(() => filter.destroy())
	await filter.init(optionsFor(track))
	return filter
}

/** The model takes a moment to learn what the noise is. */
const SETTLE_MS = 1500

describe.runIf(inBrowser)("Hazel's noise filter", () => {
	it("loads its worklet and model, takes the room's noise out, and lets a voice through", async () => {
		const mic = microphone({ rumble: RUMBLE })
		expect(await heard(mic.track)).toBeGreaterThan(0.38)
		const filter = await started(new HazelNoiseFilter(), mic.track)
		expect(filter.processedTrack?.readyState).toBe("live")
		await wait(SETTLE_MS)
		expect(await heard(filter.processedTrack)).toBeLessThan(GONE)
		// A voice over the fan comes through, about as loud as it went in.
		mic.setVoice(VOICE)
		await wait(500)
		expect(await voiced(filter.processedTrack)).toBeGreaterThan(HEARD)
		// And once it stops the room is quiet again.
		mic.setVoice(0)
		await wait(1000)
		expect(await heard(filter.processedTrack)).toBeLessThan(GONE)
	})

	it("runs the model once per 10 ms of sound, in a small part of that time, and never runs short", async () => {
		const filter = await started(
			new HazelNoiseFilter(),
			microphone({ rumble: RUMBLE, voice: VOICE }).track,
		)
		await wait(500)
		const before = await filter.stats()
		const from = performance.now()
		await wait(3000)
		const after = await filter.stats()
		const seconds = (performance.now() - from) / 1000
		if (before === null || after === null) throw new Error("the filter did not answer")
		const frames = after.frames - before.frames
		const perFrame = (after.busyMs - before.busyMs) / frames
		// One frame per 10 ms, give or take the timers that started and stopped the count.
		expect(frames / seconds).toBeGreaterThan(90)
		expect(frames / seconds).toBeLessThan(110)
		expect(after.underruns).toBe(0)
		// 2 ms would be a fifth of real time; it measures a few hundredths.
		expect(perFrame).toBeLessThan(2)
		// The lead-in and the model's own frame, and the resamplers' where the context is not at 48 kHz.
		const lead = context.sampleRate === MODEL_RATE ? 448 / MODEL_RATE : 0.0102
		expect(after.delay).toBeGreaterThanOrEqual(lead + MODEL_DELAY / MODEL_RATE - 0.0005)
		expect(after.delay).toBeLessThan(0.022)
		console.log(
			`[hazel-denoise] audio thread at ${context.sampleRate} Hz: ${frames} frames in ${seconds.toFixed(2)} s, ` +
				`${perFrame.toFixed(4)} ms per 10 ms frame (${((perFrame / 10) * 100).toFixed(2)}% of one core), ` +
				`${after.underruns} underruns, ${(after.delay * 1000).toFixed(2)} ms added latency`,
		)
	})

	it("measures the model itself: both builds, a second of sound at a time", async () => {
		// The audio thread's clock is coarse, and so is a page's (a tenth of a millisecond): the
		// spread is read here, off the same bytes, over a hundred frames at a time.
		for (const [name, url] of [
			["simd", simdUrl],
			["plain", plainUrl],
		] as const) {
			const response = await fetch(url)
			expect(response.ok).toBe(true)
			const bytes = await response.arrayBuffer()
			const model = startRnnoise(await WebAssembly.compile(bytes))
			const frame = new Float32Array(FRAME_SIZE)
			const seconds: Array<number> = []
			let seed = 7
			for (let second = 0; second < 40; second++) {
				let spent = 0
				for (let index = 0; index < 100; index++) {
					for (let sample = 0; sample < FRAME_SIZE; sample++) {
						seed = (seed * 1_664_525 + 1_013_904_223) >>> 0
						frame[sample] =
							0.2 * Math.sin(((second * 100 + index) * FRAME_SIZE + sample) * 0.03) +
							0.05 * ((seed / 2 ** 32) * 2 - 1)
					}
					const from = performance.now()
					model.process(frame)
					spent += performance.now() - from
				}
				seconds.push(spent / 100)
			}
			model.destroy()
			// The first seconds compile the model's code.
			const settled = seconds.slice(5).sort((a, b) => a - b)
			const median = settled[Math.floor(settled.length / 2)] ?? 0
			const worst = settled.at(-1) ?? 0
			expect(worst).toBeLessThan(2)
			console.log(
				`[hazel-denoise] ${name} build (${bytes.byteLength} bytes), main thread: ` +
					`${median.toFixed(4)} ms per 10 ms frame in the median second, ${worst.toFixed(4)} ms in the worst`,
			)
		}
	})

	it("follows the mic onto another track (another device), on the same track out", async () => {
		const first = microphone({ voice: VOICE })
		const filter = await started(new HazelNoiseFilter(), first.track)
		const sent = filter.processedTrack
		await wait(400)
		expect(await voiced(sent)).toBeGreaterThan(HEARD)
		// A device that gives nothing: nothing is sent.
		const second = microphone({})
		first.track.stop()
		await filter.restart(optionsFor(second.track))
		expect(filter.processedTrack).toBe(sent)
		await wait(400)
		expect(await heard(sent)).toBe(0)
		second.setVoice(VOICE)
		await wait(400)
		expect(await voiced(sent)).toBeGreaterThan(HEARD)
	})

	it("stops the model while the mic is muted, and starts it again", async () => {
		const mic = microphone({ rumble: RUMBLE, voice: VOICE })
		const filter = await started(new HazelNoiseFilter(), mic.track)
		await wait(400)
		// Muted, as LiveKit mutes a mic: its track is disabled, and gives pure silence.
		mic.track.enabled = false
		await wait(300)
		const before = await filter.stats()
		await wait(500)
		const muted = await filter.stats()
		expect(muted?.frames).toBe(before?.frames)
		expect(await heard(filter.processedTrack, 100)).toBe(0)
		mic.track.enabled = true
		await wait(500)
		const unmuted = await filter.stats()
		expect((unmuted?.frames ?? 0) - (muted?.frames ?? 0)).toBeGreaterThan(30)
		expect(await voiced(filter.processedTrack)).toBeGreaterThan(HEARD)
	})

	it("tears down with nothing left behind: its track ends, its model is freed, and it opens no context", async () => {
		const made = vi.spyOn(globalThis, "AudioContext")
		const filter = new HazelNoiseFilter()
		await filter.init(optionsFor(microphone({ voice: VOICE }).track))
		const sent = filter.processedTrack
		expect(await filter.stats()).not.toBeNull()
		await filter.destroy()
		expect(sent?.readyState).toBe("ended")
		expect(filter.processedTrack).toBeUndefined()
		// Its audio thread no longer answers: the model was freed and the node let go.
		expect(await filter.stats()).toBeNull()
		// Tearing down twice is one teardown.
		await filter.destroy()
		// It ran in the context it was handed.
		expect(made).not.toHaveBeenCalled()
	})

	it("starts and stops many times over without wearing anything out", async () => {
		const mic = microphone({ voice: VOICE })
		for (let round = 0; round < 25; round++) {
			const filter = new HazelNoiseFilter()
			await filter.init(optionsFor(mic.track))
			await filter.destroy()
		}
		// Each round's model had 16 MB of its own: leaked, that is 400 MB the next one could not get.
		const filter = await started(new HazelNoiseFilter(), mic.track)
		await wait(400)
		expect(await voiced(filter.processedTrack)).toBeGreaterThan(HEARD)
		expect((await filter.stats())?.underruns).toBe(0)
	})

	it("a teardown while it starts leaves nothing running", async () => {
		const filter = new HazelNoiseFilter()
		const starting = filter.init(optionsFor(microphone({ voice: VOICE }).track))
		await filter.destroy()
		await expect(starting).rejects.toThrow("torn down")
		expect(filter.processedTrack).toBeUndefined()
		expect(await filter.stats()).toBeNull()
	})

	it("rejects when the model's bytes are not a model: the audio thread says so", async () => {
		const filter = new HazelNoiseFilter(undefined, async () => new ArrayBuffer(64))
		await expect(filter.init(optionsFor(microphone({ voice: VOICE }).track))).rejects.toThrow(
			"did not start",
		)
		expect(filter.processedTrack).toBeUndefined()
		expect(await filter.stats()).toBeNull()
	})

	it("rejects when the model cannot be had at all", async () => {
		const filter = new HazelNoiseFilter(undefined, () => Promise.reject(new Error("offline")))
		await expect(filter.init(optionsFor(microphone({ voice: VOICE }).track))).rejects.toThrow("offline")
		expect(filter.processedTrack).toBeUndefined()
	})
})

describe.runIf(inBrowser)("the input stage with Hazel's filter", () => {
	const hazel = { kind: "hazel", make: (onCrash: () => void) => new HazelNoiseFilter(onCrash) } as const

	it("puts the model before the gate, and does not tell LiveKit that Krisp runs", async () => {
		const mic = microphone({ rumble: RUMBLE })
		const stage = new InputStage({ kind: "open" })
		cleanups.push(() => stage.destroy())
		await stage.init(optionsFor(mic.track))
		const sent = stage.processedTrack
		const said: Array<string> = []
		for (const name of ["enable-lk-krisp-noise-filter", "disable-lk-krisp-noise-filter"])
			sent?.addEventListener(name, (event) => said.push(event.type))
		await wait(200)
		const raw = await heard(sent)
		expect(raw).toBeGreaterThan(0.38)

		await stage.setNoise(hazel)
		expect(stage.noise).toBe("hazel")
		expect(stage.processedTrack).toBe(sent)
		await wait(SETTLE_MS)
		expect(await heard(sent)).toBeLessThan(GONE)

		// Taken out again: the mic's own sound.
		await stage.setNoise(null)
		expect(stage.noise).toBeNull()
		await wait(300)
		expect(await heard(sent)).toBeGreaterThan(raw - 0.05)
		expect(said).toEqual([])
	})

	it("a sensitivity is measured against the cleaned sound: a fan the model removes does not open the gate", async () => {
		const mic = microphone({ rumble: RUMBLE })
		// Under the rumble as the mic hears it, over what the model leaves of it.
		const stage = new InputStage({ kind: "threshold", threshold: 0.3 })
		cleanups.push(() => stage.destroy())
		await stage.init(optionsFor(mic.track))
		await wait(400)
		expect(await heard(stage.processedTrack)).toBeGreaterThan(0.38)
		await stage.setNoise(hazel)
		// Settled, and past the gate's hold.
		await wait(SETTLE_MS + 600)
		expect(await heard(stage.processedTrack)).toBe(0)
		// A voice over the fan opens it.
		mic.setVoice(VOICE)
		await wait(500)
		expect(await voiced(stage.processedTrack)).toBeGreaterThan(HEARD)
	})

	it("holds a push-to-talk mic closed with the model in the path, and opens it for the key", async () => {
		const mic = microphone({ rumble: RUMBLE, voice: VOICE })
		const stage = new InputStage({ kind: "held", held: false })
		cleanups.push(() => stage.destroy())
		await stage.init(optionsFor(mic.track))
		await stage.setNoise(hazel)
		await wait(500)
		expect(await heard(stage.processedTrack)).toBe(0)
		stage.setGate({ kind: "held", held: true })
		await wait(300)
		expect(await voiced(stage.processedTrack)).toBeGreaterThan(HEARD)
		stage.setGate({ kind: "held", held: false })
		await wait(600)
		expect(await heard(stage.processedTrack)).toBe(0)
	})
})

describe.runIf(inBrowser)("the settings' meter", () => {
	/** A meter on a context of its own, as the settings open one. */
	const meter = async (noise: "hazel" | "standard" | "off") => {
		const audio = new AudioContext()
		await audio.resume()
		const mic = microphone({ rumble: RUMBLE }, audio)
		const graph = await meterGraph(audio, mic.stream, noise)
		const level = () => {
			const samples = new Float32Array(graph.analyser.fftSize)
			graph.analyser.getFloatTimeDomainData(samples)
			return levelOf(samples)
		}
		return { audio, graph, level, mic }
	}

	it("shows the mic after Hazel's filter, which is what the call sends", async () => {
		const raw = await meter("off")
		const cleaned = await meter("hazel")
		expect(raw.graph.denoiser).toBeNull()
		expect(cleaned.graph.denoiser).not.toBeNull()
		await wait(SETTLE_MS)
		expect(raw.level()).toBeGreaterThan(0.38)
		// The fan the call does not send is not on the meter either.
		expect(cleaned.level()).toBeLessThan(GONE)
		cleaned.mic.setVoice(VOICE)
		await wait(500)
		expect(cleaned.level()).toBeGreaterThan(HEARD)
		// Closed as the settings close it: the model, then its context.
		await cleaned.graph.denoiser?.close()
		await cleaned.audio.close()
		await raw.audio.close()
		expect(cleaned.audio.state).toBe("closed")
		expect(await cleaned.graph.denoiser?.stats()).toBeNull()
	})

	it("runs no model for the browser's own noise suppression", async () => {
		const standard = await meter("standard")
		expect(standard.graph.denoiser).toBeNull()
		await wait(300)
		expect(standard.level()).toBeGreaterThan(0.38)
		await standard.audio.close()
	})
})

describe.runIf(inBrowser)("the model as a node", () => {
	it("answers while it runs, and not once it is closed", async () => {
		const denoiser = await openDenoiser(context, () => undefined)
		const mic = microphone({ voice: VOICE })
		const source = context.createMediaStreamSource(new MediaStream([mic.track]))
		// Pulled by an analyser: a node nothing listens to is not run.
		source.connect(denoiser.node).connect(context.createAnalyser())
		cleanups.push(() => source.disconnect())
		await wait(300)
		expect((await denoiser.stats())?.frames).toBeGreaterThan(5)
		await denoiser.close()
		await denoiser.close()
		expect(await denoiser.stats()).toBeNull()
	})
})
