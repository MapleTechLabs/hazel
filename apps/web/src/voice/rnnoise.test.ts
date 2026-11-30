/**
 * The model itself, as the app ships it: both builds of `rnnoise.wasm` are loaded from the package
 * and run on made-up sound. No ear is needed to say that hiss comes out quieter and a voice does not,
 * though how it sounds on a real voice is an ear's to judge.
 */
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { describe, expect, it } from "vitest"
import { FRAME_SIZE, MODEL_DELAY, MODEL_RATE } from "./denoise"
import { startRnnoise } from "./rnnoise"

const resolve = createRequire(import.meta.url).resolve
const BUILDS = ["rnnoise.wasm", "rnnoise_simd.wasm"] as const
const moduleOf = (build: (typeof BUILDS)[number]) =>
	// oxlint-disable-next-line test-slop/no-source-text-assertions -- the model's compiled bytes, to run: no text is read
	new WebAssembly.Module(readFileSync(resolve(`@sapphi-red/web-noise-suppressor/${build}`)))

const SECONDS = 4
const LENGTH = MODEL_RATE * SECONDS
/** Measured over the second half: the model has settled by then. */
const SETTLED = LENGTH / 2

const rms = (samples: ArrayLike<number>, from = SETTLED, to = samples.length) => {
	let squares = 0
	for (let index = from; index < to; index++) squares += (samples[index] ?? 0) ** 2
	return Math.sqrt(squares / (to - from))
}
const decibels = (ratio: number) => 20 * Math.log10(ratio)

/** Steady hiss, the same every run. */
const hiss = (amplitude: number) => {
	let seed = 1
	return Float32Array.from({ length: LENGTH }, () => {
		seed = (seed * 1_664_525 + 1_013_904_223) >>> 0
		return amplitude * ((seed / 2 ** 32) * 2 - 1)
	})
}

/**
 * A held vowel: a pulse train at a speaking pitch that wanders a little, through three resonances
 * (an "ah"). Not a voice, but shaped like one, which is what the model listens for.
 */
const vowel = () => {
	const resonances = [
		[700, 80],
		[1220, 90],
		[2600, 120],
	].map(([frequency = 0, width = 0]) => {
		const radius = Math.exp((-Math.PI * width) / MODEL_RATE)
		return {
			first: 2 * radius * Math.cos((2 * Math.PI * frequency) / MODEL_RATE),
			second: -radius * radius,
			last: 0,
			before: 0,
		}
	})
	let phase = 0
	const raw = Float32Array.from({ length: LENGTH }, (_, index) => {
		phase += (120 + 15 * Math.sin((2 * Math.PI * 3 * index) / MODEL_RATE)) / MODEL_RATE
		const pulse = phase >= 1 ? 1 : 0
		if (pulse === 1) phase -= 1
		let sum = 0
		for (const resonance of resonances) {
			const value = pulse + resonance.first * resonance.last + resonance.second * resonance.before
			resonance.before = resonance.last
			resonance.last = value
			sum += value
		}
		return sum
	})
	const peak = raw.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0)
	return raw.map((sample) => (sample / peak) * 0.3)
}

/** `signal` through a fresh model, frame by frame, and how likely the model found a voice in it. */
const cleaned = (build: (typeof BUILDS)[number], signal: Float32Array) => {
	const model = startRnnoise(moduleOf(build))
	const output = new Float32Array(signal.length)
	let voice = 0
	let frames = 0
	for (let at = 0; at + FRAME_SIZE <= signal.length; at += FRAME_SIZE) {
		const frame = signal.slice(at, at + FRAME_SIZE)
		voice += model.process(frame)
		frames += 1
		output.set(frame, at)
	}
	model.destroy()
	return { output, voice: voice / frames }
}

describe.each(BUILDS)("RNNoise (%s)", (build) => {
	it("is the build its binding was written for: it starts, on 480-sample frames", () => {
		const model = startRnnoise(moduleOf(build))
		expect(model.process(new Float32Array(FRAME_SIZE))).toBeGreaterThanOrEqual(0)
		model.destroy()
		// Destroyed, it cleans nothing and breaks nothing.
		const frame = new Float32Array(FRAME_SIZE).fill(0.25)
		expect(model.process(frame)).toBe(0)
		expect(frame.every((sample) => sample === 0.25)).toBe(true)
		model.destroy()
	})

	it("gives silence back as silence", () => {
		const { output } = cleaned(build, new Float32Array(MODEL_RATE))
		expect(output.every((sample) => sample === 0)).toBe(true)
	})

	it("turns steady hiss down, and hears no voice in it", () => {
		const noise = hiss(0.05)
		const { output, voice } = cleaned(build, noise)
		// About 10 dB quieter on white hiss, the hardest noise for it: there is no pitch to tell apart.
		expect(decibels(rms(output) / rms(noise))).toBeLessThan(-8)
		expect(voice).toBeLessThan(0.3)
	})

	it("leaves a voice as loud as it was, one frame late", () => {
		const voiced = vowel()
		const { output, voice } = cleaned(build, voiced)
		expect(voice).toBeGreaterThan(0.9)
		expect(Math.abs(decibels(rms(output) / rms(voiced)))).toBeLessThan(1)
		// Where the output lines up with the input: the model's own delay.
		let best = Number.NEGATIVE_INFINITY
		let delay = -1
		for (let lag = 0; lag <= FRAME_SIZE * 2; lag += 1) {
			let sum = 0
			for (let index = SETTLED; index < SETTLED + MODEL_RATE / 2; index++)
				sum += (voiced[index - lag] ?? 0) * (output[index] ?? 0)
			if (sum > best) {
				best = sum
				delay = lag
			}
		}
		expect(delay).toBe(MODEL_DELAY)
	})

	it("takes hiss out from under a voice", () => {
		const voiced = vowel()
		const noise = hiss(0.05)
		const alone = cleaned(build, voiced).output
		const mixed = cleaned(
			build,
			voiced.map((sample, index) => sample + (noise[index] ?? 0)),
		).output
		// What is left that is not the voice, against the hiss that went in.
		const residue = mixed.map((sample, index) => sample - (alone[index] ?? 0))
		expect(decibels(rms(residue) / rms(noise))).toBeLessThan(-6)
	})

	it("cleans a frame in a small part of the 10 ms it has", () => {
		const model = startRnnoise(moduleOf(build))
		const signal = vowel()
		const frame = new Float32Array(FRAME_SIZE)
		const run = (frames: number) => {
			const started = performance.now()
			for (let index = 0; index < frames; index++) {
				frame.set(signal.subarray(index * FRAME_SIZE, (index + 1) * FRAME_SIZE))
				model.process(frame)
			}
			return (performance.now() - started) / frames
		}
		// The first frames compile the model's code; the ones after are what a call pays.
		run(100)
		const perFrame = run(SECONDS * 100 - 100)
		model.destroy()
		// 2 ms would be a fifth of real time. It measures about 0.05 to 0.1 ms on a laptop.
		expect(perFrame).toBeLessThan(2)
	})
})

describe("a module that is not RNNoise", () => {
	it("is refused, not run", () => {
		// The smallest module there is: no exports.
		const empty = new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))
		expect(() => startRnnoise(empty)).toThrow("Not the RNNoise build")
	})
})
