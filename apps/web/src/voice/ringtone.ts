/**
 * The incoming call's ringtone (`IncomingCall.ts`): a soft two-note chime, every `RING_EVERY_MS`
 * until it is stopped. Drawn with oscillators, like the call's cues (`cues.ts`), so there is no file
 * to fetch; it follows the app's sound settings (off is off; the volume scales it).
 */

/** One ring's notes in Hz: a rising pair reads as asking, not alarming. */
const NOTES = [659.25, 880, 659.25, 880] as const
const NOTE_SECONDS = 0.16
const RELEASE_SECONDS = 0.35
/** Louder than a cue (it has to be heard across a room), below the notification sound. */
const PEAK = 0.22
export const RING_EVERY_MS = 2_600

const ringOnce = (context: AudioContext, volume: number) => {
	const startAt = context.currentTime + 0.02
	NOTES.forEach((frequency, index) => {
		const at = startAt + index * NOTE_SECONDS
		const oscillator = context.createOscillator()
		const gain = context.createGain()
		oscillator.type = "sine"
		oscillator.frequency.value = frequency
		gain.gain.setValueAtTime(0, at)
		gain.gain.linearRampToValueAtTime(PEAK * Math.min(1, volume), at + 0.015)
		gain.gain.exponentialRampToValueAtTime(0.0001, at + NOTE_SECONDS + RELEASE_SECONDS)
		oscillator.connect(gain).connect(context.destination)
		oscillator.start(at)
		oscillator.stop(at + NOTE_SECONDS + RELEASE_SECONDS)
	})
}

/**
 * Rings at `volume` (0 to 1) now and every `RING_EVERY_MS`; returns what stops it. A browser that
 * will not start audio (no press on the page yet) rings silently.
 */
export const startRingtone = (volume: number): (() => void) => {
	if (typeof AudioContext === "undefined" || volume <= 0) return () => undefined
	const context = new AudioContext()
	ringOnce(context, volume)
	const timer = setInterval(() => ringOnce(context, volume), RING_EVERY_MS)
	return () => {
		clearInterval(timer)
		void context.close().catch(() => undefined)
	}
}
