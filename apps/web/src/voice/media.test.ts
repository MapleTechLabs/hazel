import { describe, expect, test } from "vitest"
import { makeVideoKeep, videoOf } from "./media"

/** A session's video tracks in the page's keep. */

const keep = () =>
	makeVideoKeep<{ readonly name: string }>(() => ({ attach: () => undefined, detach: () => undefined }))

describe("a session's video tracks", () => {
	test("a track is kept under one id while it plays", () => {
		const videos = keep()
		const camera = { name: "camera" }
		const id = videos.idOf(camera)
		expect(id).not.toBeNull()
		expect(videos.idOf(camera)).toBe(id)
		expect(videoOf(id ?? "")).toBeDefined()
		expect(videos.idOf({ name: "another" })).not.toBe(id)
	})

	test("an ended track has no id, even asked while its publication still names it", () => {
		const videos = keep()
		const share = { name: "Grace's screen" }
		const id = videos.idOf(share) ?? ""
		// LiveKit's `TrackUnsubscribed`: the track is over, and the people are read at once, with
		// the publication still pointing at it.
		videos.end(share)
		expect(videos.idOf(share)).toBeNull()
		// Nothing of it is in the keep, and asking kept nothing again.
		expect(videoOf(id)).toBeUndefined()
		expect(videos.idOf(share)).toBeNull()
	})

	test("a dropped track may play again, under a new id (a local track after a reconnect)", () => {
		const videos = keep()
		const camera = { name: "camera" }
		const first = videos.idOf(camera) ?? ""
		videos.drop(camera)
		expect(videoOf(first)).toBeUndefined()
		const second = videos.idOf(camera)
		expect(second).not.toBeNull()
		expect(second).not.toBe(first)
	})

	test("a session that is over keeps nothing", () => {
		const videos = keep()
		const ids = [videos.idOf({ name: "a" }) ?? "", videos.idOf({ name: "b" }) ?? ""]
		videos.clear()
		expect(ids.map(videoOf)).toEqual([undefined, undefined])
	})
})
