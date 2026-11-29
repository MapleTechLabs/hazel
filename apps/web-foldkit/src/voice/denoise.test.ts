import { describe, expect, it } from "vitest"
import {
	FRAME_SIZE,
	FramePipeline,
	interpolate,
	leadIn,
	MODEL_DELAY,
	MODEL_RATE,
	Resampler,
	RESAMPLER_DELAY,
	SampleQueue,
} from "./denoise"

/** The browser's block: 128 samples, whatever the rate. */
const BLOCK = 128

const sine = (length: number, frequency: number, rate: number, amplitude = 0.5) =>
	Float32Array.from(
		{ length },
		(_, index) => amplitude * Math.sin((2 * Math.PI * frequency * index) / rate),
	)

/**
 * A short burst of a tone in the middle of `length` samples of silence. A steady tone lines up with
 * itself every period; a burst lines up once, so it says how late it came out.
 */
const burst = (length: number, rate: number) =>
	Float32Array.from({ length }, (_, index) => {
		const seconds = (index - length / 2) / rate
		return 0.5 * Math.sin(2 * Math.PI * 300 * seconds) * Math.exp(-((seconds / 0.004) ** 2))
	})

const rms = (samples: ArrayLike<number>, from = 0, to = samples.length) => {
	let squares = 0
	for (let index = from; index < to; index++) squares += (samples[index] ?? 0) ** 2
	return Math.sqrt(squares / (to - from))
}

/** `input` through `pipeline`, a block at a time, as the audio thread hands it over. */
const through = (pipeline: FramePipeline, input: Float32Array, block = BLOCK): Float32Array => {
	const output = new Float32Array(input.length)
	const out = new Float32Array(block)
	for (let at = 0; at + block <= input.length; at += block) {
		pipeline.process(input.subarray(at, at + block), out)
		output.set(out, at)
	}
	return output
}

/** How many samples late `output` is against `input`: the lag at which the two line up best. */
const lagOf = (input: Float32Array, output: Float32Array, most: number): number => {
	const from = most
	const to = Math.min(input.length, output.length)
	let best = Number.NEGATIVE_INFINITY
	let bestLag = -1
	for (let lag = 0; lag <= most; lag++) {
		let sum = 0
		for (let index = from; index < to; index++) sum += (input[index - lag] ?? 0) * (output[index] ?? 0)
		if (sum > best) {
			best = sum
			bestLag = lag
		}
	}
	return bestLag
}

/** A model that changes nothing, and keeps what it was shown. */
const untouched = () => {
	const seen: Array<number> = []
	return { seen, clean: (frame: Float32Array) => void seen.push(...frame) }
}

describe("the sample queue", () => {
	it("gives samples back in the order they came, and only whole pulls", () => {
		const queue = new SampleQueue(8)
		for (const sample of [1, 2, 3, 4, 5]) queue.push(sample)
		const two = new Float32Array(2)
		expect(queue.pull(two)).toBe(true)
		expect(Array.from(two)).toEqual([1, 2])
		expect(queue.length).toBe(3)
		// Four are asked for and three are held: nothing is taken.
		expect(queue.pull(new Float32Array(4))).toBe(false)
		expect(queue.length).toBe(3)
		const three = new Float32Array(3)
		expect(queue.pull(three)).toBe(true)
		expect(Array.from(three)).toEqual([3, 4, 5])
		expect(queue.length).toBe(0)
	})

	it("wraps around its buffer", () => {
		const queue = new SampleQueue(4)
		const pulled: Array<number> = []
		const two = new Float32Array(2)
		for (let sample = 1; sample <= 20; sample += 2) {
			queue.push(sample)
			queue.push(sample + 1)
			expect(queue.pull(two)).toBe(true)
			pulled.push(...two)
		}
		expect(pulled).toEqual(Array.from({ length: 20 }, (_, index) => index + 1))
	})

	it("loses its oldest sound when it is full, not its newest", () => {
		const queue = new SampleQueue(3)
		for (const sample of [1, 2, 3, 4, 5]) queue.push(sample)
		const held = new Float32Array(3)
		expect(queue.pull(held)).toBe(true)
		expect(Array.from(held)).toEqual([3, 4, 5])
	})
})

describe("the curve between samples", () => {
	it("passes through the samples themselves", () => {
		expect(interpolate(0.1, 0.4, -0.3, 0.9, 0)).toBeCloseTo(0.4, 12)
		expect(interpolate(0.1, 0.4, -0.3, 0.9, 1)).toBeCloseTo(-0.3, 12)
	})

	it("is the straight line where the samples are on one", () => {
		expect(interpolate(1, 2, 3, 4, 0.25)).toBeCloseTo(2.25, 12)
		expect(interpolate(-2, 0, 2, 4, 0.5)).toBeCloseTo(1, 12)
	})
})

describe("the resampler", () => {
	const resampled = (input: Float32Array, from: number, to: number) => {
		const queue = new SampleQueue(Math.ceil((input.length * to) / from) + 8)
		const resampler = new Resampler(from, to)
		for (const sample of input) resampler.push(sample, queue)
		const output = new Float32Array(queue.length)
		queue.pull(output)
		return output
	}

	it.each([
		[44_100, 48_000],
		[48_000, 44_100],
		[16_000, 48_000],
		[48_000, 16_000],
		[96_000, 48_000],
		[48_000, 96_000],
	])("gives as many samples as the new rate has in that time (%i to %i)", (from, to) => {
		const output = resampled(new Float32Array(from), from, to)
		expect(Math.abs(output.length - to)).toBeLessThanOrEqual(1)
	})

	it.each([
		[44_100, 48_000],
		[48_000, 44_100],
		[32_000, 48_000],
		[48_000, 96_000],
	])("keeps a voice's tone as it was, two samples late (%i to %i)", (from, to) => {
		const output = resampled(sine(from, 1000, from), from, to)
		// The same tone at the new rate, `RESAMPLER_DELAY` samples of the old rate later.
		const delay = RESAMPLER_DELAY / from
		let worst = 0
		for (let index = Math.ceil(to / 10); index < output.length; index++) {
			const expected = 0.5 * Math.sin(2 * Math.PI * 1000 * (index / to - delay))
			worst = Math.max(worst, Math.abs((output[index] ?? 0) - expected))
		}
		// Within a hundredth of full scale: 34 dB under the tone.
		expect(worst).toBeLessThan(0.01)
	})

	it("carries on across blocks without a seam", () => {
		const input = sine(4410, 440, 44_100)
		const whole = resampled(input, 44_100, 48_000)
		// The same sound, pushed in uneven pieces through one resampler.
		const queue = new SampleQueue(6000)
		const resampler = new Resampler(44_100, 48_000)
		for (const [from, to] of [
			[0, 7],
			[7, 128],
			[128, 1000],
			[1000, 4410],
		] as const)
			for (const sample of input.subarray(from, to)) resampler.push(sample, queue)
		const pieces = new Float32Array(queue.length)
		queue.pull(pieces)
		expect(Array.from(pieces)).toEqual(Array.from(whole))
	})

	it("turns silence into silence, exactly", () => {
		const output = resampled(new Float32Array(441), 44_100, 48_000)
		expect(output.every((sample) => sample === 0)).toBe(true)
	})
})

describe("the lead-in", () => {
	it("is a frame less what a block and a frame share, at the model's rate", () => {
		// 128 and 480 share 32: 448 samples, 9.3 ms.
		expect(leadIn(MODEL_RATE, 128)).toBe(448)
		// Blocks that are whole frames need none.
		expect(leadIn(MODEL_RATE, 480)).toBe(0)
		expect(leadIn(MODEL_RATE, 960)).toBe(0)
		expect(leadIn(MODEL_RATE, 256)).toBe(448)
	})

	it("is a frame and what the resamplers read ahead, at another rate", () => {
		// 441 samples are a frame at 44.1 kHz; two each way and a spare for the rounding.
		expect(leadIn(44_100, 128)).toBe(441 + 2 + 2 + 2)
	})
})

describe("the frame pipeline at the model's rate", () => {
	it("hands the model whole frames of the mic's sound, each sample once and in order", () => {
		const model = untouched()
		const pipeline = new FramePipeline(MODEL_RATE, model.clean)
		const input = sine(BLOCK * 300, 300, MODEL_RATE)
		through(pipeline, input)
		expect(model.seen.length % FRAME_SIZE).toBe(0)
		expect(model.seen.length).toBe(Math.floor(input.length / FRAME_SIZE) * FRAME_SIZE)
		expect(pipeline.frames).toBe(model.seen.length / FRAME_SIZE)
		expect(model.seen).toEqual(Array.from(input.subarray(0, model.seen.length)))
	})

	it("gives the sound back exactly, the lead-in late, and never runs short", () => {
		const pipeline = new FramePipeline(MODEL_RATE, untouched().clean)
		const input = sine(BLOCK * 400, 300, MODEL_RATE)
		const output = through(pipeline, input)
		expect(pipeline.lead).toBe(448)
		expect(pipeline.underruns).toBe(0)
		expect(Array.from(output.subarray(0, 448)).every((sample) => sample === 0)).toBe(true)
		expect(Array.from(output.subarray(448))).toEqual(Array.from(input.subarray(0, input.length - 448)))
	})

	it("gives back what the model made of each frame", () => {
		// A model that halves the sound.
		const pipeline = new FramePipeline(MODEL_RATE, (frame) => {
			for (let index = 0; index < frame.length; index++) frame[index] = (frame[index] ?? 0) / 2
		})
		const input = sine(BLOCK * 200, 300, MODEL_RATE)
		const output = through(pipeline, input)
		expect(rms(output, 4800)).toBeCloseTo(rms(input, 4800) / 2, 3)
	})

	it.each([128, 256, 480, 512, 1024])("never runs short with blocks of %i samples", (block) => {
		const pipeline = new FramePipeline(MODEL_RATE, untouched().clean)
		const input = sine(block * 500, 300, MODEL_RATE)
		const output = through(pipeline, input, block)
		expect(pipeline.underruns).toBe(0)
		expect(pipeline.lead).toBe(leadIn(MODEL_RATE, block))
		expect(Array.from(output.subarray(pipeline.lead, pipeline.lead + 2000))).toEqual(
			Array.from(input.subarray(0, 2000)),
		)
	})

	it("says how late the sound is: the lead-in and the model's own frame", () => {
		const pipeline = new FramePipeline(MODEL_RATE, untouched().clean)
		through(pipeline, new Float32Array(BLOCK))
		// 448 samples of lead-in and the model's 480: 19.3 ms.
		expect(pipeline.delay).toBeCloseTo((448 + MODEL_DELAY) / MODEL_RATE, 9)
		expect(pipeline.delay * 1000).toBeCloseTo(19.33, 2)
	})

	it("takes a block with nothing connected as silence", () => {
		const pipeline = new FramePipeline(MODEL_RATE, untouched().clean)
		const out = new Float32Array(BLOCK).fill(1)
		pipeline.process(undefined, out)
		expect(out.every((sample) => sample === 0)).toBe(true)
	})
})

describe("the frame pipeline at another rate", () => {
	it.each([8000, 16_000, 22_050, 24_000, 32_000, 44_100, 88_200, 96_000, 192_000])(
		"never runs short at %i Hz, and keeps the sound, as late as it says",
		(rate) => {
			const model = untouched()
			const pipeline = new FramePipeline(rate, model.clean)
			// A tone well inside every rate's range.
			const input = sine(BLOCK * Math.ceil((rate * 2) / BLOCK), 300, rate)
			const output = through(pipeline, input)
			expect(pipeline.underruns).toBe(0)
			// The model heard it at its own rate.
			expect(Math.abs(model.seen.length - (input.length * MODEL_RATE) / rate)).toBeLessThan(
				FRAME_SIZE + 4,
			)
			expect(rms(model.seen, 4800)).toBeCloseTo(rms(input, rate / 10), 2)
			// As loud as it went in.
			expect(rms(output, rate / 2)).toBeCloseTo(rms(input, rate / 2), 2)
			// And as late as the pipeline says, less the delay of a model this one does not have.
			const expected = (pipeline.delay - MODEL_DELAY / MODEL_RATE) * rate
			const click = burst(BLOCK * Math.ceil(rate / BLOCK), rate)
			const lag = lagOf(click, through(new FramePipeline(rate, untouched().clean), click), 2000)
			expect(Math.abs(lag - expected)).toBeLessThanOrEqual(1)
		},
		// Its work grows with the rate (192 kHz is a quarter of a second here, over 5 s on a busy CI
		// runner running every suite at once): time for the slowest machine, not a fast one.
		30_000,
	)

	it("runs the model once per 10 ms, whatever the rate", () => {
		const pipeline = new FramePipeline(44_100, untouched().clean)
		// Ten seconds of a quiet tone.
		through(pipeline, sine(BLOCK * Math.ceil(441_000 / BLOCK), 300, 44_100))
		expect(Math.abs(pipeline.frames - 1000)).toBeLessThanOrEqual(1)
	})
})

describe("a muted mic", () => {
	it("is not run through the model once the last sound has passed, and is again when sound returns", () => {
		const pipeline = new FramePipeline(MODEL_RATE, untouched().clean)
		through(pipeline, sine(FRAME_SIZE * 8 * 4, 300, MODEL_RATE), FRAME_SIZE)
		const spoken = pipeline.frames
		expect(spoken).toBe(32)
		// Muted: pure silence. The model hears the first two frames of it (its own tail), then none.
		const muted = through(pipeline, new Float32Array(FRAME_SIZE * 100), FRAME_SIZE)
		expect(pipeline.frames).toBe(spoken + 2)
		expect(muted.subarray(FRAME_SIZE).every((sample) => sample === 0)).toBe(true)
		// Unmuted.
		through(pipeline, sine(FRAME_SIZE * 10, 300, MODEL_RATE), FRAME_SIZE)
		expect(pipeline.frames).toBe(spoken + 2 + 10)
		expect(pipeline.underruns).toBe(0)
	})

	it("stays silent through the resamplers too", () => {
		const pipeline = new FramePipeline(44_100, untouched().clean)
		through(pipeline, sine(BLOCK * 100, 300, 44_100))
		const before = pipeline.frames
		const muted = through(pipeline, new Float32Array(BLOCK * 400))
		// The resampler's last four samples and the model's tail, then nothing.
		expect(pipeline.frames - before).toBeLessThanOrEqual(4)
		expect(muted.subarray(BLOCK * 20).every((sample) => sample === 0)).toBe(true)
	})
})
