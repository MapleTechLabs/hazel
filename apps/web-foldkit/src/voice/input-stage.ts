/**
 * What stands between the microphone and the call: Krisp, when it is on, then the gate (`gate.ts`).
 * One LiveKit track processor, because a track has room for one, and because the order matters: the
 * gate listens to the cleaned sound, so a fan Krisp removes does not hold the mic open.
 *
 *     mic ──▶ [Krisp] ──▶ gate ──▶ the call
 *
 * The gate stays in the path while Krisp is put in or taken out behind it, so a push-to-talk mic is
 * never open while the noise filter changes. Krisp's own processor is run from here as LiveKit would
 * run it (`init`, `onPublish`, `restart`, `destroy`).
 *
 * Imported with the first call that needs it, like the SDK.
 */
import type { AudioProcessorOptions, Room, Track, TrackProcessor } from "livekit-client"
import type { GateConfig } from "./gate"
// Built as its own small file: a worklet is loaded by URL, on the audio thread.
import gateUrl from "./gate.worklet.ts?worker&url"

/** The name `gate.worklet.ts` registers. Not imported from it: that file only runs in a worklet. */
const GATE_PROCESSOR = "hazel-gate"

/** What LiveKit listens for on a processed track to know Krisp is running (`LocalAudioTrack`). */
const KRISP_EVENTS = ["enable-lk-krisp-noise-filter", "disable-lk-krisp-noise-filter"] as const

/** The contexts that have the gate's worklet: a module is added to a context once. */
const withGate = new WeakMap<BaseAudioContext, Promise<void>>()

const addGate = (context: BaseAudioContext): Promise<void> => {
	const known = withGate.get(context)
	if (known !== undefined) return known
	const added = context.audioWorklet.addModule(gateUrl)
	withGate.set(context, added)
	// A failed load is tried again by the next stage.
	added.catch(() => withGate.delete(context))
	return added
}

/**
 * What the stage asks of a noise filter: Krisp's processor (`KrispNoiseFilter()`), as far as it is
 * run from here. `setEnabled` answers false when LiveKit Cloud refuses it, and nothing when it was
 * already as asked, so `isEnabled` is what says it runs.
 */
export interface NoiseFilter {
	readonly processedTrack?: MediaStreamTrack | undefined
	readonly init: (options: AudioProcessorOptions) => Promise<void>
	readonly restart: (options: AudioProcessorOptions) => Promise<void>
	readonly onPublish: (room: Room) => Promise<void>
	readonly setEnabled: (enabled: boolean) => Promise<boolean | undefined>
	readonly isEnabled: () => boolean
	readonly destroy: () => Promise<void>
}

interface Graph {
	readonly context: AudioContext
	readonly gate: AudioWorkletNode
	readonly output: MediaStreamAudioDestinationNode
	/** What feeds the gate now: Krisp's cleaned track, or the mic's own. */
	source: MediaStreamAudioSourceNode | null
}

interface Krisp {
	readonly processor: NoiseFilter
	readonly voices: boolean
	/** Takes the forwarding listeners off its track. */
	unlisten: () => void
}

export class InputStage implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> {
	readonly name = "hazel-input"
	processedTrack?: MediaStreamTrack

	private config: GateConfig
	private options: AudioProcessorOptions | null = null
	private graph: Graph | null = null
	private krisp: Krisp | null = null
	private room: Room | null = null
	/** Counts `setNoise` calls: one that a later call overtook gives up instead of plugging in. */
	private turns = 0

	/**
	 * `onNoiseLost` hears that Krisp stopped cleaning the mic on its own (it would not follow the
	 * mic onto another device): the mic's own sound feeds the gate from then on.
	 */
	constructor(
		config: GateConfig,
		private readonly onNoiseLost: () => void = () => undefined,
	) {
		this.config = config
	}

	/** Krisp as it cleans the mic now, by its model; null while it does not. */
	get noise(): "krisp" | "krispVoices" | null {
		if (this.krisp === null || !this.krisp.processor.isEnabled()) return null
		return this.krisp.voices ? "krispVoices" : "krisp"
	}

	init = async (options: AudioProcessorOptions): Promise<void> => {
		this.options = options
		const context = options.audioContext
		await addGate(context)
		const gate = new AudioWorkletNode(context, GATE_PROCESSOR, { processorOptions: this.config })
		const output = context.createMediaStreamDestination()
		gate.connect(output)
		this.graph = { context, gate, output, source: null }
		this.feed(options.track)
		this.processedTrack = output.stream.getAudioTracks()[0]
	}

	/**
	 * The mic's track changed (another device, or it was reopened): the same path, from the new one.
	 * It never fails for Krisp's sake: LiveKit has already let go of the old track, so a failure here
	 * would leave the call with a dead mic. Krisp that will not follow is dropped, and the owner told.
	 */
	restart = async (options: AudioProcessorOptions): Promise<void> => {
		const krisp = this.krisp
		// A stage's nodes belong to their context: on another one it is built again, without Krisp,
		// which does not move between contexts either.
		if (this.graph !== null && options.audioContext !== this.graph.context) {
			await this.destroy()
			await this.init(options)
			if (krisp !== null) this.onNoiseLost()
			return
		}
		this.options = options
		if (krisp === null) return this.feed(options.track)
		const cleaned = await krisp.processor.restart(options).then(
			() => krisp.processor.processedTrack,
			() => undefined,
		)
		if (cleaned !== undefined) return this.feed(cleaned)
		this.feed(options.track)
		this.krisp = null
		krisp.unlisten()
		await krisp.processor.destroy().catch(() => undefined)
		this.onNoiseLost()
	}

	onPublish = async (room: Room): Promise<void> => {
		this.room = room
		await this.krisp?.processor.onPublish(room)
	}

	destroy = async (): Promise<void> => {
		const { graph, krisp } = this
		this.graph = null
		this.krisp = null
		this.processedTrack = undefined
		krisp?.unlisten()
		graph?.source?.disconnect()
		graph?.gate.disconnect()
		for (const track of graph?.output.stream.getTracks() ?? []) track.stop()
		await krisp?.processor.destroy().catch(() => undefined)
	}

	/** The gate's setting, at once: it is one message to the audio thread. */
	setGate(config: GateConfig): void {
		this.config = config
		this.graph?.gate.port.postMessage(config)
	}

	/**
	 * Puts Krisp before the gate, or takes it out (`null`). Rejects when Krisp will not load or the
	 * project may not use it; the mic's own track then feeds the gate, as before.
	 */
	async setNoise(next: { readonly make: () => NoiseFilter; readonly voices: boolean } | null) {
		const { options, graph } = this
		if (options === null || graph === null) throw new Error("The mic's input stage is not running.")
		const turn = ++this.turns
		const before = this.krisp
		if (before !== null) {
			// The mic's own track first, so the gate is never fed by a filter that is going away.
			this.feed(options.track)
			this.krisp = null
			before.unlisten()
			await before.processor.destroy().catch(() => undefined)
		}
		if (next === null) return
		const processor = next.make()
		try {
			await processor.init(options)
			if (this.room !== null) await processor.onPublish(this.room)
			// `false` is LiveKit Cloud refusing it; an earlier answer leaves it as it is.
			await processor.setEnabled(true)
			if (!processor.isEnabled()) throw new Error("Krisp is not enabled for this call.")
			const cleaned = processor.processedTrack
			if (cleaned === undefined) throw new Error("Krisp gave no track.")
			// Given up on meanwhile (it took too long, or another choice was made), or the stage was
			// torn down (the call was left): this filter is not the one to plug in.
			if (turn !== this.turns || this.graph !== graph) throw new Error("The noise filter was replaced.")
			this.krisp = { processor, voices: next.voices, unlisten: this.forward(cleaned) }
			this.feed(cleaned)
		} catch (cause) {
			await processor.destroy().catch(() => undefined)
			throw cause
		}
	}

	/** Connects `track` to the gate in place of what fed it. */
	private feed(track: MediaStreamTrack): void {
		const graph = this.graph
		if (graph === null) return
		const source = graph.context.createMediaStreamSource(new MediaStream([track]))
		source.connect(graph.gate)
		graph.source?.disconnect()
		graph.source = source
	}

	/**
	 * Krisp says it runs on its own track, and LiveKit listens on the processor's: this one. Said
	 * again here, the track's `enhancedNoiseCancellation` and what the room is told stay true.
	 */
	private forward(from: MediaStreamTrack): () => void {
		const repeat = (event: Event) => this.processedTrack?.dispatchEvent(new Event(event.type))
		for (const name of KRISP_EVENTS) from.addEventListener(name, repeat)
		// Enabled before these listeners were on: say so now.
		this.processedTrack?.dispatchEvent(new Event(KRISP_EVENTS[0]))
		return () => {
			for (const name of KRISP_EVENTS) from.removeEventListener(name, repeat)
			this.processedTrack?.dispatchEvent(new Event(KRISP_EVENTS[1]))
		}
	}
}
