// @vitest-environment jsdom
import { makeWebExtensions } from "@hazel/ui/web/extensions"
import { Effect } from "effect"
import { describe, expect, test } from "vitest"
import { keepVideo, type VideoSource } from "./media"
import { callVideoExtension } from "./video-extension"

/** A tile's picture: what it attaches it lets go of, whatever has happened to the keep meanwhile. */

const extensions = Effect.runSync(makeWebExtensions([callVideoExtension]))

const source = () => {
	const attached = new Set<HTMLVideoElement>()
	const calls: Array<string> = []
	const kept: VideoSource = {
		attach: (element) => {
			attached.add(element)
			calls.push("attach")
		},
		detach: (element) => {
			attached.delete(element)
			calls.push("detach")
		},
	}
	return { kept, attached, calls }
}
const props = (track: string) => ({ track, fit: "cover", mirrored: false, label: "Grace's screen" })
const mount = (track: string) => {
	const surface = document.createElement("div")
	document.body.append(surface)
	expect(extensions.mount(surface, "CallVideo", props(track), () => true)).toBeDefined()
	return surface
}

describe("a tile's picture", () => {
	test("plays the kept source in its own silent element, and lets go of it when the tile goes", () => {
		const { kept, attached, calls } = source()
		const { id } = keepVideo(kept)
		const surface = mount(id)
		const video = surface.querySelector("video")
		expect(video?.muted).toBe(true)
		expect(Array.from(attached)).toEqual([video])
		extensions.dispose(surface)
		expect(attached.size).toBe(0)
		expect(calls).toEqual(["attach", "detach"])
		expect(surface.querySelector("video")).toBeNull()
	})

	test("a picture that stopped is out of the keep first: the tile still lets go of its element", () => {
		const { kept, attached } = source()
		const { id, release } = keepVideo(kept)
		const surface = mount(id)
		expect(attached.size).toBe(1)
		// The share ended: the session drops it from the keep before the tile hears of it.
		release()
		extensions.dispose(surface)
		expect(attached.size).toBe(0)
	})

	test("moved to another picture, it lets go of the first even if that one is gone from the keep", () => {
		const first = source()
		const second = source()
		const one = keepVideo(first.kept)
		const two = keepVideo(second.kept)
		const surface = mount(one.id)
		one.release()
		extensions.mount(surface, "CallVideo", props(two.id), () => true)
		expect(first.attached.size).toBe(0)
		expect(second.attached.size).toBe(1)
		extensions.dispose(surface)
		expect(second.attached.size).toBe(0)
	})

	test("drawn a moment before its picture is kept, it starts when it is", () => {
		const { kept, attached } = source()
		const next = "video-late"
		const surface = mount(next)
		expect(attached.size).toBe(0)
		expect(keepVideo(kept, next).id).toBe(next)
		expect(attached.size).toBe(1)
		extensions.dispose(surface)
	})
})
