/** The audio clock, for the browser tests that measure real sound (`*.browser.test.ts`). */

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Waits until `audio`'s clock keeps up with the page's. A machine's first context can say it is
 * running seconds before its device takes sound at full speed (CI's Macs), and what is measured
 * until then is silence, or a model that runs at a fraction of its rate.
 */
export const audioAtFullSpeed = async (audio: AudioContext, within = 20_000) => {
	const from = performance.now()
	let steady = 0
	while (steady < 3) {
		const page = performance.now()
		if (page - from > within)
			throw new Error(`the audio clock is at ${audio.currentTime.toFixed(2)} s after ${within} ms`)
		const sound = audio.currentTime
		await wait(200)
		const speed = ((audio.currentTime - sound) * 1000) / (performance.now() - page)
		steady = speed > 0.9 ? steady + 1 : 0
	}
	console.log(`[hazel-audio] audio at full speed after ${Math.round(performance.now() - from)} ms`)
}

/**
 * Waits until `audio` has played `ms` of sound: what a hold or a release is counted in. On a slow
 * machine that takes longer than `ms` on the page's clock.
 */
export const played = async (audio: AudioContext, ms: number, within = 20_000) => {
	const from = performance.now()
	const until = audio.currentTime + ms / 1000
	await wait(ms)
	while (audio.currentTime < until) {
		if (performance.now() - from > within)
			throw new Error(`the audio clock did not play ${ms} ms within ${within} ms`)
		await wait(5)
	}
}
