/**
 * The noise model's download, in Chromium. In a file of its own: a page fetches the model once and
 * keeps it, and each test file is a page of its own, so here the first fetch is this test's.
 *
 * `bun run test:browser`.
 */
import type { AudioProcessorOptions } from "livekit-client"
import { afterEach, describe, expect, it, vi } from "vitest"
import { HazelNoiseFilter } from "./noise-filter"

const inBrowser = typeof navigator !== "undefined" && /Chrome|HeadlessChrome/.test(navigator.userAgent)

afterEach(() => vi.restoreAllMocks())

describe.runIf(inBrowser)("the noise model's download", () => {
	it("a download that fails rejects the filter and is not kept: the next one fetches again", async () => {
		const { userEvent } = await import("vitest/browser")
		await userEvent.click(document.body)
		const context = new AudioContext()
		await context.resume()
		const oscillator = context.createOscillator()
		const output = context.createMediaStreamDestination()
		oscillator.connect(output)
		oscillator.start()
		const [track] = output.stream.getAudioTracks()
		if (track === undefined) throw new Error("no track")
		// SAFETY: the filter reads `track` and `audioContext`; `kind` is the audio kind's literal.
		const options = { kind: "audio", track, audioContext: context } as AudioProcessorOptions

		const real = globalThis.fetch.bind(globalThis)
		const asked: Array<string> = []
		const fetched = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = input instanceof Request ? input.url : String(input)
			if (!url.includes(".wasm")) return real(input, init)
			asked.push(url)
			return new Response("gone", { status: 404 })
		})
		const refused = new HazelNoiseFilter()
		await expect(refused.init(options)).rejects.toThrow("did not load (404)")
		expect(refused.processedTrack).toBeUndefined()
		// One build of the model was asked for: the one this browser runs fastest.
		expect(asked).toHaveLength(1)
		expect(asked[0]).toContain("rnnoise_simd")

		// With the model back, the same page starts the filter.
		fetched.mockRestore()
		const filter = new HazelNoiseFilter()
		await filter.init(options)
		expect(filter.processedTrack?.readyState).toBe("live")
		// And a second filter asks the network for nothing: the bytes are the page's by now.
		const quiet = vi.spyOn(globalThis, "fetch")
		const second = new HazelNoiseFilter()
		await second.init(options)
		expect(quiet.mock.calls.filter(([input]) => String(input).includes(".wasm"))).toHaveLength(0)
		await second.destroy()
		await filter.destroy()
		oscillator.stop()
		await context.close()
	})
})
