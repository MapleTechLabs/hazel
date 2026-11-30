/**
 * Hazel's own noise suppression, on the page's side: RNNoise in an audio worklet
 * (`denoise.worklet.ts`), run entirely in this browser. No server takes part, so it works on a
 * self-hosted LiveKit as on LiveKit Cloud, and nothing of the mic leaves the machine to be cleaned.
 *
 * Two shapes of it: a node for any audio graph (`openDenoiser`, which the settings' meter uses), and
 * a LiveKit track processor around that node (`HazelNoiseFilter`), which the mic's input stage puts
 * before its gate (`input-stage.ts`).
 *
 * Imported with the first call that wants it, like the SDK. The worklet and the model are files of
 * their own, fetched then: neither is part of the app's first download.
 */
import type { AudioProcessorOptions, Room, Track, TrackProcessor } from "livekit-client"
import plainUrl from "@sapphi-red/web-noise-suppressor/rnnoise.wasm?url"
import simdUrl from "@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url"
import type { DenoiseReply, DenoiseRequest } from "./denoise.worklet"
// Built as its own small file: a worklet is loaded by URL, on the audio thread.
import workletUrl from "./denoise.worklet.ts?worker&url"

/** The name `denoise.worklet.ts` registers. Not imported from it: that file only runs in a worklet. */
const DENOISE_PROCESSOR = "hazel-denoise"

/** How long the model may take to compile and start on the audio thread. */
const READY_TIMEOUT_MS = 5000
/** How long a running model may take to answer: it does within a block or two of sound. */
const ANSWER_TIMEOUT_MS = 500

/**
 * The smallest module that uses a 128-bit vector: a browser that takes it runs the model's faster
 * build (WebAssembly SIMD, which every current browser has; Safari since 16.4).
 */
const SIMD_PROBE = new Uint8Array([
	0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98,
	11,
])

/** The model's bytes, fetched once for the page. */
let fetched: Promise<ArrayBuffer> | null = null

const fetchModel = async (): Promise<ArrayBuffer> => {
	const response = await fetch(WebAssembly.validate(SIMD_PROBE) ? simdUrl : plainUrl)
	if (!response.ok) throw new Error(`The noise model did not load (${response.status}).`)
	return response.arrayBuffer()
}

/** RNNoise's bytes, as the app ships them: fetched on first use, then kept. */
const loadModel = (): Promise<ArrayBuffer> => {
	fetched ??= fetchModel()
	const loading = fetched
	// A failed load is tried again by the next call that wants it.
	loading.catch(() => {
		if (fetched === loading) fetched = null
	})
	return loading
}

/** The contexts that have the worklet: a module is added to a context once. */
const withDenoise = new WeakMap<BaseAudioContext, Promise<void>>()

const addDenoise = (context: BaseAudioContext): Promise<void> => {
	const known = withDenoise.get(context)
	if (known !== undefined) return known
	const added = context.audioWorklet.addModule(workletUrl)
	withDenoise.set(context, added)
	added.catch(() => withDenoise.delete(context))
	return added
}

/** What the model has cost so far (`DenoiseReply`'s `stats`). */
export interface DenoiseStats {
	readonly frames: number
	readonly busyMs: number
	readonly underruns: number
	readonly delay: number
}

/** The model as a node: sound in, the same sound out with the noise turned down. */
export interface Denoiser {
	readonly node: AudioWorkletNode
	/** What it has cost since it started; null when it does not answer (it stopped, or crashed). */
	readonly stats: () => Promise<DenoiseStats | null>
	/** Stops the model and frees it; resolves once the audio thread has. The node carries no more sound. */
	readonly close: () => Promise<void>
}

/** A reply of `type` from `node`, or null when none comes within `ms`. */
const replyOf = <Type extends DenoiseReply["type"]>(
	node: AudioWorkletNode,
	type: Type,
	ms: number,
): Promise<Extract<DenoiseReply, { readonly type: Type }> | null> =>
	new Promise((resolve) => {
		const done = (reply: Extract<DenoiseReply, { readonly type: Type }> | null) => {
			clearTimeout(timer)
			node.port.removeEventListener("message", hear)
			resolve(reply)
		}
		const hear = (event: MessageEvent<DenoiseReply>) => {
			const reply = event.data
			// SAFETY: a reply of this `type` is the union's member of that type.
			if (reply.type === type) done(reply as Extract<DenoiseReply, { readonly type: Type }>)
		}
		const timer = setTimeout(() => done(null), ms)
		node.port.addEventListener("message", hear)
		node.port.start()
	})

const ask = (node: AudioWorkletNode, request: DenoiseRequest) => node.port.postMessage(request)

/**
 * The model running in `context`. Rejects when the model or the worklet will not load, or the model
 * will not start. `onCrash` is called if it stops later on its own (an error on the audio thread):
 * its node then carries silence, so whoever has it in a path takes it out. `model` gives the
 * model's bytes (RNNoise's WebAssembly build, `rnnoise.ts`); the app's own by default.
 */
export const openDenoiser = async (
	context: BaseAudioContext,
	onCrash: () => void,
	model: () => Promise<ArrayBuffer> = loadModel,
): Promise<Denoiser> => {
	const [wasm] = await Promise.all([model(), addDenoise(context)])
	const node = new AudioWorkletNode(context, DENOISE_PROCESSOR, {
		numberOfInputs: 1,
		numberOfOutputs: 1,
		outputChannelCount: [1],
		// A voice is one channel: a mic that gives two is mixed down, and the model runs once.
		channelCount: 1,
		channelCountMode: "explicit",
		channelInterpretation: "speakers",
		processorOptions: { wasm },
	})
	/** The audio thread's side of it runs, and answers. */
	let alive = false
	let closed = false
	const close = async () => {
		if (closed) return
		closed = true
		node.onprocessorerror = null
		// One that never started, or crashed, has nothing left to stop.
		const stopped = alive ? replyOf(node, "stopped", ANSWER_TIMEOUT_MS) : null
		ask(node, "stop")
		node.disconnect()
		await stopped
		node.port.close()
	}
	alive = await new Promise<boolean>((resolve) => {
		node.onprocessorerror = () => resolve(false)
		void replyOf(node, "ready", READY_TIMEOUT_MS).then((reply) => resolve(reply !== null))
	})
	if (!alive) {
		await close()
		throw new Error("The noise model did not start.")
	}
	node.onprocessorerror = () => {
		alive = false
		void close()
		onCrash()
	}
	return {
		node,
		stats: async () => {
			if (closed) return null
			const reply = replyOf(node, "stats", ANSWER_TIMEOUT_MS)
			ask(node, "stats")
			return reply
		},
		close,
	}
}

interface Graph {
	readonly context: AudioContext
	readonly denoiser: Denoiser
	readonly output: MediaStreamAudioDestinationNode
	source: MediaStreamAudioSourceNode
}

/**
 * The model as a LiveKit track processor: `track.setProcessor(new HazelNoiseFilter())` cleans a mic
 * by itself, and the input stage runs it the same way before its gate (`NoiseFilter`). It builds
 * its nodes in the context it is handed and opens none of its own, so there is none to leak.
 */
export class HazelNoiseFilter implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> {
	readonly name = "hazel-noise"
	processedTrack?: MediaStreamTrack

	private graph: Graph | null = null
	/** Counts `init` and `destroy`: a start that a teardown overtook closes what it opened. */
	private turns = 0

	private readonly onCrash: () => void
	private readonly model: () => Promise<ArrayBuffer>

	/**
	 * `onCrash`: the model stopped on its own, and this filter's track is silent from now on.
	 * `model`: where its bytes come from.
	 */
	constructor(onCrash: () => void = () => undefined, model: () => Promise<ArrayBuffer> = loadModel) {
		this.onCrash = onCrash
		this.model = model
	}

	init = async (options: AudioProcessorOptions): Promise<void> => {
		const turn = ++this.turns
		const context = options.audioContext
		const denoiser = await openDenoiser(
			context,
			() => {
				if (this.graph?.denoiser === denoiser) this.onCrash()
			},
			this.model,
		)
		if (turn !== this.turns) {
			await denoiser.close()
			throw new Error("The noise filter was torn down while it started.")
		}
		const output = context.createMediaStreamDestination()
		denoiser.node.connect(output)
		const source = context.createMediaStreamSource(new MediaStream([options.track]))
		source.connect(denoiser.node)
		this.graph = { context, denoiser, output, source }
		this.processedTrack = output.stream.getAudioTracks()[0]
	}

	/** The mic's track changed (another device, or it was reopened): the same model, from the new one. */
	restart = async (options: AudioProcessorOptions): Promise<void> => {
		const graph = this.graph
		// Its nodes belong to their context: on another one it is built again.
		if (graph === null || options.audioContext !== graph.context) {
			await this.destroy()
			return this.init(options)
		}
		const source = graph.context.createMediaStreamSource(new MediaStream([options.track]))
		source.connect(graph.denoiser.node)
		graph.source.disconnect()
		graph.source = source
	}

	/** Nothing to tell the room: no server takes part. */
	onPublish = async (_room: Room): Promise<void> => undefined

	/** What the model has cost on this track; null while it is not running. */
	stats = async (): Promise<DenoiseStats | null> => (await this.graph?.denoiser.stats()) ?? null

	destroy = async (): Promise<void> => {
		this.turns += 1
		const graph = this.graph
		this.graph = null
		this.processedTrack = undefined
		if (graph === null) return
		graph.source.disconnect()
		for (const track of graph.output.stream.getTracks()) track.stop()
		await graph.denoiser.close()
	}
}
