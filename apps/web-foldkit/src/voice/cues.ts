/**
 * The call's sounds: two soft notes when you join or leave, one when someone else does. Drawn with
 * oscillators, so there is no file to fetch and they sound the same on both providers. They follow
 * the app's sound settings (off is off; the volume scales them).
 */
import { Schema } from "effect"

export const VoiceCue = Schema.Literals(["joined", "left", "peerJoined", "peerLeft"])
export type VoiceCue = typeof VoiceCue.Type

/** Each cue's notes in Hz, in order. Rising reads as arriving, falling as leaving. */
const NOTES = {
	joined: [523.25, 783.99],
	left: [783.99, 523.25],
	peerJoined: [659.25],
	peerLeft: [440],
} as const satisfies Record<VoiceCue, ReadonlyArray<number>>

const NOTE_SECONDS = 0.11
const RELEASE_SECONDS = 0.16
/** Well under the notification sound: a cue is heard under speech, never over it. */
const PEAK = 0.12

/** Plays `cue` at `volume` (0 to 1). A browser that will not start audio plays nothing. */
export const playCue = (cue: VoiceCue, volume: number): void => {
	if (typeof AudioContext === "undefined" || volume <= 0) return
	const context = new AudioContext()
	const notes: ReadonlyArray<number> = NOTES[cue]
	const startAt = context.currentTime + 0.01
	notes.forEach((frequency, index) => {
		const at = startAt + index * NOTE_SECONDS
		const oscillator = context.createOscillator()
		const gain = context.createGain()
		oscillator.type = "sine"
		oscillator.frequency.value = frequency
		gain.gain.setValueAtTime(0, at)
		gain.gain.linearRampToValueAtTime(PEAK * Math.min(1, volume), at + 0.012)
		gain.gain.exponentialRampToValueAtTime(0.0001, at + NOTE_SECONDS + RELEASE_SECONDS)
		oscillator.connect(gain).connect(context.destination)
		oscillator.start(at)
		oscillator.stop(at + NOTE_SECONDS + RELEASE_SECONDS)
	})
	const totalMs = (notes.length * NOTE_SECONDS + RELEASE_SECONDS + 0.1) * 1000
	setTimeout(() => void context.close().catch(() => undefined), totalMs)
}
