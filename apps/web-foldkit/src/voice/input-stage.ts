/**
 * What stands between the microphone and the call: a noise filter, when one is on, then the gate
 * (`gate.ts`). One LiveKit track processor, because a track has room for one, and because the order
 * matters: the gate listens to the cleaned sound, so a fan the filter removes does not hold the mic
 * open.
 *
 *     mic ──▶ [noise filter] ──▶ gate ──▶ the call
 *
 * The filter is Hazel's own (`noise-filter.ts`, in this browser) or Krisp's (LiveKit Cloud's). The
 * gate stays in the path while one is put in or taken out behind it, so a push-to-talk mic is never
 * open while the noise filter changes; and a running filter stays until the one replacing it is
 * ready, so the mic is not sent uncleaned in between. A filter is itself a track processor, and is run from here
 * as LiveKit would run it (`init`, `onPublish`, `restart`, `destroy`).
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

/** The filters the stage runs, by what the settings call them (`NoiseMode`). */
export type NoiseFilterKind = "hazel" | "krisp" | "krispVoices"

/**
 * What the stage asks of a noise filter: a track processor (`HazelNoiseFilter`, or Krisp's
 * `KrispNoiseFilter()`), as far as it is run from here. Krisp is also switched on: its `setEnabled`
 * answers false when LiveKit Cloud refuses it, and nothing when it was already as asked, so
 * `isEnabled` is what says it runs. A filter without the switch runs once it is started.
 */
export interface NoiseFilter {
	readonly processedTrack?: MediaStreamTrack | undefined
	readonly init: (options: AudioProcessorOptions) => Promise<void>
	readonly restart: (options: AudioProcessorOptions) => Promise<void>
	readonly onPublish: (room: Room) => Promise<void>
	readonly setEnabled?: (enabled: boolean) => Promise<boolean | undefined>
	readonly isEnabled?: () => boolean
	readonly destroy: () => Promise<void>
}

/**
 * A filter to put before the gate. `make` is given what to call when the filter stops on its own
 * (its model crashed): its track is silent from then on.
 */
export interface NoiseFilterSpec {
	readonly kind: NoiseFilterKind
	readonly make: (onCrash: () => void) => NoiseFilter
}

interface Graph {
	readonly context: AudioContext
	readonly gate: AudioWorkletNode
	readonly output: MediaStreamAudioDestinationNode
	/** What feeds the gate now: the filter's cleaned track, or the mic's own. */
	source: MediaStreamAudioSourceNode | null
}

interface Filter {
	readonly spec: NoiseFilterSpec
	readonly processor: NoiseFilter
	/** Takes the forwarding listeners off its track. */
	unlisten: () => void
}

const isRunning = (filter: Filter) => filter.processor.isEnabled?.() !== false

const isKrisp = (kind: NoiseFilterKind) => kind !== "hazel"

export class InputStage implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> {
	readonly name = "hazel-input"
	processedTrack?: MediaStreamTrack

	private config: GateConfig
	private options: AudioProcessorOptions | null = null
	private graph: Graph | null = null
	private filter: Filter | null = null
	private room: Room | null = null
	/** Counts `setNoise` calls: one that a later call overtook gives up instead of plugging in. */
	private turns = 0
	private readonly onNoiseLost: (kind: NoiseFilterKind) => void

	/**
	 * `onNoiseLost` hears that the filter stopped cleaning the mic on its own, by no choice of the
	 * caller's: it crashed, would not follow the mic onto another device, or could not be moved to
	 * another audio context. The mic's own sound feeds the gate from then on; whoever turned the
	 * browser's noise suppression off for the filter turns it back on.
	 */
	constructor(config: GateConfig, onNoiseLost: (kind: NoiseFilterKind) => void = () => undefined) {
		this.config = config
		this.onNoiseLost = onNoiseLost
	}

	/** The filter that cleans the mic now; null while none does. */
	get noise(): NoiseFilterKind | null {
		return this.filter === null || !isRunning(this.filter) ? null : this.filter.spec.kind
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
	 * It never fails for the filter's sake: LiveKit has already let go of the old track, so a failure
	 * here would leave the call with a dead mic. A filter that will not follow is dropped, and the
	 * owner told.
	 */
	restart = async (options: AudioProcessorOptions): Promise<void> => {
		const filter = this.filter
		// A stage's nodes belong to their context: on another one it is built again. Hazel's filter is
		// built again with it; Krisp does not move between contexts, and is lost.
		if (this.graph !== null && options.audioContext !== this.graph.context) {
			await this.destroy()
			await this.init(options)
			if (filter === null) return
			const moved =
				!isKrisp(filter.spec.kind) &&
				(await this.setNoise(filter.spec).then(
					() => true,
					() => false,
				))
			if (!moved) this.onNoiseLost(filter.spec.kind)
			return
		}
		this.options = options
		if (filter === null) return this.feed(options.track)
		const cleaned = await filter.processor.restart(options).then(
			() => filter.processor.processedTrack,
			() => undefined,
		)
		if (cleaned !== undefined) return this.feed(cleaned)
		await this.lose(filter.processor)
	}

	onPublish = async (room: Room): Promise<void> => {
		this.room = room
		await this.filter?.processor.onPublish(room)
	}

	destroy = async (): Promise<void> => {
		const { graph, filter } = this
		this.graph = null
		this.filter = null
		this.processedTrack = undefined
		filter?.unlisten()
		graph?.source?.disconnect()
		graph?.gate.disconnect()
		for (const track of graph?.output.stream.getTracks() ?? []) track.stop()
		await filter?.processor.destroy().catch(() => undefined)
	}

	/** The gate's setting, at once: it is one message to the audio thread. */
	setGate(config: GateConfig): void {
		this.config = config
		this.graph?.gate.port.postMessage(config)
	}

	/**
	 * Puts a noise filter before the gate, or takes the one there out (`null`). Rejects when the
	 * filter will not load or start (or, for Krisp, the project may not use it).
	 *
	 * The filter that was running stays in the path until the next one is ready, so the mic is never
	 * sent uncleaned while a model loads; if the next one will not start, it stays. Except from one
	 * of Krisp's models to its other: Krisp is not started twice on one mic, so the running one is
	 * stopped first, and the mic's own track feeds the gate meanwhile.
	 */
	async setNoise(next: NoiseFilterSpec | null): Promise<void> {
		const { graph } = this
		if (this.options === null || graph === null) throw new Error("The mic's input stage is not running.")
		const turn = ++this.turns
		const running = this.filter
		const stays = next !== null && running !== null && !(isKrisp(running.spec.kind) && isKrisp(next.kind))
		if (!stays) await this.unplug()
		if (next === null) return
		const processor = next.make(() => void this.lose(processor))
		try {
			const options = this.options
			await processor.init(options)
			// The mic's track changed while it started (another device): it follows.
			if (this.options !== null && this.options !== options) await processor.restart(this.options)
			if (this.room !== null) await processor.onPublish(this.room)
			// `false` is LiveKit Cloud refusing it; an earlier answer leaves it as it is.
			await processor.setEnabled?.(true)
			if (processor.isEnabled?.() === false)
				throw new Error("The noise filter is not enabled for this call.")
			const cleaned = processor.processedTrack
			if (cleaned === undefined) throw new Error("The noise filter gave no track.")
			// Given up on meanwhile (it took too long, or another choice was made), or the stage was
			// torn down (the call was left): this filter is not the one to plug in.
			if (turn !== this.turns || this.graph !== graph) throw new Error("The noise filter was replaced.")
			const before = this.filter
			this.filter = {
				spec: next,
				processor,
				unlisten: isKrisp(next.kind) ? this.forward(cleaned) : () => undefined,
			}
			this.feed(cleaned)
			// The one it replaces, now that the gate no longer hears it.
			before?.unlisten()
			await before?.processor.destroy().catch(() => undefined)
		} catch (cause) {
			await processor.destroy().catch(() => undefined)
			throw cause
		}
	}

	/** Takes the filter out of the path and tears it down; the mic's own track feeds the gate. */
	private async unplug(): Promise<void> {
		const before = this.filter
		if (before === null) return
		// The mic's own track first, so the gate is never fed by a filter that is going away.
		if (this.options !== null) this.feed(this.options.track)
		this.filter = null
		before.unlisten()
		await before.processor.destroy().catch(() => undefined)
	}

	/**
	 * `processor` stopped on its own, or would not follow the mic: out of the path at once (its track
	 * is silent, or still the old mic's), and the owner told.
	 */
	private async lose(processor: NoiseFilter): Promise<void> {
		const filter = this.filter
		if (filter === null || filter.processor !== processor) return
		await this.unplug()
		this.onNoiseLost(filter.spec.kind)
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
	 * again here, the track's `enhancedNoiseCancellation` and what the room is told stay true. Only
	 * Krisp's: Hazel's own filter is not LiveKit's to count.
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
