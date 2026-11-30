/**
 * What stands between an audio thread's blocks and a noise model's frames. The browser hands the mic
 * over in small blocks (128 samples) at the audio context's rate; the model (RNNoise) takes 480
 * samples at 48 kHz, no more and no fewer. So the blocks are queued into frames, the frames cleaned,
 * and the cleaned sound queued back into blocks; where the context does not run at 48 kHz, the sound
 * is resampled on the way in and out.
 *
 * Plain arithmetic with no imports, because it runs twice: on the audio thread
 * (`denoise.worklet.ts`), and in tests. Nothing is allocated once it runs: an audio thread that
 * waits on a collection drops sound.
 */

/** The rate the model hears. */
export const MODEL_RATE = 48_000
/** The samples in one of the model's frames: 10 ms. */
export const FRAME_SIZE = 480
/** The model's own delay, in samples: it overlaps its windows, so a frame comes out one frame late. */
export const MODEL_DELAY = 1 * FRAME_SIZE

/** A queue of samples on a fixed buffer. One that is full loses its oldest sound, not its newest. */
export class SampleQueue {
	private readonly samples: Float32Array
	private head = 0
	private held = 0

	constructor(capacity: number) {
		this.samples = new Float32Array(Math.max(1, Math.ceil(capacity)))
	}

	get length(): number {
		return this.held
	}

	push(sample: number): void {
		const capacity = this.samples.length
		this.samples[(this.head + this.held) % capacity] = sample
		if (this.held < capacity) this.held += 1
		else this.head = (this.head + 1) % capacity
	}

	/** Fills `into` from the front when it holds that much; false, and nothing is taken, when not. */
	pull(into: Float32Array): boolean {
		if (this.held < into.length) return false
		const capacity = this.samples.length
		for (let index = 0; index < into.length; index++)
			into[index] = this.samples[(this.head + index) % capacity] ?? 0
		this.head = (this.head + into.length) % capacity
		this.held -= into.length
		return true
	}
}

/**
 * The curve through four samples a step apart, read `at` (0 to 1) of the way from `b` to `c`: a
 * Catmull-Rom spline. It passes through the samples themselves, so sound at the same rate would come
 * out as it went in, and it bends where a straight line between two samples would dull the highs.
 */
export const interpolate = (a: number, b: number, c: number, d: number, at: number): number => {
	const slope = (c - a) / 2
	const curve = a - 2.5 * b + 2 * c - d / 2
	const twist = (d - a) / 2 + 1.5 * (b - c)
	return ((twist * at + curve) * at + slope) * at + b
}

/** How late a resampler's sound comes out, in samples of its input: it reads two ahead. */
export const RESAMPLER_DELAY = 2

/**
 * Sound at one rate, a sample at a time, into a queue at another. It keeps the last four samples
 * and reads the curve through them, so it carries on across blocks without a seam.
 */
export class Resampler {
	/** How far the input moves for one sample of output. */
	private readonly step: number
	/** Where the next sample of output falls, between the second and third sample held. */
	private position = 0
	private a = 0
	private b = 0
	private c = 0
	private d = 0

	constructor(from: number, to: number) {
		this.step = from / to
	}

	push(sample: number, into: SampleQueue): void {
		this.a = this.b
		this.b = this.c
		this.c = this.d
		this.d = sample
		while (this.position < 1) {
			into.push(interpolate(this.a, this.b, this.c, this.d, this.position))
			this.position += this.step
		}
		this.position -= 1
	}
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))

/**
 * The silence a pipeline starts with, in samples at the context's `rate`, so that every block of
 * `block` samples asked of it is there. Frames come out whole, a frame after their first sample went
 * in, so the queue runs short by up to a frame less whatever blocks and frames share. With
 * resampling a frame is no longer a whole number of blocks' worth, so it is a whole frame, and what
 * the two resamplers read ahead.
 */
export const leadIn = (rate: number, block: number): number =>
	rate === MODEL_RATE
		? FRAME_SIZE - gcd(block, FRAME_SIZE)
		: Math.ceil((FRAME_SIZE * rate) / MODEL_RATE) +
			RESAMPLER_DELAY +
			Math.ceil((RESAMPLER_DELAY * rate) / MODEL_RATE) +
			2

/** A frame of pure silence: a muted mic, never a quiet room. */
const isSilent = (frame: Float32Array): boolean => {
	for (let index = 0; index < frame.length; index++) if (frame[index] !== 0) return false
	return true
}

/** After this many silent frames the model has nothing of the last sound left to say. */
const SILENT_TAIL = 2

/**
 * A mic's blocks through a model: `process` takes a block at the context's rate and gives the block
 * that is ready, which is the sound from `delay` samples ago, cleaned. `clean` is the model: it
 * rewrites one frame (`FRAME_SIZE` samples at `MODEL_RATE`, -1 to 1) in place.
 *
 * While the mic is muted its blocks are pure silence, and the model is not run on them: silence in
 * is silence out, and a muted call costs nothing.
 */
export class FramePipeline {
	private readonly frame = new Float32Array(FRAME_SIZE)
	private readonly into: Resampler | null
	private readonly back: Resampler | null
	/** At the model's rate, waiting to fill a frame. */
	private waiting: SampleQueue | null = null
	/** At the context's rate, cleaned, waiting to be asked for. */
	private ready: SampleQueue | null = null
	private silentFrames = 0
	/** The frames the model was run on. */
	frames = 0
	/** The blocks that had to be silence because the cleaned sound was not there yet: none, by `leadIn`. */
	underruns = 0
	/** The silence it started with, in samples at the context's rate; 0 until the first block. */
	lead = 0

	private readonly rate: number
	private readonly clean: (frame: Float32Array) => void

	constructor(rate: number, clean: (frame: Float32Array) => void) {
		this.rate = rate
		this.clean = clean
		const resamples = rate !== MODEL_RATE
		this.into = resamples ? new Resampler(rate, MODEL_RATE) : null
		this.back = resamples ? new Resampler(MODEL_RATE, rate) : null
	}

	/** How late the sound comes out, in seconds: the lead-in, the model's own delay, the resamplers'. */
	get delay(): number {
		const resampling = this.into === null ? 0 : RESAMPLER_DELAY / this.rate + RESAMPLER_DELAY / MODEL_RATE
		return this.lead / this.rate + MODEL_DELAY / MODEL_RATE + resampling
	}

	/** The queues, sized for the blocks this context hands over (known with the first one). */
	private start(block: number): { waiting: SampleQueue; ready: SampleQueue } {
		const perBlock = Math.ceil((block * MODEL_RATE) / this.rate) + 2
		const perFrame = Math.ceil((FRAME_SIZE * this.rate) / MODEL_RATE) + 2
		const waiting = new SampleQueue(FRAME_SIZE + perBlock)
		this.lead = leadIn(this.rate, block)
		// Room for the lead-in, the block being asked for, and every frame one block can complete.
		const ready = new SampleQueue(this.lead + block + perFrame * (Math.ceil(perBlock / FRAME_SIZE) + 1))
		for (let index = 0; index < this.lead; index++) ready.push(0)
		this.waiting = waiting
		this.ready = ready
		return { waiting, ready }
	}

	/** `input` (absent while nothing is connected: silence) in, the block that is ready out. */
	process(input: Float32Array | undefined, output: Float32Array): void {
		const { waiting, ready } =
			this.waiting === null || this.ready === null
				? this.start(output.length)
				: { waiting: this.waiting, ready: this.ready }
		for (let index = 0; index < output.length; index++) {
			const sample = input?.[index] ?? 0
			if (this.into === null) waiting.push(sample)
			else this.into.push(sample, waiting)
		}
		while (waiting.pull(this.frame)) {
			this.silentFrames = isSilent(this.frame) ? this.silentFrames + 1 : 0
			if (this.silentFrames <= SILENT_TAIL) {
				this.clean(this.frame)
				this.frames += 1
			}
			for (let index = 0; index < FRAME_SIZE; index++) {
				const sample = this.frame[index] ?? 0
				if (this.back === null) ready.push(sample)
				else this.back.push(sample, ready)
			}
		}
		if (ready.pull(output)) return
		// Not there yet: this block is silence, and the queue is a block further ahead from now on.
		output.fill(0)
		this.underruns += 1
	}
}
