/**
 * The gate (`gate.ts`) as an audio worklet, in the mic's path after Krisp (`input-stage.ts`). On the
 * audio thread, because a gate decided on the main thread opens late: a hidden tab's timers run once
 * a second, and a call's tab is usually hidden. Its setting arrives as a message.
 */
import { closedGate, type GateConfig, type GateState, levelOf, stepGate } from "./gate"

// The worklet's own globals, which the DOM's types do not declare.
declare const sampleRate: number
declare const currentTime: number
declare class AudioWorkletProcessor {
	readonly port: MessagePort
	constructor(options?: { readonly processorOptions?: unknown })
}
declare const registerProcessor: (name: string, processor: new (options?: never) => object) => void

class Gate extends AudioWorkletProcessor {
	private config: GateConfig
	private state: GateState = closedGate

	constructor(options?: { readonly processorOptions?: unknown }) {
		super(options)
		// SAFETY: the stage that makes this node is the only sender, and sends a `GateConfig`.
		this.config = (options?.processorOptions as GateConfig | undefined) ?? { kind: "open" }
		this.port.onmessage = (event: MessageEvent<GateConfig>) => {
			// Another kind of gate starts closed: the last one's hold is not this one's.
			if (event.data.kind !== this.config.kind) this.state = { ...this.state, openUntil: 0 }
			this.config = event.data
		}
	}

	process(inputs: ReadonlyArray<ReadonlyArray<Float32Array>>, outputs: Array<Array<Float32Array>>) {
		const input = inputs[0]
		const first = input?.[0]
		// Nothing connected yet: the output stays silent.
		if (input === undefined || first === undefined) return true
		const before = this.state.gain
		const next = stepGate(
			this.state,
			this.config,
			levelOf(first),
			currentTime * 1000,
			(first.length / sampleRate) * 1000,
		)
		const slope = (next.gain - before) / first.length
		for (const [channel, out] of (outputs[0] ?? []).entries()) {
			const samples = input[channel] ?? first
			for (let index = 0; index < out.length; index++)
				out[index] = (samples[index] ?? 0) * (before + slope * (index + 1))
		}
		this.state = next
		return true
	}
}

// The name `input-stage.ts` makes its node by.
registerProcessor("hazel-gate", Gate)
