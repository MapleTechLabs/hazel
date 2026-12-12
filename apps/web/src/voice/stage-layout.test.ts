import { describe, expect, test } from "vitest"
import type { VoicePeer } from "@hazel/shared-screens/voice/protocol"
import {
	arrange,
	chooseLayout,
	NO_CHOICE,
	personTileId,
	screenTileId,
	sharesKey,
	tilesOf,
	togglePin,
} from "./stage-layout"

/** How the call's full view arranges its tiles: who is large, and what the user's choices do. */

const peer = (id: string, state: Partial<VoicePeer> = {}): VoicePeer => ({
	id,
	name: id,
	avatarUrl: null,
	isSelf: false,
	isMuted: false,
	isDeafened: false,
	isSpeaking: false,
	cameraTrack: null,
	screenTrack: null,
	...state,
})
const ada = peer("ada", { isSelf: true })
const grace = peer("grace")
const linus = peer("linus")
const idsOf = (tiles: ReadonlyArray<{ readonly id: string }>) => tiles.map((tile) => tile.id)

describe("the tiles", () => {
	test("a tile per person, in the call's order, with their camera when it is on", () => {
		const tiles = tilesOf([ada, { ...grace, cameraTrack: "video-1" }, linus])
		expect(idsOf(tiles)).toEqual(["person:ada", "person:grace", "person:linus"])
		expect(tiles.map((tile) => tile.track)).toEqual([null, "video-1", null])
		expect(tiles.every((tile) => tile.kind === "person")).toBe(true)
	})

	test("a shared screen is a tile of its own, before the people, beside its sharer's own tile", () => {
		const sharing = { ...grace, cameraTrack: "video-1", screenTrack: "video-2" }
		const tiles = tilesOf([ada, sharing, linus])
		expect(idsOf(tiles)).toEqual(["screen:grace", "person:ada", "person:grace", "person:linus"])
		expect(tiles[0]).toMatchObject({ kind: "screen", track: "video-2", peer: sharing })
		// Her own tile keeps her camera, not her screen.
		expect(tiles[2]).toMatchObject({ kind: "person", track: "video-1" })
	})
})

describe("with nothing chosen", () => {
	test("audio only, or cameras: a gallery of everyone", () => {
		for (const peers of [[ada], [ada, grace, linus], [ada, { ...grace, cameraTrack: "video-1" }]]) {
			const tiles = tilesOf(peers)
			expect(arrange(tiles, NO_CHOICE)).toEqual({
				layout: "gallery",
				main: tiles,
				strip: [],
				focusId: null,
				isPinned: false,
			})
		}
	})

	test("a shared screen is shown large, over everyone else in the strip", () => {
		const tiles = tilesOf([ada, { ...grace, screenTrack: "video-2" }, linus])
		const arranged = arrange(tiles, NO_CHOICE)
		expect(arranged.layout).toBe("spotlight")
		expect(idsOf(arranged.main)).toEqual(["screen:grace"])
		expect(idsOf(arranged.strip)).toEqual(["person:ada", "person:grace", "person:linus"])
		// It is large because it is shared, not because anyone pinned it.
		expect(arranged).toMatchObject({ focusId: "screen:grace", isPinned: false })
	})

	test("with two screens shared, the first is large and the other waits in the strip", () => {
		const tiles = tilesOf([
			{ ...ada, screenTrack: "video-1" },
			{ ...grace, screenTrack: "video-2" },
		])
		const arranged = arrange(tiles, NO_CHOICE)
		expect(idsOf(arranged.main)).toEqual(["screen:ada"])
		expect(idsOf(arranged.strip)).toEqual(["screen:grace", "person:ada", "person:grace"])
	})
})

describe("a pin", () => {
	const tiles = tilesOf([ada, grace, linus])

	test("shows that tile large, and pressed again lets it go", () => {
		const pinned = togglePin(NO_CHOICE, personTileId("linus"))
		const arranged = arrange(tiles, pinned)
		expect(arranged).toMatchObject({ layout: "spotlight", focusId: "person:linus", isPinned: true })
		expect(idsOf(arranged.strip)).toEqual(["person:ada", "person:grace"])
		expect(arrange(tiles, togglePin(pinned, personTileId("linus"))).layout).toBe("gallery")
	})

	test("moves to another tile when that one is pinned instead", () => {
		const moved = togglePin(togglePin(NO_CHOICE, personTileId("linus")), personTileId("grace"))
		expect(arrange(tiles, moved).focusId).toBe("person:grace")
	})

	test("wins over a shared screen, which is large again once it is let go", () => {
		const sharing = tilesOf([ada, { ...grace, screenTrack: "video-2" }, linus])
		const pinned = togglePin(NO_CHOICE, personTileId("ada"))
		expect(arrange(sharing, pinned)).toMatchObject({ focusId: "person:ada", isPinned: true })
		expect(idsOf(arrange(sharing, pinned).strip)).toContain("screen:grace")
		const unpinned = togglePin(pinned, personTileId("ada"))
		expect(arrange(sharing, unpinned)).toMatchObject({ focusId: "screen:grace", isPinned: false })
	})

	test("on someone who left, or a screen no longer shared, is no pin: the view decides again", () => {
		const gone = togglePin(NO_CHOICE, personTileId("margaret"))
		expect(arrange(tiles, gone).layout).toBe("gallery")
		const stopped = togglePin(NO_CHOICE, screenTileId("grace"))
		expect(arrange(tiles, stopped).layout).toBe("gallery")
		// And it holds again if they come back.
		const back = tilesOf([ada, grace, linus, peer("margaret")])
		expect(arrange(back, gone).focusId).toBe("person:margaret")
	})

	test("is a wish for the spotlight: it undoes a gallery asked for by name", () => {
		const gallery = chooseLayout(NO_CHOICE, "gallery", sharesKey(tiles))
		expect(arrange(tiles, togglePin(gallery, personTileId("grace"))).layout).toBe("spotlight")
	})
})

describe("a layout asked for by name", () => {
	const sharing = tilesOf([ada, { ...grace, screenTrack: "video-2" }, linus])

	test("the gallery shows a shared screen as one tile among the others, and lets go of a pin", () => {
		const pinned = togglePin(NO_CHOICE, personTileId("linus"))
		const choice = chooseLayout(pinned, "gallery", sharesKey(sharing))
		expect(choice.pinned).toBeNull()
		expect(arrange(sharing, choice)).toMatchObject({ layout: "gallery", main: sharing, strip: [] })
	})

	test("the spotlight with nothing shared or pinned shows the first other person large", () => {
		const tiles = tilesOf([ada, grace, linus])
		const choice = chooseLayout(NO_CHOICE, "spotlight", sharesKey(tiles))
		expect(arrange(tiles, choice)).toMatchObject({ focusId: "person:grace", isPinned: false })
		// Alone, that is the user.
		const alone = tilesOf([ada])
		expect(arrange(alone, chooseLayout(NO_CHOICE, "spotlight", sharesKey(alone)))).toMatchObject({
			focusId: "person:ada",
			strip: [],
		})
	})

	test("lasts while the same screens are shared: a share starting or stopping is news", () => {
		const choice = chooseLayout(NO_CHOICE, "gallery", sharesKey(sharing))
		// People coming and going, cameras and speaking change nothing of it.
		const more = tilesOf([
			ada,
			{ ...grace, screenTrack: "video-2", cameraTrack: "video-5" },
			linus,
			peer("m"),
		])
		expect(arrange(more, choice).layout).toBe("gallery")
		// A second screen: the view decides again, and shows a screen large.
		const second = tilesOf([
			{ ...ada, screenTrack: "video-3" },
			{ ...grace, screenTrack: "video-2" },
		])
		expect(arrange(second, choice).layout).toBe("spotlight")
		// The share stops: a spotlight asked for then is not asked for now.
		const none = tilesOf([ada, grace, linus])
		expect(arrange(none, chooseLayout(NO_CHOICE, "spotlight", sharesKey(sharing))).layout).toBe("gallery")
	})

	test("the screens shared are one value, whatever order the call lists their sharers in", () => {
		const a = tilesOf([
			{ ...ada, screenTrack: "v1" },
			{ ...grace, screenTrack: "v2" },
		])
		const b = tilesOf([
			{ ...grace, screenTrack: "v9" },
			{ ...ada, screenTrack: "v8" },
		])
		expect(sharesKey(a)).toBe(sharesKey(b))
		expect(sharesKey(tilesOf([ada, grace]))).toBe("")
	})
})
