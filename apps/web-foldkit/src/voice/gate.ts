/**
 * The mic's gate: what of the open mic's sound is sent. Open (everything), a level the sound must
 * reach (input sensitivity), or a key that must be held (push to talk). Plain arithmetic with no
 * imports, because it runs twice: on the audio thread (`gate.worklet.ts`), block by block, and in
 * tests.
 *
 * A gate that only compared levels would chop words: speech dips between syllables, and a hard cut
 * clicks. So it stays open for a hold after the last sound that opened it, and its gain moves over a
 * few milliseconds instead of jumping.
 */

export type GateConfig =
	/** Everything is sent. */
	| { readonly kind: "open" }
	/** Sent once the sound reaches `threshold`, 0 to 1 on the meter's scale (`levelOf`). */
	| { readonly kind: "threshold"; readonly threshold: number }
	/** Sent while the push-to-talk key is `held`. */
	| { readonly kind: "held"; readonly held: boolean }

/** How the gate is set for an input mode, its sensitivity (null: automatic), and the key's state. */
export const gateConfigOf = (
	input: { readonly mode: "voice" | "pushToTalk"; readonly sensitivity: number | null },
	talking: boolean,
): GateConfig =>
	input.mode === "pushToTalk"
		? { kind: "held", held: talking }
		: input.sensitivity === null || input.sensitivity <= 0
			? { kind: "open" }
			: { kind: "threshold", threshold: Math.min(1, input.sensitivity) }

/** The gain opens over this long: fast enough to keep a word's first sound, slow enough not to click. */
export const ATTACK_MS = 5
/** And closes over this long. */
export const RELEASE_MS = 60
/** A voice-activated gate stays open this long after the last sound that reached the threshold. */
export const VOICE_HOLD_MS = 300
/** A released push-to-talk key keeps the mic open this long, so a word's end is not cut. */
export const TALK_RELEASE_MS = 150

export interface GateState {
	/** Open through this time, in milliseconds on the caller's clock. */
	readonly openUntil: number
	/** The gain the last block ended at, 0 (closed) to 1 (open). */
	readonly gain: number
	readonly isOpen: boolean
}

export const closedGate: GateState = { openUntil: 0, gain: 0, isOpen: false }

/**
 * The gate after one block of sound: `level` is the block's (`levelOf`), `now` its time and
 * `blockMs` its length. The block's samples are scaled from the old `gain` to the new one.
 */
export const stepGate = (
	state: GateState,
	config: GateConfig,
	level: number,
	now: number,
	blockMs: number,
): GateState => {
	const opened =
		config.kind === "open" ||
		(config.kind === "threshold" ? level > 0 && level >= config.threshold : config.held)
	const hold = config.kind === "threshold" ? VOICE_HOLD_MS : config.kind === "held" ? TALK_RELEASE_MS : 0
	const openUntil = opened ? now + hold : state.openUntil
	const isOpen = opened || now < openUntil
	const gain = isOpen
		? Math.min(1, state.gain + blockMs / ATTACK_MS)
		: Math.max(0, state.gain - blockMs / RELEASE_MS)
	return { openUntil, gain, isOpen }
}

/** The quietest level the meter shows anything for, in dBFS. */
const FLOOR_DB = -60

/** 0 to 1 from a block of samples: its RMS in decibels, from `FLOOR_DB` (0) to full scale (1). */
export const levelOf = (samples: ArrayLike<number>): number => {
	if (samples.length === 0) return 0
	let squares = 0
	for (let index = 0; index < samples.length; index++) {
		const sample = samples[index] ?? 0
		squares += sample * sample
	}
	const rms = Math.sqrt(squares / samples.length)
	if (rms <= 0) return 0
	const decibels = 20 * Math.log10(rms)
	return Math.min(1, Math.max(0, 1 - decibels / FLOOR_DB))
}
