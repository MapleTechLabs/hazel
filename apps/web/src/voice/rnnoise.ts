/**
 * RNNoise, the model behind Hazel's noise suppression: a small recurrent network (Xiph, BSD) that
 * takes 10 ms of 48 kHz sound and gives it back with the noise turned down. It is run from its
 * WebAssembly build (`@sapphi-red/web-noise-suppressor`'s `rnnoise.wasm`, built from
 * `shiguredo/rnnoise-wasm`), bound here by hand: the build's own loader fetches and decodes, which
 * an audio thread cannot do, and the module asks for three functions only.
 *
 * No imports, because it runs on the audio thread (`denoise.worklet.ts`) and in tests.
 */
import { FRAME_SIZE } from "./denoise"

/** RNNoise was trained on 16-bit sound: it takes samples from -32768 to 32767, not -1 to 1. */
const PCM_SCALE = 32_768

/** What the build exports, as far as it is called from here. */
interface RnnoiseExports {
	readonly memory: WebAssembly.Memory
	readonly emscripten_stack_init: () => void
	readonly __wasm_call_ctors: () => void
	readonly rnnoise_get_frame_size: () => number
	/** A state on the default model (`model`: 0). */
	readonly rnnoise_create: (model: number) => number
	readonly rnnoise_destroy: (state: number) => void
	/** Cleans the frame at `input` into `output` (they may be the same); how likely it held a voice. */
	readonly rnnoise_process_frame: (state: number, output: number, input: number) => number
	readonly malloc: (bytes: number) => number
	readonly free: (pointer: number) => void
}

const CALLED = [
	"emscripten_stack_init",
	"__wasm_call_ctors",
	"rnnoise_get_frame_size",
	"rnnoise_create",
	"rnnoise_destroy",
	"rnnoise_process_frame",
	"malloc",
	"free",
] as const

const isRnnoise = (exports: WebAssembly.Exports): exports is WebAssembly.Exports & RnnoiseExports =>
	exports.memory instanceof WebAssembly.Memory &&
	CALLED.every((name) => typeof exports[name] === "function")

export interface Rnnoise {
	/**
	 * Cleans `frame` in place: `FRAME_SIZE` samples at 48 kHz, -1 to 1. How likely it held a voice,
	 * 0 to 1.
	 */
	readonly process: (frame: Float32Array) => number
	/** Gives the model's memory back. It cleans nothing afterwards. */
	readonly destroy: () => void
}

/** One running model on `module` (a compiled `rnnoise.wasm`). Throws when it is not that build. */
export const startRnnoise = (module: WebAssembly.Module): Rnnoise => {
	let memory: WebAssembly.Memory | null = null
	const instance = new WebAssembly.Instance(module, {
		env: {
			emscripten_memcpy_big: (to: number, from: number, bytes: number) => {
				if (memory !== null) new Uint8Array(memory.buffer).copyWithin(to, from, from + bytes)
			},
			// The memory it starts with is all it gets: a state and one frame fit many times over.
			emscripten_resize_heap: () => 0,
			__assert_fail: () => {
				throw new Error("RNNoise failed an assertion.")
			},
		},
	})
	const exports = instance.exports
	if (!isRnnoise(exports)) throw new Error("Not the RNNoise build this was written for.")
	memory = exports.memory
	exports.emscripten_stack_init()
	exports.__wasm_call_ctors()
	if (exports.rnnoise_get_frame_size() !== FRAME_SIZE)
		throw new Error("RNNoise's frame is not 480 samples.")
	let state = exports.rnnoise_create(0)
	let pointer = exports.malloc(FRAME_SIZE * Float32Array.BYTES_PER_ELEMENT)
	if (state === 0 || pointer === 0) throw new Error("RNNoise could not start.")
	// The memory never grows (`emscripten_resize_heap`), so this view of it stays good.
	const heap = new Float32Array(exports.memory.buffer, pointer, FRAME_SIZE)
	return {
		process: (frame) => {
			if (state === 0) return 0
			for (let index = 0; index < FRAME_SIZE; index++) heap[index] = (frame[index] ?? 0) * PCM_SCALE
			const voice = exports.rnnoise_process_frame(state, pointer, pointer)
			for (let index = 0; index < FRAME_SIZE; index++) frame[index] = (heap[index] ?? 0) / PCM_SCALE
			return voice
		},
		destroy: () => {
			if (state === 0) return
			exports.rnnoise_destroy(state)
			exports.free(pointer)
			state = 0
			pointer = 0
		},
	}
}
