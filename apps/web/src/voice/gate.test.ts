import { describe, expect, it } from "vitest"
import {
	ATTACK_MS,
	closedGate,
	type GateConfig,
	type GateState,
	gateConfigOf,
	RELEASE_MS,
	stepGate,
	TALK_RELEASE_MS,
	VOICE_HOLD_MS,
} from "./gate"

/** A block as the audio thread hands them over: 128 samples at 48 kHz. */
const BLOCK_MS = (128 / 48_000) * 1000

/**
 * The gate over `ms` of sound at `level`, from `state` at time `from`: the state it ends in and the
 * time it ends at.
 */
const play = (state: GateState, config: GateConfig, level: number, from: number, ms: number) => {
	let now = from
	let next = state
	while (now < from + ms) {
		next = stepGate(next, config, level, now, BLOCK_MS)
		now += BLOCK_MS
	}
	return { state: next, now }
}

describe("the gate a call's settings ask for", () => {
	it("is open in voice activity with automatic sensitivity, whatever the key does", () => {
		expect(gateConfigOf({ mode: "voice", sensitivity: null }, false)).toEqual({ kind: "open" })
		expect(gateConfigOf({ mode: "voice", sensitivity: null }, true)).toEqual({ kind: "open" })
		// Nothing is quieter than the meter's floor: a sensitivity of zero holds nothing back.
		expect(gateConfigOf({ mode: "voice", sensitivity: 0 }, false)).toEqual({ kind: "open" })
	})

	it("is a threshold with a sensitivity, on the meter's scale", () => {
		expect(gateConfigOf({ mode: "voice", sensitivity: 0.4 }, false)).toEqual({
			kind: "threshold",
			threshold: 0.4,
		})
		expect(gateConfigOf({ mode: "voice", sensitivity: 3 }, false)).toEqual({
			kind: "threshold",
			threshold: 1,
		})
	})

	it("is the key in push to talk, and no sensitivity opens it", () => {
		expect(gateConfigOf({ mode: "pushToTalk", sensitivity: null }, false)).toEqual({
			kind: "held",
			held: false,
		})
		expect(gateConfigOf({ mode: "pushToTalk", sensitivity: 0.2 }, true)).toEqual({
			kind: "held",
			held: true,
		})
	})
})

describe("an open gate", () => {
	it("lets everything through, silence too", () => {
		const { state } = play(closedGate, { kind: "open" }, 0, 0, 50)
		expect(state).toMatchObject({ isOpen: true, gain: 1 })
	})
})

describe("input sensitivity", () => {
	const gate: GateConfig = { kind: "threshold", threshold: 0.4 }

	it("holds back what is quieter than the threshold", () => {
		const { state } = play(closedGate, gate, 0.39, 0, 500)
		expect(state).toMatchObject({ isOpen: false, gain: 0 })
	})

	it("holds back silence even with the threshold at the floor", () => {
		expect(play(closedGate, { kind: "threshold", threshold: 0 }, 0, 0, 100).state.isOpen).toBe(false)
	})

	it("opens on the first block that reaches it, and is fully open within the attack", () => {
		const first = stepGate(closedGate, gate, 0.4, 0, BLOCK_MS)
		expect(first.isOpen).toBe(true)
		expect(first.gain).toBeGreaterThan(0)
		expect(first.gain).toBeLessThan(1)
		expect(play(closedGate, gate, 0.6, 0, ATTACK_MS + BLOCK_MS).state.gain).toBe(1)
	})

	it("stays open through the dips between syllables, then closes without a jump", () => {
		const spoken = play(closedGate, gate, 0.7, 0, 100)
		// A pause shorter than the hold: still open, at full gain.
		const pause = play(spoken.state, gate, 0.05, spoken.now, VOICE_HOLD_MS - 20)
		expect(pause.state).toMatchObject({ isOpen: true, gain: 1 })
		// Past the hold it closes, over the release and not at once.
		const closing = play(pause.state, gate, 0.05, pause.now, 20 + 2 * BLOCK_MS)
		expect(closing.state.isOpen).toBe(false)
		expect(closing.state.gain).toBeGreaterThan(0)
		expect(closing.state.gain).toBeLessThan(1)
		const closed = play(closing.state, gate, 0.05, closing.now, RELEASE_MS + BLOCK_MS)
		expect(closed.state.gain).toBe(0)
	})

	it("opens again in the middle of closing, from where the gain was", () => {
		const spoken = play(closedGate, gate, 0.7, 0, 50)
		const closing = play(spoken.state, gate, 0, spoken.now, VOICE_HOLD_MS + RELEASE_MS / 2)
		const again = stepGate(closing.state, gate, 0.7, closing.now, BLOCK_MS)
		expect(again.isOpen).toBe(true)
		expect(again.gain).toBeGreaterThan(closing.state.gain)
	})
})

describe("push to talk", () => {
	const up: GateConfig = { kind: "held", held: false }
	const down: GateConfig = { kind: "held", held: true }

	it("is closed with the key up, however loud the room is", () => {
		expect(play(closedGate, up, 1, 0, 500).state).toMatchObject({ isOpen: false, gain: 0 })
	})

	it("opens while the key is down, silence included", () => {
		expect(play(closedGate, down, 0, 0, 50).state).toMatchObject({ isOpen: true, gain: 1 })
	})

	it("keeps the mic open for the release delay after the key is let go, then closes", () => {
		const held = play(closedGate, down, 0.6, 0, 200)
		const tail = play(held.state, up, 0.6, held.now, TALK_RELEASE_MS - 10)
		expect(tail.state).toMatchObject({ isOpen: true, gain: 1 })
		const after = play(tail.state, up, 0.6, tail.now, 10 + RELEASE_MS + 2 * BLOCK_MS)
		expect(after.state).toMatchObject({ isOpen: false, gain: 0 })
	})
})
