/**
 * Hazel's noise suppression as an audio worklet: the mic's blocks through RNNoise (`rnnoise.ts`), by
 * way of the frames it wants (`denoise.ts`). On the audio thread, because that is where a mic's
 * sound can be rewritten as it passes, and because a call's tab is usually hidden: a hidden tab's
 * main thread runs once a second.
 *
 * The model arrives as bytes with the node (`noise-filter.ts` fetched them): an audio thread cannot
 * fetch. It is compiled here, once, before the node carries any sound.
 */
import { FramePipeline } from "./denoise"
import { type Rnnoise, startRnnoise } from "./rnnoise"

// The worklet's own globals, which the DOM's types do not declare.
declare const sampleRate: number
declare class AudioWorkletProcessor {
	readonly port: MessagePort
	constructor(options?: { readonly processorOptions?: unknown })
}
declare const registerProcessor: (name: string, processor: new (options?: never) => object) => void

/** What the page asks of a running node, and what the node tells the page (`noise-filter.ts`). */
export type DenoiseRequest = "stats" | "stop"
export type DenoiseReply =
	/** The model is compiled and running. */
	| { readonly type: "ready" }
	| {
			readonly type: "stats"
			/** The frames (10 ms each) the model was run on. */
			readonly frames: number
			/** The time the model took for them, in milliseconds, on this thread's clock. */
			readonly busyMs: number
			/** The blocks that went out as silence because the cleaned sound was late: none, by design. */
			readonly underruns: number
			/** How late the sound comes out, in seconds. */
			readonly delay: number
	  }
	/** It stopped, and gave the model's memory back. */
	| { readonly type: "stopped" }

/**
 * This thread's clock, in milliseconds. A worklet has no `performance` in most browsers, and a
 * clock that only ticks whole milliseconds still adds up right over many frames: a frame is counted
 * as a millisecond as often as a tick falls inside it.
 */
const now: () => number = typeof performance === "undefined" ? () => Date.now() : () => performance.now()

class Denoise extends AudioWorkletProcessor {
	private model: Rnnoise | null
	private readonly pipeline: FramePipeline
	private busyMs = 0

	constructor(options?: { readonly processorOptions?: unknown }) {
		super(options)
		// SAFETY: `noise-filter.ts` makes this node, and gives it the model's bytes as `wasm`.
		const { wasm } = options?.processorOptions as { readonly wasm: ArrayBuffer }
		// A model that will not start throws here: the page hears it as the node's `processorerror`.
		const model = startRnnoise(new WebAssembly.Module(wasm))
		this.model = model
		this.pipeline = new FramePipeline(sampleRate, (frame) => {
			const started = now()
			model.process(frame)
			this.busyMs += now() - started
		})
		this.port.onmessage = (event: MessageEvent<DenoiseRequest>) => {
			if (event.data === "stats") this.tell(this.stats())
			else this.stop()
		}
		this.tell({ type: "ready" })
	}

	private tell(reply: DenoiseReply): void {
		this.port.postMessage(reply)
	}

	private stats(): DenoiseReply {
		const { frames, underruns, delay } = this.pipeline
		return { type: "stats", frames, busyMs: this.busyMs, underruns, delay }
	}

	private stop(): void {
		if (this.model === null) return
		this.model.destroy()
		this.model = null
		this.tell({ type: "stopped" })
	}

	process(inputs: ReadonlyArray<ReadonlyArray<Float32Array>>, outputs: Array<Array<Float32Array>>) {
		// Stopped: the browser may let go of the node.
		if (this.model === null) return false
		const [first, ...others] = outputs[0] ?? []
		if (first === undefined) return true
		// One channel: the node mixes the mic down to it (`noise-filter.ts`).
		this.pipeline.process(inputs[0]?.[0], first)
		for (const channel of others) channel.set(first)
		return true
	}
}

// The name `noise-filter.ts` makes its node by.
registerProcessor("hazel-denoise", Denoise)
