/**
 * How a call's full view arranges its tiles (`VoiceStage.ts`), as plain data: who gets a tile, which
 * one is shown large, and what the user chose. No view and no SDK, so it is tested as a function.
 *
 * Every person has a tile, and a screen someone shares has one of its own beside theirs (the share
 * is not their camera). With nothing shared and nothing pinned the tiles are a `gallery`, all one
 * size. A shared screen takes the stage by itself: it is shown large (a `spotlight`) over a strip
 * of everyone else. The user can pin any tile to show it large instead, unpin it, or ask for the
 * gallery or the spotlight by name.
 */
import type { VoicePeer } from "@hazel/shared-screens/voice/protocol"

export type StageLayout = "gallery" | "spotlight"

/** One tile: a person (their camera, or their avatar), or the screen `peer` shares. */
export interface StageTile {
	/** `person:<user id>` or `screen:<user id>`: what a pin holds. */
	readonly id: string
	readonly kind: "person" | "screen"
	readonly peer: VoicePeer
	/** The picture to play (`media.ts`); null for a person with the camera off. */
	readonly track: string | null
}

export const personTileId = (peerId: string) => `person:${peerId}`
export const screenTileId = (peerId: string) => `screen:${peerId}`

/** The call's tiles in a steady order: shared screens first, then the people as the call lists them. */
export const tilesOf = (peers: ReadonlyArray<VoicePeer>): ReadonlyArray<StageTile> => [
	...peers.flatMap((peer): ReadonlyArray<StageTile> =>
		peer.screenTrack === null
			? []
			: [{ id: screenTileId(peer.id), kind: "screen", peer, track: peer.screenTrack }],
	),
	...peers.map((peer): StageTile => ({
		id: personTileId(peer.id),
		kind: "person",
		peer,
		track: peer.cameraTrack,
	})),
]

/** The screens being shared now, as one comparable value: a choice of layout lasts while it holds. */
export const sharesKey = (tiles: ReadonlyArray<StageTile>): string =>
	tiles
		.filter((tile) => tile.kind === "screen")
		.map((tile) => tile.id)
		.toSorted()
		.join(" ")

/** What the user asked of the view, on the call it was asked on. */
export interface StageChoice {
	/** The tile to show large; null: none pinned. */
	readonly pinned: string | null
	/**
	 * A layout asked for by name, with the shares there were then (`sharesKey`). It is followed while
	 * the same screens are shared: someone starting or stopping a share is news, and the view goes
	 * back to deciding for itself. Null: never asked.
	 */
	readonly layout: { readonly name: StageLayout; readonly shares: string } | null
}

export const NO_CHOICE: StageChoice = { pinned: null, layout: null }

export interface Arrangement {
	readonly layout: StageLayout
	/** `gallery`: every tile. `spotlight`: the one shown large. */
	readonly main: ReadonlyArray<StageTile>
	/** `spotlight`: everyone else, small. Empty in a gallery. */
	readonly strip: ReadonlyArray<StageTile>
	/** The tile shown large; null in a gallery. */
	readonly focusId: string | null
	/** Whether `focusId` is there because the user pinned it (it can then be unpinned). */
	readonly isPinned: boolean
}

/**
 * The view for `tiles` and what the user chose. The large tile is the pinned one while it is still
 * in the call; else the first shared screen; else, in a spotlight asked for by name, the first other
 * person (or the user, alone). Without one there is no spotlight.
 */
export const arrange = (tiles: ReadonlyArray<StageTile>, choice: StageChoice): Arrangement => {
	const gallery: Arrangement = { layout: "gallery", main: tiles, strip: [], focusId: null, isPinned: false }
	const asked =
		choice.layout !== null && choice.layout.shares === sharesKey(tiles) ? choice.layout.name : null
	if (asked === "gallery") return gallery
	const pinned = tiles.find((tile) => tile.id === choice.pinned)
	const focus =
		pinned ??
		tiles.find((tile) => tile.kind === "screen") ??
		(asked === "spotlight" ? (tiles.find((tile) => !tile.peer.isSelf) ?? tiles[0]) : undefined)
	if (focus === undefined) return gallery
	return {
		layout: "spotlight",
		main: [focus],
		strip: tiles.filter((tile) => tile !== focus),
		focusId: focus.id,
		isPinned: pinned !== undefined,
	}
}

/** Pin `tileId`, or unpin it when it is the pinned one. A pin is a wish for the spotlight. */
export const togglePin = (choice: StageChoice, tileId: string): StageChoice =>
	choice.pinned === tileId ? { pinned: null, layout: null } : { pinned: tileId, layout: null }

/**
 * Ask for a layout by name, with the screens shared now (`sharesKey`). The gallery lets go of a pin:
 * nothing is large in it.
 */
export const chooseLayout = (choice: StageChoice, name: StageLayout, shares: string): StageChoice => ({
	pinned: name === "gallery" ? null : choice.pinned,
	layout: { name, shares },
})
